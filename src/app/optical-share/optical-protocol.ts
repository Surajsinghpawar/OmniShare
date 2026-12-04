const HEADER_MAGIC = new Uint8Array([0x4f, 0x4c, 0x53, 0x48]);
const PACKET_MAGIC = new Uint8Array([0x4f, 0x50]);
const HEADER_FIXED_LENGTH = 120;
const PACKET_FIXED_LENGTH = 34;
const MAX_METADATA_LENGTH = 1024;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export const PROTOCOL_VERSION = 1;
export const SYMBOL_SIZE = 832;
export const MAX_SYMBOL_SIZE = 2048;
export const PACKET_TYPE_HEADER = 0;
export const PACKET_TYPE_SYMBOL = 1;
export const PBKDF2_ITERATIONS = 310_000;
export const MAX_TRANSFER_SIZE = 100 * 1024 * 1024;

export interface TransferManifest {
  readonly version: number;
  readonly transmissionId: Uint8Array;
  readonly filename: string;
  readonly mimeType: string;
  readonly originalSize: number;
  readonly compressedSize: number;
  readonly encryptedSize: number;
  readonly salt: Uint8Array;
  readonly iv: Uint8Array;
  readonly sha256: Uint8Array;
  readonly symbolSize: number;
  readonly sourcePacketCount: number;
  readonly pbkdf2Iterations: number;
  readonly compressed: boolean;
}

export interface OpticalPacket {
  readonly version: number;
  readonly type: number;
  readonly transmissionId: Uint8Array;
  readonly sequence: number;
  readonly totalPackets: number;
  readonly payload: Uint8Array;
}

export function encodeManifest(manifest: TransferManifest): Uint8Array {
  validateManifest(manifest);
  const encoder = new TextEncoder();
  const filename = encoder.encode(manifest.filename);
  const mimeType = encoder.encode(manifest.mimeType);
  if (filename.length > MAX_METADATA_LENGTH || mimeType.length > MAX_METADATA_LENGTH) {
    throw new RangeError('Filename or MIME type exceeds the protocol metadata limit.');
  }
  const result = new Uint8Array(HEADER_FIXED_LENGTH + filename.length + mimeType.length + 4);
  const view = new DataView(result.buffer);
  result.set(HEADER_MAGIC, 0);
  view.setUint8(4, manifest.version);
  view.setUint8(5, manifest.compressed ? 1 : 0);
  result.set(manifest.transmissionId, 6);
  view.setUint16(22, filename.length);
  view.setUint16(24, mimeType.length);
  view.setBigUint64(26, BigInt(manifest.originalSize));
  view.setBigUint64(34, BigInt(manifest.compressedSize));
  view.setBigUint64(42, BigInt(manifest.encryptedSize));
  result.set(manifest.salt, 50);
  result.set(manifest.iv, 66);
  result.set(manifest.sha256, 78);
  view.setUint16(110, manifest.symbolSize);
  view.setUint32(112, manifest.sourcePacketCount);
  view.setUint32(116, manifest.pbkdf2Iterations);
  result.set(filename, HEADER_FIXED_LENGTH);
  result.set(mimeType, HEADER_FIXED_LENGTH + filename.length);
  view.setUint32(result.length - 4, crc32(result.subarray(0, result.length - 4)));
  return result;
}

export function decodeManifest(data: Uint8Array): TransferManifest {
  if (data.length < HEADER_FIXED_LENGTH + 4 || !matches(data, HEADER_MAGIC)) {
    throw new Error('Invalid optical transfer manifest.');
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const filenameLength = view.getUint16(22);
  const mimeLength = view.getUint16(24);
  const expectedLength = HEADER_FIXED_LENGTH + filenameLength + mimeLength + 4;
  if (filenameLength > MAX_METADATA_LENGTH || mimeLength > MAX_METADATA_LENGTH || data.length !== expectedLength) {
    throw new Error('Invalid optical transfer manifest length.');
  }
  const storedCrc = view.getUint32(data.length - 4);
  if (storedCrc !== crc32(data.subarray(0, data.length - 4))) {
    throw new Error('Manifest checksum mismatch.');
  }

  const originalSize = readSafeSize(view, 26);
  const compressedSize = readSafeSize(view, 34);
  const encryptedSize = readSafeSize(view, 42);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const filename = decoder.decode(data.subarray(HEADER_FIXED_LENGTH, HEADER_FIXED_LENGTH + filenameLength));
  const mimeStart = HEADER_FIXED_LENGTH + filenameLength;
  const mimeType = decoder.decode(data.subarray(mimeStart, mimeStart + mimeLength));
  const manifest: TransferManifest = {
    version: view.getUint8(4),
    compressed: (view.getUint8(5) & 1) !== 0,
    transmissionId: data.slice(6, 22),
    filename,
    mimeType,
    originalSize,
    compressedSize,
    encryptedSize,
    salt: data.slice(50, 66),
    iv: data.slice(66, 78),
    sha256: data.slice(78, 110),
    symbolSize: view.getUint16(110),
    sourcePacketCount: view.getUint32(112),
    pbkdf2Iterations: view.getUint32(116),
  };
  validateManifest(manifest);
  return manifest;
}

export function encodePacket(packet: OpticalPacket): Uint8Array {
  if (packet.transmissionId.length !== 16 || packet.payload.length > 0xffff ||
      !Number.isInteger(packet.sequence) || packet.sequence < 0 ||
      !Number.isInteger(packet.totalPackets) || packet.totalPackets < 1) {
    throw new RangeError('Invalid optical packet fields.');
  }
  const result = new Uint8Array(PACKET_FIXED_LENGTH + packet.payload.length);
  const view = new DataView(result.buffer);
  result.set(PACKET_MAGIC, 0);
  view.setUint8(2, packet.version);
  view.setUint8(3, packet.type);
  result.set(packet.transmissionId, 4);
  view.setUint32(20, packet.sequence);
  view.setUint32(24, packet.totalPackets);
  view.setUint16(28, packet.payload.length);
  result.set(packet.payload, 30);
  view.setUint32(result.length - 4, crc32(result.subarray(0, result.length - 4)));
  return result;
}

export function decodePacket(data: Uint8Array): OpticalPacket {
  if (data.length < PACKET_FIXED_LENGTH || !matches(data, PACKET_MAGIC)) {
    throw new Error('Invalid optical packet.');
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const payloadLength = view.getUint16(28);
  if (data.length !== PACKET_FIXED_LENGTH + payloadLength) {
    throw new Error('Optical packet length mismatch.');
  }
  if (view.getUint32(data.length - 4) !== crc32(data.subarray(0, data.length - 4))) {
    throw new Error('Optical packet checksum mismatch.');
  }
  const packet: OpticalPacket = {
    version: view.getUint8(2),
    type: view.getUint8(3),
    transmissionId: data.slice(4, 20),
    sequence: view.getUint32(20),
    totalPackets: view.getUint32(24),
    payload: data.slice(30, data.length - 4),
  };
  if (packet.version !== PROTOCOL_VERSION || packet.totalPackets < 1) {
    throw new Error('Unsupported or invalid optical packet.');
  }
  return packet;
}

export function splitManifest(manifest: Uint8Array, payloadSize = SYMBOL_SIZE): Uint8Array[] {
  if (!Number.isInteger(payloadSize) || payloadSize < 1) {
    throw new RangeError('Manifest packet payload size must be positive.');
  }
  const count = Math.ceil(manifest.length / payloadSize);
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < manifest.length; offset += payloadSize) {
    chunks.push(manifest.slice(offset, offset + payloadSize));
  }
  if (chunks.length !== count) {
    throw new Error('Unable to split transfer manifest.');
  }
  return chunks;
}

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function validateManifest(manifest: TransferManifest): void {
  if (manifest.version !== PROTOCOL_VERSION || manifest.transmissionId.length !== 16 ||
      manifest.salt.length !== 16 || manifest.iv.length !== 12 || manifest.sha256.length !== 32 ||
      !Number.isSafeInteger(manifest.originalSize) || manifest.originalSize < 0 ||
      !Number.isSafeInteger(manifest.compressedSize) || manifest.compressedSize < 0 ||
      !Number.isSafeInteger(manifest.encryptedSize) || manifest.encryptedSize < 16 ||
      manifest.originalSize > MAX_TRANSFER_SIZE || manifest.compressedSize > MAX_TRANSFER_SIZE ||
      manifest.encryptedSize !== manifest.compressedSize + 16 ||
      !Number.isInteger(manifest.symbolSize) || manifest.symbolSize < 1 ||
      !Number.isInteger(manifest.sourcePacketCount) || manifest.sourcePacketCount < 1 ||
      manifest.sourcePacketCount !== Math.ceil(manifest.encryptedSize / manifest.symbolSize) ||
      manifest.sourcePacketCount > Math.ceil((MAX_TRANSFER_SIZE + 16) / manifest.symbolSize) ||
      !Number.isInteger(manifest.pbkdf2Iterations) || manifest.pbkdf2Iterations < 100_000 ||
      manifest.pbkdf2Iterations > 2_000_000) {
    throw new Error('Invalid or unsupported transfer manifest fields.');
  }
}

function readSafeSize(view: DataView, offset: number): number {
  const value = view.getBigUint64(offset);
  if (value > MAX_SAFE_BIGINT) {
    throw new RangeError('Transfer size exceeds this browser’s safe integer limit.');
  }
  return Number(value);
}

function matches(data: Uint8Array, magic: Uint8Array): boolean {
  return magic.every((byte, index) => data[index] === byte);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < table.length; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) {
      value = (value & 1) ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();
