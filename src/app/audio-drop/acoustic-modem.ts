import { crc32 } from '../optical-share/optical-protocol';
import { rsDecode, rsEncode } from '../optical-share/reed-solomon';

export type AcousticProfileId = 'audible' | 'ultrasonic';

export interface AcousticProfile {
  readonly id: AcousticProfileId;
  readonly label: string;
  readonly preamble: readonly [number, number];
  readonly band0: readonly [number, number, number, number];
  readonly band1: readonly [number, number, number, number];
}

export const ACOUSTIC_PROFILES: Record<AcousticProfileId, AcousticProfile> = {
  audible: {
    id: 'audible',
    label: 'Audible Chime (1.1–3.9 kHz)',
    preamble: [1100, 1400],
    band0: [1700, 2000, 2300, 2600],
    band1: [3000, 3300, 3600, 3900],
  },
  ultrasonic: {
    id: 'ultrasonic',
    label: 'Near-Ultrasonic (15.0–18.3 kHz)',
    preamble: [15000, 15400],
    band0: [15800, 16150, 16500, 16850],
    band1: [17250, 17600, 17950, 18300],
  },
};

export const MAX_ACOUSTIC_TEXT_BYTES = 200;
const ACOUSTIC_MAGIC = [0x4f, 0x41] as const;
const ACOUSTIC_NSYM = 8;
const SYMBOL_DURATION_SEC = 0.1;
const PREAMBLE_1_SEC = 0.24;
const PREAMBLE_2_SEC = 0.16;
const WINDOW_SEC = 0.02;
const MIN_SIGNAL_POWER = 1e-8;
const MIN_QUIET_POWER = 1e-9;

export function encodeAcousticPacket(text: string): Uint8Array {
  const utf8 = new TextEncoder().encode(text);
  if (utf8.length === 0) {
    throw new Error('Enter text before transmitting acoustically.');
  }
  if (utf8.length > MAX_ACOUSTIC_TEXT_BYTES) {
    throw new Error(`Acoustic Drop supports up to ${MAX_ACOUSTIC_TEXT_BYTES} UTF-8 bytes (got ${utf8.length}).`);
  }
  const raw = new Uint8Array(3 + utf8.length + 4);
  raw[0] = ACOUSTIC_MAGIC[0];
  raw[1] = ACOUSTIC_MAGIC[1];
  raw[2] = utf8.length;
  raw.set(utf8, 3);
  const view = new DataView(raw.buffer);
  view.setUint32(3 + utf8.length, crc32(raw.subarray(0, 3 + utf8.length)));
  return rsEncode(raw, ACOUSTIC_NSYM);
}

export function decodeAcousticPacket(encoded: Uint8Array): string {
  if (encoded.length < 16) {
    throw new Error('Acoustic payload is too short.');
  }
  const recovered = rsDecode(encoded, ACOUSTIC_NSYM);
  if (!recovered || recovered.length < 7 || recovered[0] !== ACOUSTIC_MAGIC[0] || recovered[1] !== ACOUSTIC_MAGIC[1]) {
    throw new Error('Invalid acoustic frame header.');
  }
  const len = recovered[2];
  if (recovered.length !== 3 + len + 4) {
    throw new Error('Acoustic frame length mismatch.');
  }
  const view = new DataView(recovered.buffer, recovered.byteOffset, recovered.byteLength);
  const expectedCrc = view.getUint32(3 + len);
  const actualCrc = crc32(recovered.subarray(0, 3 + len));
  if (expectedCrc !== actualCrc) {
    throw new Error('Acoustic checksum mismatch.');
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(recovered.subarray(3, 3 + len));
}

export function estimateAcousticDurationSeconds(byteLength: number): number {
  const packetBytes = byteLength + 7 + ACOUSTIC_NSYM;
  const symbols = packetBytes * 4;
  return Math.ceil((PREAMBLE_1_SEC + PREAMBLE_2_SEC + symbols * SYMBOL_DURATION_SEC) * 10) / 10;
}

export function synthesizeAcousticSignal(
  text: string,
  sampleRate: number,
  profileId: AcousticProfileId = 'audible',
): Float32Array {
  const profile = ACOUSTIC_PROFILES[profileId];
  const packet = encodeAcousticPacket(text);
  const symbols: number[] = [];
  for (const byte of packet) {
    symbols.push((byte >> 6) & 3, (byte >> 4) & 3, (byte >> 2) & 3, byte & 3);
  }

  const p1Samples = Math.round(PREAMBLE_1_SEC * sampleRate);
  const p2Samples = Math.round(PREAMBLE_2_SEC * sampleRate);
  const symSamples = Math.round(SYMBOL_DURATION_SEC * sampleRate);
  const leadGap = Math.round(0.06 * sampleRate);
  const tailGap = Math.round(0.32 * sampleRate);
  const totalSamples = leadGap + p1Samples + p2Samples + symbols.length * symSamples + tailGap;

  const pcm = new Float32Array(totalSamples);
  let cursor = leadGap;
  writeTone(pcm, cursor, p1Samples, profile.preamble[0], sampleRate, 0.55);
  cursor += p1Samples;
  writeTone(pcm, cursor, p2Samples, profile.preamble[1], sampleRate, 0.55);
  cursor += p2Samples;

  for (let i = 0; i < symbols.length; i++) {
    const band = (i & 1) === 0 ? profile.band0 : profile.band1;
    writeTone(pcm, cursor, symSamples, band[symbols[i]], sampleRate, 0.55);
    cursor += symSamples;
  }
  return pcm;
}

function writeTone(
  out: Float32Array,
  start: number,
  length: number,
  freq: number,
  sampleRate: number,
  amplitude: number,
): void {
  const fade = Math.min(Math.floor(length * 0.12), Math.round(0.008 * sampleRate));
  const omega = (2 * Math.PI * freq) / sampleRate;
  for (let i = 0; i < length; i++) {
    let env = 1;
    if (i < fade) {
      env = 0.5 * (1 - Math.cos((Math.PI * i) / fade));
    } else if (i >= length - fade) {
      env = 0.5 * (1 - Math.cos((Math.PI * (length - 1 - i)) / fade));
    }
    out[start + i] = amplitude * env * Math.sin(omega * i);
  }
}

export function goertzelPower(samples: Float32Array, start: number, length: number, targetFreq: number, sampleRate: number): number {
  const k = (length * targetFreq) / sampleRate;
  const omega = (2 * Math.PI * k) / length;
  const coeff = 2 * Math.cos(omega);
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  for (let i = 0; i < length; i++) {
    q0 = coeff * q1 - q2 + samples[start + i];
    q2 = q1;
    q1 = q0;
  }
  const real = q1 - q2 * Math.cos(omega);
  const imag = q2 * Math.sin(omega);
  return (real * real + imag * imag) / (length * length);
}

export interface DemodulatorCallbacks {
  readonly onLock?: () => void;
  readonly onProgress?: (bytesReceived: number) => void;
  readonly onDecoded: (text: string) => void;
  readonly onReset?: (reason?: string) => void;
}

export class AcousticDemodulator {
  private readonly profile: AcousticProfile;
  private readonly windowSize: number;
  private sampleBuffer = new Float32Array(0);
  private state: 'idle' | 'preamble2' | 'receiving' = 'idle';
  private preambleHits = 0;
  private expectedBand: 0 | 1 = 0;
  private bandAccum = [0, 0, 0, 0];
  private bandWindows = 0;
  private quietStreak = 0;
  private nibbles: number[] = [];
  private noiseFloor = 1e-8;

  constructor(
    private readonly sampleRate: number,
    profileId: AcousticProfileId,
    private readonly callbacks: DemodulatorCallbacks,
  ) {
    this.profile = ACOUSTIC_PROFILES[profileId];
    this.windowSize = Math.max(256, Math.round(sampleRate * WINDOW_SEC));
  }

  reset(): void {
    this.state = 'idle';
    this.preambleHits = 0;
    this.expectedBand = 0;
    this.bandAccum = [0, 0, 0, 0];
    this.bandWindows = 0;
    this.quietStreak = 0;
    this.nibbles = [];
    this.sampleBuffer = new Float32Array(0);
  }

  processSamples(chunk: Float32Array): void {
    const merged = new Float32Array(this.sampleBuffer.length + chunk.length);
    merged.set(this.sampleBuffer, 0);
    merged.set(chunk, this.sampleBuffer.length);

    let offset = 0;
    while (offset + this.windowSize <= merged.length) {
      this.processWindow(merged, offset);
      offset += this.windowSize;
    }
    this.sampleBuffer = merged.slice(offset);
  }

  private processWindow(samples: Float32Array, start: number): void {
    const p1 = goertzelPower(samples, start, this.windowSize, this.profile.preamble[0], this.sampleRate);
    const p2 = goertzelPower(samples, start, this.windowSize, this.profile.preamble[1], this.sampleRate);
    const b0 = this.profile.band0.map(f => goertzelPower(samples, start, this.windowSize, f, this.sampleRate));
    const b1 = this.profile.band1.map(f => goertzelPower(samples, start, this.windowSize, f, this.sampleRate));

    const b0Max = Math.max(...b0);
    const b1Max = Math.max(...b1);
    const dataMax = Math.max(b0Max, b1Max);

    if (this.state === 'idle') {
      const avg = (p1 + p2 + b0Max + b1Max) * 0.25;
      this.noiseFloor = Math.max(MIN_QUIET_POWER, this.noiseFloor * 0.92 + avg * 0.08);
      if (p1 > Math.max(MIN_SIGNAL_POWER, this.noiseFloor * 3.5) && p1 > p2 * 1.25 && p1 > dataMax * 1.25) {
        this.preambleHits++;
        if (this.preambleHits >= 3) {
          this.state = 'preamble2';
          this.preambleHits = 0;
        }
      } else {
        this.preambleHits = 0;
      }
      return;
    }

    if (this.state === 'preamble2') {
      if (p2 > Math.max(MIN_SIGNAL_POWER, this.noiseFloor * 2.5) && p2 >= p1 * 0.9 && p2 >= dataMax) {
        this.preambleHits++;
        return;
      }
      if (dataMax > Math.max(MIN_SIGNAL_POWER, this.noiseFloor * 2.5) && dataMax > p2 * 1.15 && b0Max > b1Max) {
        this.state = 'receiving';
        this.expectedBand = 0;
        // Down-weight boundary window 0 to ignore preamble echo
        this.bandAccum = [b0[0] * 0.25, b0[1] * 0.25, b0[2] * 0.25, b0[3] * 0.25];
        this.bandWindows = 1;
        this.quietStreak = 0;
        this.nibbles = [];
        this.callbacks.onLock?.();
        return;
      }
      if (this.preambleHits === 0 && p1 < this.noiseFloor * 2) {
        this.state = 'idle';
      }
      return;
    }

    // Receiving state (20ms windows, 100ms symbols = ~5 windows/symbol)
    const expectedPowers = this.expectedBand === 0 ? b0 : b1;
    const otherPowers = this.expectedBand === 0 ? b1 : b0;
    const expectedMax = this.expectedBand === 0 ? b0Max : b1Max;
    const otherMax = this.expectedBand === 0 ? b1Max : b0Max;

    if (dataMax < Math.max(MIN_QUIET_POWER, this.noiseFloor * 1.8)) {
      this.quietStreak++;
      if (this.quietStreak >= 10) {
        this.flushPendingSymbol();
        this.tryFinishFromPacket(true);
        this.reset();
      }
      return;
    }
    this.quietStreak = 0;

    // A 100ms symbol covers ~5 windows; only look for band flip starting at window 3 (60ms)
    if (this.bandWindows >= 3 && otherMax > expectedMax * 1.15) {
      this.flushPendingSymbol();
      this.expectedBand = this.expectedBand === 0 ? 1 : 0;
      this.bandAccum = [otherPowers[0] * 0.25, otherPowers[1] * 0.25, otherPowers[2] * 0.25, otherPowers[3] * 0.25];
      this.bandWindows = 1;
      this.tryFinishFromPacket(false);
      return;
    }

    // Weight middle windows (1..3) strongly, edge windows lightly against room echo
    const weight = this.bandWindows === 0 || this.bandWindows >= 4 ? 0.35 : 1.0;
    for (let i = 0; i < 4; i++) {
      this.bandAccum[i] += expectedPowers[i] * weight;
    }
    this.bandWindows++;

    if (this.bandWindows >= 6) {
      this.flushPendingSymbol();
      this.expectedBand = this.expectedBand === 0 ? 1 : 0;
      this.tryFinishFromPacket(false);
    }
  }

  private flushPendingSymbol(): void {
    if (this.bandWindows === 0) {
      return;
    }
    let bestIdx = 0;
    let bestVal = this.bandAccum[0];
    for (let i = 1; i < 4; i++) {
      if (this.bandAccum[i] > bestVal) {
        bestVal = this.bandAccum[i];
        bestIdx = i;
      }
    }
    this.nibbles.push(bestIdx);
    this.bandAccum = [0, 0, 0, 0];
    this.bandWindows = 0;

    if (this.nibbles.length % 4 === 0) {
      this.callbacks.onProgress?.(this.nibbles.length / 4);
    }
  }

  private tryFinishFromPacket(final: boolean): void {
    const byteCount = Math.floor(this.nibbles.length / 4);
    if (byteCount < 16) {
      if (final) {
        this.callbacks.onReset?.(
          byteCount > 0 ? `Heard sync tone (${byteCount} B), but signal was cut short.` : undefined,
        );
      }
      return;
    }
    const bytes = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i++) {
      const o = i * 4;
      bytes[i] = (this.nibbles[o] << 6) | (this.nibbles[o + 1] << 4) | (this.nibbles[o + 2] << 2) | this.nibbles[o + 3];
    }

    if (!final) {
      if (bytes[0] !== ACOUSTIC_MAGIC[0] || bytes[1] !== ACOUSTIC_MAGIC[1]) {
        return;
      }
      const expectedTotal = bytes[2] + 7 + ACOUSTIC_NSYM;
      if (bytes.length !== expectedTotal) {
        return;
      }
    }

    const candidates: Uint8Array[] = [bytes];
    if (final) {
      if (bytes[0] === ACOUSTIC_MAGIC[0] && bytes[1] === ACOUSTIC_MAGIC[1]) {
        const expectedTotal = bytes[2] + 7 + ACOUSTIC_NSYM;
        if (expectedTotal >= 16 && expectedTotal < bytes.length) {
          candidates.push(bytes.subarray(0, expectedTotal));
        }
      }
      if (bytes.length > 16) {
        candidates.push(bytes.subarray(0, bytes.length - 1));
      }
    }

    for (const candidate of candidates) {
      try {
        const decoded = decodeAcousticPacket(candidate);
        this.callbacks.onDecoded(decoded);
        this.reset();
        return;
      } catch {
        // Try next candidate slice.
      }
    }

    if (final) {
      const hdr = Array.from(bytes.subarray(0, 3), b => b.toString(16).padStart(2, '0')).join(' ');
      this.callbacks.onReset?.(
        `Heard ${byteCount} B acoustic signal [hdr: ${hdr}], but checksum failed. Move closer or adjust speaker volume.`,
      );
    }
  }
}
