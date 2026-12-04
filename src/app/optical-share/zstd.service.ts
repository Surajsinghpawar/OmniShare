import { Injectable } from '@angular/core';
import { compress, decompress, init } from '@bokuweb/zstd-wasm';

@Injectable({ providedIn: 'root' })
export class ZstdService {
  private initialization: Promise<void> | null = null;

  async compress(data: Uint8Array, wasmUrl: string, level = 3): Promise<Uint8Array> {
    await this.initialize(wasmUrl);
    return compress(data, level);
  }

  async decompress(data: Uint8Array, wasmUrl: string): Promise<Uint8Array> {
    await this.initialize(wasmUrl);
    return decompress(data);
  }

  private initialize(wasmUrl: string): Promise<void> {
    const initWithBinary = init as (binary: ArrayBuffer) => Promise<void>;
    this.initialization ??= fetch(wasmUrl).then(async response => {
      if (!response.ok) {
        throw new Error(`Zstandard WASM request failed (${response.status}): ${wasmUrl}`);
      }
      await initWithBinary(await response.arrayBuffer());
    }).catch(error => {
      this.initialization = null;
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Unable to initialize the bundled Zstandard codec from ${wasmUrl}: ${detail}`, {
        cause: error,
      });
    });
    return this.initialization;
  }
}
