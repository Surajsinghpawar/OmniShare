import { createHash } from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
export const MAX_WS_FRAME_BYTES = 4 * 1024 * 1024;

export function computeWebSocketAccept(clientKey) {
  return createHash('sha1').update(`${clientKey.trim()}${WS_GUID}`).digest('base64');
}

export function encodeWsFrame(opcode, payload = Buffer.alloc(0)) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, data]);
}

export class WsFrameParser {
  constructor(maxFrameBytes = MAX_WS_FRAME_BYTES) {
    this.maxFrameBytes = maxFrameBytes;
    this.buffer = Buffer.alloc(0);
    this.fragOpcode = null;
    this.fragChunks = [];
    this.fragLength = 0;
  }

  push(chunk) {
    this.buffer = this.buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.buffer, chunk]);
    const frames = [];

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) break;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) break;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(this.maxFrameBytes)) {
          throw new RangeError('WebSocket frame exceeds maximum allowed size.');
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > this.maxFrameBytes) {
        throw new RangeError('WebSocket frame exceeds maximum allowed size.');
      }

      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) {
        break;
      }

      let payload = this.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ mask[i & 3];
        }
        payload = unmasked;
      } else {
        payload = Buffer.from(payload);
      }

      this.buffer = this.buffer.subarray(offset + maskLen + payloadLen);

      // Control frames (ping, pong, close) must not be fragmented.
      if (opcode >= 0x8) {
        frames.push({ opcode, payload });
        continue;
      }

      if (opcode !== 0x0) {
        if (this.fragOpcode !== null) {
          throw new Error('Unexpected new WebSocket message before previous fragmented message ended.');
        }
        if (fin) {
          frames.push({ opcode, payload });
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
          this.fragLength = payload.length;
        }
      } else {
        if (this.fragOpcode === null) {
          throw new Error('Unexpected continuation frame.');
        }
        this.fragLength += payload.length;
        if (this.fragLength > this.maxFrameBytes) {
          throw new RangeError('Fragmented WebSocket message exceeds maximum allowed size.');
        }
        this.fragChunks.push(payload);
        if (fin) {
          frames.push({ opcode: this.fragOpcode, payload: Buffer.concat(this.fragChunks) });
          this.fragOpcode = null;
          this.fragChunks = [];
          this.fragLength = 0;
        }
      }
    }

    return frames;
  }
}
