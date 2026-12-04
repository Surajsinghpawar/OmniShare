import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreparedTransfer, TransferWorkerService } from './transfer-worker.service';
import { TransmissionManager, coprimeStride } from './transmission-manager';
import { OPTICAL_HEIGHT, OPTICAL_WIDTH } from './optical-frame';
import { PROTOCOL_VERSION, SYMBOL_SIZE, TransferManifest, encodeManifest } from './optical-protocol';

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

  override cancelPending(_kind: 'prepare' | 'decrypt'): void {}
}
