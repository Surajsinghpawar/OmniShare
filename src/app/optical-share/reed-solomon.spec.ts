import { describe, expect, it } from 'vitest';
import { rsDecode, rsEncode } from './reed-solomon';

describe('reed-solomon', () => {
  it('corrects up to nsym/2 corrupted bytes and rejects uncorrectable bursts', () => {
    const data = Uint8Array.from({ length: 180 }, (_, index) => (index * 53 + 7) & 0xff);
    const nsym = 32;
    const encoded = rsEncode(data, nsym);

    expect(rsDecode(encoded, nsym)).toEqual(data);

    const corrupted = encoded.slice();
    for (let i = 0; i < 16; i++) {
      corrupted[i * 11] ^= (0x3c + i) & 0xff;
    }
    expect(rsDecode(corrupted, nsym)).toEqual(data);

    const overCorrupted = corrupted.slice();
    overCorrupted[5] ^= 0x99;
    expect(rsDecode(overCorrupted, nsym)).toBeNull();
  });
});
