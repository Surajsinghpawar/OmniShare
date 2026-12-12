import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, QueryList, ViewChild, ViewChildren, computed, effect, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import type { Subscription } from 'rxjs';
import { measureActiveTabSlot } from '../shared/sliding-tab-indicator';
import {
  MAX_TEXT_PREVIEW_BYTES,
  formatBytes,
  isPreviewableText,
  normalizeNoteFilename,
  safeFilename,
} from '../optical-share/optical-helpers';
import {
  LiveRoomSession,
  getDefaultRelayUrl,
  saveRelayUrl,
} from '../shared/live-room-session';
import { PendingTransferService } from '../shared/pending-transfer.service';
import {
  ReceivedWebrtcFile,
  TurnServerConfig,
  WebrtcPeerManager,
  WebrtcRole,
  buildIceServers,
  loadSavedTurnConfig,
  saveTurnConfig,
  unlockLanIpPermission,
} from '../shared/webrtc-session';

@Component({
  selector: 'app-webrtc-share',
  imports: [MatIconModule],
  templateUrl: './webrtc-share.html',
  styleUrl: './webrtc-share.scss',
})
export class WebrtcShare implements OnInit, OnDestroy, AfterViewInit {
  @ViewChild('webrtcModeSwitcher') private webrtcModeSwitcher?: ElementRef<HTMLElement>;
  @ViewChildren('webrtcModeTab') private webrtcModeTabs?: QueryList<ElementRef<HTMLElement>>;

  readonly role = signal<WebrtcRole>('send');
  readonly webrtcModeIndicator = signal<{ left: number; width: number }>({ left: 0, width: 0 });
  readonly pairingMode = signal<'room' | 'manual'>('room');
  readonly sendInputKind = signal<'file' | 'note'>('file');
  readonly selectedFiles = signal<ReadonlyArray<File>>([]);
  readonly noteFilename = signal('note.txt');
  readonly noteText = signal('');
  readonly isDragging = signal(false);
  readonly useStun = signal(true);
  readonly showNetworkSettings = signal(false);
  readonly turnConfig = signal<TurnServerConfig>(loadSavedTurnConfig());
  readonly relayUrl = signal<string>(getDefaultRelayUrl());

  readonly roomCodeInput = signal('');
  readonly answerInput = signal('');
  readonly offerInput = signal('');
  readonly copiedFlag = signal<'offer' | 'link' | 'answer' | 'text' | 'room' | null>(null);
  readonly localError = signal('');
  readonly receivedTextPreview = signal<string | null>(null);

  readonly liveRoom = new LiveRoomSession();
  readonly peer = new WebrtcPeerManager();
  readonly canPaste = typeof navigator !== 'undefined' && !!navigator.clipboard?.readText;
  readonly hasTurnConfigured = computed(() => this.turnConfig().urls.trim().length > 0);

  readonly hasSendPayload = computed(() =>
    this.sendInputKind() === 'file' ? this.selectedFiles().length > 0 : this.noteText().trim().length > 0,
  );
  readonly totalSendBytes = computed(() =>
    this.sendInputKind() === 'file'
      ? this.selectedFiles().reduce((sum, f) => sum + f.size, 0)
      : new TextEncoder().encode(this.noteText()).length,
  );

  readonly activeReceivedFiles = computed(() =>
    this.pairingMode() === 'room' ? this.liveRoom.receivedFiles() : this.peer.receivedFiles(),
  );
  readonly activeComplete = computed(() =>
    this.pairingMode() === 'room' ? this.liveRoom.status() === 'complete' : this.peer.status() === 'complete',
  );

  private copyTimer: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private webrtcTabChanges: Subscription | null | undefined = null;
  private lastPreviewFile: Blob | null = null;
  private readonly router = inject(Router);
  private readonly pendingTransfer = inject(PendingTransferService);

  constructor() {
    effect(() => {
      const files = this.activeReceivedFiles();
      if (this.activeComplete() && files.length === 1) {
        void this.loadTextPreview(files[0]);
      } else if (files.length === 0) {
        this.receivedTextPreview.set(null);
        this.lastPreviewFile = null;
      }
    });
  }

  ngAfterViewInit(): void {
    this.refreshWebrtcIndicator();
    this.observeWebrtcTabs();
    this.resizeObserver = new ResizeObserver(() => this.refreshWebrtcIndicator());
    if (this.webrtcModeSwitcher) {
      this.resizeObserver.observe(this.webrtcModeSwitcher.nativeElement);
    }
  }

  ngOnInit(): void {
    if (typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const offer = params.get('offer');
    const room = params.get('room');
    const relayParam = params.get('relay');
    if (relayParam && (relayParam.startsWith('wss://') || relayParam.startsWith('ws://'))) {
      this.relayUrl.set(relayParam);
      saveRelayUrl(relayParam);
    }
    if (room) {
      this.pairingMode.set('room');
      this.role.set('receive');
      this.roomCodeInput.set(room.replace(/\D+/g, '').slice(0, 6));
    } else if (offer) {
      this.pairingMode.set('manual');
      this.role.set('receive');
      this.offerInput.set(offer);
    } else if (mode === 'send' || mode === 'receive') {
      this.role.set(mode);
    }
  }

  setRole(role: WebrtcRole): void {
    if (this.role() === role) {
      return;
    }
    this.role.set(role);
    this.localError.set('');
    requestAnimationFrame(() => this.refreshWebrtcIndicator());
  }

  setPairingMode(mode: 'room' | 'manual'): void {
    if (this.pairingMode() === mode) {
      return;
    }
    this.pairingMode.set(mode);
    this.localError.set('');
  }

  setSendInputKind(kind: 'file' | 'note'): void {
    this.sendInputKind.set(kind);
    this.localError.set('');
  }

  toggleStun(): void {
    this.useStun.update(v => !v);
  }

  toggleNetworkSettings(): void {
    this.showNetworkSettings.update(v => !v);
  }

  updateRelayUrl(event: Event): void {
    const val = (event.target as HTMLInputElement).value;
    this.relayUrl.set(val);
    saveRelayUrl(val);
  }

  resetRelayUrl(): void {
    saveRelayUrl('');
    this.relayUrl.set(getDefaultRelayUrl());
  }

  async unlockLanIp(): Promise<void> {
    this.localError.set('');
    const granted = await unlockLanIpPermission();
    if (!granted) {
      this.localError.set('Camera/microphone permission was denied; browser will keep hiding your LAN IP behind .local mDNS.');
      return;
    }
    if (this.pairingMode() === 'manual') {
      if (this.role() === 'send' && this.hasSendPayload() && this.peer.status() === 'waiting-answer') {
        await this.createOffer();
      } else if (this.role() === 'receive' && this.offerInput().trim() && this.peer.status() === 'connecting') {
        await this.generateAnswer();
      }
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
    this.addFiles(input.files);
    input.value = '';
  }

  onFilesDropped(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
    this.addFiles(event.dataTransfer?.files ?? null);
  }

  removeFile(index: number): void {
    this.selectedFiles.update(list => list.filter((_, i) => i !== index));
  }

  onNoteFilenameInput(event: Event): void {
    this.noteFilename.set((event.target as HTMLInputElement).value);
  }

  onNoteTextInput(event: Event): void {
    this.noteText.set((event.target as HTMLTextAreaElement).value);
  }

  onRoomCodeInput(event: Event): void {
    this.roomCodeInput.set((event.target as HTMLInputElement).value.replace(/\D+/g, '').slice(0, 6));
  }

  onAnswerInput(event: Event): void {
    this.answerInput.set((event.target as HTMLTextAreaElement).value);
  }

  onOfferInput(event: Event): void {
    this.offerInput.set((event.target as HTMLTextAreaElement).value);
  }

  async startLiveRoom(): Promise<void> {
    this.localError.set('');
    const files = this.resolveSendFiles();
    if (files.length === 0) {
      this.localError.set('Choose at least one file or type a note first.');
      return;
    }
    try {
      const iceServers = buildIceServers(this.useStun(), this.turnConfig());
      await this.liveRoom.createRoom(files, this.relayUrl().trim(), iceServers);
    } catch (error) {
      this.localError.set(error instanceof Error ? error.message : 'Unable to start 6-digit room.');
    }
  }

  async joinLiveRoom(): Promise<void> {
    this.localError.set('');
    try {
      const iceServers = buildIceServers(this.useStun(), this.turnConfig());
      await this.liveRoom.joinRoom(this.roomCodeInput(), this.relayUrl().trim(), iceServers);
    } catch (error) {
      this.localError.set(error instanceof Error ? error.message : 'Unable to join room.');
    }
  }

  async createOffer(): Promise<void> {
    this.localError.set('');
    const files = this.resolveSendFiles();
    if (files.length === 0) {
      this.localError.set('Choose at least one file or type a note first.');
      return;
    }
    try {
      const iceServers = buildIceServers(this.useStun(), this.turnConfig());
      await this.peer.createOffer(files, iceServers);
    } catch (error) {
      this.localError.set(error instanceof Error ? error.message : 'Unable to create WebRTC offer.');
    }
  }

  async connectWithAnswer(): Promise<void> {
    this.localError.set('');
    try {
      await this.peer.acceptAnswer(this.answerInput());
    } catch (error) {
      this.localError.set(error instanceof Error ? error.message : 'Invalid answer code.');
    }
  }

  async generateAnswer(): Promise<void> {
    this.localError.set('');
    try {
      const iceServers = buildIceServers(this.useStun(), this.turnConfig());
      await this.peer.acceptOfferAndCreateAnswer(this.offerInput(), iceServers);
    } catch (error) {
      this.localError.set(error instanceof Error ? error.message : 'Invalid offer code.');
    }
  }

  async pasteInto(target: 'offer' | 'answer'): Promise<void> {
    if (!this.canPaste) {
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        return;
      }
      if (target === 'offer') {
        this.offerInput.set(text);
      } else {
        this.answerInput.set(text);
      }
    } catch {
      this.localError.set('Clipboard access was denied; paste manually.');
    }
  }

  async copyValue(kind: 'offer' | 'link' | 'answer' | 'text' | 'room'): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    let text = '';
    if (kind === 'room') {
      text = this.liveRoom.roomCode();
    } else if (kind === 'offer') {
      text = this.peer.offerCode();
    } else if (kind === 'answer') {
      text = this.peer.answerCode();
    } else if (kind === 'text') {
      text = this.receivedTextPreview() ?? '';
    } else if (kind === 'link' && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (this.pairingMode() === 'room') {
        const relay = this.relayUrl().trim();
        const isCustomRelay = relay && !relay.includes(window.location.host);
        const relayQuery = isCustomRelay ? `&relay=${encodeURIComponent(relay)}` : '';
        url.search = `?mode=receive&room=${encodeURIComponent(this.liveRoom.roomCode())}${relayQuery}`;
      } else {
        url.search = `?mode=receive&offer=${encodeURIComponent(this.peer.offerCode())}`;
      }
      text = url.toString();
    }
    if (!text) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.copiedFlag.set(kind);
      if (this.copyTimer !== null) {
        window.clearTimeout(this.copyTimer);
      }
      this.copyTimer = window.setTimeout(() => this.copiedFlag.set(null), 1800);
    } catch {
      // Ignore clipboard write errors.
    }
  }

  /** Measure the active tab so the sliding indicator tracks the real rendered size. */
  refreshWebrtcIndicator(): void {
    if (!this.webrtcModeSwitcher || !this.webrtcModeTabs) return;
    const slot = measureActiveTabSlot(this.webrtcModeTabs, this.webrtcModeSwitcher, ['send', 'receive'].indexOf(this.role()));
    if (slot) this.webrtcModeIndicator.set(slot);
  }

  private observeWebrtcTabs(): void {
    this.webrtcTabChanges?.unsubscribe();
    this.webrtcTabChanges = this.webrtcModeTabs?.changes.subscribe(() => this.refreshWebrtcIndicator());
  }

  downloadFile(file: ReceivedWebrtcFile): void {
    const url = URL.createObjectURL(file.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeFilename(file.name);
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  resetSession(): void {
    this.liveRoom.reset();
    this.peer.reset();
    this.roomCodeInput.set('');
    this.answerInput.set('');
    this.offerInput.set('');
    this.localError.set('');
    this.receivedTextPreview.set(null);
    this.lastPreviewFile = null;
  }

  switchToOptical(): void {
    if (this.role() === 'send') {
      if (this.sendInputKind() === 'file' && this.selectedFiles()[0]) {
        this.pendingTransfer.set({ file: this.selectedFiles()[0] });
      } else if (this.sendInputKind() === 'note' && this.noteText().trim()) {
        this.pendingTransfer.set({ noteText: this.noteText(), noteFilename: this.noteFilename() });
      }
    }
    void this.router.navigate(['/optical'], { queryParams: { mode: this.role() } });
  }

  formatRoomDigits(code: string): string {
    return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
  }

  formatBytes(bytes: number): string {
    return formatBytes(bytes);
  }

  ngOnDestroy(): void {
    if (this.copyTimer !== null) {
      window.clearTimeout(this.copyTimer);
    }
    this.liveRoom.reset();
    this.peer.reset();
  }

  private addFiles(fileList: FileList | null): void {
    if (!fileList || fileList.length === 0) {
      return;
    }
    this.localError.set('');
    this.selectedFiles.update(prev => [...prev, ...Array.from(fileList)]);
  }

  private resolveSendFiles(): File[] {
    if (this.sendInputKind() === 'file') {
      return [...this.selectedFiles()];
    }
    const text = this.noteText();
    if (!text.trim()) {
      return [];
    }
    return [new File([text], normalizeNoteFilename(this.noteFilename()), { type: 'text/plain;charset=utf-8' })];
  }

  private async loadTextPreview(file: ReceivedWebrtcFile): Promise<void> {
    if (this.lastPreviewFile === file.blob) {
      return;
    }
    this.lastPreviewFile = file.blob;
    if (file.size > MAX_TEXT_PREVIEW_BYTES || !isPreviewableText(file.name, file.mimeType)) {
      this.receivedTextPreview.set(null);
      return;
    }
    try {
      this.receivedTextPreview.set(await file.blob.text());
    } catch {
      this.receivedTextPreview.set(null);
    }
  }
}
