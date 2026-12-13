/* @ts-self-types="./optical_core.d.ts" */

export class ColorDecoderScratch {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        ColorDecoderScratchFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_colordecoderscratch_free(ptr, 0);
    }
    constructor() {
        const ret = wasm.colordecoderscratch_new();
        this.__wbg_ptr = ret;
        ColorDecoderScratchFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
}
if (Symbol.dispose) ColorDecoderScratch.prototype[Symbol.dispose] = ColorDecoderScratch.prototype.free;

export class FinderCandidate {
    static __wrap(ptr) {
        const obj = Object.create(FinderCandidate.prototype);
        obj.__wbg_ptr = ptr;
        FinderCandidateFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        FinderCandidateFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_findercandidate_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    get contrast() {
        const ret = wasm.__wbg_get_findercandidate_contrast(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get count() {
        const ret = wasm.__wbg_get_findercandidate_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    get module_h() {
        const ret = wasm.__wbg_get_findercandidate_module_h(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get module_v() {
        const ret = wasm.__wbg_get_findercandidate_module_v(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get x() {
        const ret = wasm.__wbg_get_findercandidate_x(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get y() {
        const ret = wasm.__wbg_get_findercandidate_y(this.__wbg_ptr);
        return ret;
    }
    /**
     * @param {number} arg0
     */
    set contrast(arg0) {
        wasm.__wbg_set_findercandidate_contrast(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set count(arg0) {
        wasm.__wbg_set_findercandidate_count(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set module_h(arg0) {
        wasm.__wbg_set_findercandidate_module_h(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set module_v(arg0) {
        wasm.__wbg_set_findercandidate_module_v(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set x(arg0) {
        wasm.__wbg_set_findercandidate_x(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set y(arg0) {
        wasm.__wbg_set_findercandidate_y(this.__wbg_ptr, arg0);
    }
}
if (Symbol.dispose) FinderCandidate.prototype[Symbol.dispose] = FinderCandidate.prototype.free;

export class HomographyResult {
    static __wrap(ptr) {
        const obj = Object.create(HomographyResult.prototype);
        obj.__wbg_ptr = ptr;
        HomographyResultFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        HomographyResultFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_homographyresult_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    get h0() {
        const ret = wasm.__wbg_get_homographyresult_h0(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get h1() {
        const ret = wasm.__wbg_get_homographyresult_h1(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get h2() {
        const ret = wasm.__wbg_get_homographyresult_h2(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get h3() {
        const ret = wasm.__wbg_get_homographyresult_h3(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get h4() {
        const ret = wasm.__wbg_get_homographyresult_h4(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get h5() {
        const ret = wasm.__wbg_get_homographyresult_h5(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get h6() {
        const ret = wasm.__wbg_get_homographyresult_h6(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get h7() {
        const ret = wasm.__wbg_get_homographyresult_h7(this.__wbg_ptr);
        return ret;
    }
    /**
     * @param {number} arg0
     */
    set h0(arg0) {
        wasm.__wbg_set_homographyresult_h0(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set h1(arg0) {
        wasm.__wbg_set_homographyresult_h1(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set h2(arg0) {
        wasm.__wbg_set_homographyresult_h2(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set h3(arg0) {
        wasm.__wbg_set_homographyresult_h3(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set h4(arg0) {
        wasm.__wbg_set_homographyresult_h4(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set h5(arg0) {
        wasm.__wbg_set_homographyresult_h5(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set h6(arg0) {
        wasm.__wbg_set_homographyresult_h6(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set h7(arg0) {
        wasm.__wbg_set_homographyresult_h7(this.__wbg_ptr, arg0);
    }
}
if (Symbol.dispose) HomographyResult.prototype[Symbol.dispose] = HomographyResult.prototype.free;

export class ProjectPointResult {
    static __wrap(ptr) {
        const obj = Object.create(ProjectPointResult.prototype);
        obj.__wbg_ptr = ptr;
        ProjectPointResultFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        ProjectPointResultFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_projectpointresult_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    get x() {
        const ret = wasm.__wbg_get_projectpointresult_x(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get y() {
        const ret = wasm.__wbg_get_projectpointresult_y(this.__wbg_ptr);
        return ret;
    }
    /**
     * @param {number} arg0
     */
    set x(arg0) {
        wasm.__wbg_set_projectpointresult_x(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set y(arg0) {
        wasm.__wbg_set_projectpointresult_y(this.__wbg_ptr, arg0);
    }
}
if (Symbol.dispose) ProjectPointResult.prototype[Symbol.dispose] = ProjectPointResult.prototype.free;

export class ReedSolomon {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        ReedSolomonFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_reedsolomon_free(ptr, 0);
    }
    /**
     * @param {Uint8Array | number[]} data
     * @param {number} nsym
     * @returns {Uint8Array}
     */
    decode(data, nsym) {
        const val2 = +nsym;
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.reedsolomon_decode(this.__wbg_ptr, ptr0, len0, val2);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v3;
    }
    /**
     * @param {Uint8Array | number[]} data
     * @param {number} nsym
     * @returns {Uint8Array}
     */
    encode(data, nsym) {
        const val2 = +nsym;
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.reedsolomon_encode(this.__wbg_ptr, ptr0, len0, val2);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v3;
    }
    constructor() {
        const ret = wasm.reedsolomon_new();
        this.__wbg_ptr = ret;
        ReedSolomonFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
}
if (Symbol.dispose) ReedSolomon.prototype[Symbol.dispose] = ReedSolomon.prototype.free;

export class RgbaResult {
    static __wrap(ptr) {
        const obj = Object.create(RgbaResult.prototype);
        obj.__wbg_ptr = ptr;
        RgbaResultFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        RgbaResultFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_rgbaresult_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    get a() {
        const ret = wasm.__wbg_get_rgbaresult_a(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get b() {
        const ret = wasm.__wbg_get_rgbaresult_b(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get g() {
        const ret = wasm.__wbg_get_rgbaresult_g(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get r() {
        const ret = wasm.__wbg_get_rgbaresult_r(this.__wbg_ptr);
        return ret;
    }
    /**
     * @param {number} arg0
     */
    set a(arg0) {
        wasm.__wbg_set_rgbaresult_a(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set b(arg0) {
        wasm.__wbg_set_rgbaresult_b(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set g(arg0) {
        wasm.__wbg_set_rgbaresult_g(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set r(arg0) {
        wasm.__wbg_set_rgbaresult_r(this.__wbg_ptr, arg0);
    }
}
if (Symbol.dispose) RgbaResult.prototype[Symbol.dispose] = RgbaResult.prototype.free;

export class SlotAnchors {
    static __wrap(ptr) {
        const obj = Object.create(SlotAnchors.prototype);
        obj.__wbg_ptr = ptr;
        SlotAnchorsFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        SlotAnchorsFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_slotanchors_free(ptr, 0);
    }
    /**
     * @returns {Float32Array}
     */
    get anchors() {
        const ret = wasm.__wbg_get_slotanchors_anchors(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Float32Array}
     */
    get weight_totals() {
        const ret = wasm.__wbg_get_slotanchors_weight_totals(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @param {Float32Array | number[]} arg0
     */
    set anchors(arg0) {
        const ptr0 = passArrayF32ToWasm0(arg0, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.__wbg_set_slotanchors_anchors(this.__wbg_ptr, ptr0, len0);
    }
    /**
     * @param {Float32Array | number[]} arg0
     */
    set weight_totals(arg0) {
        const ptr0 = passArrayF32ToWasm0(arg0, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.__wbg_set_slotanchors_weight_totals(this.__wbg_ptr, ptr0, len0);
    }
}
if (Symbol.dispose) SlotAnchors.prototype[Symbol.dispose] = SlotAnchors.prototype.free;

/**
 * @param {Uint8Array | number[]} data
 * @param {Uint8Array | number[]} mask
 * @param {number} offset
 * @returns {Uint8Array}
 */
export function apply_whitening(data, mask, offset) {
    const val3 = +offset;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray8ToWasm0(mask, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.apply_whitening(ptr0, len0, ptr1, len1, val3);
    var v4 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v4;
}

/**
 * @param {ColorDecoderScratch} scratch
 * @param {Uint8Array | number[]} data
 * @param {number} width
 * @param {number} height
 * @param {Float32Array | number[]} h
 * @param {number} radial_k
 * @param {number} cx
 * @param {number} cy
 * @param {Float32Array | number[]} anchor_coords
 */
export function build_color_grids(scratch, data, width, height, h, radial_k, cx, cy, anchor_coords) {
    _assertClass(scratch, ColorDecoderScratch);
    const val4 = +width;
    const val5 = +height;
    const val6 = +radial_k;
    const val7 = +cx;
    const val8 = +cy;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF32ToWasm0(h, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF32ToWasm0(anchor_coords, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    wasm.build_color_grids(scratch.__wbg_ptr, ptr0, len0, val4, val5, ptr1, len1, val6, val7, val8, ptr2, len2);
}

/**
 * @param {Uint8Array | number[]} gray
 * @param {number} width
 * @param {number} height
 * @returns {Float32Array}
 */
export function compute_block_thresholds(gray, width, height) {
    const val2 = +width;
    const val3 = +height;
    const ptr0 = passArray8ToWasm0(gray, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.compute_block_thresholds(ptr0, len0, val2, val3);
    var v4 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v4;
}

/**
 * @param {Float32Array | number[]} slot_cx
 * @param {Float32Array | number[]} slot_cy
 * @param {Float32Array | number[]} anchor_coords
 * @returns {SlotAnchors}
 */
export function compute_slot_anchors(slot_cx, slot_cy, anchor_coords) {
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF32ToWasm0(slot_cx, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF32ToWasm0(slot_cy, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF32ToWasm0(anchor_coords, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.compute_slot_anchors(ptr0, len0, ptr1, len1, ptr2, len2);
    return SlotAnchors.__wrap(ret);
}

/**
 * @param {Uint8Array | number[]} data
 * @returns {number}
 */
export function crc32(data) {
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.crc32(ptr0, len0);
    return ret >>> 0;
}

/**
 * @param {number} len
 * @param {number} seed
 * @returns {Uint8Array}
 */
export function create_whitening_mask(len, seed) {
    const ret = wasm.create_whitening_mask(len, seed);
    var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v1;
}

/**
 * @param {Uint8Array | number[]} data
 * @param {number} block_count
 * @param {number} block_size
 * @param {number} nsym
 * @returns {Uint8Array}
 */
export function deinterleave_blocks(data, block_count, block_size, nsym) {
    const val2 = +block_count;
    const val3 = +block_size;
    const val4 = +nsym;
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.deinterleave_blocks(ptr0, len0, val2, val3, val4);
    var v5 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v5;
}

/**
 * @param {Uint8Array | number[]} gray
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function downsample_gray_2x(gray, width, height) {
    const val2 = +width;
    const val3 = +height;
    const ptr0 = passArray8ToWasm0(gray, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.downsample_gray_2x(ptr0, len0, val2, val3);
    var v4 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v4;
}

/**
 * @param {Uint8Array | number[]} _payload
 * @param {number} _frame_id
 * @param {string} _profile
 * @returns {Uint8Array}
 */
export function encode_optical_grid(_payload, _frame_id, _profile) {
    const val3 = +_frame_id;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArray8ToWasm0(_payload, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passStringToWasm0(_profile, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.encode_optical_grid(ptr0, len0, val3, ptr1, len1);
    var v4 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v4;
}

/**
 * @param {Float32Array | number[]} thresholds
 * @param {Uint8Array | number[]} gray
 * @param {number} width
 * @param {number} height
 * @param {number} blocks_x
 * @param {number} blocks_y
 * @param {number} row_step
 * @returns {FinderCandidate[]}
 */
export function find_finder_candidates(thresholds, gray, width, height, blocks_x, blocks_y, row_step) {
    const val3 = +width;
    const val4 = +height;
    const val5 = +blocks_x;
    const val6 = +blocks_y;
    const val7 = +row_step;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF32ToWasm0(thresholds, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray8ToWasm0(gray, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.find_finder_candidates(ptr0, len0, ptr1, len1, val3, val4, val5, val6, val7);
    var v8 = getArrayJsValueFromWasm0(ret[0], ret[1]);
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v8;
}

/**
 * @param {Uint8Array | number[]} data
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function grayscale_image(data, width, height) {
    const val2 = +width;
    const val3 = +height;
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.grayscale_image(ptr0, len0, val2, val3);
    var v4 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v4;
}

export function init_gf_tables() {
    wasm.init_gf_tables();
}

export function init_panic_hook() {
    wasm.init_panic_hook();
}

/**
 * @param {Uint8Array | number[]} data
 * @param {number} block_count
 * @param {number} block_size
 * @param {number} nsym
 * @returns {Uint8Array}
 */
export function interleave_blocks(data, block_count, block_size, nsym) {
    const val2 = +block_count;
    const val3 = +block_size;
    const val4 = +nsym;
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.interleave_blocks(ptr0, len0, val2, val3, val4);
    var v5 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v5;
}

/**
 * @param {Float32Array | number[]} h
 * @param {number} x
 * @param {number} y
 * @returns {ProjectPointResult}
 */
export function project_point(h, x, y) {
    const val2 = +x;
    const val3 = +y;
    const ptr0 = passArrayF32ToWasm0(h, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.project_point(ptr0, len0, val2, val3);
    return ProjectPointResult.__wrap(ret);
}

/**
 * @param {Float32Array | number[]} h
 * @param {number} x
 * @param {number} y
 * @param {number} radial_k
 * @param {number} cx
 * @param {number} cy
 * @returns {ProjectPointResult}
 */
export function project_point_with_radial(h, x, y, radial_k, cx, cy) {
    const val2 = +x;
    const val3 = +y;
    const val4 = +radial_k;
    const val5 = +cx;
    const val6 = +cy;
    const ptr0 = passArrayF32ToWasm0(h, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.project_point_with_radial(ptr0, len0, val2, val3, val4, val5, val6);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return ProjectPointResult.__wrap(ret[0]);
}

/**
 * @param {Uint8Array | number[]} gray
 * @param {number} width
 * @param {number} height
 * @param {Float32Array | number[]} h
 * @param {number} radial_k
 * @param {number} cx
 * @param {number} cy
 * @param {SlotAnchors} slot_anchors
 * @param {number} bit_count
 * @returns {Uint8Array}
 */
export function read_bw_slot_bytes(gray, width, height, h, radial_k, cx, cy, slot_anchors, bit_count) {
    _assertClass(slot_anchors, SlotAnchors);
    const val3 = +width;
    const val4 = +height;
    const val5 = +radial_k;
    const val6 = +cx;
    const val7 = +cy;
    const val8 = +bit_count;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArray8ToWasm0(gray, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF32ToWasm0(h, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.read_bw_slot_bytes(ptr0, len0, val3, val4, ptr1, len1, val5, val6, val7, slot_anchors.__wbg_ptr, val8);
    var v9 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v9;
}

/**
 * @param {Uint8Array | number[]} data
 * @param {number} width
 * @param {number} height
 * @param {Float32Array | number[]} h
 * @param {number} radial_k
 * @param {number} cx
 * @param {number} cy
 * @param {Float32Array | number[]} slot_cx
 * @param {Float32Array | number[]} slot_cy
 * @param {ColorDecoderScratch} scratch
 * @param {number} slot_count
 * @returns {Uint8Array}
 */
export function read_color_slot_bytes(data, width, height, h, radial_k, cx, cy, slot_cx, slot_cy, scratch, slot_count) {
    _assertClass(scratch, ColorDecoderScratch);
    const val5 = +width;
    const val6 = +height;
    const val7 = +radial_k;
    const val8 = +cx;
    const val9 = +cy;
    const val10 = +slot_count;
    let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3;
    try {
        ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF32ToWasm0(h, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF32ToWasm0(slot_cx, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
        ptr3 = passArrayF32ToWasm0(slot_cy, wasm.__wbindgen_malloc);
        len3 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr3) { wasm.__wbindgen_free(ptr3, len3 * 4, 4); }
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.read_color_slot_bytes(ptr0, len0, val5, val6, ptr1, len1, val7, val8, val9, ptr2, len2, ptr3, len3, scratch.__wbg_ptr, val10);
    var v11 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v11;
}

/**
 * @param {ColorDecoderScratch} scratch
 * @param {Uint8Array | number[]} data
 * @param {number} width
 * @param {number} height
 * @param {Float32Array | number[]} h
 * @param {number} radial_k
 * @param {number} cx
 * @param {number} cy
 * @param {number} slot_cx
 * @param {number} slot_cy
 * @returns {number}
 */
export function read_color_slot_bytes_full(scratch, data, width, height, h, radial_k, cx, cy, slot_cx, slot_cy) {
    _assertClass(scratch, ColorDecoderScratch);
    const val3 = +width;
    const val4 = +height;
    const val5 = +radial_k;
    const val6 = +cx;
    const val7 = +cy;
    const val8 = +slot_cx;
    const val9 = +slot_cy;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF32ToWasm0(h, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.read_color_slot_bytes_full(scratch.__wbg_ptr, ptr0, len0, val3, val4, ptr1, len1, val5, val6, val7, val8, val9);
    return ret;
}

/**
 * @param {ColorDecoderScratch} scratch
 * @param {Uint8Array | number[]} data
 * @param {number} width
 * @param {number} height
 * @param {Float32Array | number[]} h
 * @param {number} radial_k
 * @param {number} _cx
 * @param {number} _cy
 * @param {Float32Array | number[]} anchor_coords
 * @param {number} slot_count
 */
export function refine_color_centroids(scratch, data, width, height, h, radial_k, _cx, _cy, anchor_coords, slot_count) {
    _assertClass(scratch, ColorDecoderScratch);
    const val4 = +width;
    const val5 = +height;
    const val6 = +radial_k;
    const val7 = +_cx;
    const val8 = +_cy;
    const val9 = +slot_count;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF32ToWasm0(h, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF32ToWasm0(anchor_coords, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 4, 4); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    wasm.refine_color_centroids(scratch.__wbg_ptr, ptr0, len0, val4, val5, ptr1, len1, val6, val7, val8, ptr2, len2, val9);
}

/**
 * @param {Uint8Array | number[]} gray
 * @param {number} width
 * @param {number} height
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
export function sample_gray(gray, width, height, x, y) {
    const val2 = +width;
    const val3 = +height;
    const val4 = +x;
    const val5 = +y;
    const ptr0 = passArray8ToWasm0(gray, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.sample_gray(ptr0, len0, val2, val3, val4, val5);
    return ret;
}

/**
 * @param {Uint8Array | number[]} data
 * @param {number} width
 * @param {number} height
 * @param {number} x
 * @param {number} y
 * @returns {RgbaResult}
 */
export function sample_rgba(data, width, height, x, y) {
    const val2 = +width;
    const val3 = +height;
    const val4 = +x;
    const val5 = +y;
    const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.sample_rgba(ptr0, len0, val2, val3, val4, val5);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return RgbaResult.__wrap(ret[0]);
}

/**
 * @param {Uint8Array | number[]} gray
 * @param {number} width
 * @param {number} height
 * @param {Float32Array | number[]} h
 * @param {number} radial_k
 * @param {number} cx
 * @param {number} cy
 * @param {number} gx
 * @param {number} gy
 * @returns {number}
 */
export function sample_slot_gray(gray, width, height, h, radial_k, cx, cy, gx, gy) {
    const val3 = +width;
    const val4 = +height;
    const val5 = +radial_k;
    const val6 = +cx;
    const val7 = +cy;
    const val8 = +gx;
    const val9 = +gy;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArray8ToWasm0(gray, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF32ToWasm0(h, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.sample_slot_gray(ptr0, len0, val3, val4, ptr1, len1, val5, val6, val7, val8, val9);
    return ret;
}

/**
 * @param {Float32Array | number[]} src
 * @param {Float32Array | number[]} dst
 * @returns {HomographyResult}
 */
export function solve_homography(src, dst) {
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF32ToWasm0(src, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF32ToWasm0(dst, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.solve_homography(ptr0, len0, ptr1, len1);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return HomographyResult.__wrap(ret[0]);
}

/**
 * @param {number} state
 * @returns {number}
 */
export function xorshift32(state) {
    const ret = wasm.xorshift32(state);
    return ret >>> 0;
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbg_error_757e9472f8410341: function(arg0, arg1) {
            let deferred0_0;
            let deferred0_1;
            try {
                deferred0_0 = arg0;
                deferred0_1 = arg1;
                console.error(getStringFromWasm0(arg0, arg1));
            } finally {
                wasm.__wbindgen_free(deferred0_0, deferred0_1, 1);
            }
        },
        __wbg_findercandidate_new: function(arg0) {
            const ret = FinderCandidate.__wrap(arg0);
            return ret;
        },
        __wbg_new_bb74001155cb8ca8: function() {
            const ret = new Error();
            return ret;
        },
        __wbg_stack_575c4e0918581b9c: function(arg0, arg1) {
            const ret = arg1.stack;
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32((arg0 >>> 0) + 4 * 1, len1, true);
            getDataViewMemory0().setInt32((arg0 >>> 0) + 4 * 0, ptr1, true);
        },
        __wbindgen_generic_0000000000000001: function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return ret;
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./optical_core_bg.js": import0,
    };
}

const ColorDecoderScratchFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_colordecoderscratch_free(ptr, 1));
const FinderCandidateFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_findercandidate_free(ptr, 1));
const HomographyResultFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_homographyresult_free(ptr, 1));
const ProjectPointResultFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_projectpointresult_free(ptr, 1));
const ReedSolomonFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_reedsolomon_free(ptr, 1));
const RgbaResultFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_rgbaresult_free(ptr, 1));
const SlotAnchorsFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_slotanchors_free(ptr, 1));

function _assertClass(instance, klass) {
    if (!(instance instanceof klass)) {
        throw new Error(`expected instance of ${klass.name}`);
    }
}

function getArrayF32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayJsValueFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    const mem = getDataViewMemory0();
    const result = [];
    for (let i = ptr; i < ptr + 4 * len; i += 4) {
        result.push(wasm.__wbindgen_externrefs.get(mem.getUint32(i, true)));
    }
    wasm.__externref_drop_slice(ptr, len);
    return result;
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getFloat32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedFloat32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('optical_core_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
