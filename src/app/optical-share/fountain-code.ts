export interface FountainSymbol {
  readonly sequence: number;
  readonly payload: Uint8Array;
}

interface Equation {
  readonly variables: Set<number>;
  readonly value: Uint8Array;
}

const DISTRIBUTION_CACHE = new Map<number, Float64Array>();

export class FountainEncoder {
  readonly sourceCount: number;
  private readonly transmissionSeed: number;

  constructor(
    private readonly data: Uint8Array,
    readonly symbolSize: number,
    transmissionId: Uint8Array,
  ) {
    if (!Number.isInteger(symbolSize) || symbolSize < 1 || transmissionId.length !== 16) {
      throw new RangeError('Invalid fountain encoder parameters.');
    }
    this.sourceCount = Math.max(1, Math.ceil(data.length / symbolSize));
    this.transmissionSeed = seedFromId(transmissionId);
  }

  encode(sequence: number): FountainSymbol {
    if (!Number.isInteger(sequence) || sequence < 0 || sequence > 0xffffffff) {
      throw new RangeError('Fountain sequence number must be a uint32.');
    }
    if (sequence < this.sourceCount) {
      return { sequence, payload: this.sourceSymbol(sequence) };
    }
    const neighbors = sampleNeighbors(this.sourceCount, this.transmissionSeed, sequence);
    const payload = new Uint8Array(this.symbolSize);
    for (const index of neighbors) {
      xorInto(payload, this.sourceSymbol(index));
    }
    return { sequence, payload };
  }

  private sourceSymbol(index: number): Uint8Array {
    const symbol = new Uint8Array(this.symbolSize);
    symbol.set(this.data.subarray(index * this.symbolSize, (index + 1) * this.symbolSize));
    return symbol;
  }
}

export class FountainDecoder {
  private readonly source: Array<Uint8Array | undefined>;
  private readonly equations = new Set<Equation>();
  private readonly adjacency = new Map<number, Set<Equation>>();
  private readonly pending: Array<{ index: number; value: Uint8Array }> = [];
  private readonly seed: number;
  private cursor = 0;
  private recoveredCount = 0;
  private acceptedCount = 0;
  private _recoveredBytes = 0;
  private nextLargeSolveAtAccepted = 0;

  constructor(
    readonly sourceCount: number,
    readonly symbolSize: number,
    transmissionId: Uint8Array,
  ) {
    if (!Number.isInteger(sourceCount) || sourceCount < 1 ||
        !Number.isInteger(symbolSize) || symbolSize < 1 || transmissionId.length !== 16) {
      throw new RangeError('Invalid fountain decoder parameters.');
    }
    this.source = new Array(sourceCount);
    this.seed = seedFromId(transmissionId);
  }

  get recoveredCountValue(): number {
    return this.recoveredCount;
  }

  get acceptedCountValue(): number {
    return this.acceptedCount;
  }

  get bufferedEquationsCount(): number {
    return this.equations.size;
  }

  get recoveredBytes(): number {
    return this._recoveredBytes;
  }

  get isComplete(): boolean {
    return this.recoveredCount === this.sourceCount;
  }

  get missingRanges(): ReadonlyArray<readonly [number, number]> {
    const ranges: Array<readonly [number, number]> = [];
    let start = -1;
    for (let index = 0; index <= this.sourceCount; index++) {
      const missing = index < this.sourceCount && this.source[index] === undefined;
      if (missing && start < 0) {
        start = index;
      } else if (!missing && start >= 0) {
        ranges.push([start, index - 1]);
        start = -1;
      }
    }
    return ranges;
  }

  accept(sequence: number, payload: Uint8Array): boolean {
    if (!Number.isInteger(sequence) || sequence < 0 || payload.length !== this.symbolSize) {
      return false;
    }
    if (sequence < this.sourceCount) {
      if (this.source[sequence]) {
        return false;
      }
      this.pending.push({ index: sequence, value: payload.slice() });
      this.propagate();
      this.acceptedCount++;
      this.maybeSolveWithGaussian();
      return true;
    }

    const neighbors = sampleNeighbors(this.sourceCount, this.seed, sequence);
    const variables = new Set<number>();
    const value = payload.slice();
    for (const index of neighbors) {
      const known = this.source[index];
      if (known) {
        xorInto(value, known);
      } else {
        variables.add(index);
      }
    }
    if (variables.size === 0) {
      return false;
    }
    this.acceptedCount++;
    if (variables.size === 1) {
      const [index] = variables;
      this.pending.push({ index, value });
      this.propagate();
    } else {
      const equation = { variables, value };
      this.equations.add(equation);
      for (const index of variables) {
        let linked = this.adjacency.get(index);
        if (!linked) {
          linked = new Set<Equation>();
          this.adjacency.set(index, linked);
        }
        linked.add(equation);
      }
    }
    this.maybeSolveWithGaussian();
    return true;
  }

  private maybeSolveWithGaussian(): void {
    const remaining = this.sourceCount - this.recoveredCount;
    if (remaining <= 0 || this.equations.size < 2) {
      return;
    }
    if (remaining <= MAX_GAUSSIAN_VARIABLES) {
      if ((remaining <= 24 && this.equations.size % 2 === 0) ||
          (this.equations.size >= remaining && this.equations.size % 8 === 0)) {
        this.solveRemainingWithGaussian();
      }
      return;
    }
    if (this.equations.size >= remaining && this.acceptedCount >= this.nextLargeSolveAtAccepted) {
      const deficit = this.solveLargeWithInactivation();
      if (deficit > 0) {
        this.nextLargeSolveAtAccepted = this.acceptedCount + Math.max(2, Math.min(64, deficit));
      }
    }
  }

  assemble(length: number): Uint8Array {
    if (!this.isComplete) {
      throw new Error('Cannot assemble an incomplete fountain transfer.');
    }
    if (!Number.isSafeInteger(length) || length < 0 || length > this.sourceCount * this.symbolSize) {
      throw new RangeError('Invalid reconstructed payload length.');
    }
    const result = new Uint8Array(length);
    let offset = 0;
    for (const part of this.source) {
      const bytes = part!;
      const copyLength = Math.min(bytes.length, length - offset);
      if (copyLength > 0) {
        result.set(bytes.subarray(0, copyLength), offset);
        offset += copyLength;
      }
      if (offset >= length) {
        break;
      }
    }
    return result;
  }

  clear(): void {
    this.equations.clear();
    this.adjacency.clear();
    this.pending.length = 0;
    this.source.fill(undefined);
    this.recoveredCount = 0;
    this.acceptedCount = 0;
    this._recoveredBytes = 0;
    this.nextLargeSolveAtAccepted = 0;
  }

  private propagate(): void {
    while (this.cursor < this.pending.length) {
      const { index, value } = this.pending[this.cursor++];
      if (this.source[index]) {
        continue;
      }
      const solvedSymbol = value;
      this.source[index] = solvedSymbol;
      this.recoveredCount++;
      this._recoveredBytes += solvedSymbol.length;
      const linked = this.adjacency.get(index);
      if (!linked) {
        continue;
      }
      this.adjacency.delete(index);
      for (const equation of linked) {
        if (!equation.variables.delete(index)) {
          continue;
        }
        xorInto(equation.value, solvedSymbol);
        if (equation.variables.size === 1) {
          const [next] = equation.variables;
          this.equations.delete(equation);
          this.adjacency.get(next)?.delete(equation);
          this.pending.push({ index: next, value: equation.value });
        } else if (equation.variables.size === 0) {
          this.equations.delete(equation);
        }
      }
    }
    this.pending.length = 0;
    this.cursor = 0;
  }

  private solveRemainingWithGaussian(): void {
    const remaining = this.sourceCount - this.recoveredCount;
    if (remaining <= 0 || remaining > MAX_GAUSSIAN_VARIABLES || this.equations.size < 2) {
      return;
    }

    const missingIndices: number[] = [];
    const colOfIndex = new Map<number, number>();
    for (let idx = 0; idx < this.sourceCount; idx++) {
      if (!this.source[idx]) {
        colOfIndex.set(idx, missingIndices.length);
        missingIndices.push(idx);
      }
    }
    const numVars = missingIndices.length;
    if (numVars === 0 || numVars > MAX_GAUSSIAN_VARIABLES) {
      return;
    }

    const words = Math.ceil(numVars / 32);
    const pivotBits: Array<Uint32Array | null> = new Array(numVars).fill(null);
    const pivotValues: Array<Uint8Array | null> = new Array(numVars).fill(null);
    let rank = 0;

    for (const eq of this.equations) {
      const bits = new Uint32Array(words);
      let hasVar = false;
      for (const variable of eq.variables) {
        const col = colOfIndex.get(variable);
        if (col !== undefined) {
          bits[col >>> 5] |= 1 << (col & 31);
          hasVar = true;
        }
      }
      if (!hasVar) {
        continue;
      }

      const val = eq.value.slice();
      for (let w = 0; w < words; w++) {
        let word = bits[w];
        while (word !== 0) {
          const lsb = word & -word;
          const bit = 31 - Math.clz32(lsb);
          const c = (w << 5) + bit;
          if (pivotBits[c] !== null) {
            const pBits = pivotBits[c]!;
            for (let k = 0; k < words; k++) {
              bits[k] ^= pBits[k];
            }
            xorInto(val, pivotValues[c]!);
          }
          word ^= lsb;
        }
      }

      let pivotCol = -1;
      for (let w = 0; w < words; w++) {
        const word = bits[w];
        if (word !== 0) {
          pivotCol = (w << 5) + (31 - Math.clz32(word & -word));
          break;
        }
      }
      if (pivotCol < 0) {
        continue;
      }

      const pivotWordIdx = pivotCol >>> 5;
      const pivotMask = 1 << (pivotCol & 31);
      for (let q = 0; q < numVars; q++) {
        const qBits = pivotBits[q];
        if (qBits !== null && (qBits[pivotWordIdx] & pivotMask) !== 0) {
          for (let w = 0; w < words; w++) {
            qBits[w] ^= bits[w];
          }
          xorInto(pivotValues[q]!, val);
        }
      }

      pivotBits[pivotCol] = bits;
      pivotValues[pivotCol] = val;
      rank++;
      if (rank === numVars) {
        break;
      }
    }

    let found = 0;
    for (let p = 0; p < numVars; p++) {
      const bits = pivotBits[p];
      if (!bits) {
        continue;
      }
      let setCount = 0;
      for (let w = 0; w < words; w++) {
        let v = bits[w];
        while (v !== 0) {
          v &= v - 1;
          setCount++;
        }
      }
      if (setCount === 1) {
        this.pending.push({ index: missingIndices[p], value: pivotValues[p]! });
        found++;
      }
    }
    if (found > 0) {
      this.propagate();
    }
  }

  /**
   * Solves >256 missing symbols via symbolic peeling + inactivation before touching payloads.
   * Returns 0 when all missing symbols are recovered, or a positive lower bound on the rank deficit.
   */
  private solveLargeWithInactivation(): number {
    const missingIndices: number[] = [];
    const localOfGlobal = new Map<number, number>();
    for (let idx = 0; idx < this.sourceCount; idx++) {
      if (!this.source[idx]) {
        localOfGlobal.set(idx, missingIndices.length);
        missingIndices.push(idx);
      }
    }
    const numVars = missingIndices.length;
    if (numVars === 0 || this.equations.size < numVars) {
      return Math.max(0, numVars - this.equations.size);
    }

    const eqList = Array.from(this.equations).sort((a, b) => a.variables.size - b.variables.size);
    const numEqs = eqList.length;
    const origEqLocalVars: number[][] = new Array(numEqs);
    const activeEqVars: Array<Set<number>> = new Array(numEqs);
    const adj: Array<Set<number>> = Array.from({ length: numVars }, () => new Set<number>());
    const eqDead = new Uint8Array(numEqs);
    const varState = new Uint8Array(numVars);
    const peelQueue: number[] = [];

    for (let e = 0; e < numEqs; e++) {
      const active = new Set<number>();
      const local: number[] = [];
      for (const globalVar of eqList[e].variables) {
        const localVar = localOfGlobal.get(globalVar);
        if (localVar !== undefined) {
          active.add(localVar);
          local.push(localVar);
          adj[localVar].add(e);
        }
      }
      origEqLocalVars[e] = local;
      activeEqVars[e] = active;
      if (active.size === 1) {
        peelQueue.push(e);
      } else if (active.size === 0) {
        eqDead[e] = 1;
      }
    }

    const peeledOrder: Array<{ v: number; e: number }> = [];
    const inactivatedVars: number[] = [];
    const zeroEqs: number[] = [];
    let activeRemaining = numVars;

    const removeVarFromEqs = (v: number, skipEq: number): void => {
      for (const e of adj[v]) {
        if (e === skipEq || eqDead[e]) {
          continue;
        }
        const active = activeEqVars[e];
        if (!active.delete(v)) {
          continue;
        }
        if (active.size === 1) {
          peelQueue.push(e);
        } else if (active.size === 0) {
          eqDead[e] = 1;
          zeroEqs.push(e);
        }
      }
    };

    let pqHead = 0;
    let eqScanStart = 0;
    while (activeRemaining > 0) {
      while (pqHead < peelQueue.length) {
        const e = peelQueue[pqHead++];
        if (eqDead[e]) {
          continue;
        }
        const active = activeEqVars[e];
        if (active.size === 0) {
          eqDead[e] = 1;
          zeroEqs.push(e);
          continue;
        }
        if (active.size !== 1) {
          continue;
        }
        const [v] = active;
        if (varState[v] !== 0) {
          continue;
        }
        varState[v] = 1;
        activeRemaining--;
        eqDead[e] = 1;
        peeledOrder.push({ v, e });
        removeVarFromEqs(v, e);
      }
      if (activeRemaining === 0) {
        break;
      }

      let minEqSize = Infinity;
      let minEq = -1;
      while (eqScanStart < numEqs && eqDead[eqScanStart]) {
        eqScanStart++;
      }
      for (let e = eqScanStart; e < numEqs; e++) {
        if (!eqDead[e]) {
          const sz = activeEqVars[e].size;
          if (sz >= 2 && sz < minEqSize) {
            minEqSize = sz;
            minEq = e;
            if (minEqSize === 2) {
              break;
            }
          }
        }
      }
      if (minEq < 0) {
        // Remaining active variables appear in zero equations; full recovery is impossible yet.
        return activeRemaining;
      }

      let chosenVar = -1;
      let bestDeg = -1;
      for (const v of activeEqVars[minEq]) {
        if (varState[v] === 0 && adj[v].size > bestDeg) {
          bestDeg = adj[v].size;
          chosenVar = v;
        }
      }
      if (chosenVar < 0) {
        return activeRemaining;
      }
      varState[chosenVar] = 2;
      activeRemaining--;
      inactivatedVars.push(chosenVar);
      removeVarFromEqs(chosenVar, -1);
    }

    const numInact = inactivatedVars.length;
    if (numInact === 0) {
      const varValues: Array<Uint8Array | null> = new Array(numVars).fill(null);
      for (const { v, e } of peeledOrder) {
        const val = eqList[e].value.slice();
        for (const u of origEqLocalVars[e]) {
          if (u !== v) {
            xorInto(val, varValues[u]!);
          }
        }
        varValues[v] = val;
      }
      this.commitSolvedSymbols(missingIndices, varValues);
      return 0;
    }

    const kWords = Math.ceil(numInact / 32);
    const varInactBits: Uint32Array[] = new Array(numVars);
    for (let k = 0; k < numInact; k++) {
      const bits = new Uint32Array(kWords);
      bits[k >>> 5] |= 1 << (k & 31);
      varInactBits[inactivatedVars[k]] = bits;
    }
    for (const { v, e } of peeledOrder) {
      const bits = new Uint32Array(kWords);
      for (const u of origEqLocalVars[e]) {
        if (u === v) {
          continue;
        }
        const ub = varInactBits[u];
        for (let w = 0; w < kWords; w++) {
          bits[w] ^= ub[w];
        }
      }
      varInactBits[v] = bits;
    }

    const zeroRows: Array<{ e: number; bits: Uint32Array; weight: number }> = [];
    for (const e of zeroEqs) {
      const bits = new Uint32Array(kWords);
      for (const u of origEqLocalVars[e]) {
        const ub = varInactBits[u];
        for (let w = 0; w < kWords; w++) {
          bits[w] ^= ub[w];
        }
      }
      const weight = popcountWords(bits);
      if (weight > 0) {
        zeroRows.push({ e, bits, weight });
      }
    }
    if (zeroRows.length < numInact) {
      return numInact - zeroRows.length;
    }
    zeroRows.sort((a, b) => a.weight - b.weight);

    const pivotBits: Array<Uint32Array | null> = new Array(numInact).fill(null);
    const pivotOrigEq = new Int32Array(numInact).fill(-1);
    const pivotReducers: Array<number[]> = new Array(numInact);
    let rank = 0;

    for (let r = 0; r < zeroRows.length; r++) {
      const { e, bits } = zeroRows[r];
      const reducers: number[] = [];
      for (let w = 0; w < kWords; w++) {
        let word = bits[w];
        while (word !== 0) {
          const lsb = word & -word;
          const c = (w << 5) + (31 - Math.clz32(lsb));
          const pBits = pivotBits[c];
          if (pBits !== null) {
            for (let k = w; k < kWords; k++) {
              bits[k] ^= pBits[k];
            }
            reducers.push(c);
            word = bits[w];
          } else {
            pivotBits[c] = bits;
            pivotOrigEq[c] = e;
            pivotReducers[c] = reducers;
            rank++;
            w = kWords;
            break;
          }
        }
      }
      if (rank === numInact) {
        break;
      }
    }
    if (rank < numInact) {
      return numInact - rank;
    }

    const varConst: Uint8Array[] = new Array(numVars);
    for (let k = 0; k < numInact; k++) {
      varConst[inactivatedVars[k]] = new Uint8Array(this.symbolSize);
    }
    for (const { v, e } of peeledOrder) {
      const val = eqList[e].value.slice();
      for (const u of origEqLocalVars[e]) {
        if (u !== v) {
          xorInto(val, varConst[u]);
        }
      }
      varConst[v] = val;
    }

    const pivotRhs: Array<Uint8Array | null> = new Array(numInact).fill(null);
    for (let c = 0; c < numInact; c++) {
      const e = pivotOrigEq[c];
      const rhs = eqList[e].value.slice();
      for (const u of origEqLocalVars[e]) {
        xorInto(rhs, varConst[u]);
      }
      for (const red of pivotReducers[c]) {
        xorInto(rhs, pivotRhs[red]!);
      }
      pivotRhs[c] = rhs;
    }

    const varValues: Array<Uint8Array | null> = new Array(numVars).fill(null);
    for (let c = numInact - 1; c >= 0; c--) {
      const val = pivotRhs[c]!;
      const pBits = pivotBits[c]!;
      const startWord = c >>> 5;
      const bitInWord = c & 31;
      for (let w = startWord; w < kWords; w++) {
        let word = pBits[w];
        if (w === startWord) {
          word = bitInWord === 31 ? 0 : (word & (~0 << (bitInWord + 1)));
        }
        while (word !== 0) {
          const lsb = word & -word;
          const q = (w << 5) + (31 - Math.clz32(lsb));
          xorInto(val, varValues[inactivatedVars[q]]!);
          word ^= lsb;
        }
      }
      varValues[inactivatedVars[c]] = val;
    }

    for (const { v, e } of peeledOrder) {
      const val = eqList[e].value.slice();
      for (const u of origEqLocalVars[e]) {
        if (u !== v) {
          xorInto(val, varValues[u]!);
        }
      }
      varValues[v] = val;
    }

    this.commitSolvedSymbols(missingIndices, varValues);
    return 0;
  }

  private commitSolvedSymbols(
    missingIndices: ReadonlyArray<number>,
    varValues: ReadonlyArray<Uint8Array | null>,
  ): void {
    for (let v = 0; v < missingIndices.length; v++) {
      const globalIndex = missingIndices[v];
      const val = varValues[v];
      if (val && !this.source[globalIndex]) {
        this.source[globalIndex] = val;
        this.recoveredCount++;
        this._recoveredBytes += val.length;
      }
    }
    this.equations.clear();
    this.adjacency.clear();
    this.pending.length = 0;
    this.cursor = 0;
  }
}

function popcountWords(words: Uint32Array): number {
  let count = 0;
  for (let w = 0; w < words.length; w++) {
    let v = words[w];
    while (v !== 0) {
      v &= v - 1;
      count++;
    }
  }
  return count;
}

function sampleNeighbors(sourceCount: number, baseSeed: number, sequence: number): number[] {
  if (sequence < sourceCount) {
    return [sequence];
  }
  const repairIndex = sequence - sourceCount;
  const random = randomGenerator((baseSeed ^ Math.imul(sequence + 1, 0x9e3779b1)) >>> 0);
  const repairMod = repairIndex % 6;
  let degree: number;
  if (sourceCount > 8 && repairMod === 3) {
    degree = Math.min(sourceCount, Math.max(4, Math.ceil(sourceCount * 0.025)));
  } else if (sourceCount > 8 && repairMod === 4) {
    degree = Math.min(sourceCount, Math.max(6, Math.ceil(sourceCount * 0.1)));
  } else if (sourceCount > 8 && repairMod === 5) {
    degree = Math.min(sourceCount, Math.max(8, Math.ceil(sourceCount * 0.3)));
  } else {
    const cdf = distribution(sourceCount);
    const point = random();
    let low = 0;
    let high = cdf.length - 1;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (cdf[middle] < point) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    degree = low + 1;
  }
  const selected = new Set<number>();
  while (selected.size < degree) {
    selected.add(Math.floor(random() * sourceCount));
  }
  return Array.from(selected);
}

const MAX_GAUSSIAN_VARIABLES = 256;

function distribution(sourceCount: number): Float64Array {
  const existing = DISTRIBUTION_CACHE.get(sourceCount);
  if (existing) {
    return existing;
  }
  const delta = 0.05;
  const c = 0.06;
  const r = c * Math.log(sourceCount / delta) * Math.sqrt(sourceCount);
  const pivot = Math.max(1, Math.min(sourceCount, Math.floor(sourceCount / r)));
  const rho = new Float64Array(sourceCount);
  const tau = new Float64Array(sourceCount);
  rho[0] = 1 / sourceCount;
  for (let degree = 2; degree <= sourceCount; degree++) {
    rho[degree - 1] = 1 / (degree * (degree - 1));
  }
  for (let degree = 1; degree < pivot; degree++) {
    tau[degree - 1] = r / (degree * sourceCount);
  }
  if (pivot <= sourceCount) {
    tau[pivot - 1] = r * Math.log(r / delta) / sourceCount;
  }
  let total = 0;
  for (let index = 0; index < sourceCount; index++) {
    total += rho[index] + tau[index];
  }
  let sum = 0;
  const cdf = new Float64Array(sourceCount);
  for (let index = 0; index < sourceCount; index++) {
    sum += (rho[index] + tau[index]) / total;
    cdf[index] = sum;
  }
  cdf[sourceCount - 1] = 1;
  DISTRIBUTION_CACHE.set(sourceCount, cdf);
  return cdf;
}

function seedFromId(id: Uint8Array): number {
  let seed = 0x811c9dc5;
  for (const byte of id) {
    seed = Math.imul(seed ^ byte, 0x01000193);
  }
  return seed >>> 0;
}

function randomGenerator(seed: number): () => number {
  let state = seed || 0x6d2b79f5;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function xorInto(target: Uint8Array, source: Uint8Array): void {
  if ((target.byteOffset & 3) === 0 && (source.byteOffset & 3) === 0) {
    const words = target.length >>> 2;
    const targetWords = new Uint32Array(target.buffer, target.byteOffset, words);
    const sourceWords = new Uint32Array(source.buffer, source.byteOffset, words);
    for (let index = 0; index < words; index++) {
      targetWords[index] ^= sourceWords[index];
    }
    for (let index = words << 2; index < target.length; index++) {
      target[index] ^= source[index];
    }
    return;
  }
  for (let index = 0; index < target.length; index++) {
    target[index] ^= source[index];
  }
}
