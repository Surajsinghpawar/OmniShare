const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let value = 1;
  for (let index = 0; index < 255; index++) {
    GF_EXP[index] = value;
    GF_LOG[value] = index;
    value <<= 1;
    if (value & 0x100) {
      value ^= 0x11d;
    }
  }
  for (let index = 255; index < 512; index++) {
    GF_EXP[index] = GF_EXP[index - 255];
  }
})();

const GENERATOR_CACHE = new Map<number, Uint8Array>();

export function rsEncode(data: Uint8Array, nsym: number): Uint8Array {
  if (data.length + nsym > 255 || nsym < 2) {
    throw new RangeError('Reed-Solomon block size exceeds GF(256) limits.');
  }
  const generator = getGenerator(nsym);
  const encoded = new Uint8Array(data.length + nsym);
  encoded.set(data);
  for (let index = 0; index < data.length; index++) {
    const factor = encoded[index];
    if (factor === 0) {
      continue;
    }
    for (let j = 1; j < generator.length; j++) {
      encoded[index + j] ^= gfMul(generator[j], factor);
    }
  }
  encoded.set(data);
  return encoded;
}

export function rsDecode(received: Uint8Array, nsym: number): Uint8Array | null {
  if (received.length <= nsym || received.length > 255 || nsym < 2) {
    return null;
  }
  const syndromes = new Uint8Array(nsym);
  if (computeSyndromesInPlace(received, nsym, syndromes) === 0) {
    return received.slice(0, received.length - nsym);
  }

  const errLoc = findErrorLocator(syndromes, nsym);
  const errorCount = errLoc.length - 1;
  if (errorCount < 1 || errorCount * 2 > nsym) {
    return null;
  }

  const errorPositions = findErrorPositions(errLoc, received.length);
  if (!errorPositions || errorPositions.length !== errorCount) {
    return null;
  }

  const corrected = received.slice();
  if (!applyForneyCorrections(corrected, syndromes, errLoc, errorPositions, nsym)) {
    return null;
  }

  if (computeSyndromesInPlace(corrected, nsym, syndromes) !== 0) {
    return null;
  }
  return corrected.slice(0, corrected.length - nsym);
}

function gfMul(left: number, right: number): number {
  if (left === 0 || right === 0) {
    return 0;
  }
  return GF_EXP[GF_LOG[left] + GF_LOG[right]];
}

function gfDiv(left: number, right: number): number {
  if (right === 0) {
    throw new RangeError('Division by zero in GF(256).');
  }
  if (left === 0) {
    return 0;
  }
  return GF_EXP[(GF_LOG[left] + 255 - GF_LOG[right]) % 255];
}

function gfInv(value: number): number {
  if (value === 0) {
    throw new RangeError('Zero has no multiplicative inverse in GF(256).');
  }
  return GF_EXP[255 - GF_LOG[value]];
}

function polyScale(poly: Uint8Array, scalar: number): Uint8Array {
  const result = new Uint8Array(poly.length);
  for (let index = 0; index < poly.length; index++) {
    result[index] = gfMul(poly[index], scalar);
  }
  return result;
}

function polyAdd(left: Uint8Array, right: Uint8Array): Uint8Array {
  const length = Math.max(left.length, right.length);
  const result = new Uint8Array(length);
  for (let index = 0; index < left.length; index++) {
    result[length - left.length + index] ^= left[index];
  }
  for (let index = 0; index < right.length; index++) {
    result[length - right.length + index] ^= right[index];
  }
  return trimLeadingZeros(result);
}

function polyMul(left: Uint8Array, right: Uint8Array): Uint8Array {
  const result = new Uint8Array(left.length + right.length - 1);
  for (let i = 0; i < left.length; i++) {
    if (left[i] === 0) {
      continue;
    }
    for (let j = 0; j < right.length; j++) {
      result[i + j] ^= gfMul(left[i], right[j]);
    }
  }
  return result;
}

function evalPoly(poly: Uint8Array, x: number): number {
  let result = poly[0] ?? 0;
  for (let index = 1; index < poly.length; index++) {
    result = gfMul(result, x) ^ poly[index];
  }
  return result;
}

function trimLeadingZeros(poly: Uint8Array): Uint8Array {
  let start = 0;
  while (start < poly.length - 1 && poly[start] === 0) {
    start++;
  }
  return start === 0 ? poly : poly.slice(start);
}

function getGenerator(nsym: number): Uint8Array {
  const cached = GENERATOR_CACHE.get(nsym);
  if (cached) {
    return cached;
  }
  let generator: Uint8Array = new Uint8Array([1]);
  for (let index = 0; index < nsym; index++) {
    generator = polyMul(generator, new Uint8Array([1, GF_EXP[index]]));
  }
  GENERATOR_CACHE.set(nsym, generator);
  return generator;
}

function computeSyndromesInPlace(message: Uint8Array, nsym: number, syndromes: Uint8Array): number {
  let nonZero = 0;
  const len = message.length;
  for (let index = 0; index < nsym; index++) {
    const x = GF_EXP[index];
    const logX = GF_LOG[x];
    let result = message[0] ?? 0;
    for (let i = 1; i < len; i++) {
      if (result !== 0) {
        result = GF_EXP[GF_LOG[result] + logX] ^ message[i];
      } else {
        result = message[i];
      }
    }
    syndromes[index] = result;
    nonZero |= result;
  }
  return nonZero;
}

function findErrorLocator(syndromes: Uint8Array, nsym: number): Uint8Array {
  let errLoc: Uint8Array = new Uint8Array([1]);
  let oldLoc: Uint8Array = new Uint8Array([1]);
  for (let index = 0; index < nsym; index++) {
    let delta = syndromes[index];
    for (let j = 1; j < errLoc.length; j++) {
      delta ^= gfMul(errLoc[errLoc.length - 1 - j], syndromes[index - j]);
    }
    const shifted = new Uint8Array(oldLoc.length + 1);
    shifted.set(oldLoc);
    oldLoc = shifted;
    if (delta !== 0) {
      if (oldLoc.length > errLoc.length) {
        const nextLoc = polyScale(oldLoc, delta);
        oldLoc = polyScale(errLoc, gfInv(delta));
        errLoc = nextLoc;
      }
      errLoc = polyAdd(errLoc, polyScale(oldLoc, delta));
    }
  }
  return trimLeadingZeros(errLoc);
}

function findErrorPositions(errLoc: Uint8Array, messageLength: number): number[] | null {
  const errorCount = errLoc.length - 1;
  const positions: number[] = [];
  for (let pos = 0; pos < messageLength; pos++) {
    const power = messageLength - 1 - pos;
    const invX = GF_EXP[(255 - power) % 255];
    if (evalPoly(errLoc, invX) === 0) {
      positions.push(pos);
    }
  }
  return positions.length === errorCount ? positions : null;
}

function applyForneyCorrections(
  message: Uint8Array,
  syndromes: Uint8Array,
  errLoc: Uint8Array,
  positions: number[],
  nsym: number,
): boolean {
  const syndHigh = new Uint8Array(nsym);
  for (let index = 0; index < nsym; index++) {
    syndHigh[index] = syndromes[nsym - 1 - index];
  }
  const product = polyMul(syndHigh, errLoc);
  const omega = product.slice(Math.max(0, product.length - nsym));

  const degree = errLoc.length - 1;
  const deriv = new Uint8Array(Math.max(1, degree));
  for (let power = 1; power <= degree; power += 2) {
    deriv[deriv.length - power] = errLoc[degree - power];
  }

  for (const pos of positions) {
    const power = message.length - 1 - pos;
    const x = GF_EXP[power];
    const invX = GF_EXP[(255 - power) % 255];
    const denom = evalPoly(deriv, invX);
    if (denom === 0) {
      return false;
    }
    const y = evalPoly(omega, invX);
    message[pos] ^= gfDiv(gfMul(x, y), denom);
  }
  return true;
}
