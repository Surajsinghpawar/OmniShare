import { Component, ElementRef, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { CameraFrameProcessor } from './camera-frame-processor';
import {
  applyHardwareZoom,
  lockSingleShotFocus,
  requestContinuousAutofocus,
  triggerRefocus,
} from './camera-focus';
import { OpticalGridDensity } from './optical-frame';
import { MAX_TRANSFER_SIZE } from './optical-protocol';
import { ReceiverManager } from './receiver-manager';
import { SenderFrameRate, TransmissionManager } from './transmission-manager';

export type FullscreenPatternSize = 'small' | 'medium' | 'large';
export type FullscreenBackground = 'gray' | 'black' | 'light';

@Component({
  selector: 'app-optical-share',
  imports: [MatIconModule],
  templateUrl: './optical-share.html',
  styleUrl: './optical-share.scss',
})
export class OpticalShare implements OnDestroy {
  @ViewChild('cameraVideo') private cameraVideo?: ElementRef<HTMLVideoElement>;
  @ViewChild('cameraStage') private cameraStage?: ElementRef<HTMLElement>;
  @ViewChild('transmitCanvas') private transmitCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('senderDisplay') private senderDisplay?: ElementRef<HTMLElement>;

  readonly selectedFile = signal<File | null>(null);
  readonly isDragging = signal(false);
  readonly cameraActive = signal(false);
  readonly cameraFocusHint = signal('');
  readonly cameraZoom = signal<number>(1);
  readonly previewZoomScale = signal<number>(1);
  readonly cameraExpanded = signal(false);
  readonly focusLocked = signal(false);
  readonly gridDensity = signal<OpticalGridDensity>('turbo');
  readonly fullscreenPatternSize = signal<FullscreenPatternSize>('small');
  readonly fullscreenBackground = signal<FullscreenBackground>('gray');
  readonly errorMessage = signal('');
  readonly senderPassphrase = signal('');
  readonly receiverPassphrase = signal('');
  readonly showSenderPassphrase = signal(false);
  readonly showReceiverPassphrase = signal(false);
  readonly sender = inject(TransmissionManager);
  readonly receiver = inject(ReceiverManager);
  readonly sending = computed(() => this.sender.status() === 'sending');
  readonly senderElapsedSeconds = computed(() => Math.floor(this.sender.elapsedMilliseconds() / 1000));
  readonly receiverElapsedSeconds = computed(() => Math.floor(this.receiver.elapsedMilliseconds() / 1000));

  private cameraStream: MediaStream | null = null;
  private readonly cameraProcessor = inject(CameraFrameProcessor);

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

  async prepareTransfer(): Promise<void> {
    this.errorMessage.set('');
    const file = this.selectedFile();
    if (!file) {
      this.errorMessage.set('Choose a file before preparing the transfer.');
      return;
    }
    try {
      await this.sender.prepare(file, this.senderPassphrase(), this.gridDensity());
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : 'Unable to prepare this file.');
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
    if (this.receiverPassphrase().length < 1) {
      this.errorMessage.set('Enter the sender’s passphrase.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      this.errorMessage.set('Camera access is not available in this browser.');
      return;
    }

    try {
      this.receiver.start(this.receiverPassphrase());
      this.cameraStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          aspectRatio: { ideal: 4 / 3 },
          width: { ideal: 960 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
      });
      this.cameraActive.set(true);
      this.cameraZoom.set(1);
      this.previewZoomScale.set(1);
      this.cameraProcessor.setDigitalZoom(1);
      this.focusLocked.set(false);
      const videoTrack = this.cameraStream.getVideoTracks()[0];
      if (videoTrack) {
        try {
          const enabled = await requestContinuousAutofocus(videoTrack);
          this.cameraFocusHint.set(enabled
            ? 'Continuous autofocus enabled. Keep markers sharp; use Focus or Lock AF manually if needed.'
            : 'This camera does not expose continuous-focus controls. Move slightly closer or farther until the markers look sharp.');
        } catch {
          this.cameraFocusHint.set('Continuous autofocus could not be enabled. Move slightly closer or farther until the markers look sharp.');
        }
      }
      const video = this.cameraVideo?.nativeElement;
      if (!video) {
        throw new Error('The camera preview is not ready.');
      }
      video.srcObject = this.cameraStream;
      await video.play();
      this.cameraProcessor.start(
        video,
        frame => {
          this.receiver.acceptFrame(frame);
          if (this.receiver.status() === 'decrypting' ||
              this.receiver.status() === 'complete' || this.receiver.status() === 'error') {
            this.stopCameraPreview(false);
          }
        },
        message => this.errorMessage.set(message),
        () => this.receiver.recordScannedFrame(),
      );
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
          this.cameraProcessor.setDigitalZoom(1);
          this.previewZoomScale.set(1);
          return;
        }
      } catch {
        // Fall back to center ROI crop zoom when hardware zoom constraint fails.
      }
    }
    this.cameraProcessor.setDigitalZoom(factor);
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
        const locked = await lockSingleShotFocus(track);
        this.focusLocked.set(locked);
        this.cameraFocusHint.set(locked
          ? 'Focus locked — tap Locked or Focus to resume autofocus.'
          : 'Focus lock is not exposed on this camera; use Size: Small on the sender for easier focus.');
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
      this.sender.setFrameRate(value as SenderFrameRate);
    }
  }

  onGridDensityChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value !== 'standard' && value !== 'turbo') {
      return;
    }
    this.gridDensity.set(value);
    const status = this.sender.status();
    if ((status === 'ready' || status === 'stopped') && this.selectedFile() && this.senderPassphrase().length >= 1) {
      void this.prepareTransfer();
    }
  }

  onFullscreenSizeChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'small' || value === 'medium' || value === 'large') {
      this.fullscreenPatternSize.set(value);
    }
  }

  onFullscreenBackgroundChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'gray' || value === 'black' || value === 'light') {
      this.fullscreenBackground.set(value);
    }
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

  resetReceiver(): void {
    this.stopCameraPreview(false);
    this.receiver.reset();
    this.errorMessage.set('');
  }

  ngOnDestroy(): void {
    this.stopCameraPreview();
    this.sender.dispose();
    this.receiver.reset();
  }

  formatBytes(bytes: number): string {
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(0)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

  formatDuration(seconds: number | null): string {
    if (seconds === null || !Number.isFinite(seconds)) {
      return 'Calculating…';
    }
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return minutes ? `${minutes}m ${remainingSeconds}s` : `${remainingSeconds}s`;
  }
}

function safeFilename(filename: string): string {
  const safe = filename.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return safe && safe !== '.' && safe !== '..' ? safe : 'received-file';
}
