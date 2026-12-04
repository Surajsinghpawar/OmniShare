import { describe, expect, it } from 'vitest';
import {
  decryptRelayChunk,
  deriveAesGcmKey,
  encryptRelayChunk,
  exportEcdhPublicKey,
  generateEcdhKeyPair,
} from './live-room-session';

describe('live-room-session E2E relay crypto', () => {
  it('derives matching AES-256-GCM keys via ECDH P-256 and round-trips relay chunks', async () => {
    const alice = await generateEcdhKeyPair();
    const bob = await generateEcdhKeyPair();
    const alicePub = await exportEcdhPublicKey(alice.publicKey);
    const bobPub = await exportEcdhPublicKey(bob.publicKey);

    const aliceAes = await deriveAesGcmKey(alice.privateKey, bobPub);
    const bobAes = await deriveAesGcmKey(bob.privateKey, alicePub);

    const original = new TextEncoder().encode('OmniShare memory-only relay payload');
    const encrypted = await encryptRelayChunk(aliceAes, original.buffer);
    expect(encrypted.byteLength).toBeGreaterThan(original.byteLength);

    const decrypted = await decryptRelayChunk(bobAes, encrypted.buffer as ArrayBuffer);
    expect(new TextDecoder().decode(decrypted)).toBe('OmniShare memory-only relay payload');
  });
});
