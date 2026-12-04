import { TransferCryptoService } from './crypto.service';
import {
  MAX_SYMBOL_SIZE,
  MAX_TRANSFER_SIZE,
  PBKDF2_ITERATIONS,
  SYMBOL_SIZE,
  TransferManifest,
  encodeManifest,
} from './optical-protocol';
import { ZstdService } from './zstd.service';

type WorkerRequest =
  | {
      readonly id: number;
      readonly type: 'prepare';
      readonly file: File;
      readonly passphrase: string;
      readonly symbolSize?: number;
      readonly wasmUrl: string;
    }
  | {
      readonly id: number;
      readonly type: 'decrypt';
      readonly manifest: TransferManifest;
      readonly encrypted: ArrayBuffer;
      readonly passphrase: string;
      readonly wasmUrl: string;
    };

const cryptoService = new TransferCryptoService();
const zstd = new ZstdService();

self.addEventListener('message', event => {
  const request = event.data as WorkerRequest;
  void processRequest(request).catch(error => {
    const message = error instanceof Error ? error.message : 'Unexpected transfer processing error.';
    self.postMessage({ id: request.id, type: 'error', message });
  });
});

async function processRequest(request: WorkerRequest): Promise<void> {
  if (request.type === 'prepare') {
    await prepareFile(request);
  } else {
    await decryptFile(request);
  }
}

async function prepareFile(
  request: Extract<WorkerRequest, { type: 'prepare' }>,
): Promise<void> {
  if (request.file.size > MAX_TRANSFER_SIZE) {
    throw new RangeError('This file is larger than the 100 MB limit.');
  }
  if (request.passphrase.length < 1) {
    throw new Error('Use a passphrase with at least 1 character.');
  }

  self.postMessage({ id: request.id, type: 'phase', phase: 'Reading file' });
  const original = new Uint8Array(await request.file.arrayBuffer());
  const sha256 = await cryptoService.sha256(original);

  self.postMessage({ id: request.id, type: 'phase', phase: 'Compressing with Zstandard' });
  const compressed = await zstd.compress(original, request.wasmUrl, 3);
  const useCompression = compressed.length < original.length;
  const plaintext = useCompression ? compressed : original;

  const transmissionId = cryptoService.randomBytes(16);
  const salt = cryptoService.randomBytes(16);
  const iv = cryptoService.randomBytes(12);
  const symbolSize = request.symbolSize && request.symbolSize >= 128 && request.symbolSize <= MAX_SYMBOL_SIZE
    ? request.symbolSize
    : SYMBOL_SIZE;
  const manifest: TransferManifest = {
    version: 1,
    transmissionId,
    filename: request.file.name,
    mimeType: request.file.type || 'application/octet-stream',
    originalSize: original.length,
    compressedSize: plaintext.length,
    encryptedSize: plaintext.length + 16,
    salt,
    iv,
    sha256,
    symbolSize,
    sourcePacketCount: Math.max(1, Math.ceil((plaintext.length + 16) / symbolSize)),
    pbkdf2Iterations: PBKDF2_ITERATIONS,
    compressed: useCompression,
  };
  const manifestBytes = encodeManifest(manifest);

  self.postMessage({ id: request.id, type: 'phase', phase: 'Deriving encryption key' });
  const key = await cryptoService.deriveKey(request.passphrase, salt, PBKDF2_ITERATIONS);
  self.postMessage({ id: request.id, type: 'phase', phase: 'Encrypting with AES-256-GCM' });
  const encrypted = await cryptoService.encrypt(plaintext, key, iv, manifestBytes);
  const manifestBuffer = transferableBuffer(manifestBytes);
  const encryptedBuffer = transferableBuffer(encrypted);

  self.postMessage(
    { id: request.id, type: 'prepared', manifest, manifestBytes: manifestBuffer, encrypted: encryptedBuffer },
    { transfer: [manifestBuffer, encryptedBuffer] },
  );
}

async function decryptFile(
  request: Extract<WorkerRequest, { type: 'decrypt' }>,
): Promise<void> {
  const { manifest } = request;
  if (manifest.originalSize > MAX_TRANSFER_SIZE || request.encrypted.byteLength !== manifest.encryptedSize) {
    throw new Error('Received data does not match the advertised transfer size.');
  }
  self.postMessage({ id: request.id, type: 'phase', phase: 'Deriving encryption key' });
  const manifestBytes = encodeManifest(manifest);
  const key = await cryptoService.deriveKey(request.passphrase, manifest.salt, manifest.pbkdf2Iterations);
  self.postMessage({ id: request.id, type: 'phase', phase: 'Decrypting with AES-256-GCM' });
  let plaintext = await cryptoService.decrypt(new Uint8Array(request.encrypted), key, manifest.iv, manifestBytes);

  if (manifest.compressed) {
    self.postMessage({ id: request.id, type: 'phase', phase: 'Decompressing Zstandard data' });
    plaintext = await zstd.decompress(plaintext, request.wasmUrl);
  }
  if (plaintext.length !== manifest.originalSize) {
    throw new Error('Reconstructed file size does not match the sender’s file.');
  }
  self.postMessage({ id: request.id, type: 'phase', phase: 'Verifying SHA-256' });
  const digest = await cryptoService.sha256(plaintext);
  if (!constantTimeEqual(digest, manifest.sha256)) {
    throw new Error('SHA-256 verification failed. The received file was not saved.');
  }
  const resultBuffer = transferableBuffer(plaintext);
  self.postMessage({ id: request.id, type: 'complete', data: resultBuffer }, { transfer: [resultBuffer] });
}

function transferableBuffer(bytes: Uint8Array): ArrayBuffer {
  if (!(bytes.buffer instanceof ArrayBuffer)) {
    throw new TypeError('SharedArrayBuffer data cannot be transferred.');
  }
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}
