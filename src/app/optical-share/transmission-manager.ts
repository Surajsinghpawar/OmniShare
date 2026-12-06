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
import { TransferWorkerService } from './transfer-worker.service';

export type OpticalTransmissionDensity = OpticalGridDensity | OpticalColorDensity;

export type SenderStatus = 'idle' | 'preparing' | 'ready' | 'sending' | 'stopped' | 'error';

export type SenderFrameRate = 12 | 15 | 20 | 24 | 30;

const DEFAULT_SENDER_FPS: SenderFrameRate = 24;
const STARTUP_HEADER_INTERVAL_FRAMES = 8;
const STARTUP_WINDOW_FRAMES = 32;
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

  private encrypted: Uint8Array | null = null;
  private headerPackets: Uint8Array[] = [];
  private fountain: FountainEncoder | null = null;
  private animationFrameId: number | null = null;
  private nextFrameTime = 0;
  private frameSequence = 0;
  private dataSequence = 0;
  private headerPacketIndex = 0;
  private repairStride = 1;
  private startupBurstRemaining = 0;
  private startedAt = 0;
  private preparationGeneration = 0;

  constructor(private readonly transferWorker: TransferWorkerService) {}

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
    if (this.frameSequence >= STARTUP_WINDOW_FRAMES) {
      this.startupBurstRemaining = STARTUP_WINDOW_FRAMES;
      this.headerPacketIndex = 0;
    }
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
    this.startupBurstRemaining = 0;
    this.phase.set('');
    this.errorMessage.set('');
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
    const headerDue = this.startupBurstRemaining > 0
      ? this.startupBurstRemaining % STARTUP_HEADER_INTERVAL_FRAMES === 0
      : isHeaderFrame(this.frameSequence);
    if (this.startupBurstRemaining > 0) {
      this.startupBurstRemaining--;
    }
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
  if (frameSequence < STARTUP_WINDOW_FRAMES) {
    return frameSequence % STARTUP_HEADER_INTERVAL_FRAMES === 0;
  }
  return frameSequence % STEADY_HEADER_INTERVAL_FRAMES === 0;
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
