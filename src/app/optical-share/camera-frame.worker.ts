import { OpticalFrameDecoder } from './optical-frame';
import { OpticalWasmingService, tryDecodeBwFrame } from './optical-wasm-service';

interface CameraImageMessage {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayBuffer;
}

const decoder = new OpticalFrameDecoder();
let wasmService: OpticalWasmingService | null = null;
let bwWasmReady = false;
const wasmBwUrl = '/optical-share/wasm/optical_core_bg.wasm';

self.addEventListener('message', async (event) => {
  try {
    const { width, height, data } = event.data as CameraImageMessage;
    const image = { width, height, data: new Uint8ClampedArray(data) };

    // Lazily create the WASM service on first message
    if (!wasmService) {
      wasmService = new OpticalWasmingService();
    }

    // Try WASM-accelerated decode on first invocation
    if (!bwWasmReady) {
      bwWasmReady = true;
      // Initialize WASM module lazily via the service layer
      // The service handles fetch + init(ArrayBuffer) pattern following zstd.service.ts
      // After init, subsequent decode attempts will use WASM
      wasmService.ensureBwModule(wasmBwUrl).then(() => {
        // B/W WASM module is now initialized - try decode on next frame
      }).catch(err => {
        console.warn('B/W WASM initialization failed, will use TS fallback', err);
        bwWasmReady = false; // reset so TS fallback is used
      });
    }

    // Attempt WASM decode if ready; if WASM returns null, fall back to TS
    let frame: any = null;
    if (bwWasmReady && wasmService) {
      // Use the service's module instance
      const module = wasmService.getBwModuleInstance();
      frame = await tryDecodeBwFrame(image, module);
      if (frame !== null) {
        // WASM succeeded
      } else {
        // WASM returned null (init not ready or failed), fall through to TS
        bwWasmReady = false; // reset so next frame tries init again
      }
    }

    // Fall back to TS OpticalFrameDecoder if WASM didn't succeed
    if (!frame) {
      frame = decoder.decode(image);
    }
    if (frame) {
      const payloadBuffer = new ArrayBuffer(frame.payload.byteLength);
      new Uint8Array(payloadBuffer).set(frame.payload);
      self.postMessage(
        { processed: true, frameId: frame.frameId, payload: payloadBuffer },
        { transfer: [payloadBuffer] },
      );
    } else if (decoder.consumeColorSignalDetected()) {
      self.postMessage({ processed: true, colorSignalDetected: true });
    } else {
      self.postMessage({ processed: true });
    }
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Camera frame processing failed.',
    });
  }
});