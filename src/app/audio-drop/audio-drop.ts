import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, QueryList, ViewChild, ViewChildren, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { generateReadablePassphrase } from '../optical-share/optical-helpers';
import type { Subscription } from 'rxjs';
import { measureActiveTabSlot } from '../shared/sliding-tab-indicator';
import {
  ACOUSTIC_PROFILES,
  AcousticDemodulator,
  AcousticProfileId,
  MAX_ACOUSTIC_TEXT_BYTES,
  estimateAcousticDurationSeconds,
  synthesizeAcousticSignal,
} from './acoustic-modem';

@Component({
  selector: 'app-audio-drop',
  imports: [MatIconModule],
  templateUrl: './audio-drop.html',
  styleUrl: './audio-drop.scss',
})
export class AudioDrop implements OnDestroy, AfterViewInit {
  @ViewChild('spectrumCanvas') private spectrumCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('audioModeSwitcher') private audioModeSwitcher?: ElementRef<HTMLElement>;
  @ViewChildren('audioModeTab') private audioModeTabs?: QueryList<ElementRef<HTMLElement>>;

  readonly role = signal<'send' | 'receive'>('send');
  readonly audioModeIndicator = signal<{ left: number; width: number }>({ left: 0, width: 0 });
  readonly profileId = signal<AcousticProfileId>('audible');
  readonly messageText = signal('');
  readonly sending = signal(false);
  readonly sendProgress = signal(0);
  readonly listening = signal(false);
  readonly lockDetected = signal(false);
  readonly bytesDecoded = signal(0);
  readonly receivedText = signal<string | null>(null);
  readonly copied = signal(false);
  readonly errorMessage = signal('');
  readonly listenHint = signal('');

  private readonly ngZone = inject(NgZone);

  readonly profiles = Object.values(ACOUSTIC_PROFILES);
  readonly maxBytes = MAX_ACOUSTIC_TEXT_BYTES;
  readonly byteCount = computed(() => new TextEncoder().encode(this.messageText()).length);
  readonly estimatedSeconds = computed(() => estimateAcousticDurationSeconds(this.byteCount()));
  readonly canSend = computed(() => this.byteCount() > 0 && this.byteCount() <= this.maxBytes && !this.sending());

  private audioCtx: AudioContext | null = null;
  private sourceNode: AudioBufferSourceNode | null = null;
  private micStream: MediaStream | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private sendTimerId: number | null = null;
  private copyTimerId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private audioTabChanges: Subscription | null | undefined = null;

  setRole(role: 'send' | 'receive'): void {
    if (this.role() === role) {
      return;
    }
    this.stopSending();
    this.stopListening();
    this.role.set(role);
    this.errorMessage.set('');
    requestAnimationFrame(() => this.refreshAudioIndicator());
  }

  /** Measure the active tab so the sliding indicator tracks the real rendered size. */
  refreshAudioIndicator(): void {
    if (!this.audioModeSwitcher || !this.audioModeTabs) return;
    const slot = measureActiveTabSlot(this.audioModeTabs, this.audioModeSwitcher, ['send', 'receive'].indexOf(this.role()));
    if (slot) this.audioModeIndicator.set(slot);
  }

  private observeAudioTabs(): void {
    this.audioTabChanges?.unsubscribe();
    this.audioTabChanges = this.audioModeTabs?.changes.subscribe(() => this.refreshAudioIndicator());
  }

  setProfile(id: AcousticProfileId): void {
    if (this.sending() || this.listening()) {
      return;
    }
    this.profileId.set(id);
  }

  onMessageInput(event: Event): void {
    this.messageText.set((event.target as HTMLTextAreaElement).value);
    this.errorMessage.set('');
  }

  fillSampleCode(): void {
    this.messageText.set(generateReadablePassphrase());
    this.errorMessage.set('');
  }

  async playAcoustic(): Promise<void> {
    this.errorMessage.set('');
    if (!this.canSend()) {
      return;
    }
    if (typeof AudioContext === 'undefined') {
      this.errorMessage.set('Web Audio API is not supported in this browser.');
      return;
    }

    try {
      this.stopSending();
      const ctx = new AudioContext();
      this.audioCtx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const pcm = synthesizeAcousticSignal(this.messageText(), ctx.sampleRate, this.profileId());
      const buffer = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
      buffer.copyToChannel(new Float32Array(pcm), 0);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      this.sourceNode = src;

      const durationMs = (pcm.length / ctx.sampleRate) * 1000;
      const startedAt = performance.now();
      this.sending.set(true);
      this.sendProgress.set(0);

      this.sendTimerId = window.setInterval(() => {
        const pct = Math.min(100, ((performance.now() - startedAt) / durationMs) * 100);
        this.sendProgress.set(pct);
      }, 60);

      src.onended = () => {
        this.stopSending();
      };
      src.start();
    } catch (error) {
      this.stopSending();
      this.errorMessage.set(error instanceof Error ? error.message : 'Unable to play acoustic signal.');
    }
  }

  stopSending(): void {
    if (this.sendTimerId !== null) {
      window.clearInterval(this.sendTimerId);
      this.sendTimerId = null;
    }
    try {
      this.sourceNode?.stop();
    } catch {
      // Ignore already stopped.
    }
    this.sourceNode = null;
    if (this.audioCtx && !this.listening()) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    this.sending.set(false);
    this.sendProgress.set(0);
  }

  async startListening(): Promise<void> {
    this.errorMessage.set('');
    this.receivedText.set(null);
    this.lockDetected.set(false);
    this.bytesDecoded.set(0);

    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
      this.errorMessage.set('Microphone capture or Web Audio is unavailable in this browser.');
      return;
    }

    try {
      this.stopListening();
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: true,
        },
        video: false,
      });

      const ctx = new AudioContext();
      this.audioCtx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const source = ctx.createMediaStreamSource(this.micStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      this.analyser = analyser;

      const processor = ctx.createScriptProcessor(2048, 1, 1);
      this.processorNode = processor;

      this.listenHint.set('');
      const demod = new AcousticDemodulator(ctx.sampleRate, this.profileId(), {
        onLock: () => this.ngZone.run(() => {
          this.lockDetected.set(true);
          this.listenHint.set('');
        }),
        onProgress: bytes => this.ngZone.run(() => this.bytesDecoded.set(bytes)),
        onDecoded: text => this.ngZone.run(() => {
          this.receivedText.set(text);
          this.stopListening();
        }),
        onReset: reason => this.ngZone.run(() => {
          this.lockDetected.set(false);
          this.bytesDecoded.set(0);
          if (reason) {
            this.listenHint.set(reason);
          }
        }),
      });

      processor.onaudioprocess = event => {
        const input = event.inputBuffer.getChannelData(0);
        demod.processSamples(input);
      };

      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      source.connect(analyser);
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      this.listening.set(true);
      this.drawSpectrum();
    } catch (error) {
      this.stopListening();
      this.errorMessage.set(
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow microphone access to receive acoustic drops.'
          : error instanceof Error
            ? error.message
            : 'Unable to open microphone.',
      );
    }
  }

  stopListening(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.processorNode?.disconnect();
    this.processorNode = null;
    this.analyser?.disconnect();
    this.analyser = null;
    this.micStream?.getTracks().forEach(t => t.stop());
    this.micStream = null;
    if (this.audioCtx && !this.sending()) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    this.listening.set(false);
  }

  async copyReceived(): Promise<void> {
    const text = this.receivedText();
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      if (this.copyTimerId !== null) {
        window.clearTimeout(this.copyTimerId);
      }
      this.copyTimerId = window.setTimeout(() => this.copied.set(false), 1800);
    } catch {
      // Ignore clipboard write errors.
    }
  }

  downloadReceived(): void {
    const text = this.receivedText();
    if (!text) {
      return;
    }
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'acoustic-drop.txt';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  ngAfterViewInit(): void {
    this.refreshAudioIndicator();
    this.observeAudioTabs();
    this.resizeObserver = new ResizeObserver(() => this.refreshAudioIndicator());
    if (this.audioModeSwitcher) {
      this.resizeObserver.observe(this.audioModeSwitcher.nativeElement);
    }
  }

  ngOnDestroy(): void {
    this.audioTabChanges?.unsubscribe();
    this.resizeObserver?.disconnect();
    if (this.copyTimerId !== null) {
      window.clearTimeout(this.copyTimerId);
    }
    this.stopSending();
    this.stopListening();
  }

  private drawSpectrum(): void {
    if (!this.listening() || !this.analyser) {
      return;
    }
    const canvas = this.spectrumCanvas?.nativeElement;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const bins = new Uint8Array(this.analyser.frequencyBinCount);
        this.analyser.getByteFrequencyData(bins);
        ctx.fillStyle = '#0f121a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const bars = 48;
        const step = Math.max(1, Math.floor(bins.length / bars));
        const barW = canvas.width / bars;
        ctx.fillStyle = this.lockDetected() ? '#34d399' : '#818cf8';
        for (let i = 0; i < bars; i++) {
          const val = bins[i * step] / 255;
          const h = Math.max(3, val * canvas.height * 0.9);
          ctx.fillRect(i * barW + 1, canvas.height - h, Math.max(2, barW - 2), h);
        }
      }
    }
    this.rafId = requestAnimationFrame(() => this.drawSpectrum());
  }
}
