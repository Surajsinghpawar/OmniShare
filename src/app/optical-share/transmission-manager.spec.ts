import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreparedTransfer, TransferWorkerService } from './transfer-worker.service';
import { TransmissionManager, coprimeStride } from './transmission-manager';
import { ReceiverManager } from './receiver-manager';
import { OPTICAL_HEIGHT, OPTICAL_WIDTH } from './optical-frame';
import { PACKET_TYPE_HEADER, PACKET_TYPE_SYMBOL, PBKDF2_ITERATIONS, PROTOCOL_VERSION, SYMBOL_SIZE, TransferManifest, encodeManifest, encodePacket } from './optical-protocol';

describe('TransmissionManager', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('starts sending source data immediately after the first header frame', async () => {
    const manifest: TransferManifest = {
      version: PROTOCOL_VERSION,
      transmissionId: new Uint8Array(16).fill(1),
      filename: 'sample.txt',
      mimeType: 'text/plain',
      originalSize: 0,
      compressedSize: 0,
      encryptedSize: 16,
      salt: new Uint8Array(16).fill(2),
      iv: new Uint8Array(12).fill(3),
      sha256: new Uint8Array(32).fill(4),
      symbolSize: SYMBOL_SIZE,
      sourcePacketCount: 1,
      pbkdf2Iterations: 310_000,
      compressed: false,
    };
    const prepared: PreparedTransfer = {
      manifest,
      manifestBytes: encodeManifest(manifest),
      encrypted: new Uint8Array(16),
    };
    const callbacks: FrameRequestCallback[] = [];
    let callbackId = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callbacks.push(callback);
      return ++callbackId;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    const context = { fillStyle: '', fillRect: () => undefined };
    const canvas = {
      width: OPTICAL_WIDTH,
      height: OPTICAL_HEIGHT,
      getContext: () => context,
    } as unknown as HTMLCanvasElement;
    const manager = new TransmissionManager(new StubTransferWorker(prepared));

    await manager.prepare(new Blob([]) as File, 'a sufficiently long passphrase');
    manager.start(canvas);
    callbacks.shift()?.(45);
    callbacks.shift()?.(90);

    expect(manager.sourcePacketsSent()).toBe(1);
    manager.clearPrepared();
    expect(manager.status()).toBe('idle');
    expect(manager.manifest()).toBeNull();
    expect(manager.framesSent()).toBe(0);
    manager.dispose();
  });

  it('maintains exact target frame rate on 60Hz vsync ticks and supports switching fps', async () => {
    const manifest: TransferManifest = {
      version: PROTOCOL_VERSION,
      transmissionId: new Uint8Array(16).fill(3),
      filename: 'timing.bin',
      mimeType: 'application/octet-stream',
      originalSize: 0,
      compressedSize: 0,
      encryptedSize: 16,
      salt: new Uint8Array(16).fill(4),
      iv: new Uint8Array(12).fill(5),
      sha256: new Uint8Array(32).fill(6),
      symbolSize: SYMBOL_SIZE,
      sourcePacketCount: 1,
      pbkdf2Iterations: 310_000,
      compressed: false,
    };
    const prepared: PreparedTransfer = {
      manifest,
      manifestBytes: encodeManifest(manifest),
      encrypted: new Uint8Array(16),
    };
    const callbacks: FrameRequestCallback[] = [];
    let callbackId = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callbacks.push(callback);
      return ++callbackId;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    const context = { fillStyle: '', fillRect: () => undefined };
    const canvas = {
      width: OPTICAL_WIDTH,
      height: OPTICAL_HEIGHT,
      getContext: () => context,
    } as unknown as HTMLCanvasElement;
    const manager = new TransmissionManager(new StubTransferWorker(prepared));

    await manager.prepare(new Blob([]) as File, 'a sufficiently long passphrase');
    manager.setFrameRate(20);
    manager.start(canvas);

    // Simulate 1 second of 60Hz ticks with slight 0.2ms jitter (e.g. 49.8ms instead of 50.0ms)
    for (let tick = 0; tick < 60; tick++) {
      callbacks.shift()?.(tick * (1000 / 60) - 0.2);
    }
    expect(manager.framesSent()).toBe(20);

    manager.setFrameRate(30);
    const before30 = manager.framesSent();
    for (let tick = 60; tick < 120; tick++) {
      callbacks.shift()?.(tick * (1000 / 60) - 0.2);
    }
    expect(manager.framesSent() - before30).toBe(30);
    manager.dispose();
  });

  it('resets status back to idle when clearing a prepared or stopped transfer', async () => {
    const manifest: TransferManifest = {
      version: PROTOCOL_VERSION,
      transmissionId: new Uint8Array(16).fill(5),
      filename: 'next.txt',
      mimeType: 'text/plain',
      originalSize: 0,
      compressedSize: 0,
      encryptedSize: 16,
      salt: new Uint8Array(16).fill(6),
      iv: new Uint8Array(12).fill(7),
      sha256: new Uint8Array(32).fill(8),
      symbolSize: SYMBOL_SIZE,
      sourcePacketCount: 1,
      pbkdf2Iterations: 310_000,
      compressed: false,
    };
    const prepared: PreparedTransfer = {
      manifest,
      manifestBytes: encodeManifest(manifest),
      encrypted: new Uint8Array(16),
    };
    const manager = new TransmissionManager(new StubTransferWorker(prepared));

    await manager.prepare(new Blob([]) as File, 'a sufficiently long passphrase');
    expect(manager.status()).toBe('ready');

    manager.clearPrepared();
    expect(manager.status()).toBe('idle');
    expect(manager.manifest()).toBeNull();
  });

  it('produces a coprime golden-ratio stride covering every packet index without duplicates', () => {
    for (const count of [1, 2, 16, 150, 1550]) {
      const stride = coprimeStride(count);
      const visited = new Set<number>();
      for (let i = 0; i < count; i++) {
        visited.add((i * stride) % count);
      }
      expect(visited.size).toBe(count);
    }
  });

  it('resets receiver back to idle from complete so Receive another restores camera scanning', async () => {
    const manifest: TransferManifest = {
      version: PROTOCOL_VERSION,
      transmissionId: new Uint8Array(16).fill(9),
      filename: 'done.txt',
      mimeType: 'text/plain',
      originalSize: 4,
      compressedSize: 4,
      encryptedSize: 20,
      salt: new Uint8Array(16).fill(1),
      iv: new Uint8Array(12).fill(2),
      sha256: new Uint8Array(32).fill(3),
      symbolSize: SYMBOL_SIZE,
      sourcePacketCount: 1,
      pbkdf2Iterations: PBKDF2_ITERATIONS,
      compressed: false,
    };
    const worker = new StubTransferWorker({
      manifest,
      manifestBytes: encodeManifest(manifest),
      encrypted: new Uint8Array(16),
    });
    const receiver = new ReceiverManager(worker);
    receiver.start('test-passphrase');
    receiver.acceptFrame({
      frameId: 0,
      payload: encodePacket({
        version: PROTOCOL_VERSION,
        type: PACKET_TYPE_HEADER,
        transmissionId: manifest.transmissionId,
        sequence: 0,
        totalPackets: 1,
        payload: encodeManifest(manifest),
      }),
    });
    receiver.acceptFrame({
      frameId: 1,
      payload: encodePacket({
        version: PROTOCOL_VERSION,
        type: PACKET_TYPE_SYMBOL,
        transmissionId: manifest.transmissionId,
        sequence: 0,
        totalPackets: 1,
        payload: new Uint8Array(SYMBOL_SIZE),
      }),
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(receiver.status()).toBe('complete');
    expect(receiver.result()).not.toBeNull();

    receiver.reset();
    expect(receiver.status()).toBe('idle');
    expect(receiver.manifest()).toBeNull();
    expect(receiver.result()).toBeNull();
    expect(receiver.bufferedEquations()).toBe(0);
    expect(receiver.scanFps()).toBeNull();
  });

  it('computes live scanFps over recent scan timestamps without startup drag', () => {
    let nowMs = 10_000;
    vi.stubGlobal('performance', { now: () => nowMs });
    const worker = new StubTransferWorker({
      manifest: {
        version: PROTOCOL_VERSION,
        transmissionId: new Uint8Array(16).fill(1),
        filename: 'fps.bin',
        mimeType: 'application/octet-stream',
        originalSize: 4,
        compressedSize: 4,
        encryptedSize: 20,
        salt: new Uint8Array(16),
        iv: new Uint8Array(12),
        sha256: new Uint8Array(32),
        symbolSize: SYMBOL_SIZE,
        sourcePacketCount: 1,
        pbkdf2Iterations: PBKDF2_ITERATIONS,
        compressed: false,
      },
      manifestBytes: new Uint8Array(0),
      encrypted: new Uint8Array(16),
    });
    const receiver = new ReceiverManager(worker);
    receiver.start('test-passphrase');
    // Simulate a 3-second camera startup gap followed by steady 25 fps scans
    nowMs += 3000;
    for (let i = 0; i < 20; i++) {
      nowMs += 40;
      receiver.recordScannedFrame();
    }
    expect(receiver.scanFps()).toBe(25);
    receiver.reset();
    expect(receiver.scanFps()).toBeNull();
  });

  it('caps recoveryPercent below 100 while still receiving large transfers', async () => {
    const sourcePacketCount = 7641;
    const symbolSize = 128;
    const encryptedSize = sourcePacketCount * symbolSize;
    const manifest: TransferManifest = {
      version: PROTOCOL_VERSION,
      transmissionId: new Uint8Array(16).fill(11),
      filename: 'large.bin',
      mimeType: 'application/octet-stream',
      originalSize: encryptedSize - 16,
      compressedSize: encryptedSize - 16,
      encryptedSize,
      salt: new Uint8Array(16).fill(1),
      iv: new Uint8Array(12).fill(2),
      sha256: new Uint8Array(32).fill(3),
      symbolSize,
      sourcePacketCount,
      pbkdf2Iterations: PBKDF2_ITERATIONS,
      compressed: false,
    };
    const worker = new StubTransferWorker({
      manifest,
      manifestBytes: encodeManifest(manifest),
      encrypted: new Uint8Array(encryptedSize),
    });
    const receiver = new ReceiverManager(worker);
    receiver.start('test-passphrase');
    receiver.acceptFrame({
      frameId: 0,
      payload: encodePacket({
        version: PROTOCOL_VERSION,
        type: PACKET_TYPE_HEADER,
        transmissionId: manifest.transmissionId,
        sequence: 0,
        totalPackets: 1,
        payload: encodeManifest(manifest),
      }),
    });

    const zeroPayload = new Uint8Array(symbolSize);
    for (let seq = 0; seq < sourcePacketCount - 1; seq++) {
      receiver.acceptFrame({
        frameId: seq + 1,
        payload: encodePacket({
          version: PROTOCOL_VERSION,
          type: PACKET_TYPE_SYMBOL,
          transmissionId: manifest.transmissionId,
          sequence: seq,
          totalPackets: sourcePacketCount,
          payload: zeroPayload,
        }),
      });
    }

    expect(receiver.status()).toBe('receiving');
    expect(receiver.effectivePackets()).toBe(7640);
    expect(receiver.recoveryPercent()).toBeLessThanOrEqual(99);

    receiver.acceptFrame({
      frameId: sourcePacketCount,
      payload: encodePacket({
        version: PROTOCOL_VERSION,
        type: PACKET_TYPE_SYMBOL,
        transmissionId: manifest.transmissionId,
        sequence: sourcePacketCount - 1,
        totalPackets: sourcePacketCount,
        payload: zeroPayload,
      }),
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(receiver.status()).toBe('complete');
    expect(receiver.recoveryPercent()).toBe(100);
  });
});

class StubTransferWorker extends TransferWorkerService {
  constructor(private readonly prepared: PreparedTransfer) {
    super();
  }

  override async prepare(
    _file: File,
    _passphrase: string,
    _onPhase: (phase: string) => void,
  ): Promise<PreparedTransfer> {
    return this.prepared;
  }

  override async decrypt(): Promise<Uint8Array> {
    return new Uint8Array([1, 2, 3, 4]);
  }

  override cancelPending(_kind: 'prepare' | 'decrypt'): void {}
}
