import { describe, expect, it } from 'vitest';
import { WsFrameParser, computeWebSocketAccept, encodeWsFrame } from '../../../server/ws-codec.mjs';

function maskClientFrame(opcode: number, payload: Buffer, fin = true): Buffer {
  const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const masked = Buffer.allocUnsafe(payload.length);
  for (let i = 0; i < payload.length; i++) {
    masked[i] = payload[i] ^ mask[i & 3];
  }
  const len = payload.length;
  const firstByte = (fin ? 0x80 : 0x00) | opcode;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([firstByte, 0x80 | len]);
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = firstByte;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = firstByte;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, mask, masked]);
}

describe('ws-codec', () => {
  it('computes RFC 6455 Sec-WebSocket-Accept', () => {
    expect(computeWebSocketAccept('dGhlIHNhbXBsZSBub25jZQ==')).toBe('s3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
  });

  it('encodes and parses masked text and large binary frames across split chunks', () => {
    const parser = new WsFrameParser();
    const textRaw = maskClientFrame(0x1, Buffer.from('{"type":"create-room"}'));
    const binPayload = Buffer.alloc(70_000, 0xab);
    const binRaw = maskClientFrame(0x2, binPayload);

    const combined = Buffer.concat([textRaw, binRaw]);
    const part1 = parser.push(combined.subarray(0, 10));
    const part2 = parser.push(combined.subarray(10, 500));
    const part3 = parser.push(combined.subarray(500));

    const all = [...part1, ...part2, ...part3];
    expect(all.length).toBe(2);
    expect(all[0].opcode).toBe(0x1);
    expect(all[0].payload.toString('utf8')).toBe('{"type":"create-room"}');
    expect(all[1].opcode).toBe(0x2);
    expect(all[1].payload.equals(binPayload)).toBe(true);

    const encoded = encodeWsFrame(0x2, binPayload);
    expect(encoded[0]).toBe(0x82);
    expect(encoded[1]).toBe(127);
  });

  it('reassembles fragmented frames', () => {
    const parser = new WsFrameParser();
    const f1 = maskClientFrame(0x1, Buffer.from('hello '), false);
    const f2 = maskClientFrame(0x0, Buffer.from('world'), true);
    const frames = parser.push(Buffer.concat([f1, f2]));
    expect(frames.length).toBe(1);
    expect(frames[0].payload.toString('utf8')).toBe('hello world');
  });
});
