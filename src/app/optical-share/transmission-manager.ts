import { Injectable, computed, signal } from '@angular/core';
import { FountainEncoder } from './fountain-code';
import {
  HYPER_SYMBOL_SIZE,
  MAX_COLOR_SYMBOL_SIZE,
  MEGA_SYMBOL_SIZE,
  OpticalColorDensity,
  renderColorFrame,
} from './optical-color-frame';
import {
  OpticalGridDensity,
  TURBO_SYMBOL_SIZE,
  ULTRA_SYMBOL_SIZE,
  renderOpticalFrame,
} from './optical-frame';
import {
  PACKET_TYPE_HEADER,
  PACKET_TYPE_SYMBOL,
  SYMBOL_SIZE,
  TransferManifest,
  encodePacket,
  splitManifest,
} from './optical-protocol';
import { isColorDensity } from './optical-share';
import { equalBytes } from './receiver-manager';
import { TransferWorkerService } from './transfer-worker.service';

export type OpticalTransmissionDensity = OpticalGridDensity | OpticalColorDensity;

export type SenderStatus = 'idle' | 'preparing' | 'ready' | 'sending' | 'stopped' | 'error';

export type SenderFrameRate = 12 | 15 | 20 | 24 | 30;

const DEFAULT_SENDER_FPS: SenderFrameRate = 24;

// Progressive header burst: aggressive early, then taper
// Phase 1 (first ~2s): header every 2 frames
// Phase 2 (next ~4s): header every 8 frames
// Phase 3 (steady): header every 20 frames
const PHASE1_DURATION_SECONDS = 2;
const PHASE2_DURATION_SECONDS = 4;
const PHASE1_HEADER_INTERVAL = 2;
const PHASE2_HEADER_INTERVAL = 8;
const STEADY_HEADER_INTERVAL_FRAMES = 20;

@Injectable({ providedIn: 'root' })
export class TransmissionManager {
  readonly status = signal<SenderStatus>('idle');
  readonly frameRate = signal<SenderFrameRate>(DEFAULT_SENDER_FPS);
  readonly gridDensity = signal<OpticalTransmissionDensity>('standard');
  readonly manifest = signal<TransferManifest | null>(null);
  readonly phase = signal('');
  readonly framesSent = signal(0);
  readonly sourcePacketsSent = signal(0);
  readonly elapsedMilliseconds = signal(0);
  readonly errorMessage = signal('');
  readonly actualFps = computed(() => {
    const seconds = this.elapsedMilliseconds() / 1000;
    const frames = this.framesSent();
    return seconds >= 0.5 && frames > 1 ? Math.round((frames / seconds) * 10) / 10 : null;
  });
  readonly progress = computed(() => {
    const manifest = this.manifest();
    return manifest ? Math.min(1, this.sourcePacketsSent() / manifest.sourcePacketCount) : 0;
  });
  readonly estimatedSecondsRemaining = computed(() => {
    const elapsed = this.elapsedMilliseconds() / 1000;
    const fraction = this.progress();
    if (elapsed < 1 || fraction <= 0 || fraction >= 1) {
      return null;
    }
    return Math.max(0, Math.ceil(elapsed * (1 - fraction) / fraction));
  });

  // Link quality feedback from receiver (for adaptive density/FPS)
  readonly linkQuality = signal<{
    packetLoss: number;
    lockRate: number;
    scanFps: number;
    snrEstimate: number;
    throughputKbps: number | null;
    missingPackets: number;
    timestamp: number;
  } | null>(null);
  readonly adaptiveMode = signal(false);

  private encrypted: Uint8Array | null = null;
  private headerPackets: Uint8Array[] = [];
  private fountain: FountainEncoder | null = null;
  private animationFrameId: number | null = null;
  private nextFrameTime = 0;
  private frameSequence = 0;
  private dataSequence = 0;
  private headerPacketIndex = 0;
  private repairStride = 1;
  private startupPhase = 0; // 0 = phase1, 1 = phase2, 2 = steady
  private phaseStartFrame = 0;
  private startedAt = 0;
  private preparationGeneration = 0;

  // Feedback listener
  private feedbackChannel: BroadcastChannel | null = null;

  constructor(private readonly transferWorker: TransferWorkerService) {}

  /** Enable adaptive mode and start listening for receiver feedback */
  enableAdaptiveMode(): void {
    this.adaptiveMode.set(true);
    this.startFeedbackListener();
  }

  /** Disable adaptive mode */
  disableAdaptiveMode(): void {
    this.adaptiveMode.set(false);
    this.stopFeedbackListener();
    this.linkQuality.set(null);
  }

  private startFeedbackListener(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    const manifest = this.manifest();
    if (!manifest) return;

    const channelName = `omnishare-feedback-${Array.from(manifest.transmissionId).map(b => b.toString(16).padStart(2, '0')).join('')}`;
    this.feedbackChannel = new BroadcastChannel(channelName);
    this.feedbackChannel.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg?.type === 'link-quality' && msg.transmissionId) {
        const receivedId = new Uint8Array(msg.transmissionId);
        if (this.manifest() && equalBytes(receivedId, this.manifest()!.transmissionId)) {
          this.linkQuality.set({
            packetLoss: msg.packetLoss,
            lockRate: msg.lockRate,
            scanFps: msg.scanFps,
            snrEstimate: msg.snrEstimate,
            throughputKbps: msg.throughputKbps,
            missingPackets: msg.missingPackets,
            timestamp: msg.timestamp,
          });
          this.adaptToLinkQuality();
        }
      }
    };
  }

  private stopFeedbackListener(): void {
    this.feedbackChannel?.close();
    this.feedbackChannel = null;
  }

  /** Adapt density and frame rate based on link quality */
  private adaptToLinkQuality(): void {
    if (!this.adaptiveMode()) return;
    const quality = this.linkQuality();
    if (!quality) return;

    const manifest = this.manifest();
    if (!manifest) return;

    const snr = quality.snrEstimate;
    const packetLoss = quality.packetLoss;
    const scanFps = quality.scanFps;
    const currentDensity = this.gridDensity();
    const currentFps = this.frameRate();

    // Determine target density based on SNR
    let targetDensity: OpticalTransmissionDensity = 'standard';
    let targetFps: SenderFrameRate = 24;

    if (snr >= 80 && packetLoss < 5 && scanFps >= 25) {
      // Excellent link - max density
      if (isColorDensity(currentDensity)) {
        targetDensity = 'max';
      } else {
        targetDensity = 'ultra';
      }
      targetFps = 30;
    } else if (snr >= 60 && packetLoss < 10 && scanFps >= 20) {
      // Good link - high density
      if (isColorDensity(currentDensity)) {
        targetDensity = currentDensity === 'max' ? 'max' : 'mega';
      } else {
        targetDensity = 'turbo';
      }
      targetFps = 24;
    } else if (snr >= 40 && packetLoss < 20 && scanFps >= 15) {
      // Fair link - moderate density
      if (isColorDensity(currentDensity)) {
        targetDensity = 'hyper';
      } else {
        targetDensity = 'turbo';
      }
      targetFps = 20;
    } else if (snr >= 25 && packetLoss < 35) {
      // Poor link - lower density
      if (isColorDensity(currentDensity)) {
        targetDensity = 'hyper';
      } else {
        targetDensity = 'standard';
      }
      targetFps = 15;
    } else {
      // Very poor link - minimum density
      targetDensity = 'standard';
      targetFps = 12;
    }

    // Apply changes (only if different and not in startup burst)
    if (targetDensity !== currentDensity && this.startupPhase >= 2) {
      this.gridDensity.set(targetDensity);
      // Re-prepare with new density would be ideal, but for now just log
      console.log(`[Adaptive] Density changed: ${currentDensity} -> ${targetDensity} (SNR: ${snr}, Loss: ${packetLoss}%)`);
    }
    if (targetFps !== currentFps && this.startupPhase >= 2) {
      this.frameRate.set(targetFps);
      console.log(`[Adaptive] FPS changed: ${currentFps} -> ${targetFps} (SNR: ${snr}, Loss: ${packetLoss}%)`);
    }
  }

  async prepare(file: File, passphrase: string, density: OpticalTransmissionDensity = 'standard'): Promise<void> {
    this.stop();
    this.clearPrepared();
    this.gridDensity.set(density);
    const generation = this.preparationGeneration;
    const requestedSymbolSize = symbolSizeForDensity(density);
    this.status.set('preparing');
    this.phase.set('Starting');
    this.errorMessage.set('');
    try {
      const prepared = await this.transferWorker.prepare(
        file,
        passphrase,
        phase => this.phase.set(phase),
        requestedSymbolSize,
      );
      if (generation !== this.preparationGeneration) {
        return;
      }
      this.encrypted = prepared.encrypted;
      this.manifest.set(prepared.manifest);
      const packetSymbolSize = prepared.manifest.symbolSize;
      this.gridDensity.set(densityFromSymbolSize(packetSymbolSize));
      this.repairStride = coprimeStride(prepared.manifest.sourcePacketCount);
      this.headerPackets = splitManifest(prepared.manifestBytes, packetSymbolSize).map((payload, sequence) =>
        encodePacket({
          version: prepared.manifest.version,
          type: PACKET_TYPE_HEADER,
          transmissionId: prepared.manifest.transmissionId,
          sequence,
          totalPackets: Math.ceil(prepared.manifestBytes.length / packetSymbolSize),
          payload,
        }));
      this.fountain = new FountainEncoder(
        prepared.encrypted,
        prepared.manifest.symbolSize,
        prepared.manifest.transmissionId,
      );
      this.status.set('ready');
      this.phase.set('Ready to display');
    } catch (error) {
      if (generation !== this.preparationGeneration) {
        return;
      }
      this.status.set('error');
      this.phase.set('');
      this.errorMessage.set(error instanceof Error ? error.message : 'Unable to prepare this file.');
      throw error;
    }
  }

  start(canvas: HTMLCanvasElement): void {
    if (!this.encrypted || !this.fountain || !this.manifest()) {
      throw new Error('Prepare a file before starting the optical display.');
    }
    if (this.status() === 'sending') {
      return;
    }
    // Reset progressive header phase tracking
    this.startupPhase = 0;
    this.phaseStartFrame = this.frameSequence;
    this.headerPacketIndex = 0;
    this.status.set('sending');
    this.startedAt = performance.now();
    this.nextFrameTime = 0;
    const draw = (timestamp: number): void => {
      if (this.status() !== 'sending') {
        return;
      }
      const interval = 1000 / this.frameRate();
      if (this.nextFrameTime === 0) {
        this.nextFrameTime = timestamp;
      }
      if (timestamp + 4 >= this.nextFrameTime) {
        this.nextFrameTime = Math.max(timestamp - interval * 0.25, this.nextFrameTime + interval);
        this.drawNextFrame(canvas);
        this.framesSent.update(count => count + 1);
        this.elapsedMilliseconds.set(timestamp - this.startedAt);
      }
      this.animationFrameId = requestAnimationFrame(draw);
    };
    this.animationFrameId = requestAnimationFrame(draw);
  }

  setFrameRate(fps: SenderFrameRate): void {
    this.frameRate.set(fps);
    this.nextFrameTime = 0;
  }

  private shouldSendHeader(): boolean {
    if (this.startupPhase === 0) {
      const phase1Frames = Math.round(PHASE1_DURATION_SECONDS * this.frameRate());
      const framesInPhase = this.frameSequence - this.phaseStartFrame;
      if (framesInPhase >= phase1Frames) {
        this.startupPhase = 1;
        this.phaseStartFrame = this.frameSequence;
        return this.frameSequence % PHASE2_HEADER_INTERVAL === 0;
      }
      return this.frameSequence % PHASE1_HEADER_INTERVAL === 0;
    }
    if (this.startupPhase === 1) {
      const phase2Frames = Math.round(PHASE2_DURATION_SECONDS * this.frameRate());
      const framesInPhase = this.frameSequence - this.phaseStartFrame;
      if (framesInPhase >= phase2Frames) {
        this.startupPhase = 2;
        return this.frameSequence % STEADY_HEADER_INTERVAL_FRAMES === 0;
      }
      return this.frameSequence % PHASE2_HEADER_INTERVAL === 0;
    }
    return isHeaderFrame(this.frameSequence);
  }

  stop(): void {
    if (this.animationFrameId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    if (this.status() === 'sending') {
      this.status.set('stopped');
      this.phase.set('Display paused');
    }
  }

  clearPrepared(): void {
    this.preparationGeneration++;
    this.transferWorker.cancelPending('prepare');
    this.stop();
    this.stopFeedbackListener();
    this.encrypted = null;
    this.fountain = null;
    this.headerPackets = [];
    this.manifest.set(null);
    this.framesSent.set(0);
    this.sourcePacketsSent.set(0);
    this.elapsedMilliseconds.set(0);
    this.frameSequence = 0;
    this.dataSequence = 0;
    this.headerPacketIndex = 0;
    this.repairStride = 1;
    this.startupPhase = 0;
    this.phaseStartFrame = 0;
    this.phase.set('');
    this.errorMessage.set('');
    this.linkQuality.set(null);
    this.adaptiveMode.set(false);
    this.status.set('idle');
  }

  dispose(): void {
    this.clearPrepared();
    this.status.set('idle');
  }

  private drawNextFrame(canvas: HTMLCanvasElement): void {
    const manifest = this.manifest();
    const fountain = this.fountain;
    if (!manifest || !fountain) {
      this.stop();
      return;
    }

    let packet: Uint8Array;
    const headerDue = this.shouldSendHeader();
    if (headerDue) {
      packet = this.headerPackets[this.headerPacketIndex % this.headerPackets.length];
      this.headerPacketIndex++;
    } else {
      let sequence = this.dataSequence;
      if (sequence >= manifest.sourcePacketCount) {
        const repairStep = sequence - manifest.sourcePacketCount;
        if (repairStep % 3 === 0) {
          const systematicIndex = Math.floor(repairStep / 3);
          sequence = (systematicIndex * this.repairStride) % manifest.sourcePacketCount;
        } else {
          const fountainIndex = repairStep - 1 - Math.floor(repairStep / 3);
          sequence = manifest.sourcePacketCount + fountainIndex;
        }
      }
      const symbol = fountain.encode(sequence);
      packet = encodePacket({
        version: manifest.version,
        type: PACKET_TYPE_SYMBOL,
        transmissionId: manifest.transmissionId,
        sequence: symbol.sequence,
        totalPackets: manifest.sourcePacketCount,
        payload: symbol.payload,
      });
      if (this.dataSequence < manifest.sourcePacketCount) {
        this.sourcePacketsSent.update(count => count + 1);
      }
      this.dataSequence++;
    }
    const renderDensity = densityFromSymbolSize(manifest.symbolSize);
    if (renderDensity === 'hyper' || renderDensity === 'mega' || renderDensity === 'max') {
      renderColorFrame(canvas, packet, this.frameSequence, renderDensity);
    } else {
      renderOpticalFrame(canvas, packet, this.frameSequence, renderDensity);
    }
    this.frameSequence = (this.frameSequence + 1) >>> 0;
  }
}

function symbolSizeForDensity(density: OpticalTransmissionDensity): number {
  switch (density) {
    case 'max':
      return MAX_COLOR_SYMBOL_SIZE;
    case 'mega':
      return MEGA_SYMBOL_SIZE;
    case 'hyper':
      return HYPER_SYMBOL_SIZE;
    case 'ultra':
      return ULTRA_SYMBOL_SIZE;
    case 'turbo':
      return TURBO_SYMBOL_SIZE;
    default:
      return SYMBOL_SIZE;
  }
}

function densityFromSymbolSize(symbolSize: number): OpticalTransmissionDensity {
  if (symbolSize >= MAX_COLOR_SYMBOL_SIZE) {
    return 'max';
  }
  if (symbolSize >= MEGA_SYMBOL_SIZE) {
    return 'mega';
  }
  if (symbolSize >= HYPER_SYMBOL_SIZE) {
    return 'hyper';
  }
  if (symbolSize >= ULTRA_SYMBOL_SIZE) {
    return 'ultra';
  }
  if (symbolSize > SYMBOL_SIZE) {
    return 'turbo';
  }
  return 'standard';
}

function isHeaderFrame(frameSequence: number): boolean {
  return frameSequence % STEADY_HEADER_INTERVAL_FRAMES === 0;
}

function getHeaderIntervalForPhase(phase: number, fps: SenderFrameRate): number {
  const phase1Frames = Math.round(PHASE1_DURATION_SECONDS * fps);
  const phase2Frames = Math.round(PHASE2_DURATION_SECONDS * fps);

  // Phase determination is handled by the caller based on frames since phase start
  // This helper just returns the interval for a given phase
  switch (phase) {
    case 0: return PHASE1_HEADER_INTERVAL;
    case 1: return PHASE2_HEADER_INTERVAL;
    default: return STEADY_HEADER_INTERVAL_FRAMES;
  }
}

export function coprimeStride(count: number): number {
  if (count <= 2) {
    return 1;
  }
  const target = Math.max(1, Math.round(count * 0.6180339887));
  for (let delta = 0; delta < count; delta++) {
    const forward = (target + delta) % count;
    if (forward > 0 && gcd(forward, count) === 1) {
      return forward;
    }
    const backward = (target - delta + count) % count;
    if (backward > 0 && gcd(backward, count) === 1) {
      return backward;
    }
  }
  return 1;
}

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x;
}
