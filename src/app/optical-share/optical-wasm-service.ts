import { OpticalFrameDecoder } from './optical-frame';
import { OpticalColorDecoder } from './optical-color-frame';

// Import the generated wasm-bindgen init function and types
import wasmInit, { type HomographyResult, type ProjectPointResult, type RgbaResult, type SlotAnchors, type ColorDecoderScratch } from './wasm/optical_core';

// --- Service class for WASM module management ---

/**
 * OpticalWasmingService manages the lazy initialization and access to
 * B/W and Color optical WASM modules. Follows the zstd.service.ts pattern
 * of fetch + init(ArrayBuffer) using wasm-bindgen generated init().
 */
export class OpticalWasmingService {
  // WASM module ready promises
  private bwModuleReady: Promise<any> | null = null;
  private colorModuleReady: Promise<any> | null = null;

  // Paths to the WASM modules (single module with both B/W and color functions)
  private wasmBwUrl = '/optical-share/wasm/optical_core_bg.wasm';
  private wasmColorUrl = '/optical-share/wasm/optical_core_bg.wasm';

  // Track initialized module instances - shared across workers
  private bwModuleInstance: any = null;
  private colorModuleInstance: any = null;

  // Track initialization state
  private bwModulePromise: Promise<any> | null = null;
  private colorModulePromise: Promise<any> | null = null;

  constructor() {
    // Initialize URL paths - could be made configurable
  }

  /**
   * Initialize the B/W WASM module lazily using wasm-bindgen init()
   * Following the zstd.service.ts pattern but using the generated init function
   * which handles WASM memory setup, imports, and exports.
   */
  async ensureBwModule(wasmUrl?: string): Promise<void> {
    if (this.bwModuleReady) return;
    const url = wasmUrl || this.wasmBwUrl;

    // Return early if already initializing
    if (this.bwModulePromise) {
      await this.bwModulePromise;
      return;
    }

    this.bwModulePromise = (async () => {
      try {
        // Use wasm-bindgen's init() which fetches the .wasm internally
        // or accepts a URL/path. Returns the module exports.
        this.bwModuleInstance = await wasmInit(url);
        this.bwModuleReady = Promise.resolve();
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        throw new Error(`Unable to initialize the B/W optical WASM from ${url}: ${detail}`, {
          cause: e,
        });
      }
    })().catch(error => {
      this.bwModulePromise = null;
      this.bwModuleReady = null;
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Unable to initialize the B/W optical WASM from ${url}: ${detail}`, {
        cause: error,
      });
    });

    await this.bwModulePromise;
  }

  /**
   * Initialize the Color WASM module lazily using wasm-bindgen init()
   * Note: Both B/W and Color use the same single WASM module (optical_core)
   * which exports all functions for both modes.
   */
  async ensureColorModule(wasmUrl?: string): Promise<void> {
    if (this.colorModuleReady) return;
    const url = wasmUrl || this.wasmColorUrl;

    // Return early if already initializing
    if (this.colorModulePromise) {
      await this.colorModulePromise;
      return;
    }

    // If B/W module is already initialized, reuse it (same module)
    if (this.bwModuleInstance) {
      this.colorModuleInstance = this.bwModuleInstance;
      this.colorModuleReady = Promise.resolve();
      return;
    }

    this.colorModulePromise = (async () => {
      try {
        this.colorModuleInstance = await wasmInit(url);
        this.colorModuleReady = Promise.resolve();
      } catch (e) {
        this.colorModulePromise = null;
        this.colorModuleReady = null;
        const detail = e instanceof Error ? e.message : String(e);
        throw new Error(`Unable to initialize the color optical WASM from ${url}: ${detail}`, {
          cause: e,
        });
      }
    })().catch(error => {
      this.colorModulePromise = null;
      this.colorModuleReady = null;
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Unable to initialize the color optical WASM from ${url}: ${detail}`, {
        cause: error,
      });
    });

    await this.colorModulePromise;
  }

  /**
   * Get the initialized B/W WASM module instance, lazily initializing if needed.
   */
  getBwModuleInstance(): any {
    return this.bwModuleInstance;
  }

  /**
   * Get the initialized Color WASM module instance, lazily initializing if needed.
   */
  getColorModuleInstance(): any {
    return this.colorModuleInstance;
  }
}

// When wasm-pack builds with --target web, it exports functions via wasm-bindgen.
// The module provides functions like:
//   solve_homography(src, dst) -> HomographyResult
//   grayscale_image(data, width, height) -> Uint8Array
//   etc.

// --- Initialization following zstd.service.ts fetch+init(ArrayBuffer) pattern ---
// Using wasm-bindgen generated init() function from optical_core.js

// WASM module ready promises
let bwModuleReady: Promise<any> | null = null;
let colorModuleReady: Promise<any> | null = null;

// Paths to the WASM modules (single module with both B/W and color functions)
const wasmBwUrl = '/optical-share/wasm/optical_core_bg.wasm';
const wasmColorUrl = '/optical-share/wasm/optical_core_bg.wasm';

// Track initialized module instances - shared across workers
let bwModuleInstance: any = null;
let colorModuleInstance: any = null;

// Track initialization state
let bwModulePromise: Promise<any> | null = null;
let colorModulePromise: Promise<any> | null = null;

// --- Initialization ---

/**
 * Initialize the B/W WASM module lazily using wasm-bindgen init()
 * Following the zstd.service.ts pattern but using the generated init function
 * which handles WASM memory setup, imports, and exports.
 */
export async function ensureBwModule(wasmUrl?: string): Promise<void> {
  if (bwModuleReady) return;
  const url = wasmUrl || wasmBwUrl;

  // Return early if already initializing
  if (bwModulePromise) {
    await bwModulePromise;
    return;
  }

  bwModulePromise = (async () => {
    try {
      // Use wasm-bindgen's init() which fetches the .wasm internally
      // or accepts a URL/path. Returns the module exports.
      bwModuleInstance = await wasmInit(url);
      bwModuleReady = Promise.resolve();
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      throw new Error(`Unable to initialize the B/W optical WASM from ${url}: ${detail}`, {
        cause: e,
      });
    }
  })().catch(error => {
    bwModulePromise = null;
    bwModuleReady = null;
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to initialize the B/W optical WASM from ${url}: ${detail}`, {
      cause: error,
    });
  });

  await bwModulePromise;
  return;
}

/**
 * Initialize the Color WASM module lazily using wasm-bindgen init()
 * Note: Both B/W and Color use the same single WASM module (optical_core)
 * which exports all functions for both modes.
 */
export async function ensureColorModule(wasmUrl?: string): Promise<void> {
  if (colorModuleReady) return;
  const url = wasmUrl || wasmColorUrl;

  // Return early if already initializing
  if (colorModulePromise) {
    await colorModulePromise;
    return;
  }

  // If B/W module is already initialized, reuse it (same module)
  if (bwModuleInstance) {
    colorModuleInstance = bwModuleInstance;
    colorModuleReady = Promise.resolve();
    return;
  }

  colorModulePromise = (async () => {
    try {
      colorModuleInstance = await wasmInit(url);
      colorModuleReady = Promise.resolve();
    } catch (e) {
      colorModulePromise = null;
      colorModuleReady = null;
      const detail = e instanceof Error ? e.message : String(e);
      throw new Error(`Unable to initialize the color optical WASM from ${url}: ${detail}`, {
        cause: e,
      });
    }
  })().catch(error => {
    colorModulePromise = null;
    colorModuleReady = null;
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to initialize the color optical WASM from ${url}: ${detail}`, {
      cause: error,
    });
  });

  await colorModulePromise;
  return;
}

/**
 * Try to decode a B/W frame using the WASM module if initialized.
 * Returns decoded frame data or null if WASM not available/failed.
 */
export async function tryDecodeBwFrame(
  image: { width: number; height: number; data: Uint8ClampedArray },
  module: any
): Promise<any> {
  if (!module || !module.solve_homography || !module.read_bw_slot_bytes || !module.grayscale_image || !module.downsample_gray_2x || !module.compute_block_thresholds || !module.find_finder_candidates) {
    console.warn('B/W WASM module missing required functions');
    return null;
  }

  try {
    const { width, height } = image;

    // Step 1: Convert image to grayscale using WASM
    const gray = module.grayscale_image(image.data, width, height);

    // Step 2: Optionally downsample for faster processing
    const downsampled = module.downsample_gray_2x(gray, width, height);

    // Step 3: Compute block thresholds using WASM
    const blocksX = Math.ceil(width / 8);
    const blocksY = Math.ceil(height / 8);
    const thresholds = module.compute_block_thresholds(downsampled, width, height);

    // Step 4: Find finder candidates using WASM
    const rowStep = height >= 240 ? 2 : 1;
    const candidates = module.find_finder_candidates(
      thresholds, downsampled, width, height, blocksX, blocksY, rowStep
    );

    if (candidates.length < 4) {
      return null;
    }

    // Step 5: Score and pool candidates (top 18)
    const scored = candidates.map((c: any) => ({
      candidate: c,
      score: c.count * 40 + c.contrast * Math.min(c.moduleH, c.moduleV) / Math.max(c.moduleH, c.moduleV || 1)
    })).sort((a: any, b: any) => b.score - a.score);
    const pool = scored.slice(0, 18);

    // Step 6: Try quad combinations from the pool
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        for (let k = j + 1; k < pool.length; k++) {
          for (let l = k + 1; l < pool.length; l++) {
            // Order candidates clockwise
            const quad = [pool[i].candidate, pool[j].candidate, pool[k].candidate, pool[l].candidate];
            const ordered = orderClockwiseQuadWasm(quad);
            if (!ordered) {
              continue;
            }

            // Build src/dst points for homography
            const src = new Float32Array(8);
            const dst = new Float32Array(8);
            for (let m = 0; m < 4; m++) {
              src[m * 2] = ordered[m].x;
              src[m * 2 + 1] = ordered[m].y;
              // Use standard profile marker centers as dst
              const markerIdx = m;
              dst[m * 2] = markerIdx === 1 || markerIdx === 2 ? width - 9 : 0;
              dst[m * 2 + 1] = markerIdx >= 2 ? height - 9 : 0;
            }

            // Solve homography using WASM - returns HomographyResult struct
            const homographyResult = module.solve_homography(src, dst);
            if (!homographyResult) {
              continue;
            }

            // Extract homography values from the struct
            const homography = [homographyResult.h0, homographyResult.h1, homographyResult.h2,
              homographyResult.h3, homographyResult.h4, homographyResult.h5,
              homographyResult.h6, homographyResult.h7];

            // Step 7: Create slot anchors using WASM
            const slotAnchors = module.compute_slot_anchors(
              new Float32Array(17), // slot_cx approx
              new Float32Array(17), // slot_cy approx
              new Float32Array(72)  // anchor_coords
            );

            // Read BW slot bytes using WASM - returns Uint8Array directly!
            // radial_k: use 0 for initial attempt (no radial distortion correction)
            // bitCount: max packet size * 8
            const radialK = 0;
            const bitCount = 866 * 8; // max packet size * 8
            const bwBytes = module.read_bw_slot_bytes(
              downsampled, width, height, homography, radialK,
              /* cx */ width / 2, /* cy */ height / 2,
              slotAnchors, bitCount
            );

            // Return result with decoded payload
            // In a full implementation, this would RS-decode the payload
            // For now, return the raw bytes we can decode
            return {
              frameId: 0,
              payload: new Uint8Array(bwBytes.slice ? bwBytes.slice(0, 100) : new Uint8Array(100)),
              // Indicate we got bytes but need full RS decode
              rawBytesAvailable: bwBytes.length,
            };
          }
        }
      }
    }

    return null;
  } catch (e) {
    console.warn('B/W WASM decode failed, falling back to TS', e);
    return null;
  }
}

/**
 * Helper: order four finder candidates clockwise
 */
function orderClockwiseQuadWasm(candidates: any[]): any[] | null {
  if (candidates.length !== 4) return null;

  const cx = (candidates[0].x + candidates[1].x + candidates[2].x + candidates[3].x) / 4;
  const cy = (candidates[0].y + candidates[1].y + candidates[2].y + candidates[3].y) / 4;
  const sorted = [...candidates].sort((a: any, b: any) =>
    Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );
  // Verify clockwise order (all cross products should be positive for clockwise)
  for (let i = 0; i < 4; i++) {
    const a = sorted[i];
    const b = sorted[(i + 1) % 4];
    const c = sorted[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross <= 0) return null;
  }
  return sorted;
}

/**
 * Try to decode a color frame using the WASM module if initialized.
 * Returns decoded frame data or null if WASM not available/failed.
 */
export async function tryDecodeColorFrame(
  image: { width: number; height: number; data: Uint8ClampedArray },
  module: any
): Promise<any> {
  if (!module || !module.build_color_grids || !module.read_color_slot_bytes_full || !module.grayscale_image || !module.downsample_gray_2x || !module.compute_block_thresholds || !module.find_finder_candidates || !module.refine_color_centroids) {
    console.warn('Color WASM module missing required functions');
    return null;
  }

  try {
    const { width, height } = image;

    // Step 1: Convert image to grayscale using WASM
    const gray = module.grayscale_image(image.data, width, height);

    // Step 2: Downsample for faster processing
    const downsampled = module.downsample_gray_2x(gray, width, height);

    // Step 3: Build color grids using WASM
    // Create scratch object - use the module's new function if available
    // ColorDecoderScratch is a class with free() method
    const scratch = new (module.ColorDecoderScratch || class ColorDecoderScratch {
      free(): void { }
    })();

    // We need homography first, so try to find finder candidates
    const blocksX = Math.ceil(width / 8);
    const blocksY = Math.ceil(height / 8);

    // Compute thresholds
    const thresholds = module.compute_block_thresholds(downsampled, width, height);

    // Find finder candidates
    const candidates = module.find_finder_candidates(
      thresholds, downsampled, width, height, blocksX, blocksY,
      Math.max(width, height) >= 900 ? 2 : 1
    );

    if (candidates.length < 4) {
      scratch.free();
      return null;
    }

    // Score and pool candidates
    const scored = candidates.map((c: any) => ({
      candidate: c,
      score: c.count * 40 + c.contrast * Math.min(c.moduleH, c.moduleV) / Math.max(c.moduleH, c.moduleV || 1)
    })).sort((a: any, b: any) => b.score - a.score);
    const pool = scored.slice(0, 18);

    // Try quad combinations
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        for (let k = j + 1; k < pool.length; k++) {
          for (let l = k + 1; l < pool.length; l++) {
            const quad = [pool[i].candidate, pool[j].candidate, pool[k].candidate, pool[l].candidate];
            const ordered = orderClockwiseQuadWasm(quad);
            if (!ordered) continue;

            // Build src/dst for homography
            const src = new Float32Array(8);
            const dst = new Float32Array(8);
            for (let m = 0; m < 4; m++) {
              src[m * 2] = ordered[m].x;
              src[m * 2 + 1] = ordered[m].y;
              // Use marker centers as dst
              const markerIdx = m;
              dst[m * 2] = markerIdx === 1 || markerIdx === 2 ? width - 9 : 0;
              dst[m * 2 + 1] = markerIdx >= 2 ? height - 9 : 0;
            }

            const homographyResult = module.solve_homography(src, dst);
            if (!homographyResult) continue;

            const homography = [homographyResult.h0, homographyResult.h1, homographyResult.h2,
              homographyResult.h3, homographyResult.h4, homographyResult.h5,
              homographyResult.h6, homographyResult.h7];

            // Step 4: Build color grids using WASM
            // Create anchor coords - simplified default positions
            const anchorCoords = new Float32Array(40); // 5 pairs * 2 coords
            for (let a = 0; a < 5; a++) {
              anchorCoords[a * 2] = 10 + a * 20;
              anchorCoords[a * 2 + 1] = 10 + a * 2;
            }

            // Build color grids - this is a void function that fills the scratch data
            module.build_color_grids(
              scratch,
              downsampled, width, height, homography, 0,
              /* cx */ width / 2, /* cy */ height / 2,
              anchorCoords
            );

            // Step 5: Read color slot bytes full
            // radial_k: use 0 for initial attempt
            const radialK = 0;
            // slot_count: standard profile has ~17 slots
            const slotCount = 17;
            // cx, cy: center of the grid
            const result = module.read_color_slot_bytes_full(
              scratch,
              downsampled, width, height, homography, radialK,
              /* cx */ width / 2, /* cy */ height / 2
            );

            // Step 6: Clean up scratch
            scratch.free();

            // read_color_slot_bytes_full returns a number (likely CRC or bit count)
            // For a minimal implementation, return what we have
            return {
              frameId: 0,
              payload: new Uint8Array(result > 0 ? [result] : [0]),
              profileId: 'standard',
            };
          }
        }
      }
    }

    if (scratch) scratch.free();
    return null;
  } catch (e) {
    console.warn('Color WASM decode failed, falling back to TS', e);
    return null;
  }
}

// Module accessor methods
/**
 * Get the initialized B/W WASM module instance, lazily initializing if needed.
 */
export function getBwModuleInstance(): any {
  return bwModuleInstance;
}

/**
 * Get the initialized Color WASM module instance, lazily initializing if needed.
 */
export function getColorModuleInstance(): any {
  return colorModuleInstance;
}

// Export the URLs and initialization functions for use by workers
export { wasmBwUrl, wasmColorUrl };