import { crc32 } from './optical-protocol';
import { rsDecode, rsEncode } from './reed-solomon';

export const COLOR_COLUMNS = 104;
export const COLOR_ROWS = 78;
export const COLOR_WIDTH = 832;
export const COLOR_HEIGHT = 624;
export const HYPER_SYMBOL_SIZE = 2432;
export const HYPER_MAX_PACKET_SIZE = 2470;
export const MEGA_SYMBOL_SIZE = 3648;
export const MEGA_MAX_PACKET_SIZE = 3688;
export const MAX_COLOR_SYMBOL_SIZE = 4608;
export const MAX_COLOR_MAX_PACKET_SIZE = 4648;

export type OpticalColorDensity = 'hyper' | 'mega' | 'max';

export interface DecodedColorFrame {
  readonly frameId: number;
  readonly payload: Uint8Array;
}

export interface ColorPixelImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface ColorCornerPoint {
  readonly x: number;
  readonly y: number;
}

export interface ColorDecodeOutput {
  readonly frame: DecodedColorFrame | null;
  readonly corners: ReadonlyArray<ColorCornerPoint> | null;
  readonly profileId?: OpticalColorDensity;
}

interface CalibrationPatch {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly white: boolean;
}

interface ColorPatch {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly mask: number;
}

interface ColorProfile {
  readonly id: OpticalColorDensity;
  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  readonly symbolSize: number;
  readonly maxPacketSize: number;
  readonly bodyNsym: number;
  readonly singleBlockMaxRaw: number;
  readonly calibration: ReadonlyArray<CalibrationPatch>;
  readonly colorPatches: ReadonlyArray<ColorPatch>;
  readonly guardBox: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly markerCenters: ReadonlyArray<{ x: number; y: number }>;
  readonly anchorCoords: ReadonlyArray<{ gx: number; gy: number }>;
  readonly dataSlots: Array<{ x: number; y: number }>;
  readonly slotGridOffsets: Int32Array;
  readonly slotCx: Float32Array;
  readonly slotCy: Float32Array;
  readonly slotAnchorWeights: Float32Array;
  readonly baseGrid: Uint8Array;
}

interface FinderCandidate {
  x: number;
  y: number;
  moduleH: number;
  moduleV: number;
  contrast: number;
  count: number;
}

interface AnchorSample {
  readonly id: number;
  readonly gx: number;
  readonly gy: number;
  readonly threshold: number;
}

interface ColorBwAnchor {
  readonly id: number;
  readonly gx: number;
  readonly gy: number;
  readonly kr: number;
  readonly kg: number;
  readonly kb: number;
  readonly wr: number;
  readonly wg: number;
  readonly wb: number;
}

const MARKER_SIZE = 9;
const MARKER_CENTER = MARKER_SIZE / 2;
const MARKER_PATTERN = createMarkerPattern();
const WHITENING_MASK = createWhiteningMask(8192);
const FRAME_MAGIC_COLOR = [0x4f, 0x43] as const;
const FRAME_MAGIC_COLOR_BW = [0x4f, 0x42] as const;
const FRAME_MAGIC_BW = [0x4f, 0x46] as const;
const FRAME_HEADER_RAW_SIZE = 8;
const FRAME_HEADER_NSYM = 8;
const FRAME_HEADER_ENCODED_SIZE = FRAME_HEADER_RAW_SIZE + FRAME_HEADER_NSYM;
const FRAME_TRAILER_SIZE = 4;
const COLOR_BW_FALLBACK_MAX_PACKET = 800;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x12345678]).buffer)[0] === 0x78;
const RGB3_PALETTE_32 = createRgb3Palette32();
const RGB3_CSS_PALETTE = ['#000', '#00f', '#0f0', '#0ff', '#f00', '#f0f', '#ff0', '#fff'] as const;

const SPATIAL_GRID_W = 17;
const SPATIAL_GRID_H = 13;
const LUT_SIDE = 16;
const LUT_NORM_MAX = 1.05;
const LUT_CURVE_AXIS = (() => {
  const axis = new Float64Array(LUT_SIDE);
  const invStep = 1 / (LUT_SIDE - 1);
  for (let i = 0; i < LUT_SIDE; i++) {
    axis[i] = Math.pow(i * invStep * LUT_NORM_MAX, 1.65);
  }
  return axis;
})();

function createColorProfile(
  id: OpticalColorDensity,
  columns: number,
  rows: number,
  symbolSize: number,
  maxPacketSize: number,
  bodyNsym: number,
): ColorProfile {
  const halfX = Math.floor(columns / 2);
  const halfY = Math.floor(rows / 2);
  const guardYCenter = halfY - 1;
  const guardBox = { x: halfX - 17, y: guardYCenter - 1, w: 27, h: 4 } as const;

  // Match PROFILES.{standard,turbo,ultra} border & center B/W calibration coordinates for seamless B/W <-> Color handoff.
  const calibration: CalibrationPatch[] = [
    { x: halfX - 7, y: 1, size: 2, white: false },
    { x: halfX, y: 1, size: 2, white: true },
    { x: columns - 3, y: halfY - 5, size: 2, white: false },
    { x: columns - 3, y: halfY + 2, size: 2, white: true },
    { x: halfX - 7, y: rows - 3, size: 2, white: false },
    { x: halfX, y: rows - 3, size: 2, white: true },
    { x: 1, y: halfY - 5, size: 2, white: true },
    { x: 1, y: halfY + 2, size: 2, white: false },
    { x: guardBox.x + 13, y: guardYCenter, size: 2, white: false },
    { x: guardBox.x + 18, y: guardYCenter, size: 2, white: true },
  ];

  const colorPatches: ColorPatch[] = [
    { x: guardBox.x + 13, y: guardYCenter, size: 2, mask: 0 },
    { x: guardBox.x + 1, y: guardYCenter, size: 2, mask: 1 },
    { x: guardBox.x + 4, y: guardYCenter, size: 2, mask: 2 },
    { x: guardBox.x + 7, y: guardYCenter, size: 2, mask: 3 },
    { x: guardBox.x + 10, y: guardYCenter, size: 2, mask: 4 },
    { x: guardBox.x + 21, y: guardYCenter, size: 2, mask: 5 },
    { x: guardBox.x + 24, y: guardYCenter, size: 2, mask: 6 },
    { x: guardBox.x + 18, y: guardYCenter, size: 2, mask: 7 },
  ];

  const markerCenters = [
    { x: MARKER_CENTER, y: MARKER_CENTER },
    { x: columns - MARKER_CENTER, y: MARKER_CENTER },
    { x: columns - MARKER_CENTER, y: rows - MARKER_CENTER },
    { x: MARKER_CENTER, y: rows - MARKER_CENTER },
  ];

  const anchorCoords: Array<{ gx: number; gy: number }> = [
    ...Array.from({ length: 5 }, (_, pair) => {
      const first = calibration[pair * 2];
      const second = calibration[pair * 2 + 1];
      const halfPatch = first.size * 0.5;
      return {
        gx: (first.x + second.x) * 0.5 + halfPatch,
        gy: (first.y + second.y) * 0.5 + halfPatch,
      };
    }),
    ...markerCenters.map(c => ({ gx: c.x, gy: c.y })),
  ];

  const dataSlots: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const inMarker = (x < MARKER_SIZE || x >= columns - MARKER_SIZE) &&
        (y < MARKER_SIZE || y >= rows - MARKER_SIZE);
      const inCal = calibration.some(p =>
        x >= p.x && x < p.x + p.size && y >= p.y && y < p.y + p.size);
      const inGuard = x >= guardBox.x && x < guardBox.x + guardBox.w &&
        y >= guardBox.y && y < guardBox.y + guardBox.h;
      if (!inMarker && !inCal && !inGuard) {
        dataSlots.push({ x, y });
      }
    }
  }

  const slotGridOffsets = Int32Array.from(dataSlots, s => s.y * columns + s.x);
  const slotCx = Float32Array.from(dataSlots, s => s.x + 0.5);
  const slotCy = Float32Array.from(dataSlots, s => s.y + 0.5);
  const slotAnchorWeights = createSlotAnchorWeights(dataSlots, anchorCoords);

  const baseGrid = new Uint8Array(columns * rows);
  for (let y = guardBox.y; y < guardBox.y + guardBox.h; y++) {
    for (let x = guardBox.x; x < guardBox.x + guardBox.w; x++) {
      baseGrid[y * columns + x] = ((x + y) & 1) ? 7 : 0;
    }
  }
  for (const patch of calibration) {
    setGridPatch(baseGrid, columns, patch.x, patch.y, patch.size, patch.white ? 7 : 0);
  }
  for (const patch of colorPatches) {
    setGridPatch(baseGrid, columns, patch.x, patch.y, patch.size, patch.mask);
  }
  for (let markerIndex = 0; markerIndex < 4; markerIndex++) {
    const ox = markerIndex === 1 || markerIndex === 2 ? columns - MARKER_SIZE : 0;
    const oy = markerIndex >= 2 ? rows - MARKER_SIZE : 0;
    for (let y = 0; y < MARKER_SIZE; y++) {
      for (let x = 0; x < MARKER_SIZE; x++) {
        if (MARKER_PATTERN[y * MARKER_SIZE + x]) {
          baseGrid[(oy + y) * columns + (ox + x)] = 7;
        }
      }
    }
  }

  return {
    id,
    columns,
    rows,
    width: columns * 8,
    height: rows * 8,
    symbolSize,
    maxPacketSize,
    bodyNsym,
    singleBlockMaxRaw: 255 - bodyNsym,
    calibration,
    colorPatches,
    guardBox,
    markerCenters,
    anchorCoords,
    dataSlots,
    slotGridOffsets,
    slotCx,
    slotCy,
    slotAnchorWeights,
    baseGrid,
  };
}

const COLOR_PROFILES: Record<OpticalColorDensity, ColorProfile> = {
  hyper: createColorProfile('hyper', COLOR_COLUMNS, COLOR_ROWS, HYPER_SYMBOL_SIZE, HYPER_MAX_PACKET_SIZE, 28),
  mega: createColorProfile('mega', 128, 96, MEGA_SYMBOL_SIZE, MEGA_MAX_PACKET_SIZE, 36),
  max: createColorProfile('max', 144, 108, MAX_COLOR_SYMBOL_SIZE, MAX_COLOR_MAX_PACKET_SIZE, 38),
};

const ALL_COLOR_PROFILES: ReadonlyArray<ColorProfile> = [
  COLOR_PROFILES.hyper,
  COLOR_PROFILES.mega,
  COLOR_PROFILES.max,
];

interface ColorRenderSurface {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly imageData: ImageData;
  readonly pixels32: Uint32Array;
}

const cachedRenderSurfaces = new Map<OpticalColorDensity, ColorRenderSurface>();

function getColorRenderSurface(profile: ColorProfile): ColorRenderSurface | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const existing = cachedRenderSurfaces.get(profile.id);
  if (existing) {
    return existing;
  }
  const canvas = document.createElement('canvas');
  canvas.width = profile.columns;
  canvas.height = profile.rows;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context || typeof context.createImageData !== 'function') {
    return null;
  }
  const imageData = context.createImageData(profile.columns, profile.rows);
  const surface: ColorRenderSurface = {
    canvas,
    context,
    imageData,
    pixels32: new Uint32Array(imageData.data.buffer),
  };
  cachedRenderSurfaces.set(profile.id, surface);
  return surface;
}

export function encodeColorGrid(
  payload: Uint8Array,
  frameId: number,
  density: OpticalColorDensity = 'hyper',
): Uint8Array {
  const profile = COLOR_PROFILES[density];
  if (payload.length > profile.maxPacketSize || !Number.isInteger(frameId) || frameId < 0 || frameId > 0xffffffff) {
    throw new RangeError('Optical color frame payload or frame ID is out of range.');
  }
  const grid = new Uint8Array(profile.baseGrid);
  const bwFallback = payload.length <= COLOR_BW_FALLBACK_MAX_PACKET;
  const frameBytes = createFrameBytes(payload, frameId, bwFallback ? FRAME_MAGIC_COLOR_BW : FRAME_MAGIC_COLOR, profile);
  const totalEncodedBits = frameBytes.length * 8;
  const slotOffsets = profile.slotGridOffsets;
  const slotCount = slotOffsets.length;
  const headerSlots = FRAME_HEADER_ENCODED_SIZE * 8;

  for (let bit = 0; bit < headerSlots; bit++) {
    if ((frameBytes[bit >>> 3] >>> (7 - (bit & 7))) & 1) {
      grid[slotOffsets[bit]] = 7;
    }
  }

  let paddingState = (frameId ^ 0xa341316c) >>> 0;
  let bodyBit = headerSlots;
  const nextBit = (): number => {
    if (bodyBit < totalEncodedBits) {
      const val = (frameBytes[bodyBit >>> 3] >>> (7 - (bodyBit & 7))) & 1;
      bodyBit++;
      return val;
    }
    paddingState ^= paddingState << 13;
    paddingState ^= paddingState >>> 17;
    paddingState ^= paddingState << 5;
    return paddingState >>> 31;
  };

  if (bwFallback) {
    for (let slot = headerSlots; slot < slotCount; slot++) {
      if (nextBit()) {
        grid[slotOffsets[slot]] = 7;
      }
    }
    return grid;
  }

  for (let slot = headerSlots; slot < slotCount; slot++) {
    const r = nextBit();
    const g = nextBit();
    const b = nextBit();
    grid[slotOffsets[slot]] = (r << 2) | (g << 1) | b;
  }
  return grid;
}

export function renderColorFrame(
  canvas: HTMLCanvasElement,
  payload: Uint8Array,
  frameId: number,
  density: OpticalColorDensity = 'hyper',
): void {
  const profile = COLOR_PROFILES[density];
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) {
    throw new Error('Canvas 2D context is not available.');
  }
  if (canvas.width !== profile.width) {
    canvas.width = profile.width;
  }
  if (canvas.height !== profile.height) {
    canvas.height = profile.height;
  }
  const grid = encodeColorGrid(payload, frameId, density);
  const surface = typeof context.drawImage === 'function' ? getColorRenderSurface(profile) : null;
  if (surface) {
    const pixels32 = surface.pixels32;
    for (let i = 0; i < grid.length; i++) {
      pixels32[i] = RGB3_PALETTE_32[grid[i]];
    }
    surface.context.putImageData(surface.imageData, 0, 0);
    context.imageSmoothingEnabled = false;
    context.drawImage(surface.canvas, 0, 0, profile.width, profile.height);
    return;
  }

  context.fillStyle = '#000';
  context.fillRect(0, 0, profile.width, profile.height);
  const cellWidth = profile.width / profile.columns;
  const cellHeight = profile.height / profile.rows;
  for (let y = 0; y < profile.rows; y++) {
    const rowOffset = y * profile.columns;
    let x = 0;
    while (x < profile.columns) {
      const value = grid[rowOffset + x];
      if (!value) {
        x++;
        continue;
      }
      const start = x;
      while (x < profile.columns && grid[rowOffset + x] === value) {
        x++;
      }
      context.fillStyle = RGB3_CSS_PALETTE[value];
      context.fillRect(start * cellWidth, y * cellHeight, (x - start) * cellWidth, cellHeight);
    }
  }
}

export function decodeColorFrame(image: ColorPixelImage): DecodedColorFrame | null {
  if (image.width < 32 || image.height < 32) {
    return null;
  }
  const grayscale = grayscaleImage(image);
  const scratch = createDecoderScratch();
  return detectAndDecode(grayscale, image.data, image.width, image.height, scratch).frame;
}

interface DecoderScratch {
  readonly gridKr: Float32Array;
  readonly gridKg: Float32Array;
  readonly gridKb: Float32Array;
  readonly gridInvR: Float32Array;
  readonly gridInvG: Float32Array;
  readonly gridInvB: Float32Array;
  readonly colorLut: Uint8Array;
  readonly cR: Float64Array;
  readonly cG: Float64Array;
  readonly cB: Float64Array;
  readonly refineSumR: Float64Array;
  readonly refineSumG: Float64Array;
  readonly refineSumB: Float64Array;
  readonly refineCount: Int32Array;
  readonly headerEncodedBuf: Uint8Array;
  readonly anchorIds: Int32Array;
  readonly anchorThresholds: Float64Array;
  readonly rgbTmp: Float64Array;
  readonly bodyEncodedBuf: Uint8Array;
  readonly deinterleaveBuf: Uint8Array;
  readonly rawBodyBuf: Uint8Array;
}

function createDecoderScratch(): DecoderScratch {
  const n = SPATIAL_GRID_W * SPATIAL_GRID_H;
  return {
    gridKr: new Float32Array(n),
    gridKg: new Float32Array(n),
    gridKb: new Float32Array(n),
    gridInvR: new Float32Array(n),
    gridInvG: new Float32Array(n),
    gridInvB: new Float32Array(n),
    colorLut: new Uint8Array(LUT_SIDE * LUT_SIDE * LUT_SIDE),
    cR: new Float64Array(8),
    cG: new Float64Array(8),
    cB: new Float64Array(8),
    refineSumR: new Float64Array(8),
    refineSumG: new Float64Array(8),
    refineSumB: new Float64Array(8),
    refineCount: new Int32Array(8),
    headerEncodedBuf: new Uint8Array(FRAME_HEADER_ENCODED_SIZE),
    anchorIds: new Int32Array(9),
    anchorThresholds: new Float64Array(9),
    rgbTmp: new Float64Array(3),
    bodyEncodedBuf: new Uint8Array(8192),
    deinterleaveBuf: new Uint8Array(8192),
    rawBodyBuf: new Uint8Array(6400),
  };
}

let bwSignalDetectedInPass = false;

export class OpticalColorDecoder {
  private lastCorners: FinderCandidate[] | null = null;
  private cornerVelocity: Array<{ dx: number; dy: number }> | null = null;
  private lastProfile: ColorProfile = COLOR_PROFILES.hyper;
  private lastRadialK = 0;
  private grayscaleBuffer: Uint8Array | null = null;
  private missCount = 0;
  private trackedMissStreak = 0;
  private decodeCount = 0;
  private bwSignalDetected = false;
  private readonly scratch = createDecoderScratch();

  consumeBwSignalDetected(): boolean {
    const detected = this.bwSignalDetected;
    this.bwSignalDetected = false;
    return detected;
  }

  decode(image: ColorPixelImage): DecodedColorFrame | null {
    return this.decodeWithMeta(image).frame;
  }

  decodeWithMeta(
    image: ColorPixelImage,
    seedCorners?: ReadonlyArray<ColorCornerPoint> | null,
  ): ColorDecodeOutput {
    bwSignalDetectedInPass = false;
    this.bwSignalDetected = false;
    if (image.width < 32 || image.height < 32) {
      return { frame: null, corners: null };
    }
    const pixelCount = image.width * image.height;
    if (!this.grayscaleBuffer || this.grayscaleBuffer.length !== pixelCount) {
      this.grayscaleBuffer = new Uint8Array(pixelCount);
    }

    if (seedCorners && seedCorners.length === 4) {
      const topSpan = Math.hypot(seedCorners[1].x - seedCorners[0].x, seedCorners[1].y - seedCorners[0].y);
      const leftSpan = Math.hypot(seedCorners[3].x - seedCorners[0].x, seedCorners[3].y - seedCorners[0].y);
      const estModH = Math.max(1.5, topSpan / (this.lastProfile.columns - MARKER_SIZE));
      const estModV = Math.max(1.5, leftSpan / (this.lastProfile.rows - MARKER_SIZE));
      this.lastCorners = seedCorners.map(pt => ({
        x: pt.x,
        y: pt.y,
        moduleH: estModH,
        moduleV: estModV,
        contrast: 40,
        count: 3,
      }));
      this.cornerVelocity = null;
      this.trackedMissStreak = 0;
    }

    if (this.lastCorners) {
      const predictedCorners = predictCorners(this.lastCorners, this.cornerVelocity);
      const bounds = cornerBoundingBox(predictedCorners, image.width, image.height);
      const grayscale = grayscaleImageRoi(image, this.grayscaleBuffer, bounds);
      const tracked = tryTrackedCorners(
        grayscale,
        image.data,
        image.width,
        image.height,
        predictedCorners,
        this.lastProfile,
        this.lastRadialK,
        this.trackedMissStreak === 1 || this.trackedMissStreak === 4,
        this.scratch,
      );
      if (bwSignalDetectedInPass) {
        this.bwSignalDetected = true;
      }
      if (tracked.frame) {
        if (tracked.directHit) {
          if ((this.decodeCount & 1) === 0) {
            this.lastCorners = refineSingleCorner(
              grayscale, image.width, image.height, tracked.corners, (this.decodeCount >> 1) & 3, this.lastProfile,
            );
          } else {
            this.lastCorners = tracked.corners;
          }
          if (this.cornerVelocity) {
            this.cornerVelocity = dampCornerVelocity(this.cornerVelocity);
          }
        } else {
          this.cornerVelocity = updateCornerVelocity(this.lastCorners, tracked.corners, this.cornerVelocity);
          this.lastCorners = tracked.corners;
        }
        this.lastRadialK = tracked.radialK;
        this.decodeCount++;
        this.missCount = 0;
        this.trackedMissStreak = 0;
        return { frame: tracked.frame, corners: toPublicCorners(this.lastCorners), profileId: this.lastProfile.id };
      }
      if (this.bwSignalDetected) {
        return { frame: null, corners: null };
      }
      if (tracked.stillAligned && this.trackedMissStreak < 3) {
        this.lastCorners = tracked.corners;
        this.cornerVelocity = null;
        this.trackedMissStreak++;
        return { frame: null, corners: toPublicCorners(this.lastCorners), profileId: this.lastProfile.id };
      }
    }

    const grayscale = grayscaleImage(image, this.grayscaleBuffer);
    const detected = detectAndDecode(
      grayscale, image.data, image.width, image.height, this.scratch, this.lastProfile, this.lastRadialK,
    );
    if (!detected.frame && bwSignalDetectedInPass) {
      this.bwSignalDetected = true;
      return { frame: null, corners: null };
    }
    if (detected.frame && detected.corners) {
      this.cornerVelocity = this.lastCorners
        ? updateCornerVelocity(this.lastCorners, detected.corners, this.cornerVelocity)
        : null;
      this.lastCorners = detected.corners;
      this.lastProfile = detected.profile;
      this.lastRadialK = detected.radialK;
      this.decodeCount++;
      this.missCount = 0;
      this.trackedMissStreak = 0;
      return { frame: detected.frame, corners: toPublicCorners(detected.corners), profileId: detected.profile.id };
    }

    if (detected.corners) {
      // Lock only onto header-verified (OB/OC) corners so ROI zoom triggers onto the true transfer grid.
      this.lastCorners = detected.corners;
      this.lastProfile = detected.profile;
      this.lastRadialK = detected.radialK;
      this.cornerVelocity = null;
      this.trackedMissStreak = 0;
      return { frame: null, corners: toPublicCorners(detected.corners), profileId: detected.profile.id };
    }

    this.missCount++;
    if (this.lastCorners && this.trackedMissStreak < 6) {
      this.trackedMissStreak++;
    } else {
      this.trackedMissStreak = 0;
      this.lastCorners = null;
      this.cornerVelocity = null;
    }
    return { frame: null, corners: null };
  }

  resetTracking(): void {
    this.lastCorners = null;
    this.cornerVelocity = null;
    this.missCount = 0;
    this.trackedMissStreak = 0;
    this.bwSignalDetected = false;
  }

  reset(): void {
    this.lastCorners = null;
    this.cornerVelocity = null;
    this.lastProfile = COLOR_PROFILES.hyper;
    this.lastRadialK = 0;
    this.grayscaleBuffer = null;
    this.missCount = 0;
    this.trackedMissStreak = 0;
    this.decodeCount = 0;
    this.bwSignalDetected = false;
  }
}

function toPublicCorners(corners: ReadonlyArray<FinderCandidate>): ReadonlyArray<ColorCornerPoint> {
  return corners.map(c => ({ x: c.x, y: c.y }));
}

function createFrameBytes(
  payload: Uint8Array,
  frameId: number,
  magic: ReadonlyArray<number>,
  profile: ColorProfile,
): Uint8Array {
  const headerRaw = new Uint8Array(FRAME_HEADER_RAW_SIZE);
  const headerView = new DataView(headerRaw.buffer);
  headerRaw[0] = magic[0];
  headerRaw[1] = magic[1];
  headerView.setUint32(2, frameId);
  headerView.setUint16(6, payload.length);
  const headerEncoded = rsEncode(headerRaw, FRAME_HEADER_NSYM);

  const bodyRaw = new Uint8Array(payload.length + FRAME_TRAILER_SIZE);
  bodyRaw.set(payload, 0);
  const crcInput = new Uint8Array(FRAME_HEADER_RAW_SIZE + payload.length);
  crcInput.set(headerRaw, 0);
  crcInput.set(payload, FRAME_HEADER_RAW_SIZE);
  new DataView(bodyRaw.buffer).setUint32(payload.length, crc32(crcInput));

  const bodyEncoded = encodeBodyBlocks(bodyRaw, profile);
  const frameBytes = new Uint8Array(headerEncoded.length + bodyEncoded.length);
  frameBytes.set(headerEncoded, 0);
  frameBytes.set(bodyEncoded, headerEncoded.length);
  applyWhiteningBytes(frameBytes, 0);
  return frameBytes;
}

function encodeBodyBlocks(bodyRaw: Uint8Array, profile: ColorProfile): Uint8Array {
  const { bodyNsym, singleBlockMaxRaw } = profile;
  const numBlocks = Math.max(1, Math.ceil(bodyRaw.length / singleBlockMaxRaw));
  if (numBlocks === 1) {
    return rsEncode(bodyRaw, bodyNsym);
  }
  const encodedBlocks: Uint8Array[] = [];
  for (let b = 0; b < numBlocks; b++) {
    const blockRawLen = Math.floor(bodyRaw.length / numBlocks) + (b < bodyRaw.length % numBlocks ? 1 : 0);
    const blockRaw = new Uint8Array(blockRawLen);
    for (let i = 0; i < blockRawLen; i++) {
      blockRaw[i] = bodyRaw[i * numBlocks + b];
    }
    encodedBlocks.push(rsEncode(blockRaw, bodyNsym));
  }
  const totalLen = bodyRaw.length + numBlocks * bodyNsym;
  const interleaved = new Uint8Array(totalLen);
  const maxBlockEncLen = encodedBlocks[0].length;
  let offset = 0;
  for (let i = 0; i < maxBlockEncLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      if (i < encodedBlocks[b].length) {
        interleaved[offset++] = encodedBlocks[b][i];
      }
    }
  }
  return interleaved;
}

function decodeBodyBlocks(
  bodyEncoded: Uint8Array,
  rawLength: number,
  profile: ColorProfile,
  scratch: DecoderScratch,
): Uint8Array | null {
  const { bodyNsym, singleBlockMaxRaw } = profile;
  const numBlocks = Math.max(1, Math.ceil(rawLength / singleBlockMaxRaw));
  if (numBlocks === 1) {
    return rsDecode(bodyEncoded, bodyNsym);
  }
  const maxBlockEncLen = Math.ceil(rawLength / numBlocks) + bodyNsym;
  const remainder = rawLength % numBlocks;
  const baseRawLen = Math.floor(rawLength / numBlocks);
  const deinterleaveBuf = scratch.deinterleaveBuf;

  let offset = 0;
  for (let i = 0; i < maxBlockEncLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      const bEncLen = baseRawLen + (b < remainder ? 1 : 0) + bodyNsym;
      if (i < bEncLen) {
        deinterleaveBuf[b * maxBlockEncLen + i] = bodyEncoded[offset++];
      }
    }
  }

  const raw = scratch.rawBodyBuf.subarray(0, rawLength);
  for (let b = 0; b < numBlocks; b++) {
    const bStart = b * maxBlockEncLen;
    const bEncLen = baseRawLen + (b < remainder ? 1 : 0) + bodyNsym;
    const decoded = rsDecode(deinterleaveBuf.subarray(bStart, bStart + bEncLen), bodyNsym);
    if (!decoded) {
      return null;
    }
    for (let i = 0; i < decoded.length; i++) {
      raw[i * numBlocks + b] = decoded[i];
    }
  }
  return raw;
}

function encodedBodyLength(rawLength: number, profile: ColorProfile): number {
  return rawLength + Math.max(1, Math.ceil(rawLength / profile.singleBlockMaxRaw)) * profile.bodyNsym;
}

function createSlotAnchorWeights(
  dataSlots: ReadonlyArray<{ x: number; y: number }>,
  anchorCoords: ReadonlyArray<{ gx: number; gy: number }>,
): Float32Array {
  const weights = new Float32Array(dataSlots.length * 9);
  for (let slotIndex = 0; slotIndex < dataSlots.length; slotIndex++) {
    const gx = dataSlots[slotIndex].x + 0.5;
    const gy = dataSlots[slotIndex].y + 0.5;
    const base = slotIndex * 9;
    for (let a = 0; a < 9; a++) {
      const dx = gx - anchorCoords[a].gx;
      const dy = gy - anchorCoords[a].gy;
      weights[base + a] = 1 / (dx * dx + dy * dy + 64);
    }
  }
  return weights;
}

function createMarkerPattern(): boolean[] {
  return Array.from({ length: MARKER_SIZE * MARKER_SIZE }, (_, index) => {
    const x = index % MARKER_SIZE;
    const y = Math.floor(index / MARKER_SIZE);
    const dist = Math.max(Math.abs(x - 4), Math.abs(y - 4));
    return dist === 4 || dist === 2;
  });
}

function createRgb3Palette32(): Uint32Array {
  const palette = new Uint32Array(8);
  for (let mask = 0; mask < 8; mask++) {
    const r = (mask & 4) ? 255 : 0;
    const g = (mask & 2) ? 255 : 0;
    const b = (mask & 1) ? 255 : 0;
    palette[mask] = IS_LITTLE_ENDIAN
      ? ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0
      : ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0;
  }
  return palette;
}

function createWhiteningMask(length: number): Uint8Array {
  const mask = new Uint8Array(length);
  let state = 0x9e3779b9;
  for (let index = 0; index < length; index++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    mask[index] = (state >>> 24) & 0xff;
  }
  return mask;
}

function applyWhiteningBytes(bytes: Uint8Array, byteOffset: number): void {
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] ^= WHITENING_MASK[byteOffset + index];
  }
}

function setGridPatch(grid: Uint8Array, columns: number, x: number, y: number, size: number, value: number): void {
  for (let patchY = 0; patchY < size; patchY++) {
    for (let patchX = 0; patchX < size; patchX++) {
      grid[(y + patchY) * columns + (x + patchX)] = value;
    }
  }
}

function grayscaleImageRoi(
  image: ColorPixelImage,
  target: Uint8Array,
  bounds: { x0: number; y0: number; x1: number; y1: number },
): Uint8Array {
  const { width, data } = image;
  for (let y = bounds.y0; y < bounds.y1; y++) {
    let pixel = y * width + bounds.x0;
    let offset = pixel * 4;
    const end = y * width + bounds.x1;
    while (pixel < end) {
      target[pixel] = (data[offset] * 77 + data[offset + 1] * 150 + data[offset + 2] * 29) >> 8;
      pixel++;
      offset += 4;
    }
  }
  return target;
}

function grayscaleImage(image: ColorPixelImage, target?: Uint8Array): Uint8Array {
  const grayscale = target ?? new Uint8Array(image.width * image.height);
  const data = image.data;
  for (let pixel = 0, offset = 0; pixel < grayscale.length; pixel++, offset += 4) {
    grayscale[pixel] = (data[offset] * 77 + data[offset + 1] * 150 + data[offset + 2] * 29) >> 8;
  }
  return grayscale;
}

const MAX_CORNER_VELOCITY_PX = 14;
const MIN_CORNER_VELOCITY_PX = 0.8;

function predictCorners(
  corners: ReadonlyArray<FinderCandidate>,
  velocity: ReadonlyArray<{ dx: number; dy: number }> | null,
): FinderCandidate[] {
  if (!velocity || velocity.length !== corners.length) {
    return corners.map(c => ({ ...c }));
  }
  let maxSpeed = 0;
  for (const v of velocity) {
    const speed = Math.hypot(v.dx, v.dy);
    if (speed > maxSpeed) maxSpeed = speed;
  }
  if (maxSpeed < MIN_CORNER_VELOCITY_PX) {
    return corners.map(c => ({ ...c }));
  }
  return corners.map((corner, i) => ({
    ...corner,
    x: corner.x + velocity[i].dx * 0.75,
    y: corner.y + velocity[i].dy * 0.75,
  }));
}

function dampCornerVelocity(velocity: ReadonlyArray<{ dx: number; dy: number }>): Array<{ dx: number; dy: number }> | null {
  let maxSpeed = 0;
  const damped = velocity.map(v => {
    const dx = v.dx * 0.8;
    const dy = v.dy * 0.8;
    const speed = Math.hypot(dx, dy);
    if (speed > maxSpeed) maxSpeed = speed;
    return { dx, dy };
  });
  return maxSpeed >= MIN_CORNER_VELOCITY_PX ? damped : null;
}

function updateCornerVelocity(
  previous: ReadonlyArray<FinderCandidate>,
  next: ReadonlyArray<FinderCandidate>,
  currentVelocity: ReadonlyArray<{ dx: number; dy: number }> | null,
): Array<{ dx: number; dy: number }> | null {
  const updated: Array<{ dx: number; dy: number }> = [];
  let maxSpeed = 0;
  for (let i = 0; i < next.length; i++) {
    const rawDx = next[i].x - previous[i].x;
    const rawDy = next[i].y - previous[i].y;
    const rawSpeed = Math.hypot(rawDx, rawDy);
    if (rawSpeed > MAX_CORNER_VELOCITY_PX * 2) {
      return null;
    }
    if (currentVelocity) {
      const prevDx = currentVelocity[i].dx;
      const prevDy = currentVelocity[i].dy;
      const prevSpeed = Math.hypot(prevDx, prevDy);
      if (prevSpeed >= MIN_CORNER_VELOCITY_PX && rawSpeed >= MIN_CORNER_VELOCITY_PX &&
          rawDx * prevDx + rawDy * prevDy <= 0) {
        return null;
      }
    }
    const prevDx = currentVelocity?.[i]?.dx ?? rawDx;
    const prevDy = currentVelocity?.[i]?.dy ?? rawDy;
    let dx = prevDx * 0.45 + rawDx * 0.55;
    let dy = prevDy * 0.45 + rawDy * 0.55;
    const speed = Math.hypot(dx, dy);
    if (speed > MAX_CORNER_VELOCITY_PX) {
      const scale = MAX_CORNER_VELOCITY_PX / speed;
      dx *= scale;
      dy *= scale;
    }
    if (speed > maxSpeed) maxSpeed = speed;
    updated.push({ dx, dy });
  }
  return maxSpeed >= MIN_CORNER_VELOCITY_PX ? updated : null;
}

function cornerBoundingBox(
  corners: ReadonlyArray<FinderCandidate>,
  width: number,
  height: number,
): { x0: number; y0: number; x1: number; y1: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxMod = 4;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.x > maxX) maxX = c.x;
    if (c.y > maxY) maxY = c.y;
    const mod = Math.max(c.moduleH, c.moduleV);
    if (mod > maxMod) maxMod = mod;
  }
  const pad = Math.ceil(Math.max(44, maxMod * 12));
  return {
    x0: Math.max(0, Math.floor(minX - pad)),
    y0: Math.max(0, Math.floor(minY - pad)),
    x1: Math.min(width, Math.ceil(maxX + pad)),
    y1: Math.min(height, Math.ceil(maxY + pad)),
  };
}

function computeBlockThresholds(
  grayscale: Uint8Array,
  width: number,
  height: number,
): { thresholds: Uint8Array; blocksX: number } {
  const blockSize = 8;
  const blocksX = Math.ceil(width / blockSize);
  const blocksY = Math.ceil(height / blockSize);
  const blockMid = new Int32Array(blocksX * blocksY);
  const blockValid = new Uint8Array(blocksX * blocksY);

  for (let by = 0; by < blocksY; by++) {
    const yStart = by * blockSize;
    const yEnd = Math.min(height, yStart + blockSize);
    for (let bx = 0; bx < blocksX; bx++) {
      const xStart = bx * blockSize;
      const xEnd = Math.min(width, xStart + blockSize);
      let min = 255, max = 0;
      for (let y = yStart; y < yEnd; y++) {
        const rowOffset = y * width;
        for (let x = xStart; x < xEnd; x++) {
          const v = grayscale[rowOffset + x];
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
      const idx = by * blocksX + bx;
      blockMid[idx] = (min + max) >> 1;
      if (max - min >= 12) blockValid[idx] = 1;
    }
  }

  const intWidth = blocksX + 1;
  const intSum = new Int32Array(intWidth * (blocksY + 1));
  const intCount = new Int32Array(intWidth * (blocksY + 1));
  for (let by = 0; by < blocksY; by++) {
    let rowSum = 0, rowCount = 0;
    const dstRow = (by + 1) * intWidth;
    const prevRow = by * intWidth;
    for (let bx = 0; bx < blocksX; bx++) {
      const idx = by * blocksX + bx;
      if (blockValid[idx]) {
        rowSum += blockMid[idx];
        rowCount++;
      }
      intSum[dstRow + bx + 1] = intSum[prevRow + bx + 1] + rowSum;
      intCount[dstRow + bx + 1] = intCount[prevRow + bx + 1] + rowCount;
    }
  }

  const thresholds = new Uint8Array(blocksX * blocksY);
  const radius = 3;
  for (let by = 0; by < blocksY; by++) {
    const y0 = Math.max(0, by - radius);
    const y1 = Math.min(blocksY, by + radius + 1);
    for (let bx = 0; bx < blocksX; bx++) {
      const x0 = Math.max(0, bx - radius);
      const x1 = Math.min(blocksX, bx + radius + 1);
      const count = intCount[y1 * intWidth + x1] - intCount[y0 * intWidth + x1] -
        intCount[y1 * intWidth + x0] + intCount[y0 * intWidth + x0];
      const idx = by * blocksX + bx;
      if (count > 0) {
        const sum = intSum[y1 * intWidth + x1] - intSum[y0 * intWidth + x1] -
          intSum[y1 * intWidth + x0] + intSum[y0 * intWidth + x0];
        thresholds[idx] = Math.round(sum / count);
      } else {
        thresholds[idx] = blockMid[idx];
      }
    }
  }
  return { thresholds, blocksX };
}

function findFinderCandidates(grayscale: Uint8Array, width: number, height: number): FinderCandidate[] {
  const { thresholds, blocksX } = computeBlockThresholds(grayscale, width, height);
  const candidates: FinderCandidate[] = [];
  const rowStep = height >= 240 ? 2 : 1;
  const counts = [0, 0, 0, 0, 0];

  for (let y = 2; y < height - 2; y += rowStep) {
    counts[0] = 0; counts[1] = 0; counts[2] = 0; counts[3] = 0; counts[4] = 0;
    let state = 0;
    const rowOffset = y * width;
    const threshRowOffset = (y >> 3) * blocksX;
    for (let x = 0; x < width; x++) {
      const black = grayscale[rowOffset + x] < thresholds[threshRowOffset + (x >> 3)];
      if (black) {
        if ((state & 1) === 1) state++;
        counts[state]++;
      } else if ((state & 1) === 1) {
        counts[state]++;
      } else if (state === 4) {
        if (foundRatio(counts)) {
          handlePossibleCenter(grayscale, thresholds, blocksX, width, height, counts, x, y, candidates);
        }
        counts[0] = counts[2]; counts[1] = counts[3]; counts[2] = counts[4]; counts[3] = 1; counts[4] = 0;
        state = 3;
      } else if (state === 0 && counts[0] === 0) {
        // Wait for the first black run.
      } else {
        state++;
        counts[state] = 1;
      }
    }
    if (state === 4 && foundRatio(counts)) {
      handlePossibleCenter(grayscale, thresholds, blocksX, width, height, counts, width, y, candidates);
    }
  }
  return candidates;
}

function foundRatio(counts: number[], toleranceScale = 0.72): boolean {
  const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  if (total < 7) return false;
  const moduleSize = total / 7;
  const maxVariance = Math.max(1.15, moduleSize * toleranceScale);
  return (
    Math.abs(moduleSize - counts[0]) < maxVariance &&
    Math.abs(moduleSize - counts[1]) < maxVariance &&
    Math.abs(3 * moduleSize - counts[2]) < 3 * maxVariance &&
    Math.abs(moduleSize - counts[3]) < maxVariance &&
    Math.abs(moduleSize - counts[4]) < maxVariance
  );
}

function handlePossibleCenter(
  grayscale: Uint8Array,
  thresholds: Uint8Array,
  blocksX: number,
  width: number,
  height: number,
  counts: number[],
  endX: number,
  y: number,
  candidates: FinderCandidate[],
): void {
  const mh = (counts[0] + counts[1] + counts[2] + counts[3] + counts[4]) / 7;
  const cxInt = Math.round(endX - counts[4] - counts[3] - counts[2] / 2);
  if (cxInt < 0 || cxInt >= width) return;

  const vertical = crossCheckDirection(grayscale, thresholds, blocksX, width, height, cxInt, y, 0, 1, counts[2]);
  if (!vertical) return;
  const mv = vertical.moduleSize;
  if (mv < mh * 0.45 || mv > mh * 2.2) return;

  const cyInt = Math.round(vertical.center);
  if (cyInt < 0 || cyInt >= height) return;
  const horizontal = crossCheckDirection(grayscale, thresholds, blocksX, width, height, cxInt, cyInt, 1, 0, counts[2]);
  if (!horizontal) return;

  const diag1 = crossCheckDirection(grayscale, thresholds, blocksX, width, height, Math.round(horizontal.center), cyInt, 1, 1, counts[2]);
  const diag2 = crossCheckDirection(grayscale, thresholds, blocksX, width, height, Math.round(horizontal.center), cyInt, 1, -1, counts[2]);
  if (!diag1 && !diag2) return;

  const contrast = measureMarkerContrast(grayscale, width, height, horizontal.center, vertical.center, horizontal.moduleSize, mv);
  if (contrast < 14) return;

  const mergeDist = Math.max(horizontal.moduleSize, mv) * 1.6;
  for (const existing of candidates) {
    if (Math.hypot(existing.x - horizontal.center, existing.y - vertical.center) < mergeDist &&
        Math.abs(existing.moduleH - horizontal.moduleSize) < Math.max(2, horizontal.moduleSize * 0.6)) {
      const nextCount = existing.count + 1;
      existing.x = (existing.x * existing.count + horizontal.center) / nextCount;
      existing.y = (existing.y * existing.count + vertical.center) / nextCount;
      existing.moduleH = (existing.moduleH * existing.count + horizontal.moduleSize) / nextCount;
      existing.moduleV = (existing.moduleV * existing.count + mv) / nextCount;
      existing.contrast = (existing.contrast * existing.count + contrast) / nextCount;
      existing.count = nextCount;
      return;
    }
  }
  candidates.push({
    x: horizontal.center,
    y: vertical.center,
    moduleH: horizontal.moduleSize,
    moduleV: mv,
    contrast,
    count: 1,
  });
}

function crossCheckDirection(
  grayscale: Uint8Array,
  thresholds: Uint8Array,
  blocksX: number,
  width: number,
  height: number,
  startX: number,
  startY: number,
  dx: number,
  dy: number,
  centerCountHint: number,
): { center: number; moduleSize: number } | null {
  const maxRun = Math.max(4, Math.ceil(centerCountHint * 2.5));
  const c = [0, 0, 0, 0, 0];
  const isBlackAt = (px: number, py: number): boolean =>
    grayscale[py * width + px] < thresholds[(py >> 3) * blocksX + (px >> 3)];
  if (!isBlackAt(startX, startY)) return null;

  let step = 0;
  while (true) {
    const px = startX - step * dx, py = startY - step * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || !isBlackAt(px, py)) break;
    c[2]++; step++;
    if (c[2] > maxRun) return null;
  }
  let negEnd = step;
  while (true) {
    const px = startX - negEnd * dx, py = startY - negEnd * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || isBlackAt(px, py)) break;
    c[1]++; negEnd++;
    if (c[1] > maxRun) return null;
  }
  while (true) {
    const px = startX - negEnd * dx, py = startY - negEnd * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || !isBlackAt(px, py)) break;
    c[0]++; negEnd++;
    if (c[0] > maxRun) return null;
  }
  if (c[0] === 0 || c[1] === 0) return null;

  let posStep = 1;
  while (true) {
    const px = startX + posStep * dx, py = startY + posStep * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || !isBlackAt(px, py)) break;
    c[2]++; posStep++;
    if (c[2] > maxRun) return null;
  }
  while (true) {
    const px = startX + posStep * dx, py = startY + posStep * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || isBlackAt(px, py)) break;
    c[3]++; posStep++;
    if (c[3] > maxRun) return null;
  }
  while (true) {
    const px = startX + posStep * dx, py = startY + posStep * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || !isBlackAt(px, py)) break;
    c[4]++; posStep++;
    if (c[4] > maxRun) return null;
  }
  if (c[3] === 0 || c[4] === 0 || !foundRatio(c)) return null;

  const total = c[0] + c[1] + c[2] + c[3] + c[4];
  const endCoord = (dx !== 0 ? startX : startY) + posStep * (dx !== 0 ? dx : dy);
  const dir = dx !== 0 ? dx : dy;
  return { center: endCoord - dir * (c[4] + c[3] + c[2] / 2), moduleSize: total / 7 };
}

function measureMarkerContrast(
  grayscale: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  mh: number,
  mv: number,
): number {
  const centerLum = sampleGray(grayscale, width, height, cx, cy);
  const ringMean = (
    sampleGray(grayscale, width, height, cx - 2 * mh, cy) +
    sampleGray(grayscale, width, height, cx + 2 * mh, cy) +
    sampleGray(grayscale, width, height, cx, cy - 2 * mv) +
    sampleGray(grayscale, width, height, cx, cy + 2 * mv)
  ) * 0.25;
  return ringMean - centerLum;
}

const RADIAL_PROBE_VALUES = [0, 0.016, 0.032, 0.048, -0.02] as const;

function detectAndDecode(
  grayscale: Uint8Array,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  scratch: DecoderScratch,
  preferredProfile: ColorProfile = COLOR_PROFILES.hyper,
  preferredRadialK = 0,
): { corners: FinderCandidate[] | null; frame: DecodedColorFrame | null; profile: ColorProfile; radialK: number } {
  const rawCandidates = findFinderCandidates(grayscale, width, height);
  if (rawCandidates.length < 4) {
    return { corners: null, frame: null, profile: preferredProfile, radialK: preferredRadialK };
  }
  const scored = rawCandidates.map(candidate => {
    const sq = Math.min(candidate.moduleH, candidate.moduleV) / Math.max(candidate.moduleH, candidate.moduleV);
    return { candidate, score: candidate.count * 40 + candidate.contrast * sq };
  }).sort((a, b) => b.score - a.score);
  const pool = scored.slice(0, 18);

  const plausibleQuads: Array<{ ordered: FinderCandidate[]; rank: number }> = [];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      for (let k = j + 1; k < pool.length; k++) {
        for (let l = k + 1; l < pool.length; l++) {
          const ordered = orderClockwiseQuad([pool[i].candidate, pool[j].candidate, pool[k].candidate, pool[l].candidate]);
          if (!ordered || !isPlausibleQuad(ordered)) continue;
          const area = Math.abs(
            (ordered[2].x - ordered[0].x) * (ordered[3].y - ordered[1].y) -
            (ordered[3].x - ordered[1].x) * (ordered[2].y - ordered[0].y),
          ) * 0.5;
          const scoreSum = pool[i].score + pool[j].score + pool[k].score + pool[l].score;
          plausibleQuads.push({ ordered, rank: scoreSum * Math.sqrt(area) });
        }
      }
    }
  }
  plausibleQuads.sort((a, b) => b.rank - a.rank);

  const profiles: ColorProfile[] = [preferredProfile];
  for (const candidate of ALL_COLOR_PROFILES) {
    if (candidate.id !== preferredProfile.id) {
      profiles.push(candidate);
    }
  }

  const probeProfile = (profile: ColorProfile, maxQuads: number, maxAttempts: number) => {
    let attempts = 0;
    const limit = Math.min(plausibleQuads.length, maxQuads);
    for (let q = 0; q < limit; q++) {
      const oriented = orientAndRefineQuad(grayscale, width, height, plausibleQuads[q].ordered, profile);
      if (!oriented) continue;
      attempts++;
      const headerMatch = decodeHeaderWithRadialSearch(
        grayscale, width, height, oriented.transform, scratch, profile, preferredRadialK,
      );
      if (bwSignalDetectedInPass) {
        return { bwAborted: true as const };
      }
      if (headerMatch) {
        const decoded = decodeWithRadialSearch(
          grayscale, rgba, width, height, oriented.transform, scratch, profile, headerMatch.radialK, headerMatch,
        );
        if (decoded) {
          return {
            result: { corners: oriented.corners, frame: decoded.frame, profile, radialK: decoded.radialK },
          };
        }
        return {
          result: { corners: oriented.corners, frame: null, profile, radialK: headerMatch.radialK },
        };
      }
      if (attempts >= maxAttempts) {
        break;
      }
    }
    return null;
  };

  // Search top candidate quads in preferredProfile first so locked Mega/Max transfers don't spend budget on other profiles.
  const preferredHit = probeProfile(profiles[0], 14, 10);
  if (preferredHit?.bwAborted) {
    return { corners: null, frame: null, profile: profiles[0], radialK: preferredRadialK };
  }
  if (preferredHit?.result) {
    return preferredHit.result;
  }

  for (let p = 1; p < profiles.length; p++) {
    const fallbackHit = probeProfile(profiles[p], 8, 6);
    if (fallbackHit?.bwAborted) {
      return { corners: null, frame: null, profile: profiles[p], radialK: preferredRadialK };
    }
    if (fallbackHit?.result) {
      return fallbackHit.result;
    }
  }
  return { corners: null, frame: null, profile: preferredProfile, radialK: preferredRadialK };
}

function tryTrackedCorners(
  grayscale: Uint8Array,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  previous: FinderCandidate[],
  profile: ColorProfile,
  preferredRadialK: number,
  probeRadial: boolean,
  scratch: DecoderScratch,
): { corners: FinderCandidate[]; frame: DecodedColorFrame | null; stillAligned: boolean; directHit: boolean; radialK: number } {
  const cloned = previous.map(c => ({ ...c }));
  const initialTransform = solveHomography(cloned, profile);
  if (!initialTransform) {
    return { corners: cloned, frame: null, stillAligned: false, directHit: false, radialK: preferredRadialK };
  }
  const direct = decodeWithTransform(grayscale, rgba, width, height, initialTransform, scratch, profile, preferredRadialK);
  if (direct) {
    return { corners: cloned, frame: direct, stillAligned: true, directHit: true, radialK: preferredRadialK };
  }
  const refined = refineQuadCorners(grayscale, width, height, cloned, profile);
  let maxDelta = 0;
  for (let i = 0; i < 4; i++) {
    const d = Math.hypot(refined[i].x - cloned[i].x, refined[i].y - cloned[i].y);
    if (d > maxDelta) maxDelta = d;
  }
  const refinedTransform = solveHomography(refined, profile);
  if (!refinedTransform) {
    return { corners: cloned, frame: null, stillAligned: false, directHit: false, radialK: preferredRadialK };
  }
  if (probeRadial) {
    const decoded = decodeWithRadialSearch(grayscale, rgba, width, height, refinedTransform, scratch, profile, preferredRadialK);
    if (decoded) {
      return { corners: refined, frame: decoded.frame, stillAligned: true, directHit: false, radialK: decoded.radialK };
    }
  } else if (maxDelta >= 0.15) {
    const decoded = decodeWithTransform(grayscale, rgba, width, height, refinedTransform, scratch, profile, preferredRadialK);
    if (decoded) {
      return { corners: refined, frame: decoded, stillAligned: true, directHit: false, radialK: preferredRadialK };
    }
  }
  const anchors = collectThresholdAnchors(grayscale, width, height, refinedTransform, profile, preferredRadialK);
  return { corners: refined, frame: null, stillAligned: anchors !== null, directHit: false, radialK: preferredRadialK };
}

function orderClockwiseQuad(points: FinderCandidate[]): FinderCandidate[] | null {
  const cx = (points[0].x + points[1].x + points[2].x + points[3].x) / 4;
  const cy = (points[0].y + points[1].y + points[2].y + points[3].y) / 4;
  const sorted = [...points].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  for (let index = 0; index < 4; index++) {
    const a = sorted[index];
    const b = sorted[(index + 1) & 3];
    const c = sorted[(index + 2) & 3];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross <= 0) return null;
  }
  return sorted;
}

function isPlausibleQuad(quad: FinderCandidate[]): boolean {
  let minMod = Infinity, maxMod = 0;
  for (const point of quad) {
    const m = (point.moduleH + point.moduleV) / 2;
    if (m < minMod) minMod = m;
    if (m > maxMod) maxMod = m;
  }
  if (maxMod > minMod * 2.8) return false;
  const minSide = Math.max(15, minMod * 30);
  const sides: number[] = [];
  for (let index = 0; index < 4; index++) {
    const next = quad[(index + 1) & 3];
    const len = Math.hypot(next.x - quad[index].x, next.y - quad[index].y);
    if (len < minSide) return false;
    sides.push(len);
  }
  const maxSide = Math.max(...sides), minQuadSide = Math.min(...sides);
  if (maxSide > minQuadSide * 4.5) return false;
  if (Math.max(sides[0], sides[2]) > Math.min(sides[0], sides[2]) * 2.6 ||
      Math.max(sides[1], sides[3]) > Math.min(sides[1], sides[3]) * 2.6) {
    return false;
  }
  return true;
}

function orientAndRefineQuad(
  grayscale: Uint8Array,
  width: number,
  height: number,
  clockwise: FinderCandidate[],
  profile: ColorProfile,
): { corners: FinderCandidate[]; transform: number[] } | null {
  let bestScore = -Infinity;
  let bestRotation: FinderCandidate[] | null = null;
  let bestTransform: number[] | null = null;

  for (let shift = 0; shift < 4; shift++) {
    const rotated = [
      clockwise[shift],
      clockwise[(shift + 1) & 3],
      clockwise[(shift + 2) & 3],
      clockwise[(shift + 3) & 3],
    ];
    const transform = solveHomography(rotated, profile);
    if (!transform) continue;
    const score = scoreOrientationPatches(grayscale, width, height, transform, profile);
    if (score > bestScore) {
      bestScore = score;
      bestRotation = rotated;
      bestTransform = transform;
    }
  }
  if (!bestRotation || !bestTransform || bestScore < 16) return null;

  const refinedCorners = refineQuadCorners(grayscale, width, height, bestRotation, profile);
  const refinedTransform = solveHomography(refinedCorners, profile);
  if (!refinedTransform) return null;
  let validCornerMarkers = 0;
  for (let i = 0; i < 4; i++) {
    const center = profile.markerCenters[i];
    const basePx = projectGridPoint(refinedTransform, center.x, center.y);
    const stepGx = projectGridPoint(refinedTransform, center.x + 1, center.y);
    const stepGy = projectGridPoint(refinedTransform, center.x, center.y + 1);
    if (markerContrastScore(
      grayscale, width, height,
      refinedCorners[i].x, refinedCorners[i].y,
      stepGx.x - basePx.x, stepGx.y - basePx.y,
      stepGy.x - basePx.x, stepGy.y - basePx.y,
    ) >= 12) {
      validCornerMarkers++;
    }
  }
  return validCornerMarkers >= 3 ? { corners: refinedCorners, transform: refinedTransform } : null;
}

function scoreOrientationPatches(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  profile: ColorProfile,
): number {
  let validPairs = 0, totalMargin = 0;
  for (let pair = 0; pair < 4; pair++) {
    const first = profile.calibration[pair * 2];
    const second = profile.calibration[pair * 2 + 1];
    const lumFirst = samplePatchGray(grayscale, width, height, transform, first, profile);
    const lumSecond = samplePatchGray(grayscale, width, height, transform, second, profile);
    const margin = first.white ? lumFirst - lumSecond : lumSecond - lumFirst;
    if (margin >= 8) validPairs++;
    totalMargin += margin;
  }
  return validPairs >= 2 ? totalMargin : -Infinity;
}

function refineQuadCorners(
  grayscale: Uint8Array,
  width: number,
  height: number,
  corners: FinderCandidate[],
  profile: ColorProfile,
): FinderCandidate[] {
  const transform = solveHomography(corners, profile);
  if (!transform) return corners;
  const refined = corners.map(c => ({ ...c }));
  for (let i = 0; i < 4; i++) {
    refineSingleCornerInPlace(grayscale, width, height, refined, corners, i, transform, profile, 4);
  }
  return refined;
}

function refineSingleCorner(
  grayscale: Uint8Array,
  width: number,
  height: number,
  corners: FinderCandidate[],
  cornerIndex: number,
  profile: ColorProfile,
): FinderCandidate[] {
  const transform = solveHomography(corners, profile);
  if (!transform) return corners;
  refineSingleCornerInPlace(grayscale, width, height, corners, corners, cornerIndex, transform, profile, 2);
  return corners;
}

function refineSingleCornerInPlace(
  grayscale: Uint8Array,
  width: number,
  height: number,
  refined: FinderCandidate[],
  anchorOrigin: ReadonlyArray<FinderCandidate>,
  cornerIndex: number,
  transform: number[],
  profile: ColorProfile,
  initialStep: number,
): void {
  const centerGrid = profile.markerCenters[cornerIndex];
  const basePx = projectGridPoint(transform, centerGrid.x, centerGrid.y);
  const stepGx = projectGridPoint(transform, centerGrid.x + 1, centerGrid.y);
  const stepGy = projectGridPoint(transform, centerGrid.x, centerGrid.y + 1);
  const jxx = stepGx.x - basePx.x, jxy = stepGx.y - basePx.y;
  const jyx = stepGy.x - basePx.x, jyy = stepGy.y - basePx.y;
  const maxDrift = Math.max(10, Math.hypot(jxx, jxy) * 3.5);

  let bestX = refined[cornerIndex].x;
  let bestY = refined[cornerIndex].y;
  let bestScore = markerContrastScore(grayscale, width, height, bestX, bestY, jxx, jxy, jyx, jyy);
  let step = initialStep;
  while (step >= 0.25) {
    let improved = true;
    while (improved) {
      improved = false;
      for (const [ox, oy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const candX = bestX + ox, candY = bestY + oy;
        if (Math.hypot(candX - anchorOrigin[cornerIndex].x, candY - anchorOrigin[cornerIndex].y) > maxDrift) continue;
        const score = markerContrastScore(grayscale, width, height, candX, candY, jxx, jxy, jyx, jyy);
        if (score > bestScore + 0.5) {
          bestScore = score; bestX = candX; bestY = candY; improved = true;
        }
      }
    }
    step *= 0.5;
  }
  refined[cornerIndex].x = bestX;
  refined[cornerIndex].y = bestY;
}

function markerContrastScore(
  grayscale: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  jxx: number,
  jxy: number,
  jyx: number,
  jyy: number,
): number {
  let blackSum = 0, blackCount = 0, whiteSum = 0, whiteCount = 0;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      const px = cx + jxx * dx + jyx * dy;
      const py = cy + jxy * dx + jyy * dy;
      if (px < 0 || py < 0 || px >= width - 1 || py >= height - 1) return -Infinity;
      const lum = sampleGray(grayscale, width, height, px, py);
      if (dist === 2) { whiteSum += lum; whiteCount++; } else { blackSum += lum; blackCount++; }
    }
  }
  return whiteSum / whiteCount - blackSum / blackCount;
}

interface VerifiedHeaderMatch {
  readonly headerRaw: Uint8Array;
  readonly anchors: AnchorSample[];
  readonly radialK: number;
  readonly isColorBw: boolean;
  readonly frameId: number;
  readonly payloadLength: number;
}

function decodeHeaderWithTransform(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  scratch: DecoderScratch,
  profile: ColorProfile,
  radialK: number,
): VerifiedHeaderMatch | null {
  const anchors = collectThresholdAnchors(grayscale, width, height, transform, profile, radialK);
  if (!anchors) return null;

  const headerEncoded = scratch.headerEncodedBuf;
  headerEncoded.fill(0);
  readBwSlotBytes(
    grayscale, width, height, transform, anchors, 0, FRAME_HEADER_ENCODED_SIZE, headerEncoded, scratch, profile, radialK,
  );
  applyWhiteningBytes(headerEncoded, 0);

  const headerRaw = rsDecode(headerEncoded, FRAME_HEADER_NSYM);
  if (!headerRaw) return null;

  const isColor = headerRaw[0] === FRAME_MAGIC_COLOR[0] && headerRaw[1] === FRAME_MAGIC_COLOR[1];
  const isColorBw = headerRaw[0] === FRAME_MAGIC_COLOR_BW[0] && headerRaw[1] === FRAME_MAGIC_COLOR_BW[1];
  if (!isColor && !isColorBw) {
    if (headerRaw[0] === FRAME_MAGIC_BW[0] && headerRaw[1] === FRAME_MAGIC_BW[1]) {
      bwSignalDetectedInPass = true;
    }
    return null;
  }

  const headerView = new DataView(headerRaw.buffer);
  const frameId = headerView.getUint32(2);
  const payloadLength = headerView.getUint16(6);
  if (payloadLength > profile.maxPacketSize) return null;

  return { headerRaw, anchors, radialK, isColorBw, frameId, payloadLength };
}

function decodeHeaderWithRadialSearch(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  scratch: DecoderScratch,
  profile: ColorProfile,
  initialRadialK: number,
): VerifiedHeaderMatch | null {
  if (!Number.isNaN(initialRadialK)) {
    const initial = decodeHeaderWithTransform(grayscale, width, height, transform, scratch, profile, initialRadialK);
    if (initial || bwSignalDetectedInPass) return initial;
  }
  for (const radialK of RADIAL_PROBE_VALUES) {
    if (radialK === initialRadialK) continue;
    const match = decodeHeaderWithTransform(grayscale, width, height, transform, scratch, profile, radialK);
    if (match || bwSignalDetectedInPass) return match;
  }
  return null;
}

function decodeBodyFromHeader(
  grayscale: Uint8Array,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  transform: number[],
  scratch: DecoderScratch,
  profile: ColorProfile,
  match: VerifiedHeaderMatch,
): DecodedColorFrame | null {
  const { headerRaw, anchors, radialK, isColorBw, frameId, payloadLength } = match;
  const rawBodyLen = payloadLength + FRAME_TRAILER_SIZE;
  const encBodyLen = encodedBodyLength(rawBodyLen, profile);
  const bodyEncoded = scratch.bodyEncodedBuf.subarray(0, encBodyLen);
  bodyEncoded.fill(0);

  if (isColorBw) {
    if ((FRAME_HEADER_ENCODED_SIZE + encBodyLen) * 8 > profile.dataSlots.length) return null;
    readBwSlotBytes(
      grayscale, width, height, transform, anchors, FRAME_HEADER_ENCODED_SIZE, encBodyLen, bodyEncoded, scratch, profile, radialK,
    );
  } else {
    const colorBitsAvailable = (profile.dataSlots.length - FRAME_HEADER_ENCODED_SIZE * 8) * 3;
    if (encBodyLen * 8 > colorBitsAvailable) return null;
    if (!readColorSlotBytes(
      rgba, width, height, transform, FRAME_HEADER_ENCODED_SIZE, encBodyLen, bodyEncoded, radialK, scratch, profile,
    )) {
      return null;
    }
  }
  applyWhiteningBytes(bodyEncoded, FRAME_HEADER_ENCODED_SIZE);

  const bodyRaw = decodeBodyBlocks(bodyEncoded, rawBodyLen, profile, scratch);
  if (!bodyRaw) return null;

  const payload = bodyRaw.subarray(0, payloadLength);
  const storedCrc = new DataView(bodyRaw.buffer, bodyRaw.byteOffset, bodyRaw.byteLength).getUint32(payloadLength);
  const crcInput = new Uint8Array(FRAME_HEADER_RAW_SIZE + payloadLength);
  crcInput.set(headerRaw, 0);
  crcInput.set(payload, FRAME_HEADER_RAW_SIZE);
  if (crc32(crcInput) !== storedCrc) return null;

  return { frameId, payload: payload.slice() };
}

function decodeWithRadialSearch(
  grayscale: Uint8Array,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  transform: number[],
  scratch: DecoderScratch,
  profile: ColorProfile,
  initialRadialK: number,
  initialHeader?: VerifiedHeaderMatch | null,
): { frame: DecodedColorFrame; radialK: number } | null {
  if (!Number.isNaN(initialRadialK)) {
    const initial = initialHeader && initialHeader.radialK === initialRadialK
      ? decodeBodyFromHeader(grayscale, rgba, width, height, transform, scratch, profile, initialHeader)
      : decodeWithTransform(grayscale, rgba, width, height, transform, scratch, profile, initialRadialK);
    if (initial) return { frame: initial, radialK: initialRadialK };
    if (bwSignalDetectedInPass) return null;
  }
  for (const radialK of RADIAL_PROBE_VALUES) {
    if (radialK === initialRadialK) continue;
    const frame = decodeWithTransform(grayscale, rgba, width, height, transform, scratch, profile, radialK);
    if (frame) return { frame, radialK };
    if (bwSignalDetectedInPass) return null;
  }
  return null;
}

function decodeWithTransform(
  grayscale: Uint8Array,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  transform: number[],
  scratch: DecoderScratch,
  profile: ColorProfile,
  radialK = 0,
): DecodedColorFrame | null {
  const headerMatch = decodeHeaderWithTransform(grayscale, width, height, transform, scratch, profile, radialK);
  if (!headerMatch) return null;
  return decodeBodyFromHeader(grayscale, rgba, width, height, transform, scratch, profile, headerMatch);
}

function collectThresholdAnchors(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  profile: ColorProfile,
  radialK: number,
): AnchorSample[] | null {
  const anchors: AnchorSample[] = [];
  for (let pair = 0; pair < 5; pair++) {
    const first = profile.calibration[pair * 2];
    const second = profile.calibration[pair * 2 + 1];
    const lumFirst = samplePatchGray(grayscale, width, height, transform, first, profile, radialK);
    const lumSecond = samplePatchGray(grayscale, width, height, transform, second, profile, radialK);
    const whiteLum = first.white ? lumFirst : lumSecond;
    const blackLum = first.white ? lumSecond : lumFirst;
    if (whiteLum - blackLum < (pair < 4 ? 14 : 12)) {
      if (pair < 4) return null;
      continue;
    }
    const coord = profile.anchorCoords[pair];
    anchors.push({ id: pair, gx: coord.gx, gy: coord.gy, threshold: (whiteLum + blackLum) * 0.5 });
  }

  for (let corner = 0; corner < 4; corner++) {
    const ox = corner === 1 || corner === 2 ? profile.columns - MARKER_SIZE : 0;
    const oy = corner >= 2 ? profile.rows - MARKER_SIZE : 0;
    let blackSum = 0, blackCount = 0, whiteSum = 0, whiteCount = 0;
    for (let dy = 1; dy <= 7; dy++) {
      for (let dx = 1; dx <= 7; dx++) {
        const dist = Math.max(Math.abs(dx - 4), Math.abs(dy - 4));
        if (dist !== 2 && dist !== 3) continue;
        const lum = sampleSlotGray(grayscale, width, height, transform, ox + dx, oy + dy, profile, radialK);
        if (dist === 2) { whiteSum += lum; whiteCount++; } else { blackSum += lum; blackCount++; }
      }
    }
    const whiteMean = whiteSum / whiteCount, blackMean = blackSum / blackCount;
    if (whiteMean - blackMean >= 16) {
      const coord = profile.anchorCoords[5 + corner];
      anchors.push({ id: 5 + corner, gx: coord.gx, gy: coord.gy, threshold: (whiteMean + blackMean) * 0.5 });
    }
  }
  return anchors.length >= 4 ? anchors : null;
}

function readBwSlotBytes(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  anchors: AnchorSample[],
  byteOffset: number,
  byteLength: number,
  target: Uint8Array,
  scratch: DecoderScratch,
  profile: ColorProfile,
  radialK = 0,
): void {
  const startBit = byteOffset * 8;
  const endBit = startBit + byteLength * 8;
  const anchorCount = anchors.length;
  const { slotCx, slotCy, slotAnchorWeights, columns, rows } = profile;
  const halfCols = columns * 0.5;
  const halfRows = rows * 0.5;
  const invCornerHalfX = 1 / (halfCols - MARKER_CENTER);
  const invCornerHalfY = 1 / (halfRows - MARKER_CENTER);
  const t0 = transform[0], t1 = transform[1], t2 = transform[2];
  const t3 = transform[3], t4 = transform[4], t5 = transform[5];
  const t6 = transform[6], t7 = transform[7];
  const maxX = width - 1.001, maxY = height - 1.001;

  const { anchorIds, anchorThresholds } = scratch;
  for (let a = 0; a < anchorCount; a++) {
    anchorIds[a] = anchors[a].id;
    anchorThresholds[a] = anchors[a].threshold;
  }

  for (let bit = startBit; bit < endBit; bit++) {
    let cx = slotCx[bit];
    let cy = slotCy[bit];
    if (radialK !== 0) {
      const du = cx - halfCols, dv = cy - halfRows;
      const u = du * invCornerHalfX, v = dv * invCornerHalfY;
      const factor = radialK * ((1 - u * u) * 0.64 + (1 - v * v) * 0.36);
      cx += du * factor;
      cy += dv * factor;
    }
    const invD = 1 / (t6 * cx + t7 * cy + 1);
    let px = (t0 * cx + t1 * cy + t2) * invD;
    let py = (t3 * cx + t4 * cy + t5) * invD;
    if (px < 0) px = 0; else if (px > maxX) px = maxX;
    if (py < 0) py = 0; else if (py > maxY) py = maxY;
    const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0;
    const row0 = y0 * width + x0, row1 = row0 + width;
    const top = grayscale[row0] + (grayscale[row0 + 1] - grayscale[row0]) * fx;
    const lum = top + (grayscale[row1] + (grayscale[row1 + 1] - grayscale[row1]) * fx - top) * fy;

    const wBase = bit * 9;
    let weightedSum = 0, weightTotal = 0;
    for (let a = 0; a < anchorCount; a++) {
      const w = slotAnchorWeights[wBase + anchorIds[a]];
      weightedSum += anchorThresholds[a] * w;
      weightTotal += w;
    }
    if (lum * weightTotal > weightedSum) {
      const localBit = bit - startBit;
      target[localBit >>> 3] |= 1 << (7 - (localBit & 7));
    }
  }
}

function readColorSlotBytes(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  transform: number[],
  byteOffset: number,
  byteLength: number,
  target: Uint8Array,
  radialK: number,
  scratch: DecoderScratch,
  profile: ColorProfile,
): boolean {
  if (rgba.length !== width * height * 4) {
    return false;
  }
  const anchors = collectColorAnchors(rgba, width, height, transform, radialK, scratch, profile);
  if (!anchors) {
    return false;
  }

  const {
    gridKr, gridKg, gridKb, gridInvR, gridInvG, gridInvB,
    colorLut, cR, cG, cB, refineSumR, refineSumG, refineSumB, refineCount, rgbTmp,
  } = scratch;
  const { columns, rows, slotCx, slotCy, colorPatches } = profile;
  const anchorCount = anchors.length;

  for (let gy = 0; gy < SPATIAL_GRID_H; gy++) {
    const yPos = (gy / (SPATIAL_GRID_H - 1)) * rows;
    for (let gx = 0; gx < SPATIAL_GRID_W; gx++) {
      const xPos = (gx / (SPATIAL_GRID_W - 1)) * columns;
      let kr = 0, kg = 0, kb = 0, wr = 0, wg = 0, wb = 0, wt = 0;
      for (let a = 0; a < anchorCount; a++) {
        const dx = xPos - anchors[a].gx, dy = yPos - anchors[a].gy;
        const w = 1 / (dx * dx + dy * dy + 64);
        kr += anchors[a].kr * w; kg += anchors[a].kg * w; kb += anchors[a].kb * w;
        wr += anchors[a].wr * w; wg += anchors[a].wg * w; wb += anchors[a].wb * w;
        wt += w;
      }
      const iw = 1 / wt;
      const idx = gy * SPATIAL_GRID_W + gx;
      gridKr[idx] = kr * iw;
      gridKg[idx] = kg * iw;
      gridKb[idx] = kb * iw;
      gridInvR[idx] = 1 / Math.max(16, (wr - kr) * iw);
      gridInvG[idx] = 1 / Math.max(16, (wg - kg) * iw);
      gridInvB[idx] = 1 / Math.max(16, (wb - kb) * iw);
    }
  }

  for (const patch of colorPatches) {
    sampleRgbaPatch(rgba, width, height, transform, patch, radialK, rgbTmp, profile);
    const px = patch.x + patch.size * 0.5;
    const py = patch.y + patch.size * 0.5;
    let kr = 0, kg = 0, kb = 0, wr = 0, wg = 0, wb = 0, wt = 0;
    for (let a = 0; a < anchorCount; a++) {
      const dx = px - anchors[a].gx, dy = py - anchors[a].gy;
      const w = 1 / (dx * dx + dy * dy + 64);
      kr += anchors[a].kr * w; kg += anchors[a].kg * w; kb += anchors[a].kb * w;
      wr += anchors[a].wr * w; wg += anchors[a].wg * w; wb += anchors[a].wb * w;
      wt += w;
    }
    const iw = 1 / wt;
    const nr = (rgbTmp[0] - kr * iw) / Math.max(16, (wr - kr) * iw);
    const ng = (rgbTmp[1] - kg * iw) / Math.max(16, (wg - kg) * iw);
    const nb = (rgbTmp[2] - kb * iw) / Math.max(16, (wb - kb) * iw);
    cR[patch.mask] = Math.pow(Math.max(0, Math.min(1.15, nr)), 1.65);
    cG[patch.mask] = Math.pow(Math.max(0, Math.min(1.15, ng)), 1.65);
    cB[patch.mask] = Math.pow(Math.max(0, Math.min(1.15, nb)), 1.65);
  }
  if ((cR[7] + cG[7] + cB[7]) - (cR[0] + cG[0] + cB[0]) < 0.4) {
    return false;
  }

  const halfCols = columns * 0.5;
  const halfRows = rows * 0.5;
  const invCornerHalfX = 1 / (halfCols - MARKER_CENTER);
  const invCornerHalfY = 1 / (halfRows - MARKER_CENTER);
  const t0 = transform[0], t1 = transform[1], t2 = transform[2];
  const t3 = transform[3], t4 = transform[4], t5 = transform[5];
  const t6 = transform[6], t7 = transform[7];
  const maxX = width - 1.001, maxY = height - 1.001;
  const startSlot = byteOffset * 8;
  const totalBits = byteLength * 8;
  const endSlot = startSlot + Math.ceil(totalBits / 3);
  const strideBytes = width * 4;
  const lutScale = (LUT_SIDE - 1) / LUT_NORM_MAX;
  const lutMax = LUT_SIDE - 1;
  const gridMaxX = SPATIAL_GRID_W - 1.001;
  const gridMaxY = SPATIAL_GRID_H - 1.001;
  const scaleGx = (SPATIAL_GRID_W - 1) / columns;
  const scaleGy = (SPATIAL_GRID_H - 1) / rows;

  // Direct 750-sample centroid refinement avoids building an initial 3D LUT (~70% fewer LUT ops/frame).
  refineSumR.fill(0);
  refineSumG.fill(0);
  refineSumB.fill(0);
  refineCount.fill(0);
  const refineStep = Math.max(1, ((endSlot - startSlot) / 750) | 0);
  const c0R = cR[0], c0G = cG[0], c0B = cB[0];
  const c1R = cR[1], c1G = cG[1], c1B = cB[1];
  const c2R = cR[2], c2G = cG[2], c2B = cB[2];
  const c3R = cR[3], c3G = cG[3], c3B = cB[3];
  const c4R = cR[4], c4G = cG[4], c4B = cB[4];
  const c5R = cR[5], c5G = cG[5], c5B = cB[5];
  const c6R = cR[6], c6G = cG[6], c6B = cB[6];
  const c7R = cR[7], c7G = cG[7], c7B = cB[7];

  for (let slot = startSlot; slot < endSlot; slot += refineStep) {
    const rawCx = slotCx[slot], rawCy = slotCy[slot];
    let cx = rawCx, cy = rawCy;
    if (radialK !== 0) {
      const du = cx - halfCols, dv = cy - halfRows;
      const u = du * invCornerHalfX, v = dv * invCornerHalfY;
      const factor = radialK * ((1 - u * u) * 0.64 + (1 - v * v) * 0.36);
      cx += du * factor; cy += dv * factor;
    }
    const invD = 1 / (t6 * cx + t7 * cy + 1);
    let px = (t0 * cx + t1 * cy + t2) * invD;
    let py = (t3 * cx + t4 * cy + t5) * invD;
    if (px < 0) px = 0; else if (px > maxX) px = maxX;
    if (py < 0) py = 0; else if (py > maxY) py = maxY;
    const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0;
    const i00 = y0 * strideBytes + x0 * 4, i10 = i00 + 4, i01 = i00 + strideBytes, i11 = i01 + 4;
    const crt = rgba[i00] + (rgba[i10] - rgba[i00]) * fx;
    const cgt = rgba[i00 + 1] + (rgba[i10 + 1] - rgba[i00 + 1]) * fx;
    const cbt = rgba[i00 + 2] + (rgba[i10 + 2] - rgba[i00 + 2]) * fx;
    const cr = crt + (rgba[i01] + (rgba[i11] - rgba[i01]) * fx - crt) * fy;
    const cg = cgt + (rgba[i01 + 1] + (rgba[i11 + 1] - rgba[i01 + 1]) * fx - cgt) * fy;
    const cb = cbt + (rgba[i01 + 2] + (rgba[i11 + 2] - rgba[i01 + 2]) * fx - cbt) * fy;
    const sgx = rawCx * scaleGx, sgy = rawCy * scaleGy;
    const csgx = sgx < gridMaxX ? sgx : gridMaxX, csgy = sgy < gridMaxY ? sgy : gridMaxY;
    const gxi = csgx | 0, gyi = csgy | 0, gfx = csgx - gxi, gfy = csgy - gyi;
    const gi = gyi * SPATIAL_GRID_W + gxi, gi1 = gi + SPATIAL_GRID_W;
    const lkR = (gridKr[gi] + (gridKr[gi + 1] - gridKr[gi]) * gfx) * (1 - gfy) + (gridKr[gi1] + (gridKr[gi1 + 1] - gridKr[gi1]) * gfx) * gfy;
    const lkG = (gridKg[gi] + (gridKg[gi + 1] - gridKg[gi]) * gfx) * (1 - gfy) + (gridKg[gi1] + (gridKg[gi1 + 1] - gridKg[gi1]) * gfx) * gfy;
    const lkB = (gridKb[gi] + (gridKb[gi + 1] - gridKb[gi]) * gfx) * (1 - gfy) + (gridKb[gi1] + (gridKb[gi1 + 1] - gridKb[gi1]) * gfx) * gfy;
    const isR = (gridInvR[gi] + (gridInvR[gi + 1] - gridInvR[gi]) * gfx) * (1 - gfy) + (gridInvR[gi1] + (gridInvR[gi1 + 1] - gridInvR[gi1]) * gfx) * gfy;
    const isG = (gridInvG[gi] + (gridInvG[gi + 1] - gridInvG[gi]) * gfx) * (1 - gfy) + (gridInvG[gi1] + (gridInvG[gi1 + 1] - gridInvG[gi1]) * gfx) * gfy;
    const isB = (gridInvB[gi] + (gridInvB[gi + 1] - gridInvB[gi]) * gfx) * (1 - gfy) + (gridInvB[gi1] + (gridInvB[gi1 + 1] - gridInvB[gi1]) * gfx) * gfy;
    let ir = ((cr - lkR) * isR * lutScale + 0.5) | 0;
    let ig = ((cg - lkG) * isG * lutScale + 0.5) | 0;
    let ib = ((cb - lkB) * isB * lutScale + 0.5) | 0;
    if (ir < 0) ir = 0; else if (ir > lutMax) ir = lutMax;
    if (ig < 0) ig = 0; else if (ig > lutMax) ig = lutMax;
    if (ib < 0) ib = 0; else if (ib > lutMax) ib = lutMax;
    const vr = LUT_CURVE_AXIS[ir], vg = LUT_CURVE_AXIS[ig], vb = LUT_CURVE_AXIS[ib];
    let best = 0;
    let bestD = (vr - c0R) * (vr - c0R) + (vg - c0G) * (vg - c0G) + (vb - c0B) * (vb - c0B);
    let d = (vr - c1R) * (vr - c1R) + (vg - c1G) * (vg - c1G) + (vb - c1B) * (vb - c1B);
    if (d < bestD) { bestD = d; best = 1; }
    d = (vr - c2R) * (vr - c2R) + (vg - c2G) * (vg - c2G) + (vb - c2B) * (vb - c2B);
    if (d < bestD) { bestD = d; best = 2; }
    d = (vr - c3R) * (vr - c3R) + (vg - c3G) * (vg - c3G) + (vb - c3B) * (vb - c3B);
    if (d < bestD) { bestD = d; best = 3; }
    d = (vr - c4R) * (vr - c4R) + (vg - c4G) * (vg - c4G) + (vb - c4B) * (vb - c4B);
    if (d < bestD) { bestD = d; best = 4; }
    d = (vr - c5R) * (vr - c5R) + (vg - c5G) * (vg - c5G) + (vb - c5B) * (vb - c5B);
    if (d < bestD) { bestD = d; best = 5; }
    d = (vr - c6R) * (vr - c6R) + (vg - c6G) * (vg - c6G) + (vb - c6B) * (vb - c6B);
    if (d < bestD) { bestD = d; best = 6; }
    d = (vr - c7R) * (vr - c7R) + (vg - c7G) * (vg - c7G) + (vb - c7B) * (vb - c7B);
    if (d < bestD) { best = 7; }
    refineSumR[best] += vr;
    refineSumG[best] += vg;
    refineSumB[best] += vb;
    refineCount[best]++;
  }
  for (let m = 0; m < 8; m++) {
    if (refineCount[m] >= 6) {
      cR[m] = cR[m] * 0.2 + (refineSumR[m] / refineCount[m]) * 0.8;
      cG[m] = cG[m] * 0.2 + (refineSumG[m] / refineCount[m]) * 0.8;
      cB[m] = cB[m] * 0.2 + (refineSumB[m] / refineCount[m]) * 0.8;
    }
  }

  let lIdx = 0;
  for (let ir = 0; ir < LUT_SIDE; ir++) {
    const vr = LUT_CURVE_AXIS[ir];
    for (let ig = 0; ig < LUT_SIDE; ig++) {
      const vg = LUT_CURVE_AXIS[ig];
      for (let ib = 0; ib < LUT_SIDE; ib++) {
        const vb = LUT_CURVE_AXIS[ib];
        let best = 0;
        let dr = vr - cR[0], dg = vg - cG[0], db = vb - cB[0];
        let bestD = dr * dr + dg * dg + db * db;
        for (let m = 1; m < 8; m++) {
          dr = vr - cR[m]; dg = vg - cG[m]; db = vb - cB[m];
          const d = dr * dr + dg * dg + db * db;
          if (d < bestD) { bestD = d; best = m; }
        }
        colorLut[lIdx++] = best;
      }
    }
  }

  let localBit = 0;
  for (let slot = startSlot; slot < endSlot; slot++) {
    const rawCx = slotCx[slot];
    const rawCy = slotCy[slot];
    let cx = rawCx;
    let cy = rawCy;
    if (radialK !== 0) {
      const du = cx - halfCols, dv = cy - halfRows;
      const u = du * invCornerHalfX, v = dv * invCornerHalfY;
      const factor = radialK * ((1 - u * u) * 0.64 + (1 - v * v) * 0.36);
      cx += du * factor;
      cy += dv * factor;
    }
    const invD = 1 / (t6 * cx + t7 * cy + 1);
    let px = (t0 * cx + t1 * cy + t2) * invD;
    let py = (t3 * cx + t4 * cy + t5) * invD;
    if (px < 0) px = 0; else if (px > maxX) px = maxX;
    if (py < 0) py = 0; else if (py > maxY) py = maxY;
    const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0;
    const i00 = y0 * strideBytes + x0 * 4, i10 = i00 + 4, i01 = i00 + strideBytes, i11 = i01 + 4;
    const crt = rgba[i00] + (rgba[i10] - rgba[i00]) * fx;
    const cgt = rgba[i00 + 1] + (rgba[i10 + 1] - rgba[i00 + 1]) * fx;
    const cbt = rgba[i00 + 2] + (rgba[i10 + 2] - rgba[i00 + 2]) * fx;
    const cr = crt + (rgba[i01] + (rgba[i11] - rgba[i01]) * fx - crt) * fy;
    const cg = cgt + (rgba[i01 + 1] + (rgba[i11 + 1] - rgba[i01 + 1]) * fx - cgt) * fy;
    const cb = cbt + (rgba[i01 + 2] + (rgba[i11 + 2] - rgba[i01 + 2]) * fx - cbt) * fy;

    const sgx = rawCx * scaleGx;
    const sgy = rawCy * scaleGy;
    const csgx = sgx < gridMaxX ? sgx : gridMaxX;
    const csgy = sgy < gridMaxY ? sgy : gridMaxY;
    const gxi = csgx | 0, gyi = csgy | 0;
    const gfx = csgx - gxi, gfy = csgy - gyi;
    const gi = gyi * SPATIAL_GRID_W + gxi;
    const gi1 = gi + SPATIAL_GRID_W;

    const krTop = gridKr[gi] + (gridKr[gi + 1] - gridKr[gi]) * gfx;
    const kgTop = gridKg[gi] + (gridKg[gi + 1] - gridKg[gi]) * gfx;
    const kbTop = gridKb[gi] + (gridKb[gi + 1] - gridKb[gi]) * gfx;
    const lkR = krTop + (gridKr[gi1] + (gridKr[gi1 + 1] - gridKr[gi1]) * gfx - krTop) * gfy;
    const lkG = kgTop + (gridKg[gi1] + (gridKg[gi1 + 1] - gridKg[gi1]) * gfx - kgTop) * gfy;
    const lkB = kbTop + (gridKb[gi1] + (gridKb[gi1 + 1] - gridKb[gi1]) * gfx - kbTop) * gfy;

    const irTop = gridInvR[gi] + (gridInvR[gi + 1] - gridInvR[gi]) * gfx;
    const igTop = gridInvG[gi] + (gridInvG[gi + 1] - gridInvG[gi]) * gfx;
    const ibTop = gridInvB[gi] + (gridInvB[gi + 1] - gridInvB[gi]) * gfx;
    const isR = irTop + (gridInvR[gi1] + (gridInvR[gi1 + 1] - gridInvR[gi1]) * gfx - irTop) * gfy;
    const isG = igTop + (gridInvG[gi1] + (gridInvG[gi1 + 1] - gridInvG[gi1]) * gfx - igTop) * gfy;
    const isB = ibTop + (gridInvB[gi1] + (gridInvB[gi1 + 1] - gridInvB[gi1]) * gfx - ibTop) * gfy;

    let ir = ((cr - lkR) * isR * lutScale + 0.5) | 0;
    let ig = ((cg - lkG) * isG * lutScale + 0.5) | 0;
    let ib = ((cb - lkB) * isB * lutScale + 0.5) | 0;
    if (ir < 0) ir = 0; else if (ir > lutMax) ir = lutMax;
    if (ig < 0) ig = 0; else if (ig > lutMax) ig = lutMax;
    if (ib < 0) ib = 0; else if (ib > lutMax) ib = lutMax;

    const best = colorLut[(ir << 8) | (ig << 4) | ib];
    if (best & 4) {
      target[localBit >>> 3] |= 1 << (7 - (localBit & 7));
    }
    localBit++;
    if (localBit < totalBits) {
      if (best & 2) {
        target[localBit >>> 3] |= 1 << (7 - (localBit & 7));
      }
      localBit++;
    }
    if (localBit < totalBits) {
      if (best & 1) {
        target[localBit >>> 3] |= 1 << (7 - (localBit & 7));
      }
      localBit++;
    }
  }
  return true;
}

function collectColorAnchors(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  transform: number[],
  radialK: number,
  scratch: DecoderScratch,
  profile: ColorProfile,
): ColorBwAnchor[] | null {
  const anchors: ColorBwAnchor[] = [];
  const rgbTmp = scratch.rgbTmp;
  for (let pair = 0; pair < 5; pair++) {
    const first = profile.calibration[pair * 2];
    const second = profile.calibration[pair * 2 + 1];
    sampleRgbaPatch(rgba, width, height, transform, first, radialK, rgbTmp, profile);
    const fr = rgbTmp[0], fg = rgbTmp[1], fb = rgbTmp[2];
    sampleRgbaPatch(rgba, width, height, transform, second, radialK, rgbTmp, profile);
    const sr = rgbTmp[0], sg = rgbTmp[1], sb = rgbTmp[2];
    const wr = first.white ? fr : sr, wg = first.white ? fg : sg, wb = first.white ? fb : sb;
    const kr = first.white ? sr : fr, kg = first.white ? sg : fg, kb = first.white ? sb : fb;
    if (((wr - kr) + (wg - kg) + (wb - kb)) / 3 < 12) {
      if (pair < 4) return null;
      continue;
    }
    const coord = profile.anchorCoords[pair];
    anchors.push({ id: pair, gx: coord.gx, gy: coord.gy, kr, kg, kb, wr, wg, wb });
  }

  for (let corner = 0; corner < 4; corner++) {
    const ox = corner === 1 || corner === 2 ? profile.columns - MARKER_SIZE : 0;
    const oy = corner >= 2 ? profile.rows - MARKER_SIZE : 0;
    let kr = 0, kg = 0, kb = 0, kc = 0;
    let wr = 0, wg = 0, wb = 0, wc = 0;
    for (let dy = 1; dy <= 7; dy++) {
      for (let dx = 1; dx <= 7; dx++) {
        const dist = Math.max(Math.abs(dx - 4), Math.abs(dy - 4));
        if (dist !== 2 && dist !== 3) continue;
        sampleRgbaSlot(rgba, width, height, transform, ox + dx, oy + dy, radialK, rgbTmp, profile);
        if (dist === 2) { wr += rgbTmp[0]; wg += rgbTmp[1]; wb += rgbTmp[2]; wc++; }
        else { kr += rgbTmp[0]; kg += rgbTmp[1]; kb += rgbTmp[2]; kc++; }
      }
    }
    const mr = wr / wc - kr / kc, mg = wg / wc - kg / kc, mb = wb / wc - kb / kc;
    if ((mr + mg + mb) / 3 >= 14) {
      const coord = profile.anchorCoords[5 + corner];
      anchors.push({
        id: 5 + corner,
        gx: coord.gx,
        gy: coord.gy,
        kr: kr / kc, kg: kg / kc, kb: kb / kc,
        wr: wr / wc, wg: wg / wc, wb: wb / wc,
      });
    }
  }
  return anchors.length >= 4 ? anchors : null;
}

function solveHomography(points: ReadonlyArray<{ x: number; y: number }>, profile: ColorProfile): number[] | null {
  const matrix: number[][] = [];
  for (let index = 0; index < 4; index++) {
    const { x, y } = profile.markerCenters[index];
    const { x: u, y: v } = points[index];
    matrix.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    matrix.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let pivot = 0; pivot < 8; pivot++) {
    let best = pivot;
    for (let row = pivot + 1; row < 8; row++) {
      if (Math.abs(matrix[row][pivot]) > Math.abs(matrix[best][pivot])) best = row;
    }
    if (Math.abs(matrix[best][pivot]) < 1e-8) return null;
    [matrix[pivot], matrix[best]] = [matrix[best], matrix[pivot]];
    const divisor = matrix[pivot][pivot];
    for (let column = pivot; column <= 8; column++) matrix[pivot][column] /= divisor;
    for (let row = 0; row < 8; row++) {
      if (row === pivot) continue;
      const factor = matrix[row][pivot];
      for (let column = pivot; column <= 8; column++) matrix[row][column] -= factor * matrix[pivot][column];
    }
  }
  return matrix.map(row => row[8]);
}

function projectGridPoint(transform: number[], gx: number, gy: number): { x: number; y: number } {
  const denominator = transform[6] * gx + transform[7] * gy + 1;
  return {
    x: (transform[0] * gx + transform[1] * gy + transform[2]) / denominator,
    y: (transform[3] * gx + transform[4] * gy + transform[5]) / denominator,
  };
}

function samplePatchGray(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  patch: { x: number; y: number; size: number },
  profile: ColorProfile,
  radialK = 0,
): number {
  let total = 0, count = 0;
  for (let y = 0; y < patch.size; y++) {
    for (let x = 0; x < patch.size; x++) {
      total += sampleSlotGray(grayscale, width, height, transform, patch.x + x, patch.y + y, profile, radialK);
      count++;
    }
  }
  return total / count;
}

function sampleSlotGray(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  cellX: number,
  cellY: number,
  profile: ColorProfile,
  radialK = 0,
): number {
  let cx = cellX + 0.5;
  let cy = cellY + 0.5;
  if (radialK !== 0) {
    const halfCols = profile.columns * 0.5;
    const halfRows = profile.rows * 0.5;
    const du = cx - halfCols, dv = cy - halfRows;
    const u = du / (halfCols - MARKER_CENTER), v = dv / (halfRows - MARKER_CENTER);
    const factor = radialK * ((1 - u * u) * 0.64 + (1 - v * v) * 0.36);
    cx += du * factor;
    cy += dv * factor;
  }
  const invD = 1 / (transform[6] * cx + transform[7] * cy + 1);
  const px = (transform[0] * cx + transform[1] * cy + transform[2]) * invD;
  const py = (transform[3] * cx + transform[4] * cy + transform[5]) * invD;
  const dxStep = ((transform[0] - transform[6] * px) * invD) * 0.1;
  const dyStepX = ((transform[3] - transform[6] * py) * invD) * 0.1;
  const dxStepY = ((transform[1] - transform[7] * px) * invD) * 0.1;
  const dyStep = ((transform[4] - transform[7] * py) * invD) * 0.1;
  return (
    sampleGray(grayscale, width, height, px, py) * 2 +
    sampleGray(grayscale, width, height, px - dxStep, py - dyStepX) +
    sampleGray(grayscale, width, height, px + dxStep, py + dyStepX) +
    sampleGray(grayscale, width, height, px - dxStepY, py - dyStep) +
    sampleGray(grayscale, width, height, px + dxStepY, py + dyStep)
  ) / 6;
}

function sampleGray(grayscale: Uint8Array, width: number, height: number, x: number, y: number): number {
  const cx = Math.max(0, Math.min(width - 1.001, x));
  const cy = Math.max(0, Math.min(height - 1.001, y));
  const x0 = cx | 0, y0 = cy | 0, fx = cx - x0, fy = cy - y0;
  const row0 = y0 * width + x0, row1 = row0 + width;
  const top = grayscale[row0] + (grayscale[row0 + 1] - grayscale[row0]) * fx;
  const bot = grayscale[row1] + (grayscale[row1 + 1] - grayscale[row1]) * fx;
  return top + (bot - top) * fy;
}

function sampleRgbaPatch(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  transform: number[],
  patch: { x: number; y: number; size: number },
  radialK: number,
  outRgb: Float64Array,
  profile: ColorProfile,
): void {
  let sr = 0, sg = 0, sb = 0, count = 0;
  for (let y = 0; y < patch.size; y++) {
    for (let x = 0; x < patch.size; x++) {
      sampleRgbaSlot(rgba, width, height, transform, patch.x + x, patch.y + y, radialK, outRgb, profile);
      sr += outRgb[0]; sg += outRgb[1]; sb += outRgb[2];
      count++;
    }
  }
  outRgb[0] = sr / count;
  outRgb[1] = sg / count;
  outRgb[2] = sb / count;
}

function sampleRgbaSlot(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  transform: number[],
  cellX: number,
  cellY: number,
  radialK: number,
  outRgb: Float64Array,
  profile: ColorProfile,
): void {
  let cx = cellX + 0.5;
  let cy = cellY + 0.5;
  if (radialK !== 0) {
    const halfCols = profile.columns * 0.5;
    const halfRows = profile.rows * 0.5;
    const du = cx - halfCols, dv = cy - halfRows;
    const u = du / (halfCols - MARKER_CENTER), v = dv / (halfRows - MARKER_CENTER);
    const factor = radialK * ((1 - u * u) * 0.64 + (1 - v * v) * 0.36);
    cx += du * factor;
    cy += dv * factor;
  }
  const invD = 1 / (transform[6] * cx + transform[7] * cy + 1);
  const px = Math.max(0, Math.min(width - 1.001, (transform[0] * cx + transform[1] * cy + transform[2]) * invD));
  const py = Math.max(0, Math.min(height - 1.001, (transform[3] * cx + transform[4] * cy + transform[5]) * invD));
  const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0;
  const strideBytes = width * 4;
  const i00 = y0 * strideBytes + x0 * 4, i10 = i00 + 4, i01 = i00 + strideBytes, i11 = i01 + 4;
  const rTop = rgba[i00] + (rgba[i10] - rgba[i00]) * fx;
  const gTop = rgba[i00 + 1] + (rgba[i10 + 1] - rgba[i00 + 1]) * fx;
  const bTop = rgba[i00 + 2] + (rgba[i10 + 2] - rgba[i00 + 2]) * fx;
  outRgb[0] = rTop + (rgba[i01] + (rgba[i11] - rgba[i01]) * fx - rTop) * fy;
  outRgb[1] = gTop + (rgba[i01 + 1] + (rgba[i11 + 1] - rgba[i01 + 1]) * fx - gTop) * fy;
  outRgb[2] = bTop + (rgba[i01 + 2] + (rgba[i11 + 2] - rgba[i01 + 2]) * fx - bTop) * fy;
}
