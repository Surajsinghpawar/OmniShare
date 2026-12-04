import { describe, expect, it } from 'vitest';
import {
  AcousticDemodulator,
  decodeAcousticPacket,
  encodeAcousticPacket,
  synthesizeAcousticSignal,
} from './acoustic-modem';

describe('acoustic-modem', () => {
  it('round-trips UTF-8 text through Reed-Solomon + CRC-32 packet encoding', () => {
    const packet = encodeAcousticPacket('mint-482-wolf');
    expect(decodeAcousticPacket(packet)).toBe('mint-482-wolf');
  });

  it('recovers from up to 4 corrupted bytes via Reed-Solomon ECC', () => {
    const packet = encodeAcousticPacket('WiFi:MyHomeNet;Pass:S3cur3#2026');
    packet[3] ^= 0xff;
    packet[7] ^= 0x5a;
    packet[12] ^= 0xa5;
    expect(decodeAcousticPacket(packet)).toBe('WiFi:MyHomeNet;Pass:S3cur3#2026');
  });

  it('modulates and demodulates text in audible mode with background noise', () => {
    const sampleRate = 48_000;
    const secret = 'omnishare-key-9482';
    const pcm = synthesizeAcousticSignal(secret, sampleRate, 'audible');

    for (let i = 0; i < pcm.length; i++) {
      pcm[i] += Math.sin(i * 0.37) * 0.03;
    }

    let decoded: string | null = null;
    const demod = new AcousticDemodulator(sampleRate, 'audible', {
      onDecoded: text => {
        decoded = text;
      },
    });

    for (let i = 0; i < pcm.length; i += 1024) {
      demod.processSamples(pcm.subarray(i, Math.min(pcm.length, i + 1024)));
    }
    expect(decoded).toBe(secret);
  });

  it('demodulates very quiet microphone signals with strong 35ms room echo at 44.1 kHz', () => {
    const sampleRate = 44_100;
    const secret = 'quiet-room-ok';
    const raw = synthesizeAcousticSignal(secret, sampleRate, 'audible');

    const echo1 = Math.round(0.018 * sampleRate);
    const echo2 = Math.round(0.035 * sampleRate);
    const attenuated = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      const e1 = i >= echo1 ? raw[i - echo1] * 0.35 : 0;
      const e2 = i >= echo2 ? raw[i - echo2] * 0.2 : 0;
      attenuated[i] = (raw[i] + e1 + e2) * 0.003;
    }

    let decoded: string | null = null;
    const demod = new AcousticDemodulator(sampleRate, 'audible', {
      onDecoded: text => {
        decoded = text;
      },
    });

    for (let i = 0; i < attenuated.length; i += 2048) {
      demod.processSamples(attenuated.subarray(i, Math.min(attenuated.length, i + 2048)));
    }
    expect(decoded).toBe(secret);
  });

  it('modulates and demodulates text in near-ultrasonic mode', () => {
    const sampleRate = 48_000;
    const secret = 'pine-731-nova';
    const pcm = synthesizeAcousticSignal(secret, sampleRate, 'ultrasonic');

    let decoded: string | null = null;
    const demod = new AcousticDemodulator(sampleRate, 'ultrasonic', {
      onDecoded: text => {
        decoded = text;
      },
    });

    for (let i = 0; i < pcm.length; i += 1024) {
      demod.processSamples(pcm.subarray(i, Math.min(pcm.length, i + 1024)));
    }
    expect(decoded).toBe(secret);
  });
});
