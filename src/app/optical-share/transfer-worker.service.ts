import { Injectable } from '@angular/core';
import { SYMBOL_SIZE, TransferManifest } from './optical-protocol';

export interface PreparedTransfer {
  readonly manifest: TransferManifest;
  readonly manifestBytes: Uint8Array;
  readonly encrypted: Uint8Array;
}

@Injectable({ providedIn: 'root' })
export class TransferWorkerService {
  private nextId = 1;
  private readonly activeRequests = new Map<number, {
    readonly kind: 'prepare' | 'decrypt';
    readonly cancel: () => void;
  }>();

  async prepare(
    file: File,
    passphrase: string,
    onPhase: (phase: string) => void,
    symbolSize = SYMBOL_SIZE,
  ): Promise<PreparedTransfer> {
    const response = await this.request(
      { type: 'prepare', file, passphrase, symbolSize },
      onPhase,
      'prepared',
      'prepare',
    ) as { manifest: TransferManifest; manifestBytes: ArrayBuffer; encrypted: ArrayBuffer };
    return {
      manifest: response.manifest,
      manifestBytes: new Uint8Array(response.manifestBytes),
      encrypted: new Uint8Array(response.encrypted),
    };
  }

  async decrypt(
    manifest: TransferManifest,
    encrypted: Uint8Array,
    passphrase: string,
    onPhase: (phase: string) => void,
  ): Promise<Uint8Array> {
    const response = await this.request(
      { type: 'decrypt', manifest, encrypted: encrypted.buffer, passphrase },
      onPhase,
      'complete',
      'decrypt',
      [encrypted.buffer],
    ) as { data: ArrayBuffer };
    return new Uint8Array(response.data);
  }

  cancelPending(kind: 'prepare' | 'decrypt'): void {
    for (const [id, request] of this.activeRequests) {
      if (request.kind === kind) {
        request.cancel();
        this.activeRequests.delete(id);
      }
    }
  }

  private request(
    payload: Record<string, unknown>,
    onPhase: (phase: string) => void,
    expectedType: string,
    kind: 'prepare' | 'decrypt',
    transfer: Transferable[] = [],
  ): Promise<Record<string, unknown>> {
    const worker = new Worker(new URL('./transfer.worker', import.meta.url), { type: 'module' });
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = (): void => {
        if (!settled) {
          settled = true;
          this.activeRequests.delete(id);
          worker.terminate();
        }
      };
      const fail = (error: Error): void => {
        if (!settled) {
          cleanup();
          reject(error);
        }
      };
      this.activeRequests.set(id, {
        kind,
        cancel: () => fail(new Error('Transfer processing was cancelled.')),
      });
      worker.addEventListener('message', event => {
        const response = event.data as Record<string, unknown>;
        if (response['id'] !== id) {
          return;
        }
        if (response['type'] === 'phase' && typeof response['phase'] === 'string') {
          onPhase(response['phase']);
          return;
        }
        if (response['type'] === 'error') {
          fail(new Error(String(response['message'])));
          return;
        }
        if (response['type'] === expectedType) {
          if (!settled) {
            cleanup();
            resolve(response);
          }
        }
      });
      worker.addEventListener('error', event => {
        fail(new Error(`Transfer worker failed: ${event.message}`));
      }, { once: true });
      try {
        const wasmUrl = new URL('assets/zstd.wasm', document.baseURI).href;
        worker.postMessage({ ...payload, id, wasmUrl }, transfer);
      } catch (error) {
        fail(error instanceof Error ? error : new Error('Unable to start the transfer worker.'));
      }
    });
  }
}
