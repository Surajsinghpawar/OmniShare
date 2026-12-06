import { crc32 } from './optical-protocol';
import { rsDecode, rsEncode } from './reed-solomon';

export const OPTICAL_COLUMNS = 104;
export const OPTICAL_ROWS = 78;
export const OPTICAL_WIDTH = 832;
export const OPTICAL_HEIGHT = 624;
export const TURBO_SYMBOL_SIZE = 1280;
export const TURBO_MAX_PACKET_SIZE = 1350;
export const ULTRA_SYMBOL_SIZE = 2048;
export const ULTRA_MAX_PACKET_SIZE = 2100;

export type OpticalGridDensity = 'standard' | 'turbo' | 'ultra';

interface CalibrationPatch {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly white: boolean;
}

interface GridProfile {
  readonly id: OpticalGridDensity;
  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  readonly maxPacketSize: number;
  readonly calibration: ReadonlyArray<CalibrationPatch>;
  readonly markerCenters: ReadonlyArray<{ x: number; y: number }>;
  readonly dataSlots: Array<{ x: number; y: number }>;
  readonly baseGrid: Uint8Array;
  readonly slotGridOffsets: Int32Array;
  readonly slotCx: Float32Array;
  readonly slotCy: Float32Array;
  readonly anchorCoords: ReadonlyArray<{ gx: number; gy: number }>;
  readonly slotAnchorWeights: Float32Array;
  readonly slotWeightTotals: Float32Array;
}

const MARKER_SIZE = 9;
const MARKER_CENTER = MARKER_SIZE / 2;
const MARKER_PATTERN = createMarkerPattern();
const WHITENING_MASK = createWhiteningMask(2400);
const FRAME_MAGIC = [0x4f, 0x46] as const;
const FRAME_HEADER_RAW_SIZE = 8;
const FRAME_HEADER_NSYM = 8;
const FRAME_HEADER_ENCODED_SIZE = FRAME_HEADER_RAW_SIZE + FRAME_HEADER_NSYM;
const FRAME_TRAILER_SIZE = 4;
const BODY_NSYM = 20;
const SINGLE_BLOCK_MAX_RAW = 235;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x12345678]).buffer)[0] === 0x78;
const PIXEL_BLACK_32 = IS_LITTLE_ENDIAN ? 0xff000000 : 0x000000ff;
const PIXEL_WHITE_32 = 0xffffffff;

export const OPTICAL_MAX_PACKET_SIZE = 866;

const PROFILES: Record<OpticalGridDensity, GridProfile> = {
  standard: createGridProfile('standard', OPTICAL_COLUMNS, OPTICAL_ROWS, OPTICAL_WIDTH, OPTICAL_HEIGHT, OPTICAL_MAX_PACKET_SIZE, [
    { x: 45, y: 1, size: 2, white: false },
    { x: 52, y: 1, size: 2, white: true },
    { x: 101, y: 34, size: 2, white: false },
    { x: 101, y: 41, size: 2, white: true },
    { x: 45, y: 75, size: 2, white: false },
    { x: 52, y: 75, size: 2, white: true },
    { x: 1, y: 34, size: 2, white: true },
    { x: 1, y: 41, size: 2, white: false },
    { x: 48, y: 38, size: 2, white: false },
    { x: 53, y: 38, size: 2, white: true },
  ]),
  turbo: createGridProfile('turbo', 128, 96, 1024, 768, TURBO_MAX_PACKET_SIZE, [
    { x: 57, y: 1, size: 2, white: false },
    { x: 64, y: 1, size: 2, white: true },
    { x: 125, y: 43, size: 2, white: false },
    { x: 125, y: 50, size: 2, white: true },
    { x: 57, y: 93, size: 2, white: false },
    { x: 64, y: 93, size: 2, white: true },
    { x: 1, y: 43, size: 2, white: true },
    { x: 1, y: 50, size: 2, white: false },
    { x: 60, y: 47, size: 2, white: false },
    { x: 65, y: 47, size: 2, white: true },
  ]),
  ultra: createGridProfile('ultra', 160, 120, 1280, 960, ULTRA_MAX_PACKET_SIZE, [
    { x: 73, y: 1, size: 2, white: false },
    { x: 80, y: 1, size: 2, white: true },
    { x: 157, y: 55, size: 2, white: false },
    { x: 157, y: 62, size: 2, white: true },
    { x: 73, y: 117, size: 2, white: false },
    { x: 80, y: 117, size: 2, white: true },
    { x: 1, y: 55, size: 2, white: true },
    { x: 1, y: 62, size: 2, white: false },
    { x: 76, y: 59, size: 2, white: false },
    { x: 81, y: 59, size: 2, white: true },
  ]),
};

function createGridProfile(
  id: OpticalGridDensity,
  columns: number,
  rows: number,
  width: number,
  height: number,
  maxPacketSize: number,
  calibration: ReadonlyArray<CalibrationPatch>,
): GridProfile {
  const markerCenters = [
    { x: MARKER_CENTER, y: MARKER_CENTER },
    { x: columns - MARKER_CENTER, y: MARKER_CENTER },
    { x: columns - MARKER_CENTER, y: rows - MARKER_CENTER },
    { x: MARKER_CENTER, y: rows - MARKER_CENTER },
  ];
  const dataSlots = createDataSlots(columns, rows, calibration);
  const slotGridOffsets = new Int32Array(dataSlots.length);
  const slotCx = new Float32Array(dataSlots.length);
  const slotCy = new Float32Array(dataSlots.length);
  for (let i = 0; i < dataSlots.length; i++) {
    slotGridOffsets[i] = dataSlots[i].y * columns + dataSlots[i].x;
    slotCx[i] = dataSlots[i].x + 0.5;
    slotCy[i] = dataSlots[i].y + 0.5;
  }

  const baseGrid = new Uint8Array(columns * rows);
  for (const patch of calibration) {
    if (patch.white) {
      setGridPatch(baseGrid, columns, patch.x, patch.y, patch.size, 1);
    }
  }
  for (let markerIndex = 0; markerIndex < 4; markerIndex++) {
    const origin = {
      x: markerIndex === 1 || markerIndex === 2 ? columns - MARKER_SIZE : 0,
      y: markerIndex >= 2 ? rows - MARKER_SIZE : 0,
    };
    for (let y = 0; y < MARKER_SIZE; y++) {
      for (let x = 0; x < MARKER_SIZE; x++) {
        if (MARKER_PATTERN[y * MARKER_SIZE + x]) {
          baseGrid[(origin.y + y) * columns + (origin.x + x)] = 1;
        }
      }
    }
  }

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
    ...markerCenters.map(center => ({ gx: center.x, gy: center.y })),
  ];
  const slotAnchorWeights = createSlotAnchorWeights(dataSlots, anchorCoords);
  const slotWeightTotals = new Float32Array(dataSlots.length);
  for (let i = 0; i < dataSlots.length; i++) {
    const base = i * 9;
    slotWeightTotals[i] =
      slotAnchorWeights[base] + slotAnchorWeights[base + 1] + slotAnchorWeights[base + 2] +
      slotAnchorWeights[base + 3] + slotAnchorWeights[base + 4] + slotAnchorWeights[base + 5] +
      slotAnchorWeights[base + 6] + slotAnchorWeights[base + 7] + slotAnchorWeights[base + 8];
  }
  return {
    id,
    columns,
    rows,
    width,
    height,
    maxPacketSize,
    calibration,
    markerCenters,
    dataSlots,
    baseGrid,
    slotGridOffsets,
    slotCx,
    slotCy,
    anchorCoords,
    slotAnchorWeights,
    slotWeightTotals,
  };
}

export interface DecodedOpticalFrame {
  readonly frameId: number;
  readonly payload: Uint8Array;
}

export interface OpticalPixelImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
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

const COLOR_144_AUTO_PROFILE = createGridProfile('standard', 144, 108, 1152, 864, 4648, [
  { x: 65, y: 1, size: 2, white: false },
  { x: 72, y: 1, size: 2, white: true },
  { x: 141, y: 49, size: 2, white: false },
  { x: 141, y: 56, size: 2, white: true },
  { x: 65, y: 105, size: 2, white: false },
  { x: 72, y: 105, size: 2, white: true },
  { x: 1, y: 49, size: 2, white: true },
  { x: 1, y: 56, size: 2, white: false },
  { x: 68, y: 53, size: 2, white: false },
  { x: 73, y: 53, size: 2, white: true },
]);

let colorSignalDetectedInPass = false;

export class OpticalFrameDecoder {
  private lastCorners: FinderCandidate[] | null = null;
  private cornerVelocity: Array<{ dx: number; dy: number }> | null = null;
  private lastProfile: GridProfile = PROFILES.standard;
  private lastRadialK = 0;
  private grayscaleBuffer: Uint8Array | null = null;
  private missCount = 0;
  private trackedMissStreak = 0;
  private decodeCount = 0;
  private colorSignalDetected = false;

  consumeColorSignalDetected(): boolean {
    const detected = this.colorSignalDetected;
    this.colorSignalDetected = false;
    return detected;
  }

  decode(image: OpticalPixelImage): DecodedOpticalFrame | null {
    colorSignalDetectedInPass = false;
    this.colorSignalDetected = false;
    if (image.width < 32 || image.height < 32) {
      return null;
    }
    const pixelCount = image.width * image.height;
    if (!this.grayscaleBuffer || this.grayscaleBuffer.length !== pixelCount) {
      this.grayscaleBuffer = new Uint8Array(pixelCount);
    }

    let fullGrayReady = false;
    if (this.lastCorners) {
      const predictedCorners = predictCorners(this.lastCorners, this.cornerVelocity);
      const bounds = cornerBoundingBox(predictedCorners, image.width, image.height);
      const grayscale = grayscaleImageRoi(image, this.grayscaleBuffer, bounds);
      const tracked = tryTrackedCorners(
        grayscale,
        image.width,
        image.height,
        predictedCorners,
        this.lastProfile,
        this.lastRadialK,
        this.trackedMissStreak === 6,
      );
      if (tracked.frame) {
        if (tracked.directHit) {
          const nextCorners = refineSingleCorner(grayscale, image.width, image.height, tracked.corners, this.decodeCount & 3, this.lastProfile);
          this.lastCorners = nextCorners;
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
        return tracked.frame;
      }
      if (tracked.stillAligned && this.trackedMissStreak < 12) {
        if (colorSignalDetectedInPass) {
          this.colorSignalDetected = true;
        }
        this.lastCorners = tracked.corners;
        this.cornerVelocity = null;
        this.trackedMissStreak++;
        return null;
      }
    }

    if (!fullGrayReady) {
      grayscaleImage(image, this.grayscaleBuffer);
      fullGrayReady = true;
    }
    const grayscale = this.grayscaleBuffer;

    const allowFullResFallback = Math.max(image.width, image.height) < 900 || this.missCount % 2 === 0;
    const detected = detectAndDecode(
      grayscale,
      image.width,
      image.height,
      !allowFullResFallback,
      this.lastProfile,
      this.lastRadialK,
      this.missCount % 2 === 1,
    );
    if (!detected && colorSignalDetectedInPass) {
      this.colorSignalDetected = true;
    }
    if (detected) {
      this.cornerVelocity = this.lastCorners
        ? updateCornerVelocity(this.lastCorners, detected.corners, this.cornerVelocity)
        : null;
      this.lastCorners = detected.corners;
      this.lastProfile = detected.profile;
      this.lastRadialK = detected.radialK;
      this.decodeCount++;
      this.missCount = 0;
      this.trackedMissStreak = 0;
      return detected.frame;
    }

    this.missCount++;
    if (this.lastCorners && this.trackedMissStreak < 45) {
      this.trackedMissStreak++;
    } else {
      this.trackedMissStreak = 0;
      this.lastCorners = null;
      this.cornerVelocity = null;
      this.lastRadialK = 0;
    }
    return null;
  }

  reset(): void {
    this.lastCorners = null;
    this.cornerVelocity = null;
    this.lastProfile = PROFILES.standard;
    this.lastRadialK = 0;
    this.grayscaleBuffer = null;
    this.missCount = 0;
    this.trackedMissStreak = 0;
    this.decodeCount = 0;
  }
}

export function encodeOpticalGrid(
  payload: Uint8Array,
  frameId: number,
  density: OpticalGridDensity = 'standard',
): Uint8Array {
  const profile = PROFILES[density];
  if (payload.length > profile.maxPacketSize || !Number.isInteger(frameId) || frameId < 0 || frameId > 0xffffffff) {
    throw new RangeError('Optical frame payload or frame ID is out of range.');
  }
  const grid = new Uint8Array(profile.baseGrid);
  const frameBytes = encodeFrameBytes(payload, frameId);

  let paddingState = (frameId ^ 0xa341316c) >>> 0;
  const totalEncodedBits = frameBytes.length * 8;
  const slotOffsets = profile.slotGridOffsets;
  const slotCount = slotOffsets.length;
  for (let bit = 0; bit < slotCount; bit++) {
    let value: number;
    if (bit < totalEncodedBits) {
      value = (frameBytes[bit >>> 3] >>> (7 - (bit & 7))) & 1;
    } else {
      paddingState ^= paddingState << 13;
      paddingState ^= paddingState >>> 17;
      paddingState ^= paddingState << 5;
      value = paddingState >>> 31;
    }
    if (value) {
      grid[slotOffsets[bit]] = 1;
    }
  }
  return grid;
}

interface RenderSurface {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly imageData: ImageData;
  readonly pixels32: Uint32Array;
}

const RENDER_SURFACE_CACHE = new Map<OpticalGridDensity, RenderSurface>();

function getRenderSurface(profile: GridProfile): RenderSurface | null {
  if (typeof document === 'undefined') {
    return null;
  }
  let surface = RENDER_SURFACE_CACHE.get(profile.id);
  if (surface) {
    return surface;
  }
  const canvas = document.createElement('canvas');
  canvas.width = profile.columns;
  canvas.height = profile.rows;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context || typeof context.createImageData !== 'function') {
    return null;
  }
  const imageData = context.createImageData(profile.columns, profile.rows);
  const pixels32 = new Uint32Array(imageData.data.buffer);
  surface = { canvas, context, imageData, pixels32 };
  RENDER_SURFACE_CACHE.set(profile.id, surface);
  return surface;
}

export function renderOpticalFrame(
  canvas: HTMLCanvasElement,
  payload: Uint8Array,
  frameId: number,
  density: OpticalGridDensity = 'standard',
): void {
  const profile = PROFILES[density];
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
  const grid = encodeOpticalGrid(payload, frameId, density);
  const surface = typeof context.drawImage === 'function' ? getRenderSurface(profile) : null;
  if (surface) {
    const pixels32 = surface.pixels32;
    for (let i = 0; i < grid.length; i++) {
      pixels32[i] = grid[i] ? PIXEL_WHITE_32 : PIXEL_BLACK_32;
    }
    surface.context.putImageData(surface.imageData, 0, 0);
    context.imageSmoothingEnabled = false;
    context.drawImage(surface.canvas, 0, 0, profile.width, profile.height);
    return;
  }

  context.fillStyle = '#000';
  context.fillRect(0, 0, profile.width, profile.height);
  context.fillStyle = '#fff';
  const cellWidth = profile.width / profile.columns;
  const cellHeight = profile.height / profile.rows;
  for (let y = 0; y < profile.rows; y++) {
    const rowOffset = y * profile.columns;
    let x = 0;
    while (x < profile.columns) {
      if (!grid[rowOffset + x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < profile.columns && grid[rowOffset + x]) {
        x++;
      }
      context.fillRect(start * cellWidth, y * cellHeight, (x - start) * cellWidth, cellHeight);
    }
  }
}

export function decodeOpticalFrame(image: OpticalPixelImage): DecodedOpticalFrame | null {
  if (image.width < 32 || image.height < 32) {
    return null;
  }
  const grayscale = grayscaleImage(image);
  return detectAndDecode(grayscale, image.width, image.height)?.frame ?? null;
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
  for (let i = 0; i < velocity.length; i++) {
    const speed = Math.hypot(velocity[i].dx, velocity[i].dy);
    if (speed > maxSpeed) {
      maxSpeed = speed;
    }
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

function dampCornerVelocity(
  velocity: ReadonlyArray<{ dx: number; dy: number }>,
): Array<{ dx: number; dy: number }> | null {
  let maxSpeed = 0;
  const damped = velocity.map(v => {
    const dx = v.dx * 0.8;
    const dy = v.dy * 0.8;
    const speed = Math.hypot(dx, dy);
    if (speed > maxSpeed) {
      maxSpeed = speed;
    }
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
      // Cancel velocity prediction immediately when oscillatory tremor reverses direction.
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
    if (speed > maxSpeed) {
      maxSpeed = speed;
    }
    updated.push({ dx, dy });
  }
  return maxSpeed >= MIN_CORNER_VELOCITY_PX ? updated : null;
}

function encodeFrameBytes(payload: Uint8Array, frameId: number): Uint8Array {
  const headerRaw = new Uint8Array(FRAME_HEADER_RAW_SIZE);
  const headerView = new DataView(headerRaw.buffer);
  headerRaw[0] = FRAME_MAGIC[0];
  headerRaw[1] = FRAME_MAGIC[1];
  headerView.setUint32(2, frameId);
  headerView.setUint16(6, payload.length);
  const headerEncoded = rsEncode(headerRaw, FRAME_HEADER_NSYM);

  const bodyRaw = new Uint8Array(payload.length + FRAME_TRAILER_SIZE);
  bodyRaw.set(payload, 0);
  const crcInput = new Uint8Array(FRAME_HEADER_RAW_SIZE + payload.length);
  crcInput.set(headerRaw, 0);
  crcInput.set(payload, FRAME_HEADER_RAW_SIZE);
  new DataView(bodyRaw.buffer).setUint32(payload.length, crc32(crcInput));

  const bodyEncoded = encodeBodyBlocks(bodyRaw);
  const frameBytes = new Uint8Array(headerEncoded.length + bodyEncoded.length);
  frameBytes.set(headerEncoded, 0);
  frameBytes.set(bodyEncoded, headerEncoded.length);
  applyWhiteningBytes(frameBytes, 0);
  return frameBytes;
}

function createMarkerPattern(): boolean[] {
  return Array.from({ length: MARKER_SIZE * MARKER_SIZE }, (_, index) => {
    const x = index % MARKER_SIZE;
    const y = Math.floor(index / MARKER_SIZE);
    const dist = Math.max(Math.abs(x - 4), Math.abs(y - 4));
    return dist === 4 || dist === 2;
  });
}

function markerOrigin(index: number, profile: GridProfile): { x: number; y: number } {
  return {
    x: index === 1 || index === 2 ? profile.columns - MARKER_SIZE : 0,
    y: index >= 2 ? profile.rows - MARKER_SIZE : 0,
  };
}

function setGridPatch(grid: Uint8Array, columns: number, x: number, y: number, size: number, value: number): void {
  if (value === 0) {
    return;
  }
  for (let patchY = 0; patchY < size; patchY++) {
    for (let patchX = 0; patchX < size; patchX++) {
      grid[(y + patchY) * columns + (x + patchX)] = value;
    }
  }
}

function createDataSlots(
  columns: number,
  rows: number,
  calibration: ReadonlyArray<CalibrationPatch>,
): Array<{ x: number; y: number }> {
  const slots: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const inMarker = (x < MARKER_SIZE || x >= columns - MARKER_SIZE) &&
        (y < MARKER_SIZE || y >= rows - MARKER_SIZE);
      const inCalibration = calibration.some(patch =>
        x >= patch.x && x < patch.x + patch.size && y >= patch.y && y < patch.y + patch.size);
      if (!inMarker && !inCalibration) {
        slots.push({ x, y });
      }
    }
  }
  return slots;
}

function encodeBodyBlocks(bodyRaw: Uint8Array): Uint8Array {
  const numBlocks = Math.max(1, Math.ceil(bodyRaw.length / SINGLE_BLOCK_MAX_RAW));
  if (numBlocks === 1) {
    return rsEncode(bodyRaw, BODY_NSYM);
  }
  const encodedBlocks: Uint8Array[] = [];
  for (let b = 0; b < numBlocks; b++) {
    const blockRawLen = Math.floor(bodyRaw.length / numBlocks) + (b < bodyRaw.length % numBlocks ? 1 : 0);
    const blockRaw = new Uint8Array(blockRawLen);
    for (let i = 0; i < blockRawLen; i++) {
      blockRaw[i] = bodyRaw[i * numBlocks + b];
    }
    encodedBlocks.push(rsEncode(blockRaw, BODY_NSYM));
  }
  const totalLen = bodyRaw.length + numBlocks * BODY_NSYM;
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

function decodeBodyBlocks(bodyEncoded: Uint8Array, rawLength: number): Uint8Array | null {
  const numBlocks = Math.max(1, Math.ceil(rawLength / SINGLE_BLOCK_MAX_RAW));
  if (numBlocks === 1) {
    return rsDecode(bodyEncoded, BODY_NSYM);
  }
  const blocks: Uint8Array[] = [];
  const maxBlockEncLen = Math.ceil(rawLength / numBlocks) + BODY_NSYM;
  for (let b = 0; b < numBlocks; b++) {
    const blockRawLen = Math.floor(rawLength / numBlocks) + (b < rawLength % numBlocks ? 1 : 0);
    blocks.push(new Uint8Array(blockRawLen + BODY_NSYM));
  }
  let offset = 0;
  for (let i = 0; i < maxBlockEncLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      if (i < blocks[b].length) {
        blocks[b][i] = bodyEncoded[offset++];
      }
    }
  }
  const decodedBlocks: Uint8Array[] = [];
  for (let b = 0; b < numBlocks; b++) {
    const decoded = rsDecode(blocks[b], BODY_NSYM);
    if (!decoded) {
      return null;
    }
    decodedBlocks.push(decoded);
  }
  const raw = new Uint8Array(rawLength);
  for (let b = 0; b < numBlocks; b++) {
    const block = decodedBlocks[b];
    for (let i = 0; i < block.length; i++) {
      raw[i * numBlocks + b] = block[i];
    }
  }
  return raw;
}

function encodedBodyLength(rawLength: number): number {
  const numBlocks = Math.max(1, Math.ceil(rawLength / SINGLE_BLOCK_MAX_RAW));
  return rawLength + numBlocks * BODY_NSYM;
}

function createSlotAnchorWeights(
  dataSlots: ReadonlyArray<{ x: number; y: number }>,
  anchorCoords: ReadonlyArray<{ gx: number; gy: number }>,
): Float32Array {
  const weights = new Float32Array(dataSlots.length * 9);
  for (let slotIndex = 0; slotIndex < dataSlots.length; slotIndex++) {
    const slot = dataSlots[slotIndex];
    const gx = slot.x + 0.5;
    const gy = slot.y + 0.5;
    const base = slotIndex * 9;
    for (let a = 0; a < 9; a++) {
      const dx = gx - anchorCoords[a].gx;
      const dy = gy - anchorCoords[a].gy;
      weights[base + a] = 1 / (dx * dx + dy * dy + 64);
    }
  }
  return weights;
}

function cornerBoundingBox(
  corners: ReadonlyArray<FinderCandidate>,
  width: number,
  height: number,
): { x0: number; y0: number; x1: number; y1: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxMod = 4;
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

function grayscaleImageRoi(
  image: OpticalPixelImage,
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

function grayscaleImage(image: OpticalPixelImage, target?: Uint8Array): Uint8Array {
  const grayscale = target ?? new Uint8Array(image.width * image.height);
  const data = image.data;
  for (let pixel = 0, offset = 0; pixel < grayscale.length; pixel++, offset += 4) {
    grayscale[pixel] = (data[offset] * 77 + data[offset + 1] * 150 + data[offset + 2] * 29) >> 8;
  }
  return grayscale;
}

function downsampleGray2x(
  grayscale: Uint8Array,
  width: number,
  height: number,
): { gray: Uint8Array; width: number; height: number } {
  const dsWidth = width >> 1;
  const dsHeight = height >> 1;
  const ds = new Uint8Array(dsWidth * dsHeight);
  for (let y = 0; y < dsHeight; y++) {
    const row0 = (y * 2) * width;
    const row1 = row0 + width;
    const dstRow = y * dsWidth;
    for (let x = 0; x < dsWidth; x++) {
      const sx = x * 2;
      ds[dstRow + x] = (
        grayscale[row0 + sx] + grayscale[row0 + sx + 1] +
        grayscale[row1 + sx] + grayscale[row1 + sx + 1]
      ) >> 2;
    }
  }
  return { gray: ds, width: dsWidth, height: dsHeight };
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
      let min = 255;
      let max = 0;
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
      if (max - min >= 12) {
        blockValid[idx] = 1;
      }
    }
  }

  const intWidth = blocksX + 1;
  const intSum = new Int32Array(intWidth * (blocksY + 1));
  const intCount = new Int32Array(intWidth * (blocksY + 1));
  for (let by = 0; by < blocksY; by++) {
    let rowSum = 0;
    let rowCount = 0;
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

function findFinderCandidates(
  grayscale: Uint8Array,
  width: number,
  height: number,
  useDownsample = Math.max(width, height) >= 900,
): FinderCandidate[] {
  const scanSource = useDownsample ? downsampleGray2x(grayscale, width, height) : { gray: grayscale, width, height };
  const scanGray = scanSource.gray;
  const scanW = scanSource.width;
  const scanH = scanSource.height;
  const { thresholds, blocksX } = computeBlockThresholds(scanGray, scanW, scanH);
  const candidates: FinderCandidate[] = [];
  const rowStep = scanH >= 240 ? 2 : 1;
  const counts = [0, 0, 0, 0, 0];

  for (let y = 2; y < scanH - 2; y += rowStep) {
    counts[0] = 0;
    counts[1] = 0;
    counts[2] = 0;
    counts[3] = 0;
    counts[4] = 0;
    let state = 0;
    const rowOffset = y * scanW;
    const blockRowOffset = (y >> 3) * blocksX;

    for (let x = 0; x < scanW; x++) {
      const threshold = thresholds[blockRowOffset + (x >> 3)];
      const isBlack = scanGray[rowOffset + x] < threshold;
      if (isBlack) {
        if ((state & 1) === 1) {
          state++;
        }
        counts[state]++;
      } else if ((state & 1) === 1) {
        counts[state]++;
      } else if (state === 4) {
        if (foundRatio(counts)) {
          handlePossibleCenter(scanGray, thresholds, blocksX, scanW, scanH, counts, x, y, candidates);
        }
        counts[0] = counts[2];
        counts[1] = counts[3];
        counts[2] = counts[4];
        counts[3] = 1;
        counts[4] = 0;
        state = 3;
      } else if (state === 0 && counts[0] === 0) {
        // Wait for the first black run.
      } else {
        state++;
        counts[state] = 1;
      }
    }
    if (state === 4 && foundRatio(counts)) {
      handlePossibleCenter(scanGray, thresholds, blocksX, scanW, scanH, counts, scanW, y, candidates);
    }
  }

  if (useDownsample) {
    for (const candidate of candidates) {
      candidate.x *= 2;
      candidate.y *= 2;
      candidate.moduleH *= 2;
      candidate.moduleV *= 2;
    }
  }
  return candidates;
}

function foundRatio(counts: number[], toleranceScale = 0.72): boolean {
  const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  if (total < 7) {
    return false;
  }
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
  const totalH = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  const mh = totalH / 7;
  const initialCenterX = endX - counts[4] - counts[3] - counts[2] / 2;
  const cxInt = Math.round(initialCenterX);
  if (cxInt < 0 || cxInt >= width) {
    return;
  }

  const vertical = crossCheckDirection(grayscale, thresholds, blocksX, width, height, cxInt, y, 0, 1, counts[2]);
  if (!vertical) {
    return;
  }
  const mv = vertical.moduleSize;
  if (mv < mh * 0.45 || mv > mh * 2.2) {
    return;
  }

  const cyInt = Math.round(vertical.center);
  if (cyInt < 0 || cyInt >= height) {
    return;
  }
  const horizontal = crossCheckDirection(grayscale, thresholds, blocksX, width, height, cxInt, cyInt, 1, 0, counts[2]);
  if (!horizontal) {
    return;
  }
  const mhRefined = horizontal.moduleSize;
  const cxRefined = horizontal.center;

  const diag1 = crossCheckDirection(
    grayscale, thresholds, blocksX, width, height,
    Math.round(cxRefined), cyInt, 1, 1, counts[2], 0.72,
  );
  const diag2 = crossCheckDirection(
    grayscale, thresholds, blocksX, width, height,
    Math.round(cxRefined), cyInt, 1, -1, counts[2], 0.72,
  );
  if (!diag1 && !diag2) {
    return;
  }

  const contrast = measureMarkerContrast(grayscale, width, height, cxRefined, vertical.center, mhRefined, mv);
  if (contrast < 14) {
    return;
  }

  const mergeDist = Math.max(mhRefined, mv) * 1.6;
  for (const existing of candidates) {
    if (Math.hypot(existing.x - cxRefined, existing.y - vertical.center) < mergeDist &&
        Math.abs(existing.moduleH - mhRefined) < Math.max(2, mhRefined * 0.6)) {
      const nextCount = existing.count + 1;
      existing.x = (existing.x * existing.count + cxRefined) / nextCount;
      existing.y = (existing.y * existing.count + vertical.center) / nextCount;
      existing.moduleH = (existing.moduleH * existing.count + mhRefined) / nextCount;
      existing.moduleV = (existing.moduleV * existing.count + mv) / nextCount;
      existing.contrast = (existing.contrast * existing.count + contrast) / nextCount;
      existing.count = nextCount;
      return;
    }
  }

  candidates.push({
    x: cxRefined,
    y: vertical.center,
    moduleH: mhRefined,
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
  toleranceScale = 0.72,
): { center: number; moduleSize: number } | null {
  const maxRun = Math.max(4, Math.ceil(centerCountHint * 2.5));
  const c = [0, 0, 0, 0, 0];

  const isBlackAt = (px: number, py: number): boolean =>
    grayscale[py * width + px] < thresholds[(py >> 3) * blocksX + (px >> 3)];

  if (!isBlackAt(startX, startY)) {
    return null;
  }

  let step = 0;
  while (true) {
    const px = startX - step * dx;
    const py = startY - step * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || !isBlackAt(px, py)) break;
    c[2]++;
    step++;
    if (c[2] > maxRun) return null;
  }
  let negEnd = step;
  while (true) {
    const px = startX - negEnd * dx;
    const py = startY - negEnd * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || isBlackAt(px, py)) break;
    c[1]++;
    negEnd++;
    if (c[1] > maxRun) return null;
  }
  while (true) {
    const px = startX - negEnd * dx;
    const py = startY - negEnd * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || !isBlackAt(px, py)) break;
    c[0]++;
    negEnd++;
    if (c[0] > maxRun) return null;
  }
  if (c[0] === 0 || c[1] === 0) return null;

  let posStep = 1;
  while (true) {
    const px = startX + posStep * dx;
    const py = startY + posStep * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || !isBlackAt(px, py)) break;
    c[2]++;
    posStep++;
    if (c[2] > maxRun) return null;
  }
  while (true) {
    const px = startX + posStep * dx;
    const py = startY + posStep * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || isBlackAt(px, py)) break;
    c[3]++;
    posStep++;
    if (c[3] > maxRun) return null;
  }
  while (true) {
    const px = startX + posStep * dx;
    const py = startY + posStep * dy;
    if (px < 0 || py < 0 || px >= width || py >= height || !isBlackAt(px, py)) break;
    c[4]++;
    posStep++;
    if (c[4] > maxRun) return null;
  }
  if (c[3] === 0 || c[4] === 0) return null;

  if (!foundRatio(c, toleranceScale)) {
    return null;
  }
  const total = c[0] + c[1] + c[2] + c[3] + c[4];
  const endCoord = (dx !== 0 ? startX : startY) + posStep * (dx !== 0 ? dx : dy);
  const dir = dx !== 0 ? dx : dy;
  const center = endCoord - dir * (c[4] + c[3] + c[2] / 2);
  return { center, moduleSize: total / 7 };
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
  const ringSamples = [
    sampleGray(grayscale, width, height, cx - 2 * mh, cy),
    sampleGray(grayscale, width, height, cx + 2 * mh, cy),
    sampleGray(grayscale, width, height, cx, cy - 2 * mv),
    sampleGray(grayscale, width, height, cx, cy + 2 * mv),
  ];
  const ringMean = (ringSamples[0] + ringSamples[1] + ringSamples[2] + ringSamples[3]) / 4;
  return ringMean - centerLum;
}

function tryCandidateQuads(
  grayscale: Uint8Array,
  width: number,
  height: number,
  rawCandidates: FinderCandidate[],
  profiles: ReadonlyArray<GridProfile>,
  preferredRadialK = 0,
): { corners: FinderCandidate[]; frame: DecodedOpticalFrame; profile: GridProfile; radialK: number } | null {
  if (rawCandidates.length < 4) {
    return null;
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
          if (!ordered || !isPlausibleQuad(ordered)) {
            continue;
          }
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

  let attempts = 0;
  const maxAttempts = 24;
  for (const { ordered } of plausibleQuads) {
    for (const profile of profiles) {
      const oriented = orientAndRefineQuad(grayscale, width, height, ordered, profile);
      if (!oriented) {
        continue;
      }
      attempts++;
      const decoded = decodeWithRadialSearch(grayscale, width, height, oriented.transform, profile, preferredRadialK);
      if (decoded) {
        return { corners: oriented.corners, frame: decoded.frame, profile, radialK: decoded.radialK };
      }
      if (colorSignalDetectedInPass) {
        return null;
      }
      if (attempts >= maxAttempts) {
        return null;
      }
    }
  }
  return null;
}

const ALL_PROFILES: ReadonlyArray<GridProfile> = [PROFILES.standard, PROFILES.turbo, PROFILES.ultra];

function detectAndDecode(
  grayscale: Uint8Array,
  width: number,
  height: number,
  fastOnly = false,
  preferredProfile: GridProfile = PROFILES.standard,
  preferredRadialK = 0,
  checkMaxColorAuto = false,
): { corners: FinderCandidate[]; frame: DecodedOpticalFrame; profile: GridProfile; radialK: number } | null {
  const profiles: GridProfile[] = [preferredProfile];
  for (const candidate of ALL_PROFILES) {
    if (candidate.id !== preferredProfile.id) {
      profiles.push(candidate);
    }
  }
  const canDownsample = Math.max(width, height) >= 900;
  if (canDownsample) {
    const fastCandidates = findFinderCandidates(grayscale, width, height, true);
    const fastResult = tryCandidateQuads(grayscale, width, height, fastCandidates, profiles, preferredRadialK);
    if (fastResult) {
      return fastResult;
    }
    if (fastOnly) {
      return null;
    }
  }

  const fullCandidates = findFinderCandidates(grayscale, width, height, false);
  const result = tryCandidateQuads(grayscale, width, height, fullCandidates, profiles, preferredRadialK);
  if (!result && !colorSignalDetectedInPass && checkMaxColorAuto) {
    tryCandidateQuads(grayscale, width, height, fullCandidates, [COLOR_144_AUTO_PROFILE], preferredRadialK);
  }
  return result;
}

function tryTrackedCorners(
  grayscale: Uint8Array,
  width: number,
  height: number,
  previous: FinderCandidate[],
  profile: GridProfile,
  preferredRadialK = 0,
  probeRadial = false,
): { corners: FinderCandidate[]; frame: DecodedOpticalFrame | null; stillAligned: boolean; directHit: boolean; radialK: number } {
  const cloned = previous.map(c => ({ ...c }));
  const initialTransform = solveHomography(cloned, profile);
  if (!initialTransform) {
    return { corners: cloned, frame: null, stillAligned: false, directHit: false, radialK: preferredRadialK };
  }
  const direct = decodeWithTransform(grayscale, width, height, initialTransform, profile, preferredRadialK);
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
    const decoded = decodeWithRadialSearch(grayscale, width, height, refinedTransform, profile, preferredRadialK);
    if (decoded) {
      return { corners: refined, frame: decoded.frame, stillAligned: true, directHit: false, radialK: decoded.radialK };
    }
  } else if (maxDelta >= 0.4) {
    const frame = decodeWithTransform(grayscale, width, height, refinedTransform, profile, preferredRadialK);
    if (frame) {
      return { corners: refined, frame, stillAligned: true, directHit: false, radialK: preferredRadialK };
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
    if (cross <= 0) {
      return null;
    }
  }
  return sorted;
}

function isPlausibleQuad(quad: FinderCandidate[]): boolean {
  let minMod = Infinity;
  let maxMod = 0;
  for (const point of quad) {
    const m = (point.moduleH + point.moduleV) / 2;
    if (m < minMod) minMod = m;
    if (m > maxMod) maxMod = m;
  }
  if (maxMod > minMod * 2.8) {
    return false;
  }
  const minSide = Math.max(15, minMod * 30);
  const sides: number[] = [];
  for (let index = 0; index < 4; index++) {
    const next = quad[(index + 1) & 3];
    const len = Math.hypot(next.x - quad[index].x, next.y - quad[index].y);
    if (len < minSide) {
      return false;
    }
    sides.push(len);
  }
  const maxSide = Math.max(...sides);
  const minQuadSide = Math.min(...sides);
  if (maxSide > minQuadSide * 4.5) {
    return false;
  }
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
  profile: GridProfile,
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
    if (!transform) {
      continue;
    }
    const orientationScore = scoreOrientationPatches(grayscale, width, height, transform, profile);
    if (orientationScore > bestScore) {
      bestScore = orientationScore;
      bestRotation = rotated;
      bestTransform = transform;
    }
  }

  if (!bestRotation || !bestTransform || bestScore < 16) {
    return null;
  }

  const refinedCorners = refineQuadCorners(grayscale, width, height, bestRotation, profile);
  const refinedTransform = solveHomography(refinedCorners, profile);
  if (!refinedTransform) {
    return null;
  }
  let validCornerMarkers = 0;
  for (let cornerIndex = 0; cornerIndex < 4; cornerIndex++) {
    const centerGrid = profile.markerCenters[cornerIndex];
    const basePx = projectGridPoint(refinedTransform, centerGrid.x, centerGrid.y);
    const stepGx = projectGridPoint(refinedTransform, centerGrid.x + 1, centerGrid.y);
    const stepGy = projectGridPoint(refinedTransform, centerGrid.x, centerGrid.y + 1);
    const score = markerContrastScore(
      grayscale,
      width,
      height,
      refinedCorners[cornerIndex].x,
      refinedCorners[cornerIndex].y,
      stepGx.x - basePx.x,
      stepGx.y - basePx.y,
      stepGy.x - basePx.x,
      stepGy.y - basePx.y,
    );
    if (score >= 12) {
      validCornerMarkers++;
    }
  }
  if (validCornerMarkers < 3) {
    return null;
  }
  return { corners: refinedCorners, transform: refinedTransform };
}

function scoreOrientationPatches(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  profile: GridProfile,
): number {
  let validPairs = 0;
  let totalMargin = 0;
  for (let pair = 0; pair < 4; pair++) {
    const first = profile.calibration[pair * 2];
    const second = profile.calibration[pair * 2 + 1];
    const lumFirst = samplePatchGray(grayscale, width, height, transform, first);
    const lumSecond = samplePatchGray(grayscale, width, height, transform, second);
    const whiteLum = first.white ? lumFirst : lumSecond;
    const blackLum = first.white ? lumSecond : lumFirst;
    const margin = whiteLum - blackLum;
    if (margin >= 8) {
      validPairs++;
    }
    totalMargin += margin;
  }
  return validPairs >= 2 ? totalMargin : -Infinity;
}

function refineQuadCorners(
  grayscale: Uint8Array,
  width: number,
  height: number,
  corners: FinderCandidate[],
  profile: GridProfile,
): FinderCandidate[] {
  const transform = solveHomography(corners, profile);
  if (!transform) {
    return corners;
  }
  const refined = corners.map(c => ({ ...c }));
  for (let cornerIndex = 0; cornerIndex < 4; cornerIndex++) {
    refineSingleCornerInPlace(grayscale, width, height, refined, corners, cornerIndex, transform, profile, 4);
  }
  return refined;
}

function refineSingleCorner(
  grayscale: Uint8Array,
  width: number,
  height: number,
  corners: FinderCandidate[],
  cornerIndex: number,
  profile: GridProfile,
): FinderCandidate[] {
  const transform = solveHomography(corners, profile);
  if (!transform) {
    return corners;
  }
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
  profile: GridProfile,
  passes: number,
): void {
  const centerGrid = profile.markerCenters[cornerIndex];
  const basePx = projectGridPoint(transform, centerGrid.x, centerGrid.y);
  const stepGx = projectGridPoint(transform, centerGrid.x + 1, centerGrid.y);
  const stepGy = projectGridPoint(transform, centerGrid.x, centerGrid.y + 1);
  const jxx = stepGx.x - basePx.x;
  const jxy = stepGx.y - basePx.y;
  const jyx = stepGy.x - basePx.x;
  const jyy = stepGy.y - basePx.y;

  let bestX = refined[cornerIndex].x;
  let bestY = refined[cornerIndex].y;
  let bestScore = markerContrastScore(grayscale, width, height, bestX, bestY, jxx, jxy, jyx, jyy);

  const avgModule = (refined[cornerIndex].moduleH + refined[cornerIndex].moduleV) * 0.5;
  let step = Math.max(passes <= 2 ? 0.5 : 0.8, avgModule * (passes <= 2 ? 0.25 : 0.4));
  const maxDrift = Math.max(14, refined[cornerIndex].moduleH * 3.8);
  for (let pass = 0; pass < passes; pass++) {
    let improved = true;
    while (improved) {
      improved = false;
      for (const [ox, oy] of [[-step, 0], [step, 0], [0, -step], [0, step]]) {
        const candX = bestX + ox;
        const candY = bestY + oy;
        if (Math.hypot(candX - anchorOrigin[cornerIndex].x, candY - anchorOrigin[cornerIndex].y) > maxDrift) {
          continue;
        }
        const score = markerContrastScore(grayscale, width, height, candX, candY, jxx, jxy, jyx, jyy);
        if (score > bestScore + 0.5) {
          bestScore = score;
          bestX = candX;
          bestY = candY;
          improved = true;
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
  let blackSum = 0;
  let blackCount = 0;
  let whiteSum = 0;
  let whiteCount = 0;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      const px = cx + jxx * dx + jyx * dy;
      const py = cy + jxy * dx + jyy * dy;
      if (px < 0 || py < 0 || px >= width - 1 || py >= height - 1) {
        return -Infinity;
      }
      const lum = sampleGray(grayscale, width, height, px, py);
      if (dist === 2) {
        whiteSum += lum;
        whiteCount++;
      } else {
        blackSum += lum;
        blackCount++;
      }
    }
  }
  return whiteSum / whiteCount - blackSum / blackCount;
}

const RADIAL_PROBE_VALUES = [0, 0.016, 0.032, 0.048, -0.02] as const;

function decodeWithRadialSearch(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  profile: GridProfile,
  initialRadialK: number,
): { frame: DecodedOpticalFrame; radialK: number } | null {
  if (!Number.isNaN(initialRadialK)) {
    const initial = decodeWithTransform(grayscale, width, height, transform, profile, initialRadialK);
    if (initial) {
      return { frame: initial, radialK: initialRadialK };
    }
    if (colorSignalDetectedInPass) {
      return null;
    }
  }
  for (const radialK of RADIAL_PROBE_VALUES) {
    if (radialK === initialRadialK) {
      continue;
    }
    const frame = decodeWithTransform(grayscale, width, height, transform, profile, radialK);
    if (frame) {
      return { frame, radialK };
    }
    if (colorSignalDetectedInPass) {
      return null;
    }
  }
  return null;
}

function decodeWithTransform(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  profile: GridProfile,
  radialK = 0,
): DecodedOpticalFrame | null {
  const anchors = collectThresholdAnchors(grayscale, width, height, transform, profile, radialK);
  if (!anchors) {
    return null;
  }

  const headerEncoded = new Uint8Array(FRAME_HEADER_ENCODED_SIZE);
  readSlotBytes(grayscale, width, height, transform, anchors, 0, FRAME_HEADER_ENCODED_SIZE, headerEncoded, profile, radialK);
  applyWhiteningBytes(headerEncoded, 0);

  const headerRaw = rsDecode(headerEncoded, FRAME_HEADER_NSYM);
  if (!headerRaw) {
    return null;
  }
  if (headerRaw[0] !== FRAME_MAGIC[0] || headerRaw[1] !== FRAME_MAGIC[1]) {
    if (headerRaw[0] === 0x4f && (headerRaw[1] === 0x42 || headerRaw[1] === 0x43)) {
      colorSignalDetectedInPass = true;
    }
    return null;
  }
  const headerView = new DataView(headerRaw.buffer);
  const frameId = headerView.getUint32(2);
  const payloadLength = headerView.getUint16(6);
  if (payloadLength > profile.maxPacketSize) {
    return null;
  }

  const rawBodyLen = payloadLength + FRAME_TRAILER_SIZE;
  const encBodyLen = encodedBodyLength(rawBodyLen);
  if ((FRAME_HEADER_ENCODED_SIZE + encBodyLen) * 8 > profile.dataSlots.length) {
    return null;
  }

  const bodyEncoded = new Uint8Array(encBodyLen);
  readSlotBytes(
    grayscale, width, height, transform, anchors,
    FRAME_HEADER_ENCODED_SIZE, encBodyLen, bodyEncoded, profile, radialK,
  );
  applyWhiteningBytes(bodyEncoded, FRAME_HEADER_ENCODED_SIZE);

  const bodyRaw = decodeBodyBlocks(bodyEncoded, rawBodyLen);
  if (!bodyRaw) {
    return null;
  }

  const payload = bodyRaw.subarray(0, payloadLength);
  const storedCrc = new DataView(bodyRaw.buffer, bodyRaw.byteOffset, bodyRaw.byteLength).getUint32(payloadLength);
  const crcInput = new Uint8Array(FRAME_HEADER_RAW_SIZE + payloadLength);
  crcInput.set(headerRaw, 0);
  crcInput.set(payload, FRAME_HEADER_RAW_SIZE);
  if (storedCrc !== crc32(crcInput)) {
    return null;
  }

  return { frameId, payload: payload.slice() };
}

function collectThresholdAnchors(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  profile: GridProfile,
  radialK = 0,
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
      if (pair < 4) {
        return null;
      }
      continue;
    }
    const coord = profile.anchorCoords[pair];
    anchors.push({
      id: pair,
      gx: coord.gx,
      gy: coord.gy,
      threshold: (whiteLum + blackLum) * 0.5,
    });
  }

  for (let corner = 0; corner < 4; corner++) {
    const origin = markerOrigin(corner, profile);
    const center = profile.markerCenters[corner];
    let blackSum = 0;
    let blackCount = 0;
    let whiteSum = 0;
    let whiteCount = 0;
    for (let dy = 1; dy <= 7; dy++) {
      for (let dx = 1; dx <= 7; dx++) {
        const dist = Math.max(Math.abs(dx - 4), Math.abs(dy - 4));
        if (dist !== 2 && dist !== 3) {
          continue;
        }
        const lum = sampleSlotGray(grayscale, width, height, transform, origin.x + dx, origin.y + dy);
        if (dist === 2) {
          whiteSum += lum;
          whiteCount++;
        } else {
          blackSum += lum;
          blackCount++;
        }
      }
    }
    const whiteMean = whiteSum / whiteCount;
    const blackMean = blackSum / blackCount;
    if (whiteMean - blackMean >= 16) {
      anchors.push({
        id: 5 + corner,
        gx: center.x,
        gy: center.y,
        threshold: (whiteMean + blackMean) * 0.5,
      });
    }
  }

  return anchors.length >= 4 ? anchors : null;
}

function readSlotBytes(
  grayscale: Uint8Array,
  width: number,
  height: number,
  transform: number[],
  anchors: AnchorSample[],
  byteOffset: number,
  byteLength: number,
  target: Uint8Array,
  profile: GridProfile,
  radialK = 0,
): void {
  const startBit = byteOffset * 8;
  const endBit = startBit + byteLength * 8;
  const anchorCount = anchors.length;
  const { slotCx, slotCy, slotAnchorWeights, slotWeightTotals, columns, rows } = profile;
  const halfCols = columns * 0.5;
  const halfRows = rows * 0.5;
  const invCornerHalfX = 1 / (halfCols - MARKER_CENTER);
  const invCornerHalfY = 1 / (halfRows - MARKER_CENTER);
  const t0 = transform[0], t1 = transform[1], t2 = transform[2];
  const t3 = transform[3], t4 = transform[4], t5 = transform[5];
  const t6 = transform[6], t7 = transform[7];
  const maxX = width - 1.001;
  const maxY = height - 1.001;

  if (anchorCount === 9 && anchors[8].id === 8) {
    const a0 = anchors[0].threshold;
    const a1 = anchors[1].threshold;
    const a2 = anchors[2].threshold;
    const a3 = anchors[3].threshold;
    const a4 = anchors[4].threshold;
    const a5 = anchors[5].threshold;
    const a6 = anchors[6].threshold;
    const a7 = anchors[7].threshold;
    const a8 = anchors[8].threshold;

    for (let bit = startBit; bit < endBit; bit++) {
      let cx = slotCx[bit];
      let cy = slotCy[bit];
      if (radialK !== 0) {
        const du = cx - halfCols;
        const dv = cy - halfRows;
        const u = du * invCornerHalfX;
        const v = dv * invCornerHalfY;
        const factor = radialK * ((1 - u * u) * 0.64 + (1 - v * v) * 0.36);
        cx += du * factor;
        cy += dv * factor;
      }
      const invD = 1 / (t6 * cx + t7 * cy + 1);
      let px = (t0 * cx + t1 * cy + t2) * invD;
      let py = (t3 * cx + t4 * cy + t5) * invD;
      if (px < 0) px = 0;
      else if (px > maxX) px = maxX;
      if (py < 0) py = 0;
      else if (py > maxY) py = maxY;
      const x0 = px | 0;
      const y0 = py | 0;
      const fx = px - x0;
      const fy = py - y0;
      const row0 = y0 * width + x0;
      const row1 = row0 + width;
      const v00 = grayscale[row0];
      const v10 = grayscale[row0 + 1];
      const v01 = grayscale[row1];
      const v11 = grayscale[row1 + 1];
      const top = v00 + (v10 - v00) * fx;
      const lum = top + (v01 + (v11 - v01) * fx - top) * fy;

      const wBase = bit * 9;
      const weightedSum =
        a0 * slotAnchorWeights[wBase] +
        a1 * slotAnchorWeights[wBase + 1] +
        a2 * slotAnchorWeights[wBase + 2] +
        a3 * slotAnchorWeights[wBase + 3] +
        a4 * slotAnchorWeights[wBase + 4] +
        a5 * slotAnchorWeights[wBase + 5] +
        a6 * slotAnchorWeights[wBase + 6] +
        a7 * slotAnchorWeights[wBase + 7] +
        a8 * slotAnchorWeights[wBase + 8];
      if (lum * slotWeightTotals[bit] > weightedSum) {
        const localBit = bit - startBit;
        target[localBit >>> 3] |= 1 << (7 - (localBit & 7));
      }
    }
    return;
  }

  const anchorIds = new Int32Array(anchorCount);
  const anchorThresholds = new Float64Array(anchorCount);
  for (let a = 0; a < anchorCount; a++) {
    anchorIds[a] = anchors[a].id;
    anchorThresholds[a] = anchors[a].threshold;
  }

  for (let bit = startBit; bit < endBit; bit++) {
    let cx = slotCx[bit];
    let cy = slotCy[bit];
    if (radialK !== 0) {
      const du = cx - halfCols;
      const dv = cy - halfRows;
      const u = du * invCornerHalfX;
      const v = dv * invCornerHalfY;
      const factor = radialK * ((1 - u * u) * 0.64 + (1 - v * v) * 0.36);
      cx += du * factor;
      cy += dv * factor;
    }
    const invD = 1 / (t6 * cx + t7 * cy + 1);
    let px = (t0 * cx + t1 * cy + t2) * invD;
    let py = (t3 * cx + t4 * cy + t5) * invD;
    if (px < 0) px = 0;
    else if (px > maxX) px = maxX;
    if (py < 0) py = 0;
    else if (py > maxY) py = maxY;
    const x0 = px | 0;
    const y0 = py | 0;
    const fx = px - x0;
    const fy = py - y0;
    const row0 = y0 * width + x0;
    const row1 = row0 + width;
    const v00 = grayscale[row0];
    const v10 = grayscale[row0 + 1];
    const v01 = grayscale[row1];
    const v11 = grayscale[row1 + 1];
    const top = v00 + (v10 - v00) * fx;
    const lum = top + (v01 + (v11 - v01) * fx - top) * fy;

    const wBase = bit * 9;
    let weightedSum = 0;
    let weightTotal = 0;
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

function solveHomography(points: ReadonlyArray<{ x: number; y: number }>, profile: GridProfile): number[] | null {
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
      if (Math.abs(matrix[row][pivot]) > Math.abs(matrix[best][pivot])) {
        best = row;
      }
    }
    if (Math.abs(matrix[best][pivot]) < 1e-8) {
      return null;
    }
    [matrix[pivot], matrix[best]] = [matrix[best], matrix[pivot]];
    const divisor = matrix[pivot][pivot];
    for (let column = pivot; column <= 8; column++) {
      matrix[pivot][column] /= divisor;
    }
    for (let row = 0; row < 8; row++) {
      if (row === pivot) {
        continue;
      }
      const factor = matrix[row][pivot];
      for (let column = pivot; column <= 8; column++) {
        matrix[row][column] -= factor * matrix[pivot][column];
      }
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
  profile?: GridProfile,
  radialK = 0,
): number {
  let total = 0;
  let count = 0;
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
  profile?: GridProfile,
  radialK = 0,
): number {
  let cx = cellX + 0.5;
  let cy = cellY + 0.5;
  if (radialK !== 0 && profile) {
    const halfCols = profile.columns * 0.5;
    const halfRows = profile.rows * 0.5;
    const du = cx - halfCols;
    const dv = cy - halfRows;
    const u = du / (halfCols - MARKER_CENTER);
    const v = dv / (halfRows - MARKER_CENTER);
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

function sampleGray(
  grayscale: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): number {
  const clampedX = Math.max(0, Math.min(width - 1.001, x));
  const clampedY = Math.max(0, Math.min(height - 1.001, y));
  const x0 = Math.floor(clampedX);
  const y0 = Math.floor(clampedY);
  const fx = clampedX - x0;
  const fy = clampedY - y0;
  const row0 = y0 * width + x0;
  const row1 = row0 + width;
  const v00 = grayscale[row0];
  const v10 = grayscale[row0 + 1];
  const v01 = grayscale[row1];
  const v11 = grayscale[row1 + 1];
  const top = v00 + (v10 - v00) * fx;
  const bottom = v01 + (v11 - v01) * fx;
  return top + (bottom - top) * fy;
}
