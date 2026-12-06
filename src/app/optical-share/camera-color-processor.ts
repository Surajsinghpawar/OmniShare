import { Injectable } from '@angular/core';
import {
  ColorCornerPoint,
  ColorPixelImage,
  DecodedColorFrame,
  OpticalColorDecoder,
  OpticalColorDensity,
} from './optical-color-frame';

const SCAN_MAX_DIMENSION = 768;
const ROI_MAX_DIMENSION_HYPER = 720;
const ROI_MAX_DIMENSION_MEGA = 800;
const ROI_MAX_DIMENSION_MAX = 920;
const ROI_PADDING_RATIO = 0.18;
const ROI_LOST_RESET_FRAMES = 20;
const ROI_DECODE_MISS_RESET_FRAMES = 36;

interface VideoCropRect {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

interface CapturedColorFrame {
  readonly image: ColorPixelImage;
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  readonly dstW: number;
  readonly dstH: number;
  readonly seedCorners?: ReadonlyArray<ColorCornerPoint>;
  readonly resetTracking?: boolean;
}

@Injectable({ providedIn: 'root' })
export class CameraColorProcessor {
  private worker: Worker | null = null;
  private video: HTMLVideoElement | null = null;
  private captureCanvas: HTMLCanvasElement | null = null;
  private captureContext: CanvasRenderingContext2D | null = null;
  private readonly decoder = new OpticalColorDecoder();
  private frameCallbackId: number | null = null;
  private timeoutId: number | null = null;
  private busy = false;
  private pendingCapture = false;
  private stopped = true;
  private digitalZoom = 1;

  private roiCrop: VideoCropRect | null = null;
  private lastCropUsed: VideoCropRect | null = null;
  private lastVideoCorners: ReadonlyArray<ColorCornerPoint> | null = null;
  private activeProfile: OpticalColorDensity | null = null;
  private lastVideoWidth = 0;
  private lastVideoHeight = 0;
  private lostCornerFrames = 0;
  private roiMissFrames = 0;

  setDigitalZoom(factor: number): void {
    this.digitalZoom = Math.min(3, Math.max(1, factor));
    this.roiCrop = null;
    this.lastCropUsed = null;
    this.lastVideoCorners = null;
    this.activeProfile = null;
    this.lostCornerFrames = 0;
    this.roiMissFrames = 0;
  }

  start(
    video: HTMLVideoElement,
    onFrame: (frame: DecodedColorFrame) => void,
    onError: (message: string) => void,
    onProcessed: () => void,
    onBwSignalDetected?: () => void,
  ): void {
    this.stop();
    this.stopped = false;
    this.video = video;
    this.decoder.reset();
    let inFlightCapture: { sx: number; sy: number; sw: number; sh: number; dstW: number; dstH: number } | null = null;
    let latestPresentedFrame = -1;
    let dispatchedPresentedFrame = -2;

    if (typeof Worker !== 'undefined') {
      try {
        const worker = new Worker(new URL('./camera-color-frame.worker', import.meta.url), { type: 'module' });
        this.worker = worker;
        worker.addEventListener('message', event => {
          if (this.worker !== worker) {
            return;
          }
          this.busy = false;
          const captureMeta = inFlightCapture;
          inFlightCapture = null;
          const response = event.data as {
            processed?: boolean;
            frameId?: number;
            payload?: ArrayBuffer;
            corners?: ReadonlyArray<ColorCornerPoint> | null;
            profileId?: OpticalColorDensity;
            bwSignalDetected?: boolean;
            error?: string;
          };
          if (response.error) {
            onError(response.error);
          } else {
            const hasDecodedFrame = response.frameId !== undefined && !!response.payload;
            if (response.profileId) {
              this.activeProfile = response.profileId;
            }
            if (captureMeta) {
              this.updateRoiFromCorners(response.corners ?? null, captureMeta, hasDecodedFrame);
            }
            if (response.processed) {
              onProcessed();
            }
            if (hasDecodedFrame && response.frameId !== undefined && response.payload) {
              onFrame({ frameId: response.frameId, payload: new Uint8Array(response.payload) });
            } else if (response.bwSignalDetected) {
              onBwSignalDetected?.();
            }
          }
          if (this.pendingCapture && !this.stopped) {
            this.pendingCapture = false;
            dispatchFrame();
          }
        });
        worker.addEventListener('error', event => {
          event.preventDefault();
          worker.terminate();
          if (this.worker !== worker) {
            return;
          }
          this.worker = null;
          this.busy = false;
          inFlightCapture = null;
        });
      } catch {
        this.worker = null;
      }
    }

    const dispatchFrame = (): void => {
      if (this.stopped || this.busy ||
          latestPresentedFrame === dispatchedPresentedFrame ||
          video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
          video.videoWidth <= 0 || video.videoHeight <= 0) {
        return;
      }
      dispatchedPresentedFrame = latestPresentedFrame;
      this.busy = true;
      let captured: CapturedColorFrame;
      try {
        captured = this.captureVideoFrame(video);
      } catch (error) {
        this.busy = false;
        onError(error instanceof Error ? error.message : 'Unable to read a color camera frame.');
        return;
      }
      inFlightCapture = {
        sx: captured.sx,
        sy: captured.sy,
        sw: captured.sw,
        sh: captured.sh,
        dstW: captured.dstW,
        dstH: captured.dstH,
      };
      if (this.worker) {
        this.worker.postMessage(
          {
            width: captured.image.width,
            height: captured.image.height,
            data: captured.image.data.buffer,
            seedCorners: captured.seedCorners,
            resetTracking: captured.resetTracking,
          },
          [captured.image.data.buffer],
        );
      } else {
        this.processOnMainThread(captured, onFrame, onProcessed, onError, onBwSignalDetected);
      }
    };

    const capture = (_now?: DOMHighResTimeStamp, metadata?: { presentedFrames?: number }): void => {
      if (this.stopped) {
        return;
      }
      if (typeof metadata?.presentedFrames === 'number') {
        latestPresentedFrame = metadata.presentedFrames;
      } else if (metadata !== undefined || typeof video.requestVideoFrameCallback !== 'function') {
        latestPresentedFrame++;
      }
      if (this.busy) {
        this.pendingCapture = true;
      } else {
        this.pendingCapture = false;
        dispatchFrame();
      }
      if (typeof video.requestVideoFrameCallback === 'function') {
        this.frameCallbackId = video.requestVideoFrameCallback(capture);
      } else {
        this.timeoutId = window.setTimeout(() => capture(), 16);
      }
    };
    capture();
  }

  stop(): void {
    this.stopped = true;
    this.pendingCapture = false;
    if (this.frameCallbackId !== null) {
      if (this.video && typeof this.video.cancelVideoFrameCallback === 'function') {
        this.video.cancelVideoFrameCallback(this.frameCallbackId);
      }
      this.frameCallbackId = null;
    }
    if (this.timeoutId !== null) {
      window.clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    this.worker?.terminate();
    this.worker = null;
    this.video = null;
    this.captureCanvas = null;
    this.captureContext = null;
    this.roiCrop = null;
    this.lastCropUsed = null;
    this.lastVideoCorners = null;
    this.activeProfile = null;
    this.lastVideoWidth = 0;
    this.lastVideoHeight = 0;
    this.lostCornerFrames = 0;
    this.roiMissFrames = 0;
    this.decoder.reset();
    this.busy = false;
  }

  private captureVideoFrame(video: HTMLVideoElement): CapturedColorFrame {
    if (!this.captureCanvas) {
      this.captureCanvas = document.createElement('canvas');
      this.captureContext = this.captureCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
      if (this.captureContext) {
        this.captureContext.imageSmoothingQuality = 'low';
      }
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (vw !== this.lastVideoWidth || vh !== this.lastVideoHeight) {
      this.lastVideoWidth = vw;
      this.lastVideoHeight = vh;
      this.roiCrop = null;
      this.lastCropUsed = null;
      this.lastVideoCorners = null;
      this.lostCornerFrames = 0;
      this.roiMissFrames = 0;
    }

    let crop: VideoCropRect;
    let maxDim: number;
    if (this.roiCrop) {
      crop = this.roiCrop;
      maxDim = this.activeProfile === 'max'
        ? ROI_MAX_DIMENSION_MAX
        : this.activeProfile === 'mega'
          ? ROI_MAX_DIMENSION_MEGA
          : ROI_MAX_DIMENSION_HYPER;
    } else {
      const zoom = this.digitalZoom;
      const sw = zoom > 1 ? Math.max(1, Math.round(vw / zoom)) : vw;
      const sh = zoom > 1 ? Math.max(1, Math.round(vh / zoom)) : vh;
      const sx = zoom > 1 ? Math.floor((vw - sw) / 2) : 0;
      const sy = zoom > 1 ? Math.floor((vh - sh) / 2) : 0;
      crop = { sx, sy, sw, sh };
      maxDim = SCAN_MAX_DIMENSION;
    }

    const scale = Math.min(1, maxDim / Math.max(crop.sw, crop.sh));
    const width = Math.max(1, Math.round(crop.sw * scale));
    const height = Math.max(1, Math.round(crop.sh * scale));
    if (this.captureCanvas.width !== width) {
      this.captureCanvas.width = width;
    }
    if (this.captureCanvas.height !== height) {
      this.captureCanvas.height = height;
    }
    const context = this.captureContext;
    if (!context) {
      throw new Error('Color camera processor could not create a canvas context.');
    }
    context.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height);

    let seedCorners: ReadonlyArray<ColorCornerPoint> | undefined;
    let resetTracking: boolean | undefined;
    const cropChanged = Boolean(this.lastCropUsed && (
      Math.abs(crop.sx - this.lastCropUsed.sx) > 1 ||
      Math.abs(crop.sy - this.lastCropUsed.sy) > 1 ||
      Math.abs(crop.sw - this.lastCropUsed.sw) > 1 ||
      Math.abs(crop.sh - this.lastCropUsed.sh) > 1
    ));
    if (cropChanged) {
      if (this.lastVideoCorners) {
        seedCorners = this.lastVideoCorners.map(vc => ({
          x: ((vc.x - crop.sx) / crop.sw) * width,
          y: ((vc.y - crop.sy) / crop.sh) * height,
        }));
      } else {
        resetTracking = true;
      }
    }
    this.lastCropUsed = crop;

    return {
      image,
      sx: crop.sx,
      sy: crop.sy,
      sw: crop.sw,
      sh: crop.sh,
      dstW: width,
      dstH: height,
      seedCorners,
      resetTracking,
    };
  }

  private updateRoiFromCorners(
    canvasCorners: ReadonlyArray<ColorCornerPoint> | null,
    meta: { sx: number; sy: number; sw: number; sh: number; dstW: number; dstH: number },
    hasDecodedFrame = false,
  ): void {
    const vw = this.lastVideoWidth;
    const vh = this.lastVideoHeight;
    if (vw <= 0 || vh <= 0) {
      return;
    }
    if (hasDecodedFrame) {
      this.roiMissFrames = 0;
    } else if (this.roiCrop) {
      this.roiMissFrames++;
      if (this.roiMissFrames >= ROI_DECODE_MISS_RESET_FRAMES) {
        this.roiCrop = null;
        this.lastVideoCorners = null;
        this.lostCornerFrames = 0;
        this.roiMissFrames = 0;
        return;
      }
    }
    if (!canvasCorners || canvasCorners.length !== 4) {
      this.lostCornerFrames++;
      if (this.lostCornerFrames >= ROI_LOST_RESET_FRAMES) {
        this.roiCrop = null;
        this.lastVideoCorners = null;
        this.roiMissFrames = 0;
      }
      return;
    }

    this.lostCornerFrames = 0;
    const videoCorners = canvasCorners.map(pt => ({
      x: meta.sx + (pt.x / meta.dstW) * meta.sw,
      y: meta.sy + (pt.y / meta.dstH) * meta.sh,
    }));
    this.lastVideoCorners = videoCorners;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of videoCorners) {
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
    }
    const spanW = maxX - minX;
    const spanH = maxY - minY;
    if (spanW < 40 || spanH < 30) {
      return;
    }

    if (this.roiCrop) {
      const marginX = this.roiCrop.sw * 0.06;
      const marginY = this.roiCrop.sh * 0.06;
      const insideMargin =
        minX >= this.roiCrop.sx + marginX &&
        minY >= this.roiCrop.sy + marginY &&
        maxX <= this.roiCrop.sx + this.roiCrop.sw - marginX &&
        maxY <= this.roiCrop.sy + this.roiCrop.sh - marginY;
      const sizeStable = spanW >= this.roiCrop.sw * 0.48 && spanH >= this.roiCrop.sh * 0.48;
      if (insideMargin && sizeStable) {
        return;
      }
    }

    const padX = spanW * ROI_PADDING_RATIO;
    const padY = spanH * ROI_PADDING_RATIO;
    const desiredSx = Math.max(0, Math.floor(minX - padX));
    const desiredSy = Math.max(0, Math.floor(minY - padY));
    const desiredEndX = Math.min(vw, Math.ceil(maxX + padX));
    const desiredEndY = Math.min(vh, Math.ceil(maxY + padY));
    const desiredSw = desiredEndX - desiredSx;
    const desiredSh = desiredEndY - desiredSy;
    if (desiredSw > vw * 0.90 && desiredSh > vh * 0.90) {
      this.roiCrop = null;
      return;
    }
    this.roiCrop = { sx: desiredSx, sy: desiredSy, sw: desiredSw, sh: desiredSh };
  }

  private processOnMainThread(
    captured: CapturedColorFrame,
    onFrame: (frame: DecodedColorFrame) => void,
    onProcessed: () => void,
    onError: (message: string) => void,
    onBwSignalDetected?: () => void,
  ): void {
    try {
      if (captured.resetTracking) {
        this.decoder.resetTracking();
      }
      const result = this.decoder.decodeWithMeta(captured.image, captured.seedCorners ?? null);
      if (result.profileId) {
        this.activeProfile = result.profileId;
      }
      this.updateRoiFromCorners(result.corners, captured, Boolean(result.frame));
      onProcessed();
      if (result.frame) {
        onFrame(result.frame);
      } else if (this.decoder.consumeBwSignalDetected()) {
        onBwSignalDetected?.();
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Color camera frame processing failed.');
    } finally {
      this.busy = false;
    }
  }
}
