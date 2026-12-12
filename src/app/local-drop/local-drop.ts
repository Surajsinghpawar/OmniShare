import { AfterViewInit, Component, ElementRef, OnDestroy, QueryList, ViewChild, ViewChildren, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import { CameraFrameProcessor } from '../optical-share/camera-frame-processor';
import {
  OPTICAL_MAX_PACKET_SIZE,
  TURBO_MAX_PACKET_SIZE,
  renderOpticalFrame,
} from '../optical-share/optical-frame';
import { formatBytes, safeFilename } from '../optical-share/optical-helpers';
import { PendingTransferService } from '../shared/pending-transfer.service';
import type { Subscription } from 'rxjs';
import { measureActiveTabSlot } from '../shared/sliding-tab-indicator';
import {
  ReceivedWebrtcFile,
  TOKEN_PREFIX,
  TurnServerConfig,
  WebrtcPeerManager,
  WebrtcRole,
  buildIceServers,
  loadSavedTurnConfig,
  saveTurnConfig,
  unlockLanIpPermission,
} from '../shared/webrtc-session';

@Component({
  selector: 'app-local-drop',
  imports: [MatIconModule],
  templateUrl: './local-drop.html',
  styleUrl: './local-drop.scss',
})
export class LocalDrop implements OnDestroy, AfterViewInit {
  @ViewChild('pairCanvas') private pairCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('scanVideo') private scanVideo?: ElementRef<HTMLVideoElement>;
  @ViewChild('lanModeSwitcher') private lanModeSwitcher?: ElementRef<HTMLElement>;
  @ViewChildren('lanModeTab') private lanModeTabs?: QueryList<ElementRef<HTMLElement>>;

  readonly role = signal<WebrtcRole>('send');
  readonly lanModeIndicator = signal<{ left: number; width: number }>({ left: 0, width: 0 });
  readonly selectedFiles = signal<ReadonlyArray<File>>([]);
  readonly isDragging = signal(false);
  readonly roomPin = signal('');
  readonly manualInput = signal('');
  readonly useStunAssist = signal(true);
  readonly showNetworkSettings = signal(false);
  readonly turnConfig = signal<TurnServerConfig>(loadSavedTurnConfig());
  readonly opticalFrameAvailable = signal(false);
  readonly cameraTarget = signal<'offer' | 'answer' | null>(null);
  readonly copiedKind = signal<'offer' | 'answer' | null>(null);
  readonly localError = signal('');

  readonly peer = new WebrtcPeerManager();
  readonly totalSendBytes = computed(() =>
    this.selectedFiles().reduce((sum, f) => sum + f.size, 0),
  );
  readonly canPaste = typeof navigator !== 'undefined' && !!navigator.clipboard?.readText;
  readonly hasTurnConfigured = computed(() => this.turnConfig().urls.trim().length > 0);

  private readonly cameraProcessor = inject(CameraFrameProcessor);
  private readonly router = inject(Router);
  private readonly pendingTransfer = inject(PendingTransferService);
  private cameraStream: MediaStream | null = null;
  private broadcastChannel: BroadcastChannel | null = null;
  private copyTimer: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lanTabChanges: Subscription | null | undefined = null;

  setRole(role: WebrtcRole): void {
    if (this.role() === role) {
      return;
    }
    this.stopScanner();
    this.role.set(role);
    this.localError.set('');
    requestAnimationFrame(() => this.refreshLanIndicator());
  }

  /** Measure the active tab so the sliding indicator tracks the real rendered size. */
  refreshLanIndicator(): void {
    if (!this.lanModeSwitcher || !this.lanModeTabs) return;
    const slot = measureActiveTabSlot(this.lanModeTabs, this.lanModeSwitcher, ['send', 'receive'].indexOf(this.role()));
    if (slot) this.lanModeIndicator.set(slot);
  }

  private observeLanTabs(): void {
    this.lanTabChanges?.unsubscribe();
    this.lanTabChanges = this.lanModeTabs?.changes.subscribe(() => this.refreshLanIndicator());
  }

  toggleStunAssist(): void {
    this.useStunAssist.update(v => !v);
  }

  toggleNetworkSettings(): void {
    this.showNetworkSettings.update(v => !v);
  }

  async unlockLanIp(): Promise<void> {
    this.localError.set('');
    const granted = await unlockLanIpPermission();
    if (!granted) {
      this.localError.set('Camera/microphone permission was denied, so the browser continues hiding your LAN IP behind .local mDNS.');
      return;
    }
    if (this.role() === 'send' && this.selectedFiles().length > 0 && this.peer.status() === 'waiting-answer') {
      await this.startLanSender();
    } else if (this.role() === 'receive' && this.manualInput().trim() && this.peer.status() === 'connecting') {
      await this.joinLanSender(this.manualInput());
    }
  }

  updateTurnField(field: keyof TurnServerConfig, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.turnConfig.update(cfg => {
      const next = { ...cfg, [field]: value };
      saveTurnConfig(next);
      return next;
    });
  }

  clearTurnConfig(): void {
    const empty = { urls: '', username: '', credential: '' };
    this.turnConfig.set(empty);
    saveTurnConfig(empty);
  }

  onFilesSelected(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      this.selectedFiles.update(list => [...list, ...Array.from(input.files!)]);
      this.localError.set('');
    }
    input.value = '';
  }

  onFilesDropped(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      this.selectedFiles.update(list => [...list, ...Array.from(files)]);
      this.localError.set('');
    }
  }

  removeFile(index: number): void {
    this.selectedFiles.update(list => list.filter((_, i) => i !== index));
  }

  onPinInput(event: Event): void {
    this.roomPin.set((event.target as HTMLInputElement).value.replace(/\s+/g, '').slice(0, 12));
  }

  onManualInput(event: Event): void {
    this.manualInput.set((event.target as HTMLTextAreaElement).value);
  }

  async startLanSender(): Promise<void> {
    this.localError.set('');
    const files = [...this.selectedFiles()];
    if (files.length === 0) {
      this.localError.set('Drop at least one file to start a Local Wi-Fi Drop.');
      return;
    }
    try {
      const iceServers = buildIceServers(this.useStunAssist(), this.turnConfig());
      const offer = await this.peer.createOffer(files, iceServers);
      this.renderTokenOnCanvas(offer);
      this.publishPinOffer(offer);
    } catch (error) {
      this.localError.set(error instanceof Error ? error.message : 'Unable to start LAN broadcast.');
    }
  }

  async acceptAnswerFromInput(): Promise<void> {
    this.localError.set('');
    try {
      this.stopScanner();
      await this.peer.acceptAnswer(this.manualInput());
    } catch (error) {
      this.localError.set(error instanceof Error ? error.message : 'Invalid Answer code.');
    }
  }

  async joinLanSender(offerToken = this.manualInput()): Promise<void> {
    this.localError.set('');
    try {
      this.stopScanner();
      const iceServers = buildIceServers(this.useStunAssist(), this.turnConfig());
      const answer = await this.peer.acceptOfferAndCreateAnswer(offerToken, iceServers);
      this.renderTokenOnCanvas(answer);
      this.publishPinAnswer(answer);
    } catch (error) {
      this.localError.set(error instanceof Error ? error.message : 'Invalid Offer code.');
    }
  }

  joinPinRoom(): void {
    const pin = this.roomPin().trim();
    if (!pin || typeof BroadcastChannel === 'undefined') {
      this.localError.set('Enter a Room PIN to listen for a matching local browser tab.');
      return;
    }
    this.localError.set('');
    this.closeBroadcastChannel();
    const ch = new BroadcastChannel(`omnishare-lan-${pin}`);
    this.broadcastChannel = ch;
    ch.onmessage = event => {
      const msg = event.data as { type?: string; token?: string };
      if (this.role() === 'receive' && msg.type === 'offer' && msg.token) {
        this.manualInput.set(msg.token);
        void this.joinLanSender(msg.token);
      } else if (this.role() === 'send' && msg.type === 'answer' && msg.token) {
        this.manualInput.set(msg.token);
        void this.peer.acceptAnswer(msg.token);
      }
    };
    if (this.role() === 'receive') {
      ch.postMessage({ type: 'hello' });
    }
  }

  async startScanner(target: 'offer' | 'answer'): Promise<void> {
    this.localError.set('');
    if (!navigator.mediaDevices?.getUserMedia) {
      this.localError.set('Camera access is not available in this browser.');
      return;
    }
    this.stopScanner();
    this.cameraTarget.set(target);
    try {
      this.cameraStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 960 }, height: { ideal: 720 } },
      });
      await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      const video = this.scanVideo?.nativeElement;
      if (!video) {
        throw new Error('Camera preview failed to initialize.');
      }
      video.srcObject = this.cameraStream;
      await video.play();
      this.cameraProcessor.start(
        video,
        frame => {
          const decodedText = new TextDecoder().decode(frame.payload).trim();
          if (!decodedText.startsWith(TOKEN_PREFIX)) {
            return;
          }
          this.stopScanner();
          this.manualInput.set(decodedText);
          if (target === 'offer') {
            void this.joinLanSender(decodedText);
          } else {
            void this.peer.acceptAnswer(decodedText);
          }
        },
        message => this.localError.set(message),
        () => undefined,
      );
    } catch (error) {
      this.stopScanner();
      this.localError.set(error instanceof Error ? error.message : 'Unable to open camera.');
    }
  }

  stopScanner(): void {
    this.cameraProcessor.stop();
    this.cameraStream?.getTracks().forEach(track => track.stop());
    this.cameraStream = null;
    this.cameraTarget.set(null);
    if (this.scanVideo?.nativeElement) {
      this.scanVideo.nativeElement.srcObject = null;
    }
  }

  async pasteManual(): Promise<void> {
    if (!this.canPaste) {
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        this.manualInput.set(text);
      }
    } catch {
      this.localError.set('Clipboard read blocked; paste manually.');
    }
  }

  async copyToken(kind: 'offer' | 'answer'): Promise<void> {
    const token = kind === 'offer' ? this.peer.offerCode() : this.peer.answerCode();
    if (!token || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(token);
      this.copiedKind.set(kind);
      if (this.copyTimer !== null) {
        window.clearTimeout(this.copyTimer);
      }
      this.copyTimer = window.setTimeout(() => this.copiedKind.set(null), 1800);
    } catch {
      // Ignore clipboard write errors.
    }
  }

  downloadFile(file: ReceivedWebrtcFile): void {
    const url = URL.createObjectURL(file.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeFilename(file.name);
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  resetDrop(): void {
    this.stopScanner();
    this.closeBroadcastChannel();
    this.peer.reset();
    this.manualInput.set('');
    this.opticalFrameAvailable.set(false);
    this.localError.set('');
  }

  switchToOptical(): void {
    const firstFile = this.selectedFiles()[0];
    if (firstFile) {
      this.pendingTransfer.set({ file: firstFile });
    }
    void this.router.navigate(['/optical'], { queryParams: { mode: this.role() } });
  }

  formatBytes(bytes: number): string {
    return formatBytes(bytes);
  }

  ngAfterViewInit(): void {
    this.refreshLanIndicator();
    this.observeLanTabs();
    this.resizeObserver = new ResizeObserver(() => this.refreshLanIndicator());
    if (this.lanModeSwitcher) {
      this.resizeObserver.observe(this.lanModeSwitcher.nativeElement);
    }
  }

  ngOnDestroy(): void {
    this.lanTabChanges?.unsubscribe();
    this.resizeObserver?.disconnect();
    if (this.copyTimer !== null) {
      window.clearTimeout(this.copyTimer);
    }
    this.stopScanner();
    this.closeBroadcastChannel();
    this.peer.reset();
  }

  private renderTokenOnCanvas(token: string): void {
    const payload = new TextEncoder().encode(token);
    if (payload.length > TURBO_MAX_PACKET_SIZE) {
      this.opticalFrameAvailable.set(false);
      return;
    }
    const density = payload.length <= OPTICAL_MAX_PACKET_SIZE ? 'standard' : 'turbo';
    this.opticalFrameAvailable.set(true);
    window.setTimeout(() => {
      const canvas = this.pairCanvas?.nativeElement;
      if (canvas) {
        renderOpticalFrame(canvas, payload, 1, density);
      }
    }, 0);
  }

  private publishPinOffer(offer: string): void {
    const pin = this.roomPin().trim();
    if (!pin || typeof BroadcastChannel === 'undefined') {
      return;
    }
    this.closeBroadcastChannel();
    const ch = new BroadcastChannel(`omnishare-lan-${pin}`);
    this.broadcastChannel = ch;
    ch.onmessage = event => {
      const msg = event.data as { type?: string; token?: string };
      if (msg.type === 'hello') {
        ch.postMessage({ type: 'offer', token: offer });
      } else if (msg.type === 'answer' && msg.token) {
        this.manualInput.set(msg.token);
        void this.peer.acceptAnswer(msg.token);
      }
    };
    ch.postMessage({ type: 'offer', token: offer });
  }

  private publishPinAnswer(answer: string): void {
    const pin = this.roomPin().trim();
    if (!pin || typeof BroadcastChannel === 'undefined') {
      return;
    }
    const ch = this.broadcastChannel ?? new BroadcastChannel(`omnishare-lan-${pin}`);
    this.broadcastChannel = ch;
    ch.postMessage({ type: 'answer', token: answer });
  }

  private closeBroadcastChannel(): void {
    this.broadcastChannel?.close();
    this.broadcastChannel = null;
  }
}
