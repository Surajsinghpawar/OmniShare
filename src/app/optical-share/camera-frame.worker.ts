import { OpticalFrameDecoder } from './optical-frame';

interface CameraImageMessage {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayBuffer;
}

const decoder = new OpticalFrameDecoder();

self.addEventListener('message', event => {
  try {
    const { width, height, data } = event.data as CameraImageMessage;
    const image = { width, height, data: new Uint8ClampedArray(data) };
    const frame = decoder.decode(image);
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
