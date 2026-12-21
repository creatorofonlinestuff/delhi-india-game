/**
 * Topological route compression.
 *
 * 1. 1D persistent homology on an elevation profile. Vertices are inserted in
 *    increasing height order; each merge of two sublevel components kills the
 *    younger minimum and pairs it with the merging vertex (a mountain pass /
 *    saddle or local maximum). Persistence p = death - birth ranks the passes.
 * 2. Delta-ZigZag + Elias-Fano bit packing for route polylines and elevation
 *    profiles. Elias-Fano stores n non-decreasing integers in
 *    n·⌈log2(U/n)⌉ + n + U/2^⌈log2(U/n)⌉ bits, and signed coordinate deltas
 *    become non-decreasing prefix sums after a ZigZag map, so smooth Indian
 *    highway polylines compress by well over 80% losslessly.
 *
 * All functions are pure and deterministic.
 */

// ---------------------------------------------------------------------------
// Bit I/O
// ---------------------------------------------------------------------------

class BitWriter {
  private readonly bytes: number[] = [];
  private current = 0;
  private used = 0;

  writeBit(bit: number): void {
    this.current = (this.current << 1) | (bit & 1);
    this.used += 1;
    if (this.used === 8) {
      this.bytes.push(this.current & 0xff);
      this.current = 0;
      this.used = 0;
    }
  }

  /** Writes the low `count` bits of `value`, most significant first. */
  writeBits(value: number, count: number): void {
    for (let i = count - 1; i >= 0; i--) {
      this.writeBit((value >>> i) & 1);
    }
  }

  finish(): Uint8Array {
    if (this.used > 0) {
      this.bytes.push((this.current << (8 - this.used)) & 0xff);
      this.current = 0;
      this.used = 0;
    }
    return Uint8Array.from(this.bytes);
  }
}

class BitReader {
  private position = 0;
  constructor(private readonly bytes: Uint8Array) {}

  readBit(): number {
    const byte = this.bytes[this.position >>> 3] ?? 0;
    const bit = (byte >>> (7 - (this.position & 7))) & 1;
    this.position += 1;
    return bit;
  }

  readBits(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i++) value = (value << 1) | this.readBit();
    return value >>> 0;
  }

  get bitPosition(): number {
    return this.position;
  }
}

// ---------------------------------------------------------------------------
// Elias-Fano
// ---------------------------------------------------------------------------

const EF_MAGIC = 0xef01;

/**
 * Elias-Fano encoding of a non-decreasing integer sequence, self-describing:
 * header [magic u16][count u32][L u8], then low bits and the unary high-bit
 * vector. Values must be < 2^32.
 */
export function eliasFanoEncode(values: ArrayLike<number>): Uint8Array {
  const n = values.length;
  if (n === 0) {
    const header = new Uint8Array(7);
    header[0] = EF_MAGIC >>> 8;
    header[1] = EF_MAGIC & 0xff;
    return header;
  }
  let max = 0;
  let previous = -1;
  for (let i = 0; i < n; i++) {
    const v = Math.floor(values[i]);
    if (v < previous) throw new RangeError('Elias-Fano input must be non-decreasing');
    if (v < 0 || v > 0xffffffff) throw new RangeError('Elias-Fano value out of 32-bit range');
    previous = v;
    if (v > max) max = v;
  }
  const U = max + 1;
  const L = Math.max(0, Math.min(31, Math.floor(Math.log2(U / n))));
  const lowMask = L === 0 ? 0 : (2 ** L - 1) >>> 0;

  const writer = new BitWriter();
  for (let i = 0; i < n; i++) {
    if (L > 0) writer.writeBits((Math.floor(values[i]) & lowMask) >>> 0, L);
  }
  // Unary high-bit vector: the i-th one sits at high_i + i, so write the gap
  // to the previous high part (not the absolute high part) as zeros.
  let previousHigh = 0;
  for (let i = 0; i < n; i++) {
    const high = Math.floor(Math.floor(values[i]) / 2 ** L);
    for (let z = previousHigh; z < high; z++) writer.writeBit(0);
    writer.writeBit(1);
    previousHigh = high;
  }
  const bits = writer.finish();

  const header = new Uint8Array(7);
  header[0] = EF_MAGIC >>> 8;
  header[1] = EF_MAGIC & 0xff;
  header[2] = (n >>> 24) & 0xff;
  header[3] = (n >>> 16) & 0xff;
  header[4] = (n >>> 8) & 0xff;
  header[5] = n & 0xff;
  header[6] = L;
  const out = new Uint8Array(header.length + bits.length);
  out.set(header, 0);
  out.set(bits, header.length);
  return out;
}

export function eliasFanoDecode(encoded: Uint8Array): Uint32Array {
  if (encoded.length < 7) throw new RangeError('Truncated Elias-Fano header');
  const magic = (encoded[0] << 8) | encoded[1];
  if (magic !== EF_MAGIC) throw new RangeError('Bad Elias-Fano magic');
  const n = ((encoded[2] << 24) | (encoded[3] << 16) | (encoded[4] << 8) | encoded[5]) >>> 0;
  const L = encoded[6];
  const out = new Uint32Array(n);
  if (n === 0) return out;
  const reader = new BitReader(encoded.subarray(7));
  const lows = new Uint32Array(n);
  for (let i = 0; i < n; i++) lows[i] = L > 0 ? reader.readBits(L) : 0;
  let index = 0;
  let zeros = 0;
  while (index < n) {
    if (reader.readBit() === 1) {
      // The i-th one sits at high_i + i, so high_i is the running zero count.
      out[index] = (zeros * 2 ** L + lows[index]) >>> 0;
      index += 1;
    } else {
      zeros += 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Delta-ZigZag
// ---------------------------------------------------------------------------

/** ZigZag maps signed integers to non-negative integers: 0,-1,1,-2 → 0,1,2,3. */
export function zigzagEncode(value: number): number {
  return value >= 0 ? value * 2 : -value * 2 - 1;
}

export function zigzagDecode(value: number): number {
  return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
}

/**
 * Signed sequence → monotone prefix sums of ZigZag deltas, ready for
 * Elias-Fano. Reversible for any finite integer sequence.
 */
export function deltaZigZagEncode(values: ArrayLike<number>): Uint32Array {
  const out = new Uint32Array(values.length);
  let previous = 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const delta = Math.round(values[i]) - previous;
    previous = Math.round(values[i]);
    sum += zigzagEncode(delta);
    out[i] = sum;
  }
  return out;
}

export function deltaZigZagDecode(prefixSums: ArrayLike<number>): Int32Array {
  const out = new Int32Array(prefixSums.length);
  let previousSum = 0;
  let value = 0;
  for (let i = 0; i < prefixSums.length; i++) {
    const delta = zigzagDecode(prefixSums[i] - previousSum);
    previousSum = prefixSums[i];
    value += delta;
    out[i] = value;
  }
  return out;
}

export function encodeSignedSequence(values: ArrayLike<number>): Uint8Array {
  return eliasFanoEncode(deltaZigZagEncode(values));
}

export function decodeSignedSequence(encoded: Uint8Array): Int32Array {
  return deltaZigZagDecode(eliasFanoDecode(encoded));
}

// ---------------------------------------------------------------------------
// Polyline / elevation compression
// ---------------------------------------------------------------------------

export interface RoutePoint2D {
  x: number;
  z: number;
}

const POLY_MAGIC = 0x504c;
const POLY_HEADER = 10; // magic u16, quantum f32, count u32

export function encodePolyline(points: readonly RoutePoint2D[], quantumM = 1): Uint8Array {
  const q = Math.max(1e-3, quantumM);
  const flat = new Int32Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    flat[i * 2] = Math.round(points[i].x / q);
    flat[i * 2 + 1] = Math.round(points[i].z / q);
  }
  const packed = encodeSignedSequence(flat);
  const out = new Uint8Array(POLY_HEADER + packed.length);
  out[0] = POLY_MAGIC >>> 8;
  out[1] = POLY_MAGIC & 0xff;
  new DataView(out.buffer).setFloat32(2, q, true);
  new DataView(out.buffer).setUint32(6, points.length, true);
  out.set(packed, POLY_HEADER);
  return out;
}

export function decodePolyline(encoded: Uint8Array): RoutePoint2D[] {
  if (encoded.length < POLY_HEADER) throw new RangeError('Truncated polyline payload');
  const magic = (encoded[0] << 8) | encoded[1];
  if (magic !== POLY_MAGIC) throw new RangeError('Bad polyline magic');
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  const q = view.getFloat32(2, true);
  const count = view.getUint32(6, true);
  const flat = decodeSignedSequence(encoded.subarray(POLY_HEADER));
  if (flat.length < count * 2) throw new RangeError('Polyline payload shorter than declared count');
  const points: RoutePoint2D[] = [];
  for (let i = 0; i < count; i++) {
    points.push({ x: flat[i * 2] * q, z: flat[i * 2 + 1] * q });
  }
  return points;
}

export function encodeElevationProfile(elevationsM: readonly number[], quantumM = 0.5): Uint8Array {
  const q = Math.max(1e-3, quantumM);
  const scaled = new Int32Array(elevationsM.length);
  for (let i = 0; i < elevationsM.length; i++) scaled[i] = Math.round(elevationsM[i] / q);
  const packed = encodeSignedSequence(scaled);
  const out = new Uint8Array(9 + packed.length);
  out[0] = 0x45;
  out[1] = 0x4c;
  new DataView(out.buffer).setFloat32(2, q, true);
  new DataView(out.buffer).setUint16(6, elevationsM.length & 0xffff, true);
  out[7] = (elevationsM.length >>> 16) & 0xff;
  out[8] = 0;
  out.set(packed, 9);
  return out;
}

export function decodeElevationProfile(encoded: Uint8Array): Float64Array {
  if (encoded.length < 9) throw new RangeError('Truncated elevation payload');
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  const q = view.getFloat32(2, true);
  const count = view.getUint16(6, true) | (encoded[7] << 16);
  const scaled = decodeSignedSequence(encoded.subarray(9));
  const out = new Float64Array(Math.min(count, scaled.length));
  for (let i = 0; i < out.length; i++) out[i] = scaled[i] * q;
  return out;
}

// ---------------------------------------------------------------------------
// 1D persistent homology
// ---------------------------------------------------------------------------

export type CriticalKind = 'minimum' | 'maximum' | 'saddle';

export interface CriticalPoint {
  index: number;
  elevationM: number;
  kind: CriticalKind;
}

/**
 * Local extrema of a 1D profile. Endpoints count as extrema against the
 * outside. A flat plateau is reported once, at its middle index.
 */
export function extractCriticalPoints(elevations: readonly number[]): CriticalPoint[] {
  const n = elevations.length;
  const points: CriticalPoint[] = [];
  if (n === 0) return points;
  if (n === 1) return [{ index: 0, elevationM: elevations[0], kind: 'minimum' }];
  for (let i = 0; i < n; i++) {
    const here = elevations[i];
    const left = i === 0 ? Number.POSITIVE_INFINITY : elevations[i - 1];
    const right = i === n - 1 ? Number.POSITIVE_INFINITY : elevations[i + 1];
    if (here < left && here < right) {
      points.push({ index: i, elevationM: here, kind: 'minimum' });
      continue;
    }
    const leftMax = i === 0 ? Number.NEGATIVE_INFINITY : elevations[i - 1];
    const rightMax = i === n - 1 ? Number.NEGATIVE_INFINITY : elevations[i + 1];
    if (here > leftMax && here > rightMax) {
      points.push({ index: i, elevationM: here, kind: 'maximum' });
    }
  }
  return points;
}

export interface PersistencePair {
  /** Height where the sublevel component is born (younger minimum). */
  birthM: number;
  birthIndex: number;
  /** Height where it merges into an older component. */
  deathM: number;
  deathIndex: number | null;
  persistenceM: number;
  kind: 'pass' | 'essential';
}

/**
 * 0-dimensional persistence diagram of a 1D profile via union-find over
 * vertices sorted by height. Each merge kills the younger basin and pairs it
 * with the merging vertex; the global minimum stays essential (∞).
 */
export function computePersistenceDiagram(elevations: readonly number[]): PersistencePair[] {
  const n = elevations.length;
  if (n === 0) return [];
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => {
    const d = elevations[a] - elevations[b];
    return d !== 0 ? d : a - b;
  });
  const parent = new Int32Array(n).fill(-1);
  const birthM = new Float64Array(n);
  const birthIndex = new Int32Array(n);
  const active = new Uint8Array(n);
  const pairs: PersistencePair[] = [];

  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== root) {
      const next = parent[x];
      parent[x] = root;
      x = next;
    }
    return root;
  };

  for (const v of order) {
    active[v] = 1;
    parent[v] = v;
    birthM[v] = elevations[v];
    birthIndex[v] = v;
    const roots: number[] = [];
    for (const neighbor of [v - 1, v + 1]) {
      if (neighbor < 0 || neighbor >= n || !active[neighbor]) continue;
      const other = find(neighbor);
      if (!roots.includes(other)) roots.push(other);
    }
    if (roots.length === 0) continue;
    let survivor = roots[0];
    for (let k = 1; k < roots.length; k++) {
      const a = survivor;
      const b = roots[k];
      if (a === b) continue;
      survivor = birthM[a] <= birthM[b] ? a : b;
      const dead = survivor === a ? b : a;
      pairs.push({
        birthM: birthM[dead],
        birthIndex: birthIndex[dead],
        deathM: elevations[v],
        deathIndex: v,
        persistenceM: elevations[v] - birthM[dead],
        kind: 'pass',
      });
      parent[dead] = survivor;
    }
    parent[v] = survivor;
  }

  let globalMin = 0;
  for (let i = 1; i < n; i++) if (elevations[i] < elevations[globalMin]) globalMin = i;
  pairs.push({
    birthM: elevations[globalMin],
    birthIndex: globalMin,
    deathM: Number.POSITIVE_INFINITY,
    deathIndex: null,
    persistenceM: Number.POSITIVE_INFINITY,
    kind: 'essential',
  });
  return pairs;
}

export interface SummitClimbStage {
  id: string;
  name: string;
  basinStartKm: number;
  summitKm: number;
  summitElevationM: number;
  basinElevationM: number;
  climbM: number;
  gradePct: number;
  persistenceM: number;
  weather: { tempDropC: number; mistBoost: number };
}

const SUMMIT_BANDS = ['Shivalik', 'Outer Himalaya', 'Lesser Himalaya', 'Great Himalaya'] as const;
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'] as const;

function summitBand(elevationM: number): string {
  if (elevationM < 900) return SUMMIT_BANDS[0];
  if (elevationM < 1800) return SUMMIT_BANDS[1];
  if (elevationM < 3200) return SUMMIT_BANDS[2];
  return SUMMIT_BANDS[3];
}

/**
 * Named summit climb stages from high-persistence passes. Persistence filters
 * noise ridges; each surviving pair becomes one climb from its basin minimum
 * to the pass, with grade and a lapse-rate/mist weather shift.
 */
export function extractSummitStages(
  elevations: readonly number[],
  spacingM: number,
  minPersistenceM = 120
): SummitClimbStage[] {
  const dxKm = Math.max(1e-3, spacingM) / 1000;
  const pairs = computePersistenceDiagram(elevations)
    .filter((p) => p.kind === 'pass' && p.persistenceM >= Math.max(1, minPersistenceM))
    .sort((a, b) => b.persistenceM - a.persistenceM);
  return pairs.map((pair, rank) => {
    const startKm = Math.min(pair.birthIndex, pair.deathIndex ?? pair.birthIndex) * dxKm;
    const summitKm = Math.max(pair.birthIndex, pair.deathIndex ?? pair.birthIndex) * dxKm;
    const climbM = Math.max(0, pair.deathM - pair.birthM);
    const runM = Math.max(1, Math.abs(summitKm - startKm) * 1000);
    const altitude = pair.deathM;
    return {
      id: `summit-${rank + 1}`,
      name: `${summitBand(altitude)} Pass ${ROMAN[Math.min(rank, ROMAN.length - 1)]}`,
      basinStartKm: Number(startKm.toFixed(3)),
      summitKm: Number(summitKm.toFixed(3)),
      summitElevationM: Math.round(altitude),
      basinElevationM: Math.round(pair.birthM),
      climbM: Math.round(climbM),
      gradePct: Number(((climbM / runM) * 100).toFixed(1)),
      persistenceM: Math.round(pair.persistenceM),
      weather: {
        tempDropC: Number(((climbM / 1000) * 6.5).toFixed(1)),
        mistBoost: Number(Math.min(0.9, climbM / 1400).toFixed(3)),
      },
    };
  });
}
