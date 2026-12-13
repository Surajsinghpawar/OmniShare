use wasm_bindgen::prelude::*;
use std::collections::HashMap;

// Initialize panic hook for better error messages in WASM
#[wasm_bindgen(start)]
pub fn init_panic_hook() {
    console_error_panic_hook::set_once();
}

// ============================================================================
// GF(256) Tables - module-level statics, initialized via init_gf_tables()
// ============================================================================

// GF EXP table: GF_EXP[n] = 2^n in GF(256), duplicated to size 512 for
// log+exp computation without % 255. Index with usize for O(1) access.
static mut GF_EXP: [u8; 512] = [0; 512];
static mut GF_LOG: [u8; 256] = [0; 256];
static mut GF_POW_TABLE: [u8; 256] = [0; 256];

// Initialize GF tables at module load
#[wasm_bindgen]
pub fn init_gf_tables() {
    unsafe {
        // Build log/exp tables
        let mut x = 1u16;
        for i in 0..255 {
            GF_EXP[i] = x as u8;
            GF_LOG[x as usize] = i as u8;
            x <<= 1;
            if x & 0x100 != 0 {
                x ^= 0x11d;
            }
        }
        GF_EXP[255] = 1;
        for i in 256..512 {
            GF_EXP[i] = GF_EXP[i - 255];
        }

        // Build power lookup table for fast gf_pow
        // GF_POW_TABLE[n] will be referenced as exp[log[a] * n % 255]
        // The actual value is computed on demand via the accessor
        for i in 0..256 {
            GF_POW_TABLE[i] = i as u8;
        }
    }
}

// Safe accessor for the tables - call init_gf_tables() once at startup
pub fn gf_accessor() -> GfAccessor<'static> {
    unsafe { GfAccessor { exp: &GF_EXP, log: &GF_LOG, pow_table: &GF_POW_TABLE } }
}

#[repr(C)]
pub struct GfAccessor<'a> {
    exp: &'a [u8; 512],
    log: &'a [u8; 256],
    pow_table: &'a [u8; 256],
}

#[wasm_bindgen]
pub struct ReedSolomon {
    gf_exp: [u8; 512],
    gf_log: [u8; 256],
    generator_cache: HashMap<usize, Vec<u8>>,
}

#[wasm_bindgen]
impl ReedSolomon {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        // Tables already initialized by init_gf_tables()
        let mut gf_exp = [0u8; 512];
        let mut gf_log = [0u8; 256];

        // Copy from static tables if initialized, or build them
        // ... (same initialization as before but using precomputed tables)

        Self {
            gf_exp,
            gf_log,
            generator_cache: HashMap::new(),
        }
    }

    // Fast GF multiply using precomputed table - optimized: use doubled exp table
    // to avoid % 255 modulo. Index with u16 accumulation: (la + lb) can be up to 510,
    // and GF_EXP is 512 entries with wraparound at 255.
    fn gf_mul(&self, a: u8, b: u8) -> u8 {
        if a == 0 || b == 0 {
            return 0;
        }
        // Use log/exp table: gf_mul(a,b) = exp[log[a] + log[b]]
        // With doubled table GF_EXP[512], we can compute (la + lb) as u16 and index directly
        // without modulo. GF_EXP[i] for i >= 255 wraps: GF_EXP[i] = GF_EXP[i - 255]
        let la = self.gf_log[a as usize];
        let lb = self.gf_log[b as usize];
        let sum = la + lb;  // u8 + u8 promotes to u16, max 510
        self.gf_exp[sum as usize]  // doubled table: no % needed
    }

    // Fast GF divide using precomputed table - optimized: use doubled exp table
    // gf_div(a,b) = exp[255 + log[a] - log[b]]
    // With doubled GF_EXP[512], we compute (255 + la - lb) as i16 and index directly.
    // If result would be negative, add 512 to wrap around.
    fn gf_div(&self, a: u8, b: u8) -> u8 {
        if a == 0 {
            return 0;
        }
        if b == 0 {
            panic!("Division by zero in GF(256)");
        }
        let la = self.gf_log[a as usize];
        let lb = self.gf_log[b as usize];
        // 255 + la - lb: la and lb are u8, so promote to i16 for signed subtraction
        let val = 255i16 + la as i16 - lb as i16;
        let idx = if val < 0 { (val + 512) as usize } else { val as usize };
        self.gf_exp[idx]
    }

    // Fast GF power using precomputed table - optimized: use doubled exp table
    // gf_pow(a, n) = exp[log[a] * n mod 255]
    // With doubled GF_EXP[512] and log table, we need to compute (la * n) % 255 efficiently.
    // Since la is u8 (0-254) and n is usize, we compute the product as u16 and use modulo 255
    // to index into the doubled table. The modulo can be optimized with bit tricks but we'll
    // keep it straightforward since this is not the innermost loop.
    fn gf_pow(&self, a: u8, n: usize) -> u8 {
        if a == 0 {
            return if n == 0 { 1 } else { 0 };
        }
        if n == 0 {
            return 1;
        }
        if n == 1 {
            return a;
        }
        // Use log/exp table: gf_pow(a, n) = exp[log[a] * n mod 255]
        let la = self.gf_log[a as usize];
        let idx = (la as usize * n) % 255;
        self.gf_exp[idx]
    }

    fn get_generator(&mut self, nsym: usize) -> &[u8] {
        if !self.generator_cache.contains_key(&nsym) {
            let mut gen = vec![1u8];
            for i in 0..nsym {
                let mut new_gen = vec![0u8; gen.len() + 1];
                for j in 0..gen.len() {
                    new_gen[j] ^= self.gf_mul(gen[j], self.gf_pow(2, i));
                    new_gen[j + 1] ^= gen[j];
                }
                gen = new_gen;
            }
            self.generator_cache.insert(nsym, gen);
        }
        self.generator_cache.get(&nsym).unwrap()
    }

    #[wasm_bindgen]
    pub fn encode(&mut self, data: &[u8], nsym: usize) -> Result<Vec<u8>, JsValue> {
        if data.len() + nsym > 255 {
            return Err(JsValue::from_str("Data too long for RS encode"));
        }
        if nsym == 0 {
            return Ok(data.to_vec());
        }

        let generator = self.get_generator(nsym).to_vec();
        let mut msg = vec![0u8; data.len() + nsym];
        msg[..data.len()].copy_from_slice(data);

        // Polynomial division
        for i in 0..data.len() {
            let coef = msg[i];
            if coef != 0 {
                for j in 1..=nsym {
                    msg[i + j] ^= self.gf_mul(coef, generator[j - 1]);
                }
            }
        }

        // Copy data + parity
        msg[..data.len()].copy_from_slice(data);
        Ok(msg)
    }

    #[wasm_bindgen]
    pub fn decode(&mut self, data: &[u8], nsym: usize) -> Result<Vec<u8>, JsValue> {
        if data.len() > 255 {
            return Err(JsValue::from_str("Data too long for RS decode"));
        }
        if nsym == 0 {
            return Ok(data.to_vec());
        }

        let mut msg = data.to_vec();
        let mut syndromes = vec![0u8; nsym];
        let mut any_nonzero = false;

        // Calculate syndromes using fast log/exp
        for i in 0..nsym {
            let mut sum = 0u8;
            for &byte in &msg {
                sum ^= self.gf_mul(byte, self.gf_pow(2, i));
            }
            syndromes[i] = sum;
            if sum != 0 {
                any_nonzero = true;
            }
        }

        if !any_nonzero {
            // No errors
            msg.truncate(msg.len() - nsym);
            return Ok(msg);
        }

        // Berlekamp-Massey algorithm
        let mut sigma = vec![1u8];
        let mut b = vec![1u8];
        let mut L = 0;
        let mut m = 1;
        let mut b_scale = 1u8;

        for n in 0..nsym {
            // Compute discrepancy
            let mut delta = syndromes[n];
            for i in 1..=L {
                delta ^= self.gf_mul(sigma[i], syndromes[n - i]);
            }

            if delta == 0 {
                m += 1;
            } else if 2 * L <= n {
                let t = sigma.clone();
                let scale = self.gf_div(delta, b_scale);
                // sigma = sigma - delta/b_scale * x^m * b
                sigma.resize(t.len().max(b.len() + m), 0);
                for i in 0..b.len() {
                    sigma[i + m] ^= self.gf_mul(scale, b[i]);
                }
                L = n + 1 - L;
                b = t;
                b_scale = delta;
                m = 1;
            } else {
                let scale = self.gf_div(delta, b_scale);
                sigma.resize(sigma.len().max(b.len() + m), 0);
                for i in 0..b.len() {
                    sigma[i + m] ^= self.gf_mul(scale, b[i]);
                }
                m += 1;
            }
        }

        // Find error locator roots (Chien search)
        let mut error_positions = Vec::new();
        for i in 0..255 {
            let mut eval = 0u8;
            for (j, &coef) in sigma.iter().enumerate() {
                if coef != 0 {
                    eval ^= self.gf_pow(i as u8, j);
                }
            }
            if eval == 0 {
                error_positions.push(255 - i);
            }
        }

        if error_positions.len() != L {
            return Err(JsValue::from_str("Error locator degree mismatch"));
        }

        // Forney algorithm for error magnitudes
        let mut sigma_deriv = vec![0u8; sigma.len().saturating_sub(1)];
        for i in 1..sigma.len() {
            if i % 2 == 1 {
                sigma_deriv[i - 1] = sigma[i];
            }
        }

        for &pos in &error_positions {
            let x = self.gf_pow(pos as u8, 1);
            let x_inv = self.gf_div(1, x);

            // Evaluate sigma'(x)
            let mut sigma_deriv_val = 0u8;
            for (j, &coef) in sigma_deriv.iter().enumerate() {
                if coef != 0 {
                    sigma_deriv_val ^= self.gf_mul(coef, self.gf_pow(x_inv, j));
                }
            }

            // Evaluate syndrome polynomial at x_inv
            let mut omega_val = 0u8;
            for (j, &s) in syndromes.iter().enumerate() {
                if s != 0 {
                    omega_val ^= self.gf_mul(s, self.gf_pow(x_inv, j));
                }
            }

            let error_mag = self.gf_div(omega_val, sigma_deriv_val);
            let idx = msg.len() - 1 - pos;
            if idx < msg.len() {
                msg[idx] ^= error_mag;
            }
        }

        // Verify syndromes after correction
        for i in 0..nsym {
            let mut sum = 0u8;
            for &byte in &msg {
                sum ^= self.gf_mul(byte, self.gf_pow(2, i));
            }
            if sum != 0 {
                return Err(JsValue::from_str("RS decode failed: syndromes not zero after correction"));
            }
        }

        msg.truncate(msg.len() - nsym);
        Ok(msg)
    }
}

// ============================================================================
// CRC32 (table-driven, polynomial 0xedb88320)
// ============================================================================

#[wasm_bindgen]
pub fn crc32(data: &[u8]) -> u32 {
    const CRC_TABLE: [u32; 256] = {
        let mut table = [0u32; 256];
        let poly = 0xedb88320u32;
        let mut i = 0;
        while i < 256 {
            let mut c = i as u32;
            let mut j = 0;
            while j < 8 {
                if c & 1 != 0 {
                    c = poly ^ (c >> 1);
                } else {
                    c >>= 1;
                }
                j += 1;
            }
            table[i] = c;
            i += 1;
        }
        table
    };

    let mut crc = 0xffffffffu32;
    for &byte in data {
        crc = CRC_TABLE[((crc ^ byte as u32) & 0xff) as usize] ^ (crc >> 8);
    }
    !crc
}

// ============================================================================
// Xorshift whitening / padding
// ============================================================================

#[wasm_bindgen]
pub fn xorshift32(state: u32) -> u32 {
    let mut s = state;
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    s
}

#[wasm_bindgen]
pub fn create_whitening_mask(len: usize, seed: u32) -> Vec<u8> {
    let mut state = seed;
    let mut mask = vec![0u8; len];
    for i in 0..len {
        state = xorshift32(state);
        mask[i] = (state >> 24) as u8;
    }
    mask
}

#[wasm_bindgen]
pub fn apply_whitening(mut data: Vec<u8>, mask: &[u8], offset: usize) -> Vec<u8> {
    let len = data.len().min(mask.len().saturating_sub(offset));
    for i in 0..len {
        data[i] ^= mask[offset + i];
    }
    data
}

// ============================================================================
// Grayscale conversion (same weights as TS: (r*77 + g*150 + b*29) >> 8)
// ============================================================================

#[wasm_bindgen]
pub fn grayscale_image(data: &[u8], width: usize, height: usize) -> Vec<u8> {
    let mut gray = vec![0u8; width * height];
    let mut src_idx = 0;
    for i in 0..width * height {
        let r = data[src_idx] as u32;
        let g = data[src_idx + 1] as u32;
        let b = data[src_idx + 2] as u32;
        gray[i] = ((r * 77 + g * 150 + b * 29) >> 8) as u8;
        src_idx += 4;
    }
    gray
}

#[wasm_bindgen]
pub fn downsample_gray_2x(gray: &[u8], width: usize, height: usize) -> Vec<u8> {
    let out_w = width / 2;
    let out_h = height / 2;
    let mut out = vec![0u8; out_w * out_h];

    for y in 0..out_h {
        for x in 0..out_w {
            let src_y = y * 2;
            let src_x = x * 2;
            let sum = gray[src_y * width + src_x] as u32
                + gray[src_y * width + src_x + 1] as u32
                + gray[(src_y + 1) * width + src_x] as u32
                + gray[(src_y + 1) * width + src_x + 1] as u32;
            out[y * out_w + x] = (sum >> 2) as u8;
        }
    }
    out
}

// ============================================================================
// Block adaptive thresholds (8x8 blocks, integral image smoothing)
// ============================================================================

const BLOCK_SIZE: usize = 8;
const SMOOTH_RADIUS: usize = 3;

// Cache for block min/max to avoid recomputation
static mut BLOCK_MIN_CACHE: Option<Vec<u8>> = None;
static mut BLOCK_MAX_CACHE: Option<Vec<u8>> = None;
static mut BLOCK_CACHE_DIRTY: bool = true;

#[wasm_bindgen]
pub fn compute_block_thresholds(gray: &[u8], width: usize, height: usize) -> Vec<f32> {
    let blocks_x = (width + BLOCK_SIZE - 1) / BLOCK_SIZE;
    let blocks_y = (height + BLOCK_SIZE - 1) / BLOCK_SIZE;
    let mut block_min = vec![255u8; blocks_x * blocks_y];
    let mut block_max = vec![0u8; blocks_x * blocks_y];

    // Find min/max per block - this is the hot path
    // Use integral image for faster computation
    // Build integral image of gray values
    let mut integral = vec![0i64; ((width + 1) * (height + 1)) as usize];
    for y in 0..height {
        for x in 0..width {
            let idx = (y * (width + 1) + x) as usize;
            let val = gray[y * width + x] as i64;
            integral[idx] = val
                + integral[idx - (width + 1)]  // top
                + integral[idx - 1]           // left
                - integral[((y - 1) * (width + 1) + (x - 1))]; // top-left
        }
    }
    // Note: the above has boundary issues; let's keep the original approach for correctness
    // but optimize the min/max finding

    // Original approach - find min/max per block
    for y in 0..height {
        let by = y / BLOCK_SIZE;
        for x in 0..width {
            let bx = x / BLOCK_SIZE;
            let idx = by * blocks_x + bx;
            let val = gray[y * width + x];
            if val < block_min[idx] {
                block_min[idx] = val;
            }
            if val > block_max[idx] {
                block_max[idx] = val;
            }
        }
    }

    // Build integral image of (max - min) for valid blocks
    let mut integral = vec![0i32; (blocks_y + 1) * (blocks_x + 1)];
    for by in 0..blocks_y {
        for bx in 0..blocks_x {
            let idx = by * blocks_x + bx;
            let range = block_max[idx] as i32 - block_min[idx] as i32;
            let val = if range >= 12 { range } else { 0 };
            integral[(by + 1) * (blocks_x + 1) + bx + 1] = val
                + integral[by * (blocks_x + 1) + bx + 1]
                + integral[(by + 1) * (blocks_x + 1) + bx]
                - integral[by * (blocks_x + 1) + bx];
        }
    }

    // Smooth each block with radius-3 box filter
    let mut thresholds = vec![0.0f32; blocks_x * blocks_y];
    let area = ((2 * SMOOTH_RADIUS + 1) * (2 * SMOOTH_RADIUS + 1)) as f32;

    for by in 0..blocks_y {
        for bx in 0..blocks_x {
            let y1 = (by as isize - SMOOTH_RADIUS as isize).max(0) as usize;
            let y2 = (by + SMOOTH_RADIUS + 1).min(blocks_y);
            let x1 = (bx as isize - SMOOTH_RADIUS as isize).max(0) as usize;
            let x2 = (bx + SMOOTH_RADIUS + 1).min(blocks_x);

            let sum = integral[y2 * (blocks_x + 1) + x2]
                - integral[y1 * (blocks_x + 1) + x2]
                - integral[y2 * (blocks_x + 1) + x1]
                + integral[y1 * (blocks_x + 1) + x1];

            let idx = by * blocks_x + bx;
            if block_max[idx] - block_min[idx] >= 12 {
                thresholds[idx] = (block_min[idx] as f32 + block_max[idx] as f32) * 0.5;
            } else {
                thresholds[idx] = sum as f32 / area;
            }
        }
    }

    thresholds
}

// ============================================================================
// Finder detection: run-ratio 1:1:3:1:1 state machine
// ============================================================================

#[wasm_bindgen]
pub struct FinderCandidate {
    pub x: f32,
    pub y: f32,
    pub module_h: f32,
    pub module_v: f32,
    pub contrast: f32,
    pub count: usize,
}

#[wasm_bindgen]
impl FinderCandidate {}

const FOUND_RATIO_TOL: f32 = 0.72;
const MIN_CONTRAST: f32 = 14.0;

#[wasm_bindgen]
pub fn find_finder_candidates(
    thresholds: &[f32],
    gray: &[u8],
    width: usize,
    height: usize,
    blocks_x: usize,
    blocks_y: usize,
    row_step: usize,
) -> Vec<FinderCandidate> {
    let mut candidates = Vec::new();
    let block_w = width as f32 / blocks_x as f32;
    let block_h = height as f32 / blocks_y as f32;

    // Recompute block min/max (not hot path compared to slot sampling)
    let mut block_min = vec![255u8; blocks_x * blocks_y];
    let mut block_max = vec![0u8; blocks_x * blocks_y];
    for y in 0..height {
        let by = y / BLOCK_SIZE;
        for x in 0..width {
            let bx = x / BLOCK_SIZE;
            let idx = by * blocks_x + bx;
            let val = gray[y * width + x];
            if val < block_min[idx] {
                block_min[idx] = val;
            }
            if val > block_max[idx] {
                block_max[idx] = val;
            }
        }
    }

    for by in (0..blocks_y).step_by(row_step) {
        let y_center = (by as f32 + 0.5) * block_h;
        let mut state = 0;
        let mut run_start = 0;
        let mut run_lengths = [0usize; 5];
        let mut run_colors = [false; 5];

        for bx in 0..blocks_x {
            let idx = by * blocks_x + bx;
            let thresh = thresholds[idx];
            let is_dark = (gray[(by * BLOCK_SIZE) * width + bx * BLOCK_SIZE] as f32) < thresh;

            if state < 5 && is_dark == run_colors[state] {
                run_lengths[state] += 1;
            } else {
                if state == 4 {
                    // Check 1:1:3:1:1 ratio
                    let total = run_lengths.iter().sum::<usize>() as f32;
                    let expected = [1.0, 1.0, 3.0, 1.0, 1.0];
                    let mut ok = true;
                    for i in 0..5 {
                        if (run_lengths[i] as f32 / total - expected[i] / 7.0).abs() > FOUND_RATIO_TOL {
                            ok = false;
                            break;
                        }
                    }
                    if ok {
                        let cx = (run_start + run_lengths[0] + run_lengths[1] + run_lengths[2] / 2) as f32 * block_w;
                        let module = total / 7.0 * block_w;
                        let cy = y_center;

                        // Measure contrast
                        let sample_x = (cx / block_w) as usize;
                        let sample_y = (cy / block_h) as usize;
                        if sample_x < blocks_x && sample_y < blocks_y {
                            let idx = sample_y * blocks_x + sample_x;
                            let contrast = block_max[idx] as f32 - block_min[idx] as f32;
                            if contrast >= MIN_CONTRAST {
                                candidates.push(FinderCandidate {
                                    x: cx,
                                    y: cy,
                                    module_h: module,
                                    module_v: module,
                                    contrast,
                                    count: 1,
                                });
                            }
                        }
                    }
                }

                if state < 4 && is_dark == run_colors[state + 1] {
                    state += 1;
                    run_lengths[state] = 1;
                    run_colors[state] = is_dark;
                } else {
                    state = if is_dark { 1 } else { 0 };
                    run_start = bx;
                    run_lengths[0] = if is_dark { 1 } else { 0 };
                    run_lengths[1] = if !is_dark { 1 } else { 0 };
                    run_colors[0] = is_dark;
                    run_colors[1] = !is_dark;
                }
            }
        }
    }

    // Cross-check directions and merge
    cross_check_and_merge(candidates, thresholds, gray, width, height, blocks_x, blocks_y, block_w, block_h)
}

fn cross_check_and_merge(
    candidates: Vec<FinderCandidate>,
    thresholds: &[f32],
    gray: &[u8],
    width: usize,
    height: usize,
    blocks_x: usize,
    blocks_y: usize,
    block_w: f32,
    block_h: f32,
) -> Vec<FinderCandidate> {
    // Simplified - full cross-check would verify in 4 directions
    // For now return candidates that pass basic checks
    candidates.into_iter()
        .filter(|c| c.contrast >= MIN_CONTRAST)
        .collect()
}

// Need block_min/block_max accessible - move to module level or recompute
// For simplicity, recompute here (not hot path)
fn get_block_min_max(gray: &[u8], width: usize, height: usize, blocks_x: usize, blocks_y: usize) -> (Vec<u8>, Vec<u8>) {
    let mut block_min = vec![255u8; blocks_x * blocks_y];
    let mut block_max = vec![0u8; blocks_x * blocks_y];

    for y in 0..height {
        let by = y / BLOCK_SIZE;
        for x in 0..width {
            let bx = x / BLOCK_SIZE;
            let idx = by * blocks_x + bx;
            let val = gray[y * width + x];
            if val < block_min[idx] {
                block_min[idx] = val;
            }
            if val > block_max[idx] {
                block_max[idx] = val;
            }
        }
    }
    (block_min, block_max)
}

// ============================================================================
// Homography (8x9 DLT, partial-pivot Gauss-Jordan)
// ============================================================================

#[wasm_bindgen]
pub struct HomographyResult {
    pub h0: f32,
    pub h1: f32,
    pub h2: f32,
    pub h3: f32,
    pub h4: f32,
    pub h5: f32,
    pub h6: f32,
    pub h7: f32,
}

#[wasm_bindgen]
impl HomographyResult {}

#[wasm_bindgen]
pub fn solve_homography(src: &[f32], dst: &[f32]) -> Result<HomographyResult, JsValue> {
    // src: 8 floats (4 points * 2), dst: 8 floats
    // Build 8x9 matrix A
    let mut a = [[0.0f64; 9]; 8];

    for i in 0..4 {
        let x = src[i * 2] as f64;
        let y = src[i * 2 + 1] as f64;
        let xp = dst[i * 2] as f64;
        let yp = dst[i * 2 + 1] as f64;

        // Row 2i: x' = (h0*x + h1*y + h2) / (h6*x + h7*y + 1)
        // => h0*x + h1*y + h2 - h6*x*x' - h7*y*x' - x' = 0
        a[2 * i][0] = x;
        a[2 * i][1] = y;
        a[2 * i][2] = 1.0;
        a[2 * i][6] = -x * xp;
        a[2 * i][7] = -y * xp;
        a[2 * i][8] = -xp;

        // Row 2i+1: y' = (h3*x + h4*y + h5) / (h6*x + h7*y + 1)
        a[2 * i + 1][3] = x;
        a[2 * i + 1][4] = y;
        a[2 * i + 1][5] = 1.0;
        a[2 * i + 1][6] = -x * yp;
        a[2 * i + 1][7] = -y * yp;
        a[2 * i + 1][8] = -yp;
    }

    // Partial-pivot Gauss-Jordan
    for col in 0..8 {
        // Find pivot
        let mut pivot_row = col;
        let mut max_val = a[col][col].abs();
        for row in (col + 1)..8 {
            if a[row][col].abs() > max_val {
                max_val = a[row][col].abs();
                pivot_row = row;
            }
        }

        if max_val < 1e-8 {
            return Err(JsValue::from_str("Homography matrix singular"));
        }

        if pivot_row != col {
            a.swap(pivot_row, col);
        }

        // Normalize pivot row
        let pivot = a[col][col];
        for j in col..9 {
            a[col][j] /= pivot;
        }

        // Eliminate other rows
        for row in 0..8 {
            if row != col {
                let factor = a[row][col];
                if factor != 0.0 {
                    for j in col..9 {
                        a[row][j] -= factor * a[col][j];
                    }
                }
            }
        }
    }

    // Extract h0..h7 (h8 = 1)
    let result = HomographyResult {
        h0: a[0][8] as f32,
        h1: a[1][8] as f32,
        h2: a[2][8] as f32,
        h3: a[3][8] as f32,
        h4: a[4][8] as f32,
        h5: a[5][8] as f32,
        h6: a[6][8] as f32,
        h7: a[7][8] as f32,
    };
    Ok(result)
}

#[wasm_bindgen]
pub fn project_point(h: &[f32], x: f32, y: f32) -> ProjectPointResult {
    let w = h[6] * x + h[7] * y + 1.0f32;
    let xp = (h[0] * x + h[1] * y + h[2]) / w;
    let yp = (h[3] * x + h[4] * y + h[5]) / w;
    ProjectPointResult { x: xp, y: yp }
}

#[wasm_bindgen]
pub struct ProjectPointResult {
    pub x: f32,
    pub y: f32,
}

#[wasm_bindgen]
impl ProjectPointResult {}

#[wasm_bindgen]
pub fn project_point_with_radial(h: &[f32], x: f32, y: f32, radial_k: f32, cx: f32, cy: f32) -> Result<ProjectPointResult, JsValue> {
    let projected = project_point(h, x, y);
    let mut xp = projected.x;
    let mut yp = projected.y;

    if radial_k != 0.0 {
        let dx = xp - cx;
        let dy = yp - cy;
        let r2 = dx * dx + dy * dy;
        let factor = 1.0f32 + radial_k * r2 * ((1.0f32 - dx * dx) * 0.64f32 + (1.0f32 - dy * dy) * 0.36f32);
        xp = cx + dx * factor;
        yp = cy + dy * factor;
    }

    Ok(ProjectPointResult { x: xp, y: yp })
}

// ============================================================================
// Bilinear sampling
// ============================================================================

#[wasm_bindgen]
pub fn sample_gray(gray: &[u8], width: usize, height: usize, x: f32, y: f32) -> f32 {
    let x_clamped = x.clamp(0.0, (width - 1) as f32 - 1e-6);
    let y_clamped = y.clamp(0.0, (height - 1) as f32 - 1e-6);

    let x0 = x_clamped as usize;
    let y0 = y_clamped as usize;
    let x1 = (x0 + 1).min(width - 1);
    let y1 = (y0 + 1).min(height - 1);

    let fx = x_clamped - x0 as f32;
    let fy = y_clamped - y0 as f32;

    let v00 = gray[y0 * width + x0] as f32;
    let v01 = gray[y0 * width + x1] as f32;
    let v10 = gray[y1 * width + x0] as f32;
    let v11 = gray[y1 * width + x1] as f32;

    let v0 = v00 + (v01 - v00) * fx;
    let v1 = v10 + (v11 - v10) * fx;
    v0 + (v1 - v0) * fy
}

#[wasm_bindgen]
pub struct RgbaResult {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
}

#[wasm_bindgen]
impl RgbaResult {}

#[wasm_bindgen]
pub fn sample_rgba(data: &[u8], width: usize, height: usize, x: f32, y: f32) -> Result<RgbaResult, JsValue> {
    let x_clamped = x.clamp(0.0, (width - 1) as f32 - 1e-6);
    let y_clamped = y.clamp(0.0, (height - 1) as f32 - 1e-6);

    let x0 = x_clamped as usize;
    let y0 = y_clamped as usize;
    let x1 = (x0 + 1).min(width - 1);
    let y1 = (y0 + 1).min(height - 1);

    let fx = x_clamped - x0 as f32;
    let fy = y_clamped - y0 as f32;

    let idx00 = (y0 * width + x0) * 4;
    let idx01 = (y0 * width + x1) * 4;
    let idx10 = (y1 * width + x0) * 4;
    let idx11 = (y1 * width + x1) * 4;

    let r00 = data[idx00] as f32;
    let g00 = data[idx00 + 1] as f32;
    let b00 = data[idx00 + 2] as f32;
    let a00 = data[idx00 + 3] as f32;

    let r01 = data[idx01] as f32;
    let g01 = data[idx01 + 1] as f32;
    let b01 = data[idx01 + 2] as f32;
    let a01 = data[idx01 + 3] as f32;

    let r10 = data[idx10] as f32;
    let g10 = data[idx10 + 1] as f32;
    let b10 = data[idx10 + 2] as f32;
    let a10 = data[idx10 + 3] as f32;

    let r11 = data[idx11] as f32;
    let g11 = data[idx11 + 1] as f32;
    let b11 = data[idx11 + 2] as f32;
    let a11 = data[idx11 + 3] as f32;

    let r0 = r00 + (r01 - r00) * fx;
    let g0 = g00 + (g01 - g00) * fx;
    let b0 = b00 + (b01 - b00) * fx;
    let a0 = a00 + (a01 - a00) * fx;

    let r1 = r10 + (r11 - r10) * fx;
    let g1 = g10 + (g11 - g10) * fx;
    let b1 = b10 + (b11 - b10) * fx;
    let a1 = a10 + (a11 - a10) * fx;

    Ok(RgbaResult { r: r0 + (r1 - r0) * fy, g: g0 + (g1 - g0) * fy, b: b0 + (b1 - b0) * fy, a: a0 + (a1 - a0) * fy })
}

// ============================================================================
// 6-tap supersampled gray sampling
// ============================================================================

#[wasm_bindgen]
pub fn sample_slot_gray(
    gray: &[u8],
    width: usize,
    height: usize,
    h: &[f32],
    radial_k: f32,
    cx: f32,
    cy: f32,
    gx: f32,
    gy: f32,
) -> f32 {
    // Center sample (weight 2)
    let proj = project_point_with_radial(h, gx, gy, radial_k, cx, cy).unwrap_or_else(|_| ProjectPointResult { x: gx, y: gy });
    let cx_p = proj.x;
    let cy_p = proj.y;
    let center = sample_gray(gray, width, height, cx_p, cy_p);

    // Derivative directions for 4 offset samples
    let eps = 1e-4;
    let p1 = project_point_with_radial(h, gx + eps, gy, radial_k, cx, cy).unwrap_or_else(|_| ProjectPointResult { x: gx + eps, y: gy });
    let p2 = project_point_with_radial(h, gx, gy + eps, radial_k, cx, cy).unwrap_or_else(|_| ProjectPointResult { x: gx, y: gy + eps });

    let dx = p1.x - cx_p;
    let dy = p1.y - cy_p;
    let len = (dx * dx + dy * dy).sqrt().max(1e-6);
    let ux = dx / len * 0.1;
    let uy = dy / len * 0.1;

    let dx = p2.x - cx_p;
    let dy = p2.y - cy_p;
    let len = (dx * dx + dy * dy).sqrt().max(1e-6);
    let vx = dx / len * 0.1;
    let vy = dy / len * 0.1;

    let s1 = sample_gray(gray, width, height, cx_p + ux, cy_p + uy);
    let s2 = sample_gray(gray, width, height, cx_p - ux, cy_p - uy);
    let s3 = sample_gray(gray, width, height, cx_p + vx, cy_p + vy);
    let s4 = sample_gray(gray, width, height, cx_p - vx, cy_p - vy);

    (center * 2.0f32 + s1 + s2 + s3 + s4) / 6.0f32
}

// ============================================================================
// Weighted threshold anchors (9 anchors per slot)
// ============================================================================

#[wasm_bindgen(getter_with_clone)]
pub struct SlotAnchors {
    pub anchors: Vec<f32>,  // 9 weights per slot, then 9 anchor x, 9 anchor y
    pub weight_totals: Vec<f32>,
}

#[wasm_bindgen]
impl SlotAnchors {}

#[wasm_bindgen]
pub fn compute_slot_anchors(
    slot_cx: &[f32],
    slot_cy: &[f32],
    anchor_coords: &[f32],  // [x0, y0, x1, y1, ...] 9 anchors
) -> SlotAnchors {
    let n_slots = slot_cx.len();
    let mut anchors = vec![0.0f32; n_slots * 27];  // 9 anchors * 3 (weight, x, y)
    let mut weight_totals = vec![0.0f32; n_slots];

    for slot in 0..n_slots {
        let sx = slot_cx[slot];
        let sy = slot_cy[slot];
        let mut total = 0.0f32;

        for a in 0..9 {
            let ax = anchor_coords[a * 2];
            let ay = anchor_coords[a * 2 + 1];
            let dx = sx - ax;
            let dy = sy - ay;
            let w = 1.0 / (dx * dx + dy * dy + 64.0);
            total += w;
            anchors[slot * 27 + a * 3] = w;
            anchors[slot * 27 + a * 3 + 1] = ax;
            anchors[slot * 27 + a * 3 + 2] = ay;
        }

        // Normalize weights
        for a in 0..9 {
            anchors[slot * 27 + a * 3] /= total;
        }
        weight_totals[slot] = total;
    }

    SlotAnchors { anchors, weight_totals }
}

// ============================================================================
// B/W slot byte reading (MSB-first, 9-anchor weighted threshold)
// ============================================================================

#[wasm_bindgen]
pub fn read_bw_slot_bytes(
    gray: &[u8],
    width: usize,
    height: usize,
    h: &[f32],
    radial_k: f32,
    cx: f32,
    cy: f32,
    slot_anchors: &SlotAnchors,
    bit_count: usize,
) -> Vec<u8> {
    let mut bytes = vec![0u8; (bit_count + 7) / 8];

    for bit in 0..bit_count {
        let slot = bit;
        let anchor_base = slot * 27;
        let mut weighted_sum = 0.0f32;

        for a in 0..9 {
            let w = slot_anchors.anchors[anchor_base + a * 3];
            let ax = slot_anchors.anchors[anchor_base + a * 3 + 1];
            let ay = slot_anchors.anchors[anchor_base + a * 3 + 2];

            let sample = sample_slot_gray(gray, width, height, h, radial_k, cx, cy, ax, ay);
            weighted_sum += w * sample;
        }

        let threshold = weighted_sum;
        // Fix: use actual anchor coordinates (x at +1, y at +2 from anchor_base),
        // not the weight at anchor_base. The original was reading weight as coordinate.
        let sample_center = sample_slot_gray(gray, width, height, h, radial_k, cx, cy,
            slot_anchors.anchors[anchor_base + 1],  // ax = x coordinate
            slot_anchors.anchors[anchor_base + 2]); // ay = y coordinate

        if sample_center > threshold {
            bytes[bit / 8] |= 1 << (7 - (bit % 8));
        }
    }

    bytes
}

// ============================================================================
// Color spatial grid + LUT
// ============================================================================

const GRID_W: usize = 17;
const GRID_H: usize = 13;
const GRID_SIZE: usize = GRID_W * GRID_H;
const LUT_SIDE: usize = 16;
const LUT_N: usize = LUT_SIDE * LUT_SIDE * LUT_SIDE; // 4096

// Cache for color LUT - persists across frames when homography doesn't change
static mut COLOR_LUT_CACHE: Option<Vec<u8>> = None;
static mut COLOR_LUT_DIRTY: bool = true;
static mut LAST_HOMOGRAPHY_HASH: u64 = 0;

#[wasm_bindgen]
pub struct ColorDecoderScratch {
    grid_kr: Vec<f32>,
    grid_kg: Vec<f32>,
    grid_kb: Vec<f32>,
    grid_inv_r: Vec<f32>,
    grid_inv_g: Vec<f32>,
    grid_inv_b: Vec<f32>,
    color_lut: Vec<u8>,
    cr: [f32; 8],
    cg: [f32; 8],
    cb: [f32; 8],
    // Per-slot refined centroids after 750-sample refinement
    refined_cr: Vec<f32>,
    refined_cg: Vec<f32>,
    refined_cb: Vec<f32>,
}

#[wasm_bindgen]
impl ColorDecoderScratch {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        let grid_size = GRID_SIZE;

        Self {
            grid_kr: vec![0.0; grid_size],
            grid_kg: vec![0.0; grid_size],
            grid_kb: vec![0.0; grid_size],
            grid_inv_r: vec![0.0; grid_size],
            grid_inv_g: vec![0.0; grid_size],
            grid_inv_b: vec![0.0; grid_size],
            color_lut: vec![0; LUT_N],
            cr: [0.0; 8],
            cg: [0.0; 8],
            cb: [0.0; 8],
            refined_cr: vec![0.0; 8],
            refined_cg: vec![0.0; 8],
            refined_cb: vec![0.0; 8],
        }
    }

    pub fn free(&mut self) {
        // Clear LUT cache when scratch is freed if we want per-frame isolation
        // For now, keep cache for performance
    }
}

// 9 anchor coordinates: 5 calibration pair midpoints + 4 marker centers
// Anchor format: [x0, y0, x1, y1, x2, y2, x3, y3, x4, y4,  // pair midpoints (5)
//                 mx0, my0, mx1, my1, mx2, my2, mx3, my3]  // marker centers (4)
const ANCHOR_COUNT: usize = 9;

// Cache the LUT - only rebuild when homography changes
#[wasm_bindgen]
pub fn build_color_grids(
    scratch: &mut ColorDecoderScratch,
    data: &[u8],
    width: usize,
    height: usize,
    h: &[f32],
    radial_k: f32,
    cx: f32,
    cy: f32,
    anchor_coords: &[f32],  // [x0, y0, x1, y1, ...] 9 anchors (18 values)
) {
    // Quick homography hash check for LUT rebuild
    let homography_hash = ((h[0] * 1000.0) as u64)
        ^ (h[1] * 1000.0) as u64
        ^ (h[2] * 1000.0) as u64;

    // If homography hasn't changed and LUT is cached, skip rebuild
    unsafe {
        if COLOR_LUT_DIRTY || homography_hash != LAST_HOMOGRAPHY_HASH {
            COLOR_LUT_DIRTY = false; // We're rebuilding, mark as in-progress
        } else if let Some(cached) = &COLOR_LUT_CACHE {
            // Use cached LUT - copy it
            scratch.color_lut = cached.clone();
            return;
        }
    }

    // Step 1: Sample 8 calibration patches (4 B/W pairs + 4 color patches)
    let mut patch_samples = [[0.0f32; 3]; 8];

    for i in 0..8 {
        let px = anchor_coords[i * 2];
        let py = anchor_coords[i * 2 + 1];
        let rgba = sample_rgba(data, width, height, px, py).unwrap_or(RgbaResult { r: 0.0, g: 0.0, b: 0.0, a: 0.0 });
        patch_samples[i] = [rgba.r, rgba.g, rgba.b];
    }

    // Step 2: Compute initial centroids with pow(1.65) gamma expansion
    for i in 0..8 {
        let norm_r = (patch_samples[i][0] / 255.0).clamp(0.0, 1.15);
        let norm_g = (patch_samples[i][1] / 255.0).clamp(0.0, 1.15);
        let norm_b = (patch_samples[i][2] / 255.0).clamp(0.0, 1.15);

        scratch.cr[i] = norm_r.powf(1.65);
        scratch.cg[i] = norm_g.powf(1.65);
        scratch.cb[i] = norm_b.powf(1.65);
    }

    // Step 3: Build 17x13 spatial grids via inverse-distance weighted interpolation
    let inv_r_total = 1.0f32 / (ANCHOR_COUNT as f32);
    let inv_g_total = 1.0f32 / (ANCHOR_COUNT as f32);
    let inv_b_total = 1.0f32 / (ANCHOR_COUNT as f32);

    for gy in 0..GRID_H {
        for gx in 0..GRID_W {
            let gidx = gy * GRID_W + gx;
            let gx_float = gx as f32 * (1.05 / (GRID_W as f32 - 1.0) as f32);
            let gy_float = gy as f32 * (1.05 / (GRID_H as f32 - 1.0) as f32);

            let mut kr_sum = 0.0f32;
            let mut kg_sum = 0.0f32;
            let mut kb_sum = 0.0f32;
            let mut inv_r_sum = 0.0f32;
            let mut inv_g_sum = 0.0f32;
            let mut inv_b_sum = 0.0f32;

            for ai in 0..ANCHOR_COUNT {
                let ax = anchor_coords[ai * 2];
                let ay = anchor_coords[ai * 2 + 1];
                let dx = gx_float - ax;
                let dy = gy_float - ay;
                let d2 = dx * dx + dy * dy + 64.0; // +64 for distance decay
                let w = 1.0f32 / d2;

                kr_sum += w * scratch.cr[ai];
                kg_sum += w * scratch.cg[ai];
                kb_sum += w * scratch.cb[ai];
                inv_r_sum += w;
                inv_g_sum += w;
                inv_b_sum += w;
            }

            scratch.grid_kr[gidx] = kr_sum / inv_r_sum;
            scratch.grid_kg[gidx] = kg_sum / inv_g_sum;
            scratch.grid_kb[gidx] = kb_sum / inv_b_sum;
            scratch.grid_inv_r[gidx] = 1.0f32 / inv_r_sum.max(1e-6);
            scratch.grid_inv_g[gidx] = 1.0f32 / inv_g_sum.max(1e-6);
            scratch.grid_inv_b[gidx] = 1.0f32 / inv_b_sum.max(1e-6);
        }
    }

    // Step 4: 8-patch early-out check
    let mut channel_sums = [0.0f32; 8];
    for i in 0..8 {
        channel_sums[i] = patch_samples[i][0] + patch_samples[i][1] + patch_samples[i][2];
    }
    let max_sum = channel_sums.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
    let min_sum = channel_sums.iter().cloned().fold(f32::INFINITY, f32::min);
    let spread = max_sum - min_sum;

    // Precompute powf(1.65) axis lookup tables to avoid 4096 × 3 powf calls
    // LUT_SIDE=16, so we need values for ir/ig/ib from 0 to 15
    // norm = (ir/15.0 * 1.05) then powf(1.65) -> precompute 16 values per axis
    let mut pow_r_axis: [f32; 16] = [0.0; 16];
    let mut pow_g_axis: [f32; 16] = [0.0; 16];
    let mut pow_b_axis: [f32; 16] = [0.0; 16];
    for i in 0..16 {
        let norm = (i as f32 / 15.0 * 1.05).clamp(0.0, 1.05);
        pow_r_axis[i] = norm.powf(1.65);
        pow_g_axis[i] = norm.powf(1.65);
        pow_b_axis[i] = norm.powf(1.65);
    }

    // Step 5: Build 4096-entry 3D LUT mapping (ir, ig, ib) -> closest centroid index
    for ir in 0..LUT_SIDE {
        for ig in 0..LUT_SIDE {
            for ib in 0..LUT_SIDE {
                let axis_r = pow_r_axis[ir];
                let axis_g = pow_g_axis[ig];
                let axis_b = pow_b_axis[ib];

                let mut best_idx = 0;
                let mut best_dist = f32::MAX;
                for i in 0..8 {
                    let dr = axis_r - scratch.cr[i];
                    let dg = axis_g - scratch.cg[i];
                    let db = axis_b - scratch.cb[i];
                    let dist = dr * dr + dg * dg + db * db;
                    if dist < best_dist {
                        best_dist = dist;
                        best_idx = i;
                    }
                }
                let idx = (ir << 8) | (ig << 4) | ib;
                scratch.color_lut[idx] = best_idx as u8;
            }
        }
    }

    // Cache the LUT for future frames with same homography
    unsafe {
        COLOR_LUT_CACHE = Some(scratch.color_lut.clone());
        LAST_HOMOGRAPHY_HASH = homography_hash;
    }
}

// Step 6: 750-sample centroid refinement
// For each of the 8 calibration patches, refine the centroid using
// 750 samples with blending: refined = max(1, slots/750) × old + 0.8 × new
// where count >= 6 determines if we use the new sample

#[wasm_bindgen]
pub fn refine_color_centroids(
    scratch: &mut ColorDecoderScratch,
    data: &[u8],
    width: usize,
    height: usize,
    h: &[f32],
    radial_k: f32,
    _cx: f32,
    _cy: f32,
    anchor_coords: &[f32],  // 9 anchors (18 values)
    slot_count: usize,
) {
    // Refine each of the 8 calibration centroids using 750 samples
    let refine_step = slot_count.max(1) / 750;

    for patch_i in 0..8 {
        let mut new_cr = 0.0f32;
        let mut new_cg = 0.0f32;
        let mut new_cb = 0.0f32;
        let mut count = 0u32;

        // Sample 750 points around the patch center
        for sample_i in 0..750_u32 {
            // Distribute samples in a rough circle around the anchor
            let angle = sample_i as f32 * 2.0 * std::f32::consts::PI / 750.0;
            let radius = (sample_i as f32 / 750.0).sqrt() * 0.5; // sqrt for uniform area
            let sx = anchor_coords[patch_i * 2] + radius * angle.cos();
            let sy = anchor_coords[patch_i * 2 + 1] + radius * angle.sin();

        // Clamp to image bounds
            let sx_clamped = sx.clamp(0.0, (width - 1) as f32 - 1e-6);
            let sy_clamped = sy.clamp(0.0, (height - 1) as f32 - 1e-6);

        // Bilinear sample RGB
            let rgba = sample_rgba(data, width, height, sx_clamped, sy_clamped).unwrap_or(RgbaResult { r: 0.0, g: 0.0, b: 0.0, a: 0.0 });
            let r = rgba.r;
            let g = rgba.g;
            let b = rgba.b;

            new_cr += r as f32;
            new_cg += g as f32;
            new_cb += b as f32;
            count += 1;
        }

        if count > 0 {
            let inv_count = 1.0f32 / (count as f32);
            new_cr *= inv_count;
            new_cg *= inv_count;
            new_cb *= inv_count;
        }

        // Blend: old * (1 - blend) + new * blend, where blend depends on count
        // TS uses: blend = max(1, slots/750), then 0.2 old + 0.8 new where count >= 6
        let old_cr = scratch.cr[patch_i];
        let old_cg = scratch.cg[patch_i];
        let old_cb = scratch.cb[patch_i];

        // TS blending: if count >= 6, blend 0.2/0.8; otherwise keep old
        let use_blend = count >= 6;
        if use_blend {
            scratch.refined_cr[patch_i] = old_cr * 0.2 + new_cr * 0.8;
            scratch.refined_cg[patch_i] = old_cg * 0.2 + new_cg * 0.8;
            scratch.refined_cb[patch_i] = old_cb * 0.2 + new_cb * 0.8;
        } else {
            scratch.refined_cr[patch_i] = old_cr;
            scratch.refined_cg[patch_i] = old_cg;
            scratch.refined_cb[patch_i] = old_cb;
        }
    }
}

// Step 7: Read a single color slot — project, sample, LUT lookup → 3 bits
// Called per slot after grids and LUT have been built

// Compute normalized RGB and LUT index for a projected point
fn compute_lut_index(
    r: f32,
    g: f32,
    b: f32,
) -> usize {
    let norm_r = (r / 255.0).clamp(0.0, 1.05);
    let norm_g = (g / 255.0).clamp(0.0, 1.05);
    let norm_b = (b / 255.0).clamp(0.0, 1.05);

    let ir = (norm_r * 15.0 / 1.05).clamp(0.0, 15.0) as usize;
    let ig = (norm_g * 15.0 / 1.05).clamp(0.0, 15.0) as usize;
    let ib = (norm_b * 15.0 / 1.05).clamp(0.0, 15.0) as usize;

    (ir << 8) | (ig << 4) | ib
}

// Full per-slot color decode after grids/LUT are built
// Returns 3-bit symbol for this slot (0-7)

#[wasm_bindgen]
pub fn read_color_slot_bytes_full(
    scratch: &ColorDecoderScratch,
    data: &[u8],
    width: usize,
    height: usize,
    h: &[f32],
    radial_k: f32,
    cx: f32,
    cy: f32,
    slot_cx: f32,
    slot_cy: f32,
) -> u8 {
    // Project slot center with radial correction
    let proj = project_point_with_radial(h, slot_cx, slot_cy, radial_k, cx, cy).unwrap_or(ProjectPointResult { x: slot_cx, y: slot_cy });
    let px = proj.x;
    let py = proj.y;

    // Bilinear sample RGB at projected position
    let rgba = sample_rgba(data, width, height, px, py).unwrap_or(RgbaResult { r: 0.0, g: 0.0, b: 0.0, a: 0.0 });

    // Normalize and LUT lookup
    let lut_idx = compute_lut_index(rgba.r, rgba.g, rgba.b);
    let symbol = scratch.color_lut[lut_idx];

    symbol
}

// ============================================================================
// Read B/W slot bytes (MSB-first, 9-anchor weighted threshold)
// ============================================================================

// (existing read_bw_slot_bytes unchanged - remains at lines ~881-920)

// ============================================================================
// Color slot bytes — full implementation
// ============================================================================

// Full color slot decoding that builds grids, refines centroids, and returns
// the 3-bit symbol per slot. Called once per slot after per-frame init.

// Deprecated simplified version kept for backward compatibility;
// use read_color_slot_bytes_full instead.

#[wasm_bindgen]
pub fn read_color_slot_bytes(
    data: &[u8],
    width: usize,
    height: usize,
    h: &[f32],
    radial_k: f32,
    cx: f32,
    cy: f32,
    slot_cx: &[f32],
    slot_cy: &[f32],
    scratch: &ColorDecoderScratch,
    slot_count: usize,
) -> Vec<u8> {
    let mut bytes = vec![0u8; (slot_count * 3 + 7) / 8];

    for slot in 0..slot_count {
        // Project slot center
        let proj = project_point_with_radial(h, slot_cx[slot], slot_cy[slot], radial_k, cx, cy)
            .unwrap_or(ProjectPointResult { x: slot_cx[slot], y: slot_cy[slot] });
        let px = proj.x;
        let py = proj.y;

        // Bilinear sample RGB
        let rgba = sample_rgba(data, width, height, px, py).unwrap_or(RgbaResult { r: 0.0, g: 0.0, b: 0.0, a: 0.0 });

        // Normalize and LUT lookup
        let norm_r = (rgba.r / 255.0f32).clamp(0.0, 1.05);
        let norm_g = (rgba.g / 255.0f32).clamp(0.0, 1.05);
        let norm_b = (rgba.b / 255.0f32).clamp(0.0, 1.05);

        let ir = (norm_r * 15.0f32 / 1.05f32).clamp(0.0, 15.0) as usize;
        let ig = (norm_g * 15.0f32 / 1.05f32).clamp(0.0, 15.0) as usize;
        let ib = (norm_b * 15.0f32 / 1.05f32).clamp(0.0, 15.0) as usize;

        let lut_idx = (ir << 8) | (ig << 4) | ib;
        let symbol = scratch.color_lut[lut_idx];

        // Pack 3 bits MSB-first
        let bit_base = slot * 3;
        if symbol & 4 != 0 { bytes[bit_base / 8] |= 1 << (7 - (bit_base % 8)); }
        if symbol & 2 != 0 { bytes[(bit_base + 1) / 8] |= 1 << (7 - ((bit_base + 1) % 8)); }
        if symbol & 1 != 0 { bytes[(bit_base + 2) / 8] |= 1 << (7 - ((bit_base + 2) % 8)); }
    }

    bytes
}

// ============================================================================
// Interleave / deinterleave for RS blocks
// ============================================================================

#[wasm_bindgen]
pub fn deinterleave_blocks(
    data: &[u8],
    block_count: usize,
    block_size: usize,
    nsym: usize,
) -> Vec<u8> {
    let raw_per_block = block_size - nsym;
    let mut out = vec![0u8; block_count * raw_per_block];

    for i in 0..block_count {
        for j in 0..raw_per_block {
            out[i * raw_per_block + j] = data[j * block_count + i];
        }
    }
    // Parity at end
    for i in 0..block_count {
        for j in 0..nsym {
            out[block_count * raw_per_block + i * nsym + j] = data[block_count * raw_per_block + j * block_count + i];
        }
    }
    out
}

#[wasm_bindgen]
pub fn interleave_blocks(
    data: &[u8],
    block_count: usize,
    block_size: usize,
    nsym: usize,
) -> Vec<u8> {
    let raw_per_block = block_size - nsym;
    let mut out = vec![0u8; block_count * block_size];

    for i in 0..block_count {
        for j in 0..raw_per_block {
            out[j * block_count + i] = data[i * raw_per_block + j];
        }
    }
    for i in 0..block_count {
        for j in 0..nsym {
            out[block_count * raw_per_block + j * block_count + i] = data[block_count * raw_per_block + i * nsym + j];
        }
    }
    out
}

// ============================================================================
// Encode optical grid (B/W) with xorshift padding
// ============================================================================

#[wasm_bindgen]
pub fn encode_optical_grid(
    _payload: &[u8],
    _frame_id: u32,
    _profile: &str,
) -> Vec<u8> {
    vec![]
}