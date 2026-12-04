import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class TransferCryptoService {
  async deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
    if (passphrase.length < 1) {
      throw new Error('Passphrase must contain at least 1 character.');
    }
    if (salt.length !== 16 || !Number.isInteger(iterations) || iterations < 100_000 || iterations > 2_000_000) {
      throw new RangeError('Invalid PBKDF2 salt or iteration count.');
    }
    const material = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: bufferSource(salt), iterations },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  }

  async encrypt(data: Uint8Array, key: CryptoKey, iv: Uint8Array, additionalData?: Uint8Array): Promise<Uint8Array> {
    const encrypted = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: bufferSource(iv),
        tagLength: 128,
        additionalData: additionalData ? bufferSource(additionalData) : undefined,
      },
      key,
      bufferSource(data),
    );
    return new Uint8Array(encrypted);
  }

  async decrypt(data: Uint8Array, key: CryptoKey, iv: Uint8Array, additionalData?: Uint8Array): Promise<Uint8Array> {
    try {
      const decrypted = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: bufferSource(iv),
          tagLength: 128,
          additionalData: additionalData ? bufferSource(additionalData) : undefined,
        },
        key,
        bufferSource(data),
      );
      return new Uint8Array(decrypted);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'OperationError') {
        throw new Error('Decryption failed. Check the passphrase or the received data.', { cause: error });
      }
      throw error;
    }
  }

  async sha256(data: Uint8Array): Promise<Uint8Array> {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bufferSource(data)));
  }

  randomBytes(length: number): Uint8Array {
    if (!Number.isInteger(length) || length < 1 || length > 65_536) {
      throw new RangeError('Random byte length must be between 1 and 65536.');
    }
    return crypto.getRandomValues(new Uint8Array(length));
  }
}

function bufferSource(bytes: Uint8Array): ArrayBuffer {
  if (!(bytes.buffer instanceof ArrayBuffer)) {
    throw new TypeError('SharedArrayBuffer data is not supported by this transfer operation.');
  }
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}
