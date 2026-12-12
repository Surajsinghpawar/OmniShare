import { Injectable, computed, signal } from '@angular/core';
import { FountainDecoder } from './fountain-code';
import { DecodedOpticalFrame } from './optical-frame';
import {
  MAX_SYMBOL_SIZE,
  MAX_TRANSFER_SIZE,
  PACKET_TYPE_HEADER,
  PACKET_TYPE_SYMBOL,
  TransferManifest,
  decodeManifest,
  decodePacket,
} from './optical-protocol';
import { TransferWorkerService } from './transfer-worker.service';

export type ReceiverStatus = 'idle' | 'scanning' | 'receiving' | 'decrypting' | 'complete' | 'error';

type AudioQuality = 'good' | 'fair' | 'poor' | 'none';

interface AudioFeedbackState {
  audioCtx: AudioContext | null;
  oscillator: OscillatorNode | null;
  gainNode: GainNode | null;
  lastPlayed: number;
  lastQuality: AudioQuality;
}

@Injectable({ providedIn: 'root' })
export class ReceiverManager {
  readonly status = signal<ReceiverStatus>('idle');
  readonly manifest = signal<TransferManifest | null>(null);
  readonly phase = signal('Point the camera at the sender screen.');
  readonly framesReceived = signal(0);
  readonly framesScanned = signal(0);
  readonly validPacketsReceived = signal(0);
  readonly packetsReceived = signal(0);
  readonly invalidPackets = signal(0);
  readonly recoveredPackets = signal(0);
  readonly bufferedEquations = signal(0);
  readonly effectivePackets = computed(() => {
    const manifest = this.manifest();
    if (!manifest) {
      return 0;
    }
    if (this.status() === 'decrypting' || this.status() === 'complete' ||
        this.recoveredPackets() >= manifest.sourcePacketCount) {
      return manifest.sourcePacketCount;
    }
    return Math.min(
      manifest.sourcePacketCount - 1,
      this.recoveredPackets() + Math.floor(this.bufferedEquations() * 0.92),
    );
  });
  readonly elapsedMilliseconds = signal(0);
  readonly scanFps = signal<number | null>(null);
  readonly throughputKbps = computed(() => {
    const started = this.receivingStartedAt || this.startedAt;
    const seconds = Math.max(0, this.elapsedMilliseconds() - (this.receivingStartedAt ? (this.receivingStartedAt - this.startedAt) : 0)) / 1000;
    const manifest = this.manifest();
    const packets = this.packetsReceived();
    if (!manifest || seconds < 1 || packets <= 0) return null;
    return Math.round(((packets * manifest.symbolSize) / 1024 / seconds) * 10) / 10;
  });
  readonly recoveryPercent = computed(() => {
    const manifest = this.manifest();
    if (!manifest) {
      return 0;
    }
    if (this.status() === 'decrypting' || this.status() === 'complete' ||
        this.recoveredPackets() >= manifest.sourcePacketCount) {
      return 100;
    }
    return Math.min(99, (this.effectivePackets() / manifest.sourcePacketCount) * 100);
  });
  readonly missingRanges = computed(() => {
    this.recoveredPackets();
    return this.decoder?.missingRanges ?? [];
  });
  readonly estimatedSecondsRemaining = computed(() => {
    const started = this.receivingStartedAt || this.startedAt;
    const seconds = (Date.now() - started) / 1000;
    const progress = this.recoveryPercent() / 100;
    if (seconds < 1 || progress <= 0 || progress >= 1) {
      return null;
    }
    return Math.ceil(seconds * (1 - progress) / progress);
  });

  // Link quality metrics for adaptive feedback
  readonly linkQuality = computed(() => {
    const manifest = this.manifest();
    if (!manifest || this.status() !== 'receiving') return null;

    const totalFrames = this.framesScanned();
    const validFrames = this.framesReceived();
    const packetLoss = totalFrames > 0 ? 1 - validFrames / totalFrames : 1;
    const scanFps = this.scanFps() ?? 0;

    // Estimate SNR from lock rate and frame rate
    const lockRate = totalFrames > 0 ? validFrames / totalFrames : 0;
    const snrEstimate = Math.min(100, lockRate * 100 + scanFps * 2); // 0-100 scale

    return {
      packetLoss: Math.round(packetLoss * 1000) / 10, // percentage with 0.1% precision
      lockRate: Math.round(lockRate * 1000) / 10,
      scanFps: Math.round(scanFps * 10) / 10,
      snrEstimate: Math.round(snrEstimate),
      throughputKbps: this.throughputKbps(),
      missingPackets: manifest.sourcePacketCount - this.recoveredPackets(),
    };
  });

  readonly result = signal<Blob | null>(null);
  readonly errorMessage = signal('');

  private readonly headerParts = new Map<number, Uint8Array>();
  private readonly processedFrames = new Set<number>();
  private headerTransmissionId: Uint8Array | null = null;
  private lastScanningTransmissionId: Uint8Array | null = null;
  private decoder: FountainDecoder | null = null;
  private passphrase = '';
  private readonly recentScanTimestamps: number[] = [];
  private startedAt = 0;
  private receivingStartedAt = 0;
  private generation = 0;

  // Audio feedback for hands-free alignment
  private audioFeedback: AudioFeedbackState = {
    audioCtx: null,
    oscillator: null,
    gainNode: null,
    lastPlayed: 0,
    lastQuality: 'none',
  };

  constructor(private readonly transferWorker: TransferWorkerService) {}

  // Feedback channel for adaptive sender (BroadcastChannel for same-tab, designed for optical backchannel)
  private feedbackChannel: BroadcastChannel | null = null;
  private feedbackIntervalId: number | null = null;

  /** Start sending link quality feedback to sender */
  startFeedback(transmissionId: Uint8Array): void {
    if (typeof BroadcastChannel === 'undefined') return;
    const channelName = `omnishare-feedback-${Array.from(transmissionId).map(b => b.toString(16).padStart(2, '0')).join('')}`;
    this.feedbackChannel = new BroadcastChannel(channelName);

    // Send feedback every 500ms while receiving
    this.feedbackIntervalId = window.setInterval(() => {
      if (this.status() === 'receiving' && this.feedbackChannel && this.manifest()) {
        const quality = this.linkQuality();
        if (quality) {
          this.feedbackChannel.postMessage({
            type: 'link-quality',
            transmissionId: Array.from(transmissionId),
            ...quality,
            timestamp: Date.now(),
          });
        }
      }
    }, 500);
  }

  /** Stop sending feedback */
  stopFeedback(): void {
    if (this.feedbackIntervalId !== null) {
      window.clearInterval(this.feedbackIntervalId);
      this.feedbackIntervalId = null;
    }
    this.feedbackChannel?.close();
    this.feedbackChannel = null;
  }

  /** Initialize Web Audio API context for alignment feedback tones */
  private initAudioFeedback(): void {
    if (typeof AudioContext === 'undefined' || this.audioFeedback.audioCtx) {
      return;
    }
    try {
      const ctx = new AudioContext();
      this.audioFeedback.audioCtx = ctx;
      const gain = ctx.createGain();
      gain.gain.value = 0.15; // Low volume, non-intrusive
      gain.connect(ctx.destination);
      this.audioFeedback.gainNode = gain;
    } catch {
      // AudioContext unavailable (e.g., blocked by autoplay policy)
      this.audioFeedback.audioCtx = null;
    }
  }

  /** Play a short tone indicating alignment quality */
  private playAlignmentTone(quality: AudioQuality): void {
    const ctx = this.audioFeedback.audioCtx;
    const gain = this.audioFeedback.gainNode;
    if (!ctx || !gain) return;

    const now = ctx.currentTime;
    // Throttle: don't play more than once per 300ms
    if (now - this.audioFeedback.lastPlayed < 0.3) return;
    if (quality === this.audioFeedback.lastQuality) return;

    try {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      // Frequency maps to quality: good=880Hz (A5), fair=660Hz (E5), poor=440Hz (A4)
      osc.frequency.value = quality === 'good' ? 880 : quality === 'fair' ? 660 : 440;
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.08); // 80ms tone
      this.audioFeedback.oscillator = osc;
      this.audioFeedback.lastPlayed = now;
      this.audioFeedback.lastQuality = quality;
    } catch {
      // Ignore audio errors
    }
  }

  /** Determine alignment quality from scan metrics */
  private computeAlignmentQuality(): AudioQuality {
    const fps = this.scanFps();
    const framesScanned = this.framesScanned();
    const framesReceived = this.framesReceived();

    if (framesScanned < 10) return 'none'; // Not enough data yet

    const lockRate = framesReceived / framesScanned;

    if (lockRate >= 0.6 && (fps ?? 0) >= 20) return 'good';
    if (lockRate >= 0.3 && (fps ?? 0) >= 15) return 'fair';
    return 'poor';
  }

  start(passphrase: string): void {
    if (passphrase.length < 1) {
      throw new Error('Use the sender’s passphrase.');
    }
    this.reset();
    this.passphrase = passphrase;
    this.startedAt = Date.now();
    this.receivingStartedAt = 0;
    this.elapsedMilliseconds.set(0);
    this.status.set('scanning');
    this.phase.set('Searching for a transfer header.');
  }

  acceptFrame(frame: DecodedOpticalFrame): void {
    if (this.status() !== 'scanning' && this.status() !== 'receiving') {
      return;
    }
    this.elapsedMilliseconds.set(Date.now() - this.startedAt);
    this.framesReceived.update(count => count + 1);

    let packet;
    try {
      packet = decodePacket(frame.payload);
    } catch {
      this.invalidPackets.update(count => count + 1);
      return;
    }

    const manifest = this.manifest();
    if (!manifest) {
      if (this.lastScanningTransmissionId && !equalBytes(this.lastScanningTransmissionId, packet.transmissionId)) {
        this.processedFrames.clear();
      }
      this.lastScanningTransmissionId = packet.transmissionId;
    }

    if (this.processedFrames.has(frame.frameId)) {
      return;
    }
    this.processedFrames.add(frame.frameId);
    if (this.processedFrames.size > 2000) {
      const oldest = this.processedFrames.values().next().value as number | undefined;
      if (oldest !== undefined) {
        this.processedFrames.delete(oldest);
      }
    }

    this.validPacketsReceived.update(count => count + 1);
    if (manifest && !equalBytes(packet.transmissionId, manifest.transmissionId)) {
      return;
    }
    if (!manifest) {
      this.acceptHeaderPacket(packet);
    } else if (packet.type === PACKET_TYPE_SYMBOL && packet.totalPackets === manifest.sourcePacketCount &&
               packet.payload.length === manifest.symbolSize && this.decoder?.accept(packet.sequence, packet.payload)) {
      this.packetsReceived.update(count => count + 1);
      this.recoveredPackets.set(this.decoder.recoveredCountValue);
      this.bufferedEquations.set(this.decoder.bufferedEquationsCount);
      if (this.decoder.isComplete) {
        void this.finish();
      }
    }
  }

  recordScannedFrame(): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.framesScanned.update(count => count + 1);
    this.recentScanTimestamps.push(now);
    const windowStart = now - 2000;
    while (this.recentScanTimestamps.length > 2 && this.recentScanTimestamps[0] < windowStart) {
      this.recentScanTimestamps.shift();
    }
    const spanMs = this.recentScanTimestamps.length >= 4
      ? now - this.recentScanTimestamps[0]
      : 0;
    if (spanMs >= 350) {
      const fps = ((this.recentScanTimestamps.length - 1) * 1000) / spanMs;
      this.scanFps.set(Math.round(fps * 10) / 10);
    }
    if (this.status() === 'scanning' || this.status() === 'receiving') {
      this.elapsedMilliseconds.set(Date.now() - this.startedAt);
    }

    // Audio feedback for hands-free alignment (throttled inside playAlignmentTone)
    if ((this.status() === 'scanning' || this.status() === 'receiving') && this.scanFps() !== null) {
      this.initAudioFeedback();
      this.playAlignmentTone(this.computeAlignmentQuality());
    }
  }

  stop(): void {
    this.generation++;
    this.passphrase = '';
    this.transferWorker.cancelPending('decrypt');
    this.stopFeedback();
    this.cleanupAudioFeedback();
    if (this.status() === 'scanning' || this.status() === 'receiving' || this.status() === 'decrypting') {
      this.status.set('idle');
      this.phase.set('Scanning stopped.');
    }
  }

  reset(): void {
    this.stop();
    this.decoder?.clear();
    this.decoder = null;
    this.headerParts.clear();
    this.headerTransmissionId = null;
    this.lastScanningTransmissionId = null;
    this.processedFrames.clear();
    this.manifest.set(null);
    this.result.set(null);
    this.framesReceived.set(0);
    this.framesScanned.set(0);
    this.validPacketsReceived.set(0);
    this.packetsReceived.set(0);
    this.invalidPackets.set(0);
    this.recoveredPackets.set(0);
    this.bufferedEquations.set(0);
    this.elapsedMilliseconds.set(0);
    this.scanFps.set(null);
    this.recentScanTimestamps.length = 0;
    this.errorMessage.set('');
    this.startedAt = Date.now();
    this.receivingStartedAt = 0;
    this.status.set('idle');
    this.phase.set('Point the camera at the sender screen.');
  }

  private cleanupAudioFeedback(): void {
    try {
      this.audioFeedback.oscillator?.stop();
    } catch {}
    try {
      this.audioFeedback.audioCtx?.close();
    } catch {}
    this.audioFeedback = {
      audioCtx: null,
      oscillator: null,
      gainNode: null,
      lastPlayed: 0,
      lastQuality: 'none',
    };
  }

  private acceptHeaderPacket(packet: ReturnType<typeof decodePacket>): void {
    if (packet.type !== PACKET_TYPE_HEADER || packet.totalPackets > 16 ||
        packet.sequence >= packet.totalPackets || packet.payload.length > MAX_SYMBOL_SIZE) {
      return;
    }
    if (this.headerParts.size > 0 &&
        (this.headerParts.size !== packet.totalPackets ||
         !equalBytes(this.headerTransmissionId ?? new Uint8Array(), packet.transmissionId))) {
      this.headerParts.clear();
      this.headerTransmissionId = null;
    }
    if (this.headerParts.size === 0) {
      this.headerTransmissionId = packet.transmissionId;
    }
    if (this.headerParts.has(packet.sequence)) {
      return;
    }
    this.headerParts.set(packet.sequence, packet.payload);
    if (this.headerParts.size < packet.totalPackets) {
      return;
    }

    const length = Array.from(this.headerParts.values()).reduce((size, part) => size + part.length, 0);
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (let sequence = 0; sequence < packet.totalPackets; sequence++) {
      const part = this.headerParts.get(sequence);
      if (!part) {
        return;
      }
      bytes.set(part, offset);
      offset += part.length;
    }
    try {
      const manifest = decodeManifest(bytes);
      if (!equalBytes(packet.transmissionId, manifest.transmissionId) ||
          manifest.symbolSize < 128 || manifest.symbolSize > MAX_SYMBOL_SIZE ||
          manifest.originalSize > MAX_TRANSFER_SIZE) {
        throw new Error('This transfer uses unsupported protocol parameters.');
      }
      this.manifest.set(manifest);
      this.decoder = new FountainDecoder(manifest.sourcePacketCount, manifest.symbolSize, manifest.transmissionId);
      this.errorMessage.set('');
      this.receivingStartedAt = Date.now();
      this.status.set('receiving');
      this.phase.set('Receiving encrypted file data.');
      // Start sending link quality feedback to sender
      this.startFeedback(manifest.transmissionId);
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : 'Invalid transfer header.');
      this.headerParts.clear();
      this.headerTransmissionId = null;
    }
  }

  private async finish(): Promise<void> {
    const decoder = this.decoder;
    const manifest = this.manifest();
    const passphrase = this.passphrase;
    if (!decoder || !manifest || !passphrase || this.status() !== 'receiving') {
      return;
    }
    const currentGeneration = this.generation;
    this.status.set('decrypting');
    this.phase.set('Reconstructing encrypted payload.');
    // Stop feedback when decoding starts (transfer effectively complete)
    this.stopFeedback();
    try {
      const encrypted = decoder.assemble(manifest.encryptedSize);
      decoder.clear();
      const fileBytes = await this.transferWorker.decrypt(
        manifest,
        encrypted,
        passphrase,
        phase => this.phase.set(phase),
      );
      if (currentGeneration !== this.generation) {
        return;
      }
      const mimeType = /^[\w.+-]+\/[\w.+-]+$/.test(manifest.mimeType)
        ? manifest.mimeType
        : 'application/octet-stream';
      this.result.set(new Blob([fileBytes.buffer as ArrayBuffer], { type: mimeType }));
      this.recoveredPackets.set(manifest.sourcePacketCount);
      this.bufferedEquations.set(0);
      this.elapsedMilliseconds.set(Date.now() - this.startedAt);
      this.status.set('complete');
      this.phase.set('File integrity verified. Ready to save.');
      this.passphrase = '';
    } catch (error) {
      if (currentGeneration !== this.generation) {
        return;
      }
      this.status.set('error');
      this.phase.set('');
      this.errorMessage.set(error instanceof Error ? error.message : 'Unable to restore the file.');
      this.passphrase = '';
    }
  }
}

export function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((value, index) => value === right[index]);
}
