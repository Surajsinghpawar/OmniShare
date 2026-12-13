import { ColorCornerPoint, OpticalColorDecoder } from './optical-color-frame';
import { OpticalWasmingService, tryDecodeColorFrame } from './optical-wasm-service';

interface CameraColorMessage {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayBuffer;
  readonly seedCorners?: ReadonlyArray<ColorCornerPoint>;
  readonly resetTracking?: boolean;
}

const decoder = new OpticalColorDecoder();
let wasmService: OpticalWasmingService | null = null;
let colorWasmReady = false;
const wasmColorUrl = '/optical-share/wasm/optical_core_bg.wasm';

self.addEventListener('message', async event => {
  try {
    const { width, height, data, seedCorners, resetTracking } = event.data as CameraColorMessage;
    if (resetTracking) {
      decoder.resetTracking();
    }
    const image = { width, height, data: new Uint8ClampedArray(data) };

    // Lazily create the WASM service on first message
    if (!wasmService) {
      wasmService = new OpticalWasmingService();
    }

    // Try WASM-accelerated decode on first invocation
    if (!colorWasmReady) {
      colorWasmReady = true;
      // Initialize WASM module lazily via the service layer
      // The service handles fetch + init(ArrayBuffer) pattern following zstd.service.ts
      // After init, subsequent decode attempts will use WASM
      wasmService.ensureColorModule(wasmColorUrl).then(() => {
        // Color WASM module is now initialized - try decode on next frame
      }).catch(err => {
        console.warn('Color WASM initialization failed, will use TS fallback', err);
        colorWasmReady = false; // reset so TS fallback is used
      });
    }

    // Attempt WASM decode if ready; if WASM returns null, fall back to TS
    let result: any = null;
    if (colorWasmReady && wasmService) {
      // Use the service's module instance
      const module = wasmService.getColorModuleInstance();
      result = await tryDecodeColorFrame(image, module);
      if (result !== null) {
        // WASM succeeded
      } else {
        // WASM returned null (init not ready or failed), fall through to TS
        colorWasmReady = false; // reset so next frame tries init again
      }
    }

    // Fall back to TS OpticalColorDecoder if WASM didn't succeed
    if (!result) {
      result = decoder.decodeWithMeta(image, seedCorners ?? null);
    }
    if (result.frame) {
      const payloadBuffer = new ArrayBuffer(result.frame.payload.byteLength);
      new Uint8Array(payloadBuffer).set(result.frame.payload);
      self.postMessage(
        {
          processed: true,
          frameId: result.frame.frameId,
          payload: payloadBuffer,
          corners: result.corners,
          profileId: result.profileId,
        },
        { transfer: [payloadBuffer] },
      );
    } else {
      self.postMessage({
        processed: true,
        corners: result.corners,
        profileId: result.profileId,
        bwSignalDetected: decoder.consumeBwSignalDetected(),
      });
    }
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Color camera frame processing failed.',
    });
  }
});