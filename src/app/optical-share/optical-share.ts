import { Component, ElementRef, AfterViewInit, OnDestroy, OnInit, QueryList, ViewChild, ViewChildren, computed, effect, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { CameraColorProcessor } from './camera-color-processor';
import { CameraFrameProcessor } from './camera-frame-processor';
import {
  applyHardwareZoom,
  lockSingleShotFocus,
  FocusLockResult,
  requestContinuousAutofocus,
  triggerRefocus,
} from './camera-focus';
import {
  MAX_TEXT_PREVIEW_BYTES,
  generateReadablePassphrase,
  isPreviewableText,
  normalizeNoteFilename,
  safeFilename,
} from './optical-helpers';
import { OpticalGridDensity } from './optical-frame';
import { OpticalColorDensity } from './optical-color-frame';
import { MAX_TRANSFER_SIZE } from './optical-protocol';
import { ReceiverManager } from './receiver-manager';
import { OpticalTransmissionDensity, SenderFrameRate, TransmissionManager } from './transmission-manager';
import { PendingTransferService } from '../shared/pending-transfer.service';
import type { Subscription } from 'rxjs';
import { measureActiveTabSlot } from '../shared/sliding-tab-indicator';

export type FullscreenPatternSize = 'small' | 'medium' | 'large';
export type FullscreenBackground = 'gray' | 'black' | 'light';
export type OpticalViewMode = 'send' | 'receive' | 'split';
export type SendInputKind = 'file' | 'note';
export type OpticalSignalMode = 'bw' | 'color';

interface WakeLockSentinelLike {
  readonly released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  readonly wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

@Component({
  selector: 'app-optical-share',
  imports: [MatIconModule],
  templateUrl: './optical-share.html',
  styleUrl: './optical-share.scss',
})
export class OpticalShare implements OnInit, OnDestroy {
  @ViewChild('cameraVideo') private cameraVideo?: ElementRef<HTMLVideoElement>;
  @ViewChild('cameraStage') private cameraStage?: ElementRef<HTMLElement>;
  @ViewChild('transmitCanvas') private transmitCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('senderDisplay') private senderDisplay?: ElementRef<HTMLElement>;
  @ViewChild('modeSwitcher') private modeSwitcher?: ElementRef<HTMLElement>;
  @ViewChildren('modeTab') private modeTabs?: QueryList<ElementRef<HTMLElement>>;

  readonly viewMode = signal<OpticalViewMode>('send');
  readonly modeIndicator = signal<{ left: number; width: number }>({ left: 0, width: 0 });
  readonly sendInputKind = signal<SendInputKind>('file');
  readonly selectedFile = signal<File | null>(null);
  readonly noteFilename = signal('note.txt');
  readonly noteText = signal('');
  readonly isDragging = signal(false);
  readonly showHowItWorks = signal(false);
  readonly showAdvancedOptions = signal(false);

  readonly cameraActive = signal(false);
  readonly cameraFocusHint = signal('');
  readonly cameraZoom = signal<number>(1);
  readonly previewZoomScale = signal<number>(1);
  readonly cameraExpanded = signal(false);
  readonly focusLocked = signal(false);

  readonly gridDensity = signal<OpticalTransmissionDensity>('turbo');
  readonly receiveMode = signal<OpticalSignalMode>('bw');
  readonly sendSignalMode = computed<OpticalSignalMode>(() => isColorDensity(this.gridDensity()) ? 'color' : 'bw');
  readonly frameRateOptions: ReadonlyArray<SenderFrameRate> = [12, 15, 20, 24, 30];
  readonly fullscreenPatternSize = signal<FullscreenPatternSize>('small');
  readonly fullscreenBackground = signal<FullscreenBackground>('gray');
  readonly errorMessage = signal('');

  readonly senderPassphrase = signal('');
  readonly receiverPassphrase = signal('');
  readonly showSenderPassphrase = signal(false);
  readonly showReceiverPassphrase = signal(false);
  readonly senderCodeCopied = signal(false);
  readonly receivedTextCopied = signal(false);
  readonly receivedTextPreview = signal<string | null>(null);
  readonly lastLoadedResult = signal<Blob | null>(null);

  readonly sender = inject(TransmissionManager);
  readonly receiver = inject(ReceiverManager);

  readonly sending = computed(() => this.sender.status() === 'sending');
  readonly gridDensityLabel = computed(() => {
    switch (this.gridDensity()) {
      case 'max':
        return 'Max RGB';
      case 'mega':
        return 'Mega RGB';
      case 'hyper':
        return 'Hyper RGB';
      case 'ultra':
        return 'Ultra B/W';
      case 'turbo':
        return 'Turbo B/W';
      default:
        return 'Standard B/W';
    }
  });
  readonly senderElapsedSeconds = computed(() => Math.floor(this.sender.elapsedMilliseconds() / 1000));
  readonly receiverElapsedSeconds = computed(() => Math.floor(this.receiver.elapsedMilliseconds() / 1000));
  readonly canPasteClipboard = typeof navigator !== 'undefined' && !!navigator.clipboard?.readText;

  readonly noteByteLength = computed(() => new TextEncoder().encode(this.noteText()).length);
  readonly hasSendPayload = computed(() =>
    this.sendInputKind() === 'file' ? this.selectedFile() !== null : this.noteText().trim().length > 0,
  );
  readonly canPrepareSend = computed(() =>
    this.hasSendPayload() && this.senderPassphrase().length >= 1,
  );

  readonly compressionSavingsPercent = computed(() => {
    const manifest = this.sender.manifest();
    if (!manifest || !manifest.compressed || manifest.originalSize <= 0) {
      return null;
    }
    const saved = Math.round((1 - manifest.compressedSize / manifest.originalSize) * 100);
    return saved > 0 ? saved : null;
  });

  readonly estimatedPassSeconds = computed(() => {
    const manifest = this.sender.manifest();
    if (!manifest) {
      return null;
    }
    return Math.max(1, Math.ceil(manifest.sourcePacketCount / this.sender.frameRate()));
  });

  readonly activeFileSummary = computed(() => {
    if (this.sendInputKind() === 'file') {
      const file = this.selectedFile();
      return file ? { name: file.name, size: file.size } : null;
    }
    const text = this.noteText();
    if (!text.trim()) {
      return null;
    }
    return {
      name: normalizeNoteFilename(this.noteFilename()),
      size: this.noteByteLength(),
    };
  });

  // Adaptive mode for automatic density/FPS adjustment based on receiver feedback
  readonly adaptiveMode = computed(() => this.sender.adaptiveMode());
  readonly linkQuality = computed(() => this.sender.linkQuality());

  // Distance estimation for alignment guide (sender side)
  // Uses camera focus metadata to estimate optimal distance
  readonly estimatedDistanceCm = computed(() => {
    if (!this.cameraActive()) return null;
    const track = this.cameraStream?.getVideoTracks()[0];
    if (!track) return null;
    // focusDistance is non-standard; use type assertion for compatibility
    const caps = track.getCapabilities?.() as MediaTrackCapabilities & { focusDistance?: { min?: number; max?: number; step?: number } } | undefined;
    if (!caps?.focusDistance) return null;
    // focusDistance is in meters, convert to cm
    const settings = track.getSettings?.() as MediaTrackSettings & { focusDistance?: number } | undefined;
    if (!settings?.focusDistance) return null;
    return Math.round(settings.focusDistance * 100);
  });

  readonly isDistanceOptimal = computed(() => {
    const dist = this.estimatedDistanceCm();
    return dist !== null && dist >= 25 && dist <= 35;
  });

  readonly isDistanceMarginal = computed(() => {
    const dist = this.estimatedDistanceCm();
    return dist !== null && ((dist >= 20 && dist < 25) || (dist > 35 && dist <= 45));
  });

  readonly isDistancePoor = computed(() => {
    const dist = this.estimatedDistanceCm();
    return dist !== null && (dist < 20 || dist > 45);
  });

  readonly distanceFillPercent = computed(() => {
    const dist = this.estimatedDistanceCm();
    if (dist === null) return 50; // Unknown - show middle
    // Map 15-50cm to 0-100%, clamp
    return Math.max(0, Math.min(100, ((dist - 15) / 35) * 100));
  });

  private cameraStream: MediaStream | null = null;
  private readonly cameraProcessor = inject(CameraFrameProcessor);
  private readonly colorProcessor = inject(CameraColorProcessor);
  private readonly pendingTransfer = inject(PendingTransferService);
  private copyFeedbackTimer: number | null = null;
  private previewCopyTimer: number | null = null;
  private customPatternSizeSelected = false;
  private lastBwDensity: OpticalGridDensity = 'turbo';
  private lastColorDensity: OpticalColorDensity = 'hyper';
  private wakeLock: WakeLockSentinelLike | null = null;
  private wakeLockAcquisition: Promise<void> | null = null;
  private keepScreenOnRequested = false;
  private visibilityListenerAttached = false;
  private resizeObserver: ResizeObserver | null = null;
  private modeTabChanges: Subscription | null | undefined = null;
  private readonly handleVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && this.keepScreenOnRequested) {
      void this.acquireWakeLock();
    }
  };

  constructor() {
    effect(() => {
      if (this.receiver.status() === 'complete' && this.receiver.result()) {
        void this.loadTextPreviewIfApplicable();
      }
    });
    effect(() => {
      const receiverStatus = this.receiver.status();
      const shouldKeepScreenOn =
        this.cameraActive() ||
        receiverStatus === 'receiving' ||
        receiverStatus === 'decrypting' ||
        this.sending();
      this.setKeepScreenOn(shouldKeepScreenOn);
    });
  }

  ngAfterViewInit(): void {
    this.refreshModeIndicator();
    this.observeModeTabs();
    this.resizeObserver = new ResizeObserver(() => this.refreshModeIndicator());
    if (this.modeSwitcher) {
      this.resizeObserver.observe(this.modeSwitcher.nativeElement);
    }
  }

  ngOnInit(): void {
    const handoff = this.pendingTransfer.consume();
    if (handoff) {
      this.viewMode.set('send');
      if (handoff.file) {
        this.sendInputKind.set('file');
        this.setFile(handoff.file);
      } else if (handoff.noteText) {
        this.sendInputKind.set('note');
        this.noteFilename.set(handoff.noteFilename || 'note.txt');
        this.noteText.set(handoff.noteText);
      }
      if (!this.senderPassphrase()) {
        this.generatePassphrase();
      }
      return;
    }
    if (typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const paramMode = params.get('mode');
    if (paramMode === 'send' || paramMode === 'receive' || paramMode === 'split') {
      this.viewMode.set(paramMode);
      return;
    }
    const saved = window.localStorage.getItem('omnishare-optical-mode');
    if (saved === 'send' || saved === 'receive' || saved === 'split') {
      this.viewMode.set(saved);
    }
  }

  setViewMode(mode: OpticalViewMode): void {
    this.viewMode.set(mode);
    this.errorMessage.set('');
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('omnishare-optical-mode', mode);
    }
    // Measure next frame so the new active tab is laid out before reading its rect.
    requestAnimationFrame(() => this.refreshModeIndicator());
  }

  /** Measure the active tab so the sliding indicator tracks the real rendered size. */
  refreshModeIndicator(): void {
    if (!this.modeSwitcher || !this.modeTabs) return;
    const slot = measureActiveTabSlot(this.modeTabs, this.modeSwitcher, ['send', 'receive', 'split'].indexOf(this.viewMode()));
    if (slot) this.modeIndicator.set(slot);
  }

  private observeModeTabs(): void {
    this.modeTabChanges?.unsubscribe();
    this.modeTabChanges = this.modeTabs?.changes.subscribe(() => this.refreshModeIndicator());
  }

  setSendInputKind(kind: SendInputKind): void {
    if (this.sendInputKind() === kind) {
      return;
    }
    this.sendInputKind.set(kind);
    this.errorMessage.set('');
    this.sender.clearPrepared();
    this.exitFullscreenIfActive();
  }

  toggleHowItWorks(): void {
    this.showHowItWorks.update(v => !v);
  }

  toggleAdvancedOptions(): void {
    this.showAdvancedOptions.update(v => !v);
  }

  onFileSelected(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    this.setFile(input.files?.[0] ?? null);
    input.value = '';
  }

  onFileDropped(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
    this.setFile(event.dataTransfer?.files[0] ?? null);
  }

  setDragging(isDragging: boolean): void {
    this.isDragging.set(isDragging);
  }

  clearFile(): void {
    this.selectedFile.set(null);
    this.errorMessage.set('');
    this.sender.clearPrepared();
    this.exitFullscreenIfActive();
  }

  onNoteFilenameInput(event: Event): void {
    this.noteFilename.set((event.target as HTMLInputElement).value);
    if (this.sender.status() !== 'idle') {
      this.sender.clearPrepared();
    }
  }

  onNoteTextInput(event: Event): void {
    this.noteText.set((event.target as HTMLTextAreaElement).value);
    if (this.sender.status() !== 'idle') {
      this.sender.clearPrepared();
    }
  }

  clearNote(): void {
    this.noteText.set('');
    this.errorMessage.set('');
    this.sender.clearPrepared();
    this.exitFullscreenIfActive();
  }

  generatePassphrase(): void {
    this.senderPassphrase.set(generateReadablePassphrase());
    this.showSenderPassphrase.set(true);
    this.senderCodeCopied.set(false);
    if (this.sender.status() !== 'idle') {
      this.sender.clearPrepared();
    }
  }

  async copySenderPassphrase(): Promise<void> {
    const code = this.senderPassphrase();
    if (!code || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      this.senderCodeCopied.set(true);
      if (this.copyFeedbackTimer !== null) {
        window.clearTimeout(this.copyFeedbackTimer);
      }
      this.copyFeedbackTimer = window.setTimeout(() => this.senderCodeCopied.set(false), 1800);
    } catch {
      // Clipboard write may be blocked in non-HTTPS contexts.
    }
  }

  async pasteReceiverPassphrase(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        this.receiverPassphrase.set(text.trim());
      }
    } catch {
      this.errorMessage.set('Clipboard read was blocked by the browser. Type the passphrase manually.');
    }
  }

  clearReceiverPassphrase(): void {
    this.receiverPassphrase.set('');
  }

  async prepareTransfer(): Promise<void> {
    this.errorMessage.set('');
    const file = this.resolveSendFile();
    if (!file) {
      this.errorMessage.set(
        this.sendInputKind() === 'file'
          ? 'Choose a file before preparing the transfer.'
          : 'Enter some text before preparing the transfer.',
      );
      return;
    }
    try {
      await this.sender.prepare(file, this.senderPassphrase(), this.gridDensity());
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : 'Unable to prepare this transfer.');
    }
  }

  async startTransmission(): Promise<void> {
    const canvas = this.transmitCanvas?.nativeElement;
    if (!canvas) {
      this.errorMessage.set('The optical display is not ready.');
      return;
    }
    try {
      const display = this.senderDisplay?.nativeElement;
      if (display && document.fullscreenEnabled && !document.fullscreenElement) {
        await display.requestFullscreen();
      }
    } catch {
      this.errorMessage.set('Fullscreen is unavailable; displaying the transfer in this page instead.');
    }
    try {
      this.sender.start(canvas);
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : 'Unable to start the optical display.');
    }
  }

  stopTransmission(): void {
    this.sender.stop();
    this.exitFullscreenIfActive(true);
  }

  async startReceiver(): Promise<void> {
    this.errorMessage.set('');
    this.receivedTextPreview.set(null);
    this.lastLoadedResult.set(null);
    if (this.receiverPassphrase().length < 1) {
      this.errorMessage.set('Enter the sender’s passphrase.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      this.errorMessage.set('Camera access is not available in this browser.');
      return;
    }

    try {
      this.setKeepScreenOn(true);
      this.receiver.start(this.receiverPassphrase());
      this.cameraStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          aspectRatio: { ideal: 4 / 3 },
          width: { ideal: 1280 },
          height: { ideal: 960 },
          frameRate: { ideal: 30 },
        },
      });
      this.cameraActive.set(true);
      this.cameraZoom.set(1);
      this.previewZoomScale.set(1);
      this.activeCameraProcessor().setDigitalZoom(1);
      this.focusLocked.set(false);
      const videoTrack = this.cameraStream.getVideoTracks()[0];
      if (videoTrack) {
        try {
          const enabled = await requestContinuousAutofocus(videoTrack);
          this.cameraFocusHint.set(enabled
            ? ''
            : 'Adjust distance slightly until corner markers look crisp.');
        } catch {
          this.cameraFocusHint.set('Adjust distance slightly until corner markers look crisp.');
        }
      }
      const video = this.cameraVideo?.nativeElement;
      if (!video) {
        throw new Error('The camera preview is not ready.');
      }
      video.srcObject = this.cameraStream;
      await video.play();
      this.startActiveProcessor(video);
      // Auto-set zoom for current receive mode (2x for Color RGB, 1.5x for B/W)
      await this.setZoomForReceiveMode();
    } catch (error) {
      this.stopCameraPreview();
      this.receiver.stop();
      this.errorMessage.set(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow camera access in your browser settings to scan a transfer.'
        : error instanceof Error ? error.message : 'Unable to open the camera.');
    }
  }

  stopCameraPreview(stopReceiver = true): void {
    this.cameraProcessor.stop();
    this.colorProcessor.stop();
    this.cameraStream?.getTracks().forEach(track => track.stop());
    this.cameraStream = null;
    this.cameraActive.set(false);
    this.cameraExpanded.set(false);
    this.cameraZoom.set(1);
    this.previewZoomScale.set(1);
    this.focusLocked.set(false);
    this.cameraFocusHint.set('');
    this.exitFullscreenIfActive();
    if (this.cameraVideo) {
      this.cameraVideo.nativeElement.srcObject = null;
    }
    if (stopReceiver) {
      this.receiver.stop();
    }
  }

  async setCameraZoom(factor: number): Promise<void> {
    this.cameraZoom.set(factor);
    const track = this.cameraStream?.getVideoTracks()[0];
    if (track) {
      try {
        const hardwareApplied = await applyHardwareZoom(track, factor);
        if (hardwareApplied) {
          this.activeCameraProcessor().setDigitalZoom(1);
          this.previewZoomScale.set(1);
          return;
        }
      } catch {
        // Fall back to center ROI crop zoom when hardware zoom constraint fails.
      }
    }
    this.activeCameraProcessor().setDigitalZoom(factor);
    this.previewZoomScale.set(factor);
  }

  async refocusCamera(): Promise<void> {
    const track = this.cameraStream?.getVideoTracks()[0];
    if (!track) {
      return;
    }
    try {
      this.focusLocked.set(false);
      const ok = await triggerRefocus(track);
      this.cameraFocusHint.set(ok
        ? 'Refocus requested — hold steady ~25–35 cm back and use 1.5×/2× zoom if needed.'
        : 'Camera focus is fixed-focus; hold ~25–35 cm back or use 1.5×/2× zoom.');
    } catch {
      this.cameraFocusHint.set('Could not trigger refocus; adjust distance slightly until corners are crisp.');
    }
  }

  async toggleFocusLock(): Promise<void> {
    const track = this.cameraStream?.getVideoTracks()[0];
    if (!track) {
      return;
    }
    try {
      if (this.focusLocked()) {
        this.focusLocked.set(false);
        await requestContinuousAutofocus(track);
        this.cameraFocusHint.set('Continuous autofocus resumed.');
      } else {
        const result = await lockSingleShotFocus(track);
        this.focusLocked.set(result.success);
        this.cameraFocusHint.set(result.success
          ? `Focus locked (${result.strategy}) — tap Locked or Focus to resume autofocus.`
          : 'Focus lock not available; use Size: Small on sender, hold 25–35cm back.');
      }
    } catch {
      this.cameraFocusHint.set('Could not change focus lock on this camera.');
    }
  }

  async toggleCameraExpanded(): Promise<void> {
    const stage = this.cameraStage?.nativeElement;
    if (stage && document.fullscreenEnabled) {
      try {
        if (document.fullscreenElement === stage) {
          await document.exitFullscreen();
          this.cameraExpanded.set(false);
          return;
        }
        await stage.requestFullscreen();
        this.cameraExpanded.set(true);
        return;
      } catch {
        // Fall back to inline tall 4:3 view if browser blocks fullscreen.
      }
    }
    this.cameraExpanded.update(v => !v);
  }

  onSenderPassphraseInput(event: Event): void {
    this.senderPassphrase.set((event.target as HTMLInputElement).value);
    if (this.sender.status() !== 'idle') {
      this.sender.clearPrepared();
    }
  }

  onReceiverPassphraseInput(event: Event): void {
    this.receiverPassphrase.set((event.target as HTMLInputElement).value);
  }

  toggleSenderPassphraseVisibility(): void {
    this.showSenderPassphrase.update(v => !v);
  }

  toggleReceiverPassphraseVisibility(): void {
    this.showReceiverPassphrase.update(v => !v);
  }

  onFrameRateChange(event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    if (value === 12 || value === 15 || value === 20 || value === 24 || value === 30) {
      this.setFrameRateValue(value as SenderFrameRate);
    }
  }

  setFrameRateValue(fps: SenderFrameRate): void {
    this.sender.setFrameRate(fps);
  }

  toggleAdaptiveMode(event: Event): void {
    const enabled = (event.target as HTMLInputElement).checked;
    if (enabled) {
      this.sender.enableAdaptiveMode();
    } else {
      this.sender.disableAdaptiveMode();
    }
  }

  onSendSignalModeChange(mode: OpticalSignalMode): void {
    if (this.sendSignalMode() === mode || this.sending()) {
      return;
    }
    const current = this.gridDensity();
    if (mode === 'color') {
      if (!isColorDensity(current)) {
        this.lastBwDensity = current;
      }
      this.onGridDensityChange(this.lastColorDensity);
    } else {
      if (isColorDensity(current)) {
        this.lastColorDensity = current;
      }
      this.onGridDensityChange(this.lastBwDensity);
    }
  }

  /** Auto-set camera zoom based on receive mode: 2x for Color RGB, 1.5x for B/W */
  private async setZoomForReceiveMode(): Promise<void> {
    if (!this.cameraActive()) return;
    const targetZoom = this.receiveMode() === 'color' ? 2 : 1.5;
    if (this.cameraZoom() !== targetZoom) {
      await this.setCameraZoom(targetZoom);
    }
  }

  onReceiveModeChange(mode: OpticalSignalMode): void {
    if (this.receiveMode() === mode) {
      return;
    }
    const video = this.cameraVideo?.nativeElement;
    const status = this.receiver.status();
    const canSwap = this.cameraActive() && video && (status === 'scanning' || status === 'receiving');
    this.cameraProcessor.stop();
    this.colorProcessor.stop();
    this.receiveMode.set(mode);
    if (canSwap && video) {
      this.activeCameraProcessor().setDigitalZoom(this.previewZoomScale());
      this.startActiveProcessor(video);
    }
    // Auto-adjust zoom for the new mode
    void this.setZoomForReceiveMode();
  }

  onGridDensityChange(density: OpticalTransmissionDensity): void {
    if (this.gridDensity() === density || this.sending()) {
      return;
    }
    if (isColorDensity(density)) {
      this.lastColorDensity = density;
    } else {
      this.lastBwDensity = density;
    }
    this.gridDensity.set(density);
    if (!this.customPatternSizeSelected) {
      this.fullscreenPatternSize.set(
        density === 'ultra' || density === 'hyper' || density === 'mega' || density === 'max' ? 'medium' : 'small',
      );
    }
    const status = this.sender.status();
    if ((status === 'ready' || status === 'stopped') && this.canPrepareSend()) {
      void this.prepareTransfer();
    }
  }

  private activeCameraProcessor(): CameraFrameProcessor | CameraColorProcessor {
    return this.receiveMode() === 'color' ? this.colorProcessor : this.cameraProcessor;
  }

  private startActiveProcessor(video: HTMLVideoElement): void {
    this.cameraProcessor.stop();
    this.colorProcessor.stop();
    const onFrame = (frame: { frameId: number; payload: Uint8Array }): void => {
      this.receiver.acceptFrame(frame);
      const status = this.receiver.status();
      if (status === 'decrypting' || status === 'complete' || status === 'error') {
        this.stopCameraPreview(false);
      }
      if (status === 'complete') {
        void this.loadTextPreviewIfApplicable();
      }
    };
    const onError = (message: string): void => this.errorMessage.set(message);
    const onProcessed = (): void => this.receiver.recordScannedFrame();
    if (this.receiveMode() === 'color') {
      this.colorProcessor.start(video, onFrame, onError, onProcessed, () => this.onReceiveModeChange('bw'));
    } else {
      this.cameraProcessor.start(video, onFrame, onError, onProcessed, () => this.onReceiveModeChange('color'));
    }
  }

  onFullscreenSizeChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'small' || value === 'medium' || value === 'large') {
      this.customPatternSizeSelected = true;
      this.fullscreenPatternSize.set(value);
    }
  }

  onFullscreenBackgroundChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'gray' || value === 'black' || value === 'light') {
      this.fullscreenBackground.set(value);
    }
  }

  /** Cycle through fullscreen background options */
  cycleFullscreenBackground(): void {
    const order: FullscreenBackground[] = ['gray', 'black', 'light'];
    const current = this.fullscreenBackground();
    const idx = order.indexOf(current);
    this.fullscreenBackground.set(order[(idx + 1) % order.length]);
  }

  /** Cycle through pattern size options */
  cyclePatternSize(): void {
    const order: FullscreenPatternSize[] = ['small', 'medium', 'large'];
    const current = this.fullscreenPatternSize();
    const idx = order.indexOf(current);
    this.fullscreenPatternSize.set(order[(idx + 1) % order.length]);
  }

  /** Cycle through frame rate options */
  cycleFrameRate(): void {
    const order: SenderFrameRate[] = [12, 15, 20, 24, 30];
    const current = this.sender.frameRate();
    const idx = order.indexOf(current);
    this.sender.setFrameRate(order[(idx + 1) % order.length]);
  }

  downloadReceivedFile(): void {
    const file = this.receiver.result();
    const manifest = this.receiver.manifest();
    if (!file || !manifest) {
      return;
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeFilename(manifest.filename);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async copyReceivedText(): Promise<void> {
    const text = this.receivedTextPreview();
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.receivedTextCopied.set(true);
      if (this.previewCopyTimer !== null) {
        window.clearTimeout(this.previewCopyTimer);
      }
      this.previewCopyTimer = window.setTimeout(() => this.receivedTextCopied.set(false), 1800);
    } catch {
      // Ignore clipboard permission errors.
    }
  }

  resetReceiver(): void {
    this.stopCameraPreview(false);
    this.receiver.reset();
    this.receivedTextPreview.set(null);
    this.lastLoadedResult.set(null);
    this.errorMessage.set('');
  }

  ngOnDestroy(): void {
    this.modeTabChanges?.unsubscribe();
    this.resizeObserver?.disconnect();
    if (this.copyFeedbackTimer !== null) {
      window.clearTimeout(this.copyFeedbackTimer);
    }
    if (this.previewCopyTimer !== null) {
      window.clearTimeout(this.previewCopyTimer);
    }
    if (this.visibilityListenerAttached && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.visibilityListenerAttached = false;
    }
    this.setKeepScreenOn(false);
    this.stopCameraPreview();
    this.sender.dispose();
    this.receiver.reset();
  }

  private setKeepScreenOn(active: boolean): void {
    this.keepScreenOnRequested = active;
    if (typeof document !== 'undefined') {
      if (active && !this.visibilityListenerAttached) {
        document.addEventListener('visibilitychange', this.handleVisibilityChange);
        this.visibilityListenerAttached = true;
      } else if (!active && this.visibilityListenerAttached) {
        document.removeEventListener('visibilitychange', this.handleVisibilityChange);
        this.visibilityListenerAttached = false;
      }
    }
    if (active) {
      void this.acquireWakeLock();
    } else {
      void this.releaseWakeLock();
    }
  }

  private async acquireWakeLock(): Promise<void> {
    if (!this.keepScreenOnRequested || (this.wakeLock && !this.wakeLock.released)) {
      return;
    }
    if (this.wakeLockAcquisition) {
      await this.wakeLockAcquisition;
      return;
    }
    const wakeLockApi = typeof navigator !== 'undefined'
      ? (navigator as unknown as NavigatorWithWakeLock).wakeLock
      : undefined;
    if (!wakeLockApi?.request) {
      return;
    }
    this.wakeLockAcquisition = wakeLockApi.request('screen').then(sentinel => {
      if (!this.keepScreenOnRequested) {
        void sentinel.release().catch(() => undefined);
        return;
      }
      this.wakeLock = sentinel;
      sentinel.addEventListener?.('release', () => {
        if (this.wakeLock === sentinel) {
          this.wakeLock = null;
        }
      });
    }, () => undefined).finally(() => {
      this.wakeLockAcquisition = null;
    });
    await this.wakeLockAcquisition;
  }

  private async releaseWakeLock(): Promise<void> {
    const current = this.wakeLock;
    this.wakeLock = null;
    if (current) {
      await current.release().catch(() => undefined);
    }
  }

  formatBytes(bytes: number): string {
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  formatDuration(seconds: number | null): string {
    if (seconds === null || !Number.isFinite(seconds)) {
      return 'Calculating…';
    }
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return minutes ? `${minutes}m ${remainingSeconds}s` : `${remainingSeconds}s`;
  }

  private resolveSendFile(): File | null {
    if (this.sendInputKind() === 'file') {
      return this.selectedFile();
    }
    const text = this.noteText();
    if (!text.trim()) {
      return null;
    }
    const filename = normalizeNoteFilename(this.noteFilename());
    const file = new File([text], filename, { type: 'text/plain;charset=utf-8' });
    if (file.size > MAX_TRANSFER_SIZE) {
      this.errorMessage.set('This note is larger than the 100 MB limit.');
      return null;
    }
    return file;
  }

  private async loadTextPreviewIfApplicable(): Promise<void> {
    const file = this.receiver.result();
    const manifest = this.receiver.manifest();
    if (!file || !manifest || this.lastLoadedResult() === file) {
      return;
    }
    this.lastLoadedResult.set(file);
    if (file.size > MAX_TEXT_PREVIEW_BYTES || !isPreviewableText(manifest.filename, manifest.mimeType)) {
      this.receivedTextPreview.set(null);
      return;
    }
    try {
      const text = await file.text();
      this.receivedTextPreview.set(text);
    } catch {
      this.receivedTextPreview.set(null);
    }
  }

  private setFile(file: File | null): void {
    this.errorMessage.set('');
    if (!file) {
      return;
    }
    if (file.size > MAX_TRANSFER_SIZE) {
      this.selectedFile.set(null);
      this.errorMessage.set('This file is larger than the 100 MB limit.');
      return;
    }
    this.selectedFile.set(file);
    this.sender.clearPrepared();
    this.exitFullscreenIfActive();
  }

  private exitFullscreenIfActive(reportError = false): void {
    if (typeof document !== 'undefined' && document.fullscreenElement && document.exitFullscreen) {
      void document.exitFullscreen().catch(() => {
        if (reportError) {
          this.errorMessage.set('Unable to exit fullscreen mode.');
        }
      });
    }
  }
}

export function isColorDensity(density: OpticalTransmissionDensity): density is OpticalColorDensity {
  return density === 'hyper' || density === 'mega' || density === 'max';
}
