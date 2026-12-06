import { describe, expect, it } from 'vitest';
import { FountainDecoder, FountainEncoder } from './fountain-code';
import { OpticalFrameDecoder, encodeOpticalGrid } from './optical-frame';
import {
  COLOR_COLUMNS,
  COLOR_ROWS,
  HYPER_SYMBOL_SIZE,
  MAX_COLOR_SYMBOL_SIZE,
  MEGA_SYMBOL_SIZE,
  OpticalColorDecoder,
  decodeColorFrame,
  encodeColorGrid,
} from './optical-color-frame';
import {
  PACKET_TYPE_HEADER,
  PBKDF2_ITERATIONS,
  PROTOCOL_VERSION,
  decodePacket,
  encodeManifest,
  encodePacket,
} from './optical-protocol';

describe('optical color codec (Hyper RGB 2.43 KB/frame)', () => {
  it('round-trips full 2.43 KB frames under skew, crosstalk, double blur, and glare', () => {
    const decoder = new OpticalColorDecoder();
    const payload = Uint8Array.from({ length: HYPER_SYMBOL_SIZE + 34 }, (_, i) => (i * 53 + 17) & 0xff);
    const width = 960;
    const height = 720;
    const transform = solveProjective([
      { sourceX: 80, sourceY: 50, targetX: 0, targetY: 0 },
      { sourceX: 870, sourceY: 60, targetX: COLOR_COLUMNS, targetY: 0 },
      { sourceX: 850, sourceY: 665, targetX: COLOR_COLUMNS, targetY: COLOR_ROWS },
      { sourceX: 90, sourceY: 655, targetX: 0, targetY: COLOR_ROWS },
    ]);

    const makeFrame = (frameId: number, dx = 0, dy = 0) => {
      const grid = encodeColorGrid(payload, frameId);
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const px = x - dx;
          const py = y - dy;
          const denom = transform[6] * px + transform[7] * py + 1;
          const gx = Math.floor((transform[0] * px + transform[1] * py + transform[2]) / denom);
          const gy = Math.floor((transform[3] * px + transform[4] * py + transform[5]) / denom);
          let r = 20;
          let g = 20;
          let b = 20;
          if (gx >= 0 && gx < COLOR_COLUMNS && gy >= 0 && gy < COLOR_ROWS) {
            const cell = grid[gy * COLOR_COLUMNS + gx];
            const rawR = (cell & 4) ? 235 : 0;
            const rawG = (cell & 2) ? 235 : 0;
            const rawB = (cell & 1) ? 235 : 0;
            const glare = 18 + 20 * (x / width) + 12 * (y / height);
            r = Math.min(255, Math.round(0.84 * rawR + 0.16 * rawG + 0.05 * rawB + glare));
            g = Math.min(255, Math.round(0.11 * rawR + 0.78 * rawG + 0.14 * rawB + glare));
            b = Math.min(255, Math.round(0.03 * rawR + 0.16 * rawG + 0.60 * rawB + glare));
          }
          const idx = (y * width + x) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
      return boxBlurImage(boxBlurImage({ width, height, data }));
    };

    expect(decodeColorFrame(makeFrame(401))).toEqual({ frameId: 401, payload });
    for (let step = 0; step < 3; step++) {
      expect(decoder.decode(makeFrame(410 + step, step * 1.5, step * 1.2))).toEqual({
        frameId: 410 + step,
        payload,
      });
    }
  });

  it('auto-detects Hyper RGB frames from default B/W scanner and decodes 2.43 KB RGB under blurry 480x640 YUV 4:2:0', () => {
    const bwScanner = new OpticalFrameDecoder();
    const decoder = new OpticalColorDecoder();
    const tid = new Uint8Array(16).fill(5);
    const encryptedSize = 1_230_016;
    const manifestBytes = encodeManifest({
      version: PROTOCOL_VERSION,
      transmissionId: tid,
      filename: 'video.mp4',
      mimeType: 'video/mp4',
      originalSize: 1_230_000,
      compressedSize: 1_230_000,
      encryptedSize,
      salt: new Uint8Array(16).fill(7),
      iv: new Uint8Array(12).fill(9),
      sha256: new Uint8Array(32).fill(11),
      symbolSize: HYPER_SYMBOL_SIZE,
      sourcePacketCount: Math.ceil(encryptedSize / HYPER_SYMBOL_SIZE),
      pbkdf2Iterations: PBKDF2_ITERATIONS,
      compressed: false,
    });
    const headerPayload = encodePacket({
      version: PROTOCOL_VERSION,
      type: PACKET_TYPE_HEADER,
      transmissionId: tid,
      sequence: 0,
      totalPackets: 1,
      payload: manifestBytes,
    });
    const dataPayload = Uint8Array.from({ length: HYPER_SYMBOL_SIZE + 34 }, (_, i) => (i * 61 + 29) & 0xff);

    const simulatePortraitRoi = (
      payload: Uint8Array,
      frameId: number,
      camW: number,
      camH: number,
      gridPxW: number,
    ) => {
      const grid = encodeColorGrid(payload, frameId);
      const gridH = gridPxW * (COLOR_ROWS / COLOR_COLUMNS);
      const cxCam = camW * 0.5;
      const cyCam = camH * 0.5;
      const cosA = Math.cos(-0.04);
      const sinA = Math.sin(-0.04);
      const data = new Uint8ClampedArray(camW * camH * 4);
      const invGamma = 1 / 2.2;
      const awb = [1.08, 1.0, 0.72];

      for (let y = 0; y < camH; y++) {
        for (let x = 0; x < camW; x++) {
          const dx = x - cxCam;
          const dy = y - cyCam;
          const rx = dx * cosA - dy * sinA + gridPxW * 0.5;
          const ry = dx * sinA + dy * cosA + gridH * 0.5;
          const gx = Math.floor((rx / gridPxW) * COLOR_COLUMNS);
          const gy = Math.floor((ry / gridH) * COLOR_ROWS);
          const glare = 0.04 + 0.05 * Math.max(0, 1 - (x / camW + y / camH));
          let lr = glare;
          let lg = glare;
          let lb = glare;
          if (gx >= 0 && gx < COLOR_COLUMNS && gy >= 0 && gy < COLOR_ROWS) {
            const cell = grid[gy * COLOR_COLUMNS + gx];
            const sr = (cell & 4) ? 1 : 0;
            const sg = (cell & 2) ? 1 : 0;
            const sb = (cell & 1) ? 1 : 0;
            lr = glare + 0.02 + 0.78 * sr + 0.17 * sg + 0.05 * sb;
            lg = glare + 0.02 + 0.12 * sr + 0.74 * sg + 0.14 * sb;
            lb = glare + 0.02 + 0.04 * sr + 0.18 * sg + 0.72 * sb;
          }
          const idx = (y * camW + x) * 4;
          data[idx] = Math.min(255, Math.round(Math.pow(lr * 1.55 * awb[0], invGamma) * 255));
          data[idx + 1] = Math.min(255, Math.round(Math.pow(lg * 1.55 * awb[1], invGamma) * 255));
          data[idx + 2] = Math.min(255, Math.round(Math.pow(lb * 1.55 * awb[2], invGamma) * 255));
          data[idx + 3] = 255;
        }
      }
      const blurred = boxBlurImage(boxBlurImage({ width: camW, height: camH, data }));
      return applyYuv420(blurred.data, camW, camH);
    };

    // Frame 0 on default B/W scanner: B/W scanner returns null without corrupting state AND signals Color handoff!
    const uncroppedHeader = simulatePortraitRoi(headerPayload, 0, 480, 640, 360);
    expect(bwScanner.decode({ width: 480, height: 640, data: uncroppedHeader })).toBeNull();
    expect(bwScanner.consumeColorSignalDetected()).toBe(true);

    // Also verifies B/W scanner flags full RGB Color data frames (OC magic) if camera joins mid-stream!
    const uncroppedData = simulatePortraitRoi(dataPayload, 2, 480, 640, 360);
    expect(bwScanner.decode({ width: 480, height: 640, data: uncroppedData })).toBeNull();
    expect(bwScanner.consumeColorSignalDetected()).toBe(true);

    // After switching to Color processor: header and 2.43 KB RGB frames decode cleanly even with double-blur + YUV 4:2:0!
    const headerRes = decoder.decodeWithMeta({ width: 480, height: 640, data: uncroppedHeader });
    expect(headerRes.frame).not.toBeNull();
    expect(decodePacket(headerRes.frame!.payload).type).toBe(PACKET_TYPE_HEADER);
    expect(headerRes.corners?.length).toBe(4);

    // ROI crop captures tight region with seedCorners projected into the new canvas — 2.43 KB RGB decodes cleanly!
    const roiDataImg = { width: 480, height: 360, data: simulatePortraitRoi(dataPayload, 1, 480, 360, 390) };
    const cosA = Math.cos(0.04);
    const sinA = Math.sin(0.04);
    const roiW = 390;
    const roiH = 390 * (COLOR_ROWS / COLOR_COLUMNS);
    const roiSeedCorners = [
      { x: 4.5, y: 4.5 },
      { x: COLOR_COLUMNS - 4.5, y: 4.5 },
      { x: COLOR_COLUMNS - 4.5, y: COLOR_ROWS - 4.5 },
      { x: 4.5, y: COLOR_ROWS - 4.5 },
    ].map(c => {
      const rx = (c.x / COLOR_COLUMNS - 0.5) * roiW;
      const ry = (c.y / COLOR_ROWS - 0.5) * roiH;
      return { x: rx * cosA - ry * sinA + 240, y: rx * sinA + ry * cosA + 180 };
    });

    const dataRes = decoder.decodeWithMeta(roiDataImg, roiSeedCorners);
    expect(dataRes.frame).toEqual({ frameId: 1, payload: dataPayload });
  });

  it('rejects non-header clutter quads, signals B/W handoff, and re-locks cleanly on subsequent transfers', () => {
    const decoder = new OpticalColorDecoder();

    // 1) Checkerboard/UI clutter without valid OB/OC RS header must never lock corners into a false ROI crop.
    const w = 640;
    const h = 480;
    const clutter = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const bar = (((x >> 4) + (y >> 4)) & 1) ? 225 : 20;
        clutter[idx] = bar;
        clutter[idx + 1] = bar;
        clutter[idx + 2] = bar;
        clutter[idx + 3] = 255;
      }
    }
    const clutterRes = decoder.decodeWithMeta({ width: w, height: h, data: clutter });
    expect(clutterRes.frame).toBeNull();
    expect(clutterRes.corners).toBeNull();

    // 2) Receiving a B/W Standard frame while in Color mode signals Color -> B/W auto-switch cleanly.
    const bwPayload = Uint8Array.from({ length: 120 }, (_, i) => (i * 19 + 3) & 0xff);
    const bwGrid = encodeOpticalGrid(bwPayload, 11, 'standard');
    const bwImgData = new Uint8ClampedArray(w * h * 4);
    const gx0 = 60;
    const gy0 = 45;
    const gw = 520;
    const gh = 390;
    for (let y = 0; y < h; y++) {
      const gy = Math.floor(((y - gy0) / gh) * COLOR_ROWS);
      for (let x = 0; x < w; x++) {
        const gx = Math.floor(((x - gx0) / gw) * COLOR_COLUMNS);
        const lum = (gx >= 0 && gx < COLOR_COLUMNS && gy >= 0 && gy < COLOR_ROWS && bwGrid[gy * COLOR_COLUMNS + gx]) ? 240 : 18;
        const idx = (y * w + x) * 4;
        bwImgData[idx] = lum;
        bwImgData[idx + 1] = lum;
        bwImgData[idx + 2] = lum;
        bwImgData[idx + 3] = 255;
      }
    }
    const bwCheck = decoder.decodeWithMeta({ width: w, height: h, data: bwImgData });
    expect(bwCheck.frame).toBeNull();
    expect(decoder.consumeBwSignalDetected()).toBe(true);

    // 3) Second-session re-lock after reset() even when starting directly on a shifted Hyper RGB frame.
    decoder.reset();
    const secondPayload = Uint8Array.from({ length: HYPER_SYMBOL_SIZE }, (_, i) => (i * 41 + 9) & 0xff);
    const secondGrid = encodeColorGrid(secondPayload, 22);
    const secondImgData = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const gy = Math.floor(((y - 40) / gh) * COLOR_ROWS);
      for (let x = 0; x < w; x++) {
        const gx = Math.floor(((x - 50) / gw) * COLOR_COLUMNS);
        let r = 20, g = 20, b = 20;
        if (gx >= 0 && gx < COLOR_COLUMNS && gy >= 0 && gy < COLOR_ROWS) {
          const v = secondGrid[gy * COLOR_COLUMNS + gx];
          r = (v & 4) ? 238 : 16;
          g = (v & 2) ? 236 : 16;
          b = (v & 1) ? 234 : 16;
        }
        const idx = (y * w + x) * 4;
        secondImgData[idx] = r;
        secondImgData[idx + 1] = g;
        secondImgData[idx + 2] = b;
        secondImgData[idx + 3] = 255;
      }
    }
    const relockRes = decoder.decodeWithMeta({ width: w, height: h, data: secondImgData });
    expect(relockRes.frame).toEqual({ frameId: 22, payload: secondPayload });
    expect(relockRes.corners?.length).toBe(4);
  });

  it('auto-detects and decodes large-data Mega RGB (3.65 KB) and Max RGB (4.61 KB) under blur, glare, and YUV 4:2:0', () => {
    const bwScanner = new OpticalFrameDecoder();
    const decoder = new OpticalColorDecoder();
    const renderSynthetic = (
      grid: Uint8Array,
      cols: number,
      rows: number,
      camW: number,
      camH: number,
      fillW: number,
    ) => {
      const fillH = fillW * (rows / cols);
      const cx = camW * 0.5;
      const cy = camH * 0.5;
      const cosA = Math.cos(-0.035);
      const sinA = Math.sin(-0.035);
      const invGamma = 1 / 2.2;
      const data = new Uint8ClampedArray(camW * camH * 4);
      for (let y = 0; y < camH; y++) {
        for (let x = 0; x < camW; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const rx = dx * cosA - dy * sinA + fillW * 0.5;
          const ry = dx * sinA + dy * cosA + fillH * 0.5;
          const gx = Math.floor((rx / fillW) * cols);
          const gy = Math.floor((ry / fillH) * rows);
          const glare = 0.04 + 0.05 * Math.max(0, 1 - (x / camW + y / camH));
          let lr = glare;
          let lg = glare;
          let lb = glare;
          if (gx >= 0 && gx < cols && gy >= 0 && gy < rows) {
            const v = grid[gy * cols + gx];
            const sr = (v & 4) ? 1 : 0;
            const sg = (v & 2) ? 1 : 0;
            const sb = (v & 1) ? 1 : 0;
            lr = glare + 0.02 + 0.78 * sr + 0.17 * sg + 0.05 * sb;
            lg = glare + 0.02 + 0.12 * sr + 0.74 * sg + 0.14 * sb;
            lb = glare + 0.02 + 0.04 * sr + 0.18 * sg + 0.72 * sb;
          }
          const idx = (y * camW + x) * 4;
          data[idx] = Math.min(255, Math.round(Math.pow(lr * 1.48 * 1.05, invGamma) * 255));
          data[idx + 1] = Math.min(255, Math.round(Math.pow(lg * 1.48 * 1.0, invGamma) * 255));
          data[idx + 2] = Math.min(255, Math.round(Math.pow(lb * 1.48 * 0.75, invGamma) * 255));
          data[idx + 3] = 255;
        }
      }
      const blurred = boxBlurImage(boxBlurImage({ width: camW, height: camH, data }));
      return { width: camW, height: camH, data: applyYuv420(blurred.data, camW, camH) };
    };

    // Mega RGB (128x96, 3.65 KB/frame) at 720p ROI
    const megaPayload = Uint8Array.from({ length: MEGA_SYMBOL_SIZE + 34 }, (_, i) => (i * 59 + 11) & 0xff);
    const megaImg = renderSynthetic(encodeColorGrid(megaPayload, 301, 'mega'), 128, 96, 768, 576, 620);
    expect(bwScanner.decode(megaImg)).toBeNull();
    expect(bwScanner.consumeColorSignalDetected()).toBe(true);
    expect(decoder.decode(megaImg)).toEqual({ frameId: 301, payload: megaPayload });

    // Max RGB (144x108, 4.61 KB/frame) works even under 2x-zoom 640x480 YUV 4:2:0 double blur & auto-detects from B/W
    const maxPayload = Uint8Array.from({ length: MAX_COLOR_SYMBOL_SIZE + 34 }, (_, i) => (i * 67 + 23) & 0xff);
    const maxImg = renderSynthetic(encodeColorGrid(maxPayload, 401, 'max'), 144, 108, 640, 480, 560);
    const maxBwScanner = new OpticalFrameDecoder();
    expect(maxBwScanner.decode(maxImg)).toBeNull();
    expect(maxBwScanner.decode(maxImg)).toBeNull();
    expect(maxBwScanner.consumeColorSignalDetected()).toBe(true);
    expect(decoder.decode(maxImg)).toEqual({ frameId: 401, payload: maxPayload });

    // Soft tracking reset (ROI re-crop) preserves locked Max profile and re-acquires cleanly; full reset() also works.
    decoder.resetTracking();
    const maxImgNext = renderSynthetic(encodeColorGrid(maxPayload, 402, 'max'), 144, 108, 640, 480, 560);
    expect(decoder.decode(maxImgNext)).toEqual({ frameId: 402, payload: maxPayload });
    decoder.reset();
    expect(decoder.decode(megaImg)).toEqual({ frameId: 301, payload: megaPayload });

    // Fountain bufferedEquationsCount reports queued repair equations before Gaussian completion
    const tid = new Uint8Array(16).fill(13);
    const fEncoder = new FountainEncoder(new Uint8Array(MEGA_SYMBOL_SIZE * 6), MEGA_SYMBOL_SIZE, tid);
    const fDecoder = new FountainDecoder(6, MEGA_SYMBOL_SIZE, tid);
    for (let seq = 0; seq < 4; seq++) {
      fDecoder.accept(seq, fEncoder.encode(seq).payload);
    }
    for (let seq = 6; seq < 20 && !fDecoder.isComplete; seq++) {
      fDecoder.accept(seq, fEncoder.encode(seq).payload);
      if (!fDecoder.isComplete) {
        expect(fDecoder.recoveredCountValue + fDecoder.bufferedEquationsCount).toBeGreaterThanOrEqual(4);
      }
    }
  });
});

function boxBlurImage(image: { width: number; height: number; data: Uint8ClampedArray }) {
  const { width, height, data } = image;
  const output = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let weightTotal = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const sx = Math.max(0, Math.min(width - 1, x + dx));
          const sy = Math.max(0, Math.min(height - 1, y + dy));
          const weight = dx === 0 && dy === 0 ? 4 : 1;
          const idx = (sy * width + sx) * 4;
          r += data[idx] * weight;
          g += data[idx + 1] * weight;
          b += data[idx + 2] * weight;
          weightTotal += weight;
        }
      }
      const dst = (y * width + x) * 4;
      output[dst] = Math.round(r / weightTotal);
      output[dst + 1] = Math.round(g / weightTotal);
      output[dst + 2] = Math.round(b / weightTotal);
      output[dst + 3] = 255;
    }
  }
  return { width, height, data: output };
}

function applyYuv420(rgba: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  for (let by = 0; by < h; by += 2) {
    for (let bx = 0; bx < w; bx += 2) {
      let uSum = 0;
      let vSum = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const p = ((by + dy) * w + (bx + dx)) * 4;
          const r = rgba[p];
          const g = rgba[p + 1];
          const b = rgba[p + 2];
          uSum += -0.168736 * r - 0.331264 * g + 0.5 * b;
          vSum += 0.5 * r - 0.418688 * g - 0.081312 * b;
        }
      }
      const uAvg = uSum * 0.25;
      const vAvg = vSum * 0.25;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const p = ((by + dy) * w + (bx + dx)) * 4;
          const yLum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
          out[p] = Math.max(0, Math.min(255, Math.round(yLum + 1.402 * vAvg)));
          out[p + 1] = Math.max(0, Math.min(255, Math.round(yLum - 0.344136 * uAvg - 0.714136 * vAvg)));
          out[p + 2] = Math.max(0, Math.min(255, Math.round(yLum + 1.772 * uAvg)));
          out[p + 3] = 255;
        }
      }
    }
  }
  return out;
}

function solveProjective(pairs: ReadonlyArray<{ sourceX: number; sourceY: number; targetX: number; targetY: number }>): number[] {
  const matrix: number[][] = [];
  for (const p of pairs) {
    matrix.push([p.sourceX, p.sourceY, 1, 0, 0, 0, -p.targetX * p.sourceX, -p.targetX * p.sourceY, p.targetX]);
    matrix.push([0, 0, 0, p.sourceX, p.sourceY, 1, -p.targetY * p.sourceX, -p.targetY * p.sourceY, p.targetY]);
  }
  for (let pivot = 0; pivot < 8; pivot++) {
    let best = pivot;
    for (let row = pivot + 1; row < 8; row++) {
      if (Math.abs(matrix[row][pivot]) > Math.abs(matrix[best][pivot])) best = row;
    }
    [matrix[pivot], matrix[best]] = [matrix[best], matrix[pivot]];
    const divisor = matrix[pivot][pivot];
    for (let col = pivot; col <= 8; col++) matrix[pivot][col] /= divisor;
    for (let row = 0; row < 8; row++) {
      if (row === pivot) continue;
      const factor = matrix[row][pivot];
      for (let col = pivot; col <= 8; col++) matrix[row][col] -= factor * matrix[pivot][col];
    }
  }
  return matrix.map(r => r[8]);
}
