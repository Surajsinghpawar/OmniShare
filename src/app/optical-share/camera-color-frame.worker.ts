import { ColorCornerPoint, OpticalColorDecoder } from './optical-color-frame';

interface CameraColorMessage {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayBuffer;
  readonly seedCorners?: ReadonlyArray<ColorCornerPoint>;
  readonly resetTracking?: boolean;
}

const decoder = new OpticalColorDecoder();

self.addEventListener('message', event => {
  try {
    const { width, height, data, seedCorners, resetTracking } = event.data as CameraColorMessage;
    if (resetTracking) {
      decoder.resetTracking();
    }
    const image = { width, height, data: new Uint8ClampedArray(data) };
    const result = decoder.decodeWithMeta(image, seedCorners ?? null);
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
