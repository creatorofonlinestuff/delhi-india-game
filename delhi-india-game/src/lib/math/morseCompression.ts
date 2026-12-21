/**
 * Topological route compression and summit-stage extraction.
 *
 * 1. 1-D persistent homology on an elevation profile. Vertices are inserted by
 *    increasing height; merging two sublevel components kills the younger
 *    minimum and pairs it with the merging vertex (a pass). Persistence
 *    p = death − birth ranks the passes and filters noise.
 * 2. Morse-Smale complex: every maximum flows downhill into two adjacent
 *    minima, giving the ascending (basin) and descending (peak) manifolds.
 * 3. Delta-ZigZag + Elias-Fano. Elias-Fano stores n non-decreasing integers in
 *    n·⌈log₂(U/n)⌉ + n + U/2^⌈log₂(U/n)⌉ bits. Signed elevations are ZigZag
 *    mapped and prefix-summed, which is non-decreasing by construction, so the
 *    whole polyline round-trips losslessly at a fraction of its JSON size.
 *
 * Every function is pure and deterministic.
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
    for (let i = count - 1; i >= 0; i--) this.writeBit((value >>> i) & 1);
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
}

// ---------------------------------------------------------------------------
// Elias-Fano
// ---------------------------------------------------------------------------

const EF_MAGIC = 0xef01;
const EF_HEADER = 7;

/**
 * Self-describing Elias-Fano codec for a non-decreasing 32-bit sequence:
 * [magic u16][count u32][L u8][low bits][unary high bits].
 */
export function eliasFanoEncode(values: ArrayLike<number>): Uint8Array {
  const n = values.length;
  if (n === 0) {
    const header = new Uint8Array(EF_HEADER);
    header[0] = EF_MAGIC >>> 8;
    header[1] = EF_MAGIC & 0xff;
    return header;
  }
  let max = 0;
  let previous = -1;
  for (let i = 0; i < n; i++) {
    const v = Math.floor(values[i]);
    if (v < previous) throw new RangeError('Elias-Fano input must be non-decreasing');
    if (v < 0 || v > 0xffffffff) throw new RangeError('Elias-Fano value outside 32-bit range');
    previous = v;
    if (v > max) max = v;
  }
  const U = max + 1;
  const L = Math.max(0, Math.min(31, Math.floor(Math.log2(U / n))));
  const lowMask = L === 0 ? 0 : 2 ** L - 1;

  const writer = new BitWriter();
  if (L > 0) {
    for (let i = 0; i < n; i++) writer.writeBits((Math.floor(values[i]) & lowMask) >>> 0, L);
  }
  // Standard Elias-Fano high part: a 1 at position high_i + i, i.e. only the
  // *increment* of the high bits is written as zeros. Total zeros ≤ U / 2^L.
  let previousHigh = 0;
  for (let i = 0; i < n; i++) {
    const high = Math.floor(Math.floor(values[i]) / 2 ** L);
    for (let z = previousHigh; z < high; z++) writer.writeBit(0);
    writer.writeBit(1);
    previousHigh = high;
  }

  const payload = writer.finish();
  const out = new Uint8Array(EF_HEADER + payload.length);
  out[0] = EF_MAGIC >>> 8;
  out[1] = EF_MAGIC & 0xff;
  new DataView(out.buffer).setUint32(2, n, true);
  out[6] = L;
  out.set(payload, EF_HEADER);
  return out;
}

export function eliasFanoDecode(encoded: Uint8Array): Uint32Array {
  if (encoded.length < EF_HEADER) throw new RangeError('Truncated Elias-Fano header');
  const magic = (encoded[0] << 8) | encoded[1];
  if (magic !== EF_MAGIC) throw new RangeError('Bad Elias-Fano magic');
  const n = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength).getUint32(2, true);
  const L = encoded[6];
  const out = new Uint32Array(n);
  if (n === 0) return out;
  const reader = new BitReader(encoded.subarray(EF_HEADER));
  const lows = new Uint32Array(n);
  for (let i = 0; i < n; i++) lows[i] = L > 0 ? reader.readBits(L) : 0;
  let index = 0;
  let zeros = 0;
  while (index < n) {
    if (reader.readBit() === 1) {
      out[index] = zeros * 2 ** L + lows[index];
      index += 1;
    } else {
      zeros += 1;
    }
  }
  return out;
}

/** Bits actually used by an Elias-Fano codec of `n` sorted values up to `U`. */
export function eliasFanoBitEstimate(n: number, U: number): number {
  if (n <= 0) return 0;
  const L = Math.max(0, Math.min(31, Math.floor(Math.log2(Math.max(1, U) / n))));
  return n * L + n + Math.floor(Math.max(1, U) / 2 ** L);
}

// ---------------------------------------------------------------------------
// Delta-ZigZag
// ---------------------------------------------------------------------------

/** 0, -1, 1, -2 → 0, 1, 2, 3. */
export function zigzagEncode(value: number): number {
  return value >= 0 ? value * 2 : -value * 2 - 1;
}

export function zigzagDecode(value: number): number {
  return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
}

/** Signed sequence → non-decreasing prefix sums of ZigZag deltas. */
export function deltaZigZagEncode(values: ArrayLike<number>): Uint32Array {
  const out = new Uint32Array(values.length);
  let previous = 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const current = Math.round(values[i]);
    sum += zigzagEncode(current - previous);
    previous = current;
    out[i] = sum;
  }
  return out;
}

export function deltaZigZagDecode(prefixSums: ArrayLike<number>): Int32Array {
  const out = new Int32Array(prefixSums.length);
  let previousSum = 0;
  let value = 0;
  for (let i = 0; i < prefixSums.length; i++) {
    value += zigzagDecode(prefixSums[i] - previousSum);
    previousSum = prefixSums[i];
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

/**
 * Second-order delta filter: v → [v0, v1−v0, v2−2v1+v0, …]. Smooth polylines
 * have tiny curvature residuals, so the ZigZag prefix sums grow much more
 * slowly than with a first-order delta and Elias-Fano needs fewer high bits.
 */
export function secondDifference(values: ArrayLike<number>): Int32Array {
  const out = new Int32Array(values.length);
  let previousValue = 0;
  let previousDelta = 0;
  for (let i = 0; i < values.length; i++) {
    const value = Math.round(values[i]);
    const delta = value - previousValue;
    out[i] = delta - previousDelta;
    previousDelta = delta;
    previousValue = value;
  }
  return out;
}

/** Exact inverse of {@link secondDifference}: two cumulative sums. */
export function integrateSecondDifference(residuals: ArrayLike<number>): Int32Array {
  const out = new Int32Array(residuals.length);
  let delta = 0;
  let value = 0;
  for (let i = 0; i < residuals.length; i++) {
    delta += residuals[i];
    value += delta;
    out[i] = value;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Polyline / elevation packing
// ---------------------------------------------------------------------------

export interface RoutePoint2D {
  x: number;
  z: number;
}

const POLY_MAGIC = 0x504c;
const POLY_HEADER = 13; // magic u16, quantum f32, count u32, payload magic u16, pad u8
const ELEV_MAGIC = 0x454c;
const ELEV_HEADER = 9; // magic u16, quantum f32, count u32, pad u8

export function encodePolyline(points: readonly RoutePoint2D[], quantumM = 1): Uint8Array {
  const q = Math.max(1e-3, quantumM);
  const xs = new Int32Array(points.length);
  const zs = new Int32Array(points.length);
  for (let i = 0; i < points.length; i++) {
    xs[i] = Math.round(points[i].x / q);
    zs[i] = Math.round(points[i].z / q);
  }
  const packedX = encodeSignedSequence(secondDifference(xs));
  const packedZ = encodeSignedSequence(secondDifference(zs));
  const out = new Uint8Array(POLY_HEADER + 4 + packedX.length + packedZ.length);
  const view = new DataView(out.buffer);
  out[0] = POLY_MAGIC >>> 8;
  out[1] = POLY_MAGIC & 0xff;
  view.setFloat32(2, q, true);
  view.setUint32(6, points.length, true);
  view.setUint32(POLY_HEADER, packedX.length, true);
  out.set(packedX, POLY_HEADER + 4);
  out.set(packedZ, POLY_HEADER + 4 + packedX.length);
  return out;
}

export function decodePolyline(encoded: Uint8Array): RoutePoint2D[] {
  if (encoded.length < POLY_HEADER + 4) throw new RangeError('Truncated polyline payload');
  const magic = (encoded[0] << 8) | encoded[1];
  if (magic !== POLY_MAGIC) throw new RangeError('Bad polyline magic');
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  const q = view.getFloat32(2, true);
  const count = view.getUint32(6, true);
  const packedXLength = view.getUint32(POLY_HEADER, true);
  if (POLY_HEADER + 4 + packedXLength > encoded.length) throw new RangeError('Polyline payload truncated');
  const xs = integrateSecondDifference(decodeSignedSequence(encoded.subarray(POLY_HEADER + 4, POLY_HEADER + 4 + packedXLength)));
  const zs = integrateSecondDifference(decodeSignedSequence(encoded.subarray(POLY_HEADER + 4 + packedXLength)));
  if (xs.length < count || zs.length < count) throw new RangeError('Polyline payload shorter than declared count');
  const points: RoutePoint2D[] = [];
  for (let i = 0; i < count; i++) points.push({ x: xs[i] * q, z: zs[i] * q });
  return points;
}

export function encodeElevationProfile(elevationsM: readonly number[], quantumM = 0.5): Uint8Array {
  const q = Math.max(1e-3, quantumM);
  const scaled = new Int32Array(elevationsM.length);
  for (let i = 0; i < elevationsM.length; i++) scaled[i] = Math.round(elevationsM[i] / q);
  const packed = encodeSignedSequence(secondDifference(scaled));
  const out = new Uint8Array(ELEV_HEADER + packed.length);
  const view = new DataView(out.buffer);
  out[0] = ELEV_MAGIC >>> 8;
  out[1] = ELEV_MAGIC & 0xff;
  view.setFloat32(2, q, true);
  view.setUint32(6, elevationsM.length, true);
  out.set(packed, ELEV_HEADER);
  return out;
}

export function decodeElevationProfile(encoded: Uint8Array): Float64Array {
  if (encoded.length < ELEV_HEADER) throw new RangeError('Truncated elevation payload');
  const magic = (encoded[0] << 8) | encoded[1];
  if (magic !== ELEV_MAGIC) throw new RangeError('Bad elevation magic');
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  const q = view.getFloat32(2, true);
  const count = view.getUint32(6, true);
  const scaled = integrateSecondDifference(decodeSignedSequence(encoded.subarray(ELEV_HEADER)));
  const out = new Float64Array(Math.min(count, scaled.length));
  for (let i = 0; i < out.length; i++) out[i] = scaled[i] * q;
  return out;
}

export interface PackedRoute {
  bytes: Uint8Array;
  jsonBytes: number;
  int16Bytes: number;
  float64Bytes: number;
  reductionVsJson: number;
  reductionVsInt16: number;
  reductionVsFloat64: number;
}

/**
 * Packs a polyline + elevation profile into one buffer and reports its size
 * against JSON, int16 and Float64 baselines.
 */
export function packRoutePolyline(
  points: readonly RoutePoint2D[],
  elevationsM: readonly number[],
  options: { pointQuantumM?: number; elevationQuantumM?: number } = {}
): PackedRoute {
  const poly = encodePolyline(points, options.pointQuantumM ?? 1);
  const elev = encodeElevationProfile(elevationsM, options.elevationQuantumM ?? 0.5);
  const bytes = new Uint8Array(poly.length + elev.length);
  bytes.set(poly, 0);
  bytes.set(elev, poly.length);
  const jsonBytes = JSON.stringify({
    points: points.map((p) => [Number(p.x.toFixed(1)), Number(p.z.toFixed(1))]),
    elevationsM: elevationsM.map((e) => Number(e.toFixed(1))),
  }).length;
  const int16Bytes = (points.length * 2 + elevationsM.length) * 2;
  const float64Bytes = (points.length * 2 + elevationsM.length) * 8;
  return {
    bytes,
    jsonBytes,
    int16Bytes,
    float64Bytes,
    reductionVsJson: 1 - bytes.length / jsonBytes,
    reductionVsInt16: 1 - bytes.length / int16Bytes,
    reductionVsFloat64: 1 - bytes.length / float64Bytes,
  };
}

export function unpackRoutePolyline(packed: PackedRoute | Uint8Array): {
  points: RoutePoint2D[];
  elevationsM: Float64Array;
} {
  const bytes = packed instanceof Uint8Array ? packed : packed.bytes;
  // The polyline header declares its own length implicitly through the packed
  // stream, so locate the elevation payload by decoding the polyline first.
  const points = decodePolyline(bytes);
  const polyLength = encodePolyline(points).length;
  if (polyLength > bytes.length) throw new RangeError('Packed route truncated');
  return { points, elevationsM: decodeElevationProfile(bytes.subarray(polyLength)) };
}

// ---------------------------------------------------------------------------
// 1-D persistent homology
// ---------------------------------------------------------------------------

export type CriticalKind = 'minimum' | 'maximum';

export interface CriticalPoint {
  index: number;
  elevationM: number;
  kind: CriticalKind;
}

/** Local extrema, with endpoints counted against the outside and plateaus collapsed. */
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
  birthM: number;
  birthIndex: number;
  deathM: number;
  deathIndex: number | null;
  persistenceM: number;
  kind: 'pass' | 'essential';
}

/** 0-dimensional persistence diagram of a 1D profile via union-find. */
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
    let root: number | null = null;
    for (const neighbor of [v - 1, v + 1]) {
      if (neighbor < 0 || neighbor >= n || !active[neighbor]) continue;
      const other = find(neighbor);
      if (root === null) {
        root = other;
      } else if (other !== root) {
        const a: number = root;
        const b: number = other;
        const survivor: number = birthM[a] <= birthM[b] ? a : b;
        const dead: number = survivor === a ? b : a;
        pairs.push({
          birthM: birthM[dead],
          birthIndex: birthIndex[dead],
          deathM: elevations[v],
          deathIndex: v,
          persistenceM: elevations[v] - birthM[dead],
          kind: 'pass',
        });
        parent[dead] = survivor;
        root = survivor;
      }
    }
    if (root !== null) parent[v] = root;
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

export interface MorseSmaleEdge {
  fromMaxIndex: number;
  toMinIndex: number;
  persistenceM: number;
  side: 'left' | 'right';
}

export interface MorseSmaleBasin {
  minIndex: number;
  minElevationM: number;
  startIndex: number;
  endIndex: number;
  maxElevationM: number;
}

export interface MorseSmaleComplex {
  criticalPoints: CriticalPoint[];
  pairs: PersistencePair[];
  edges: MorseSmaleEdge[];
  ascendingManifolds: MorseSmaleBasin[];
  summitOrder: Array<{ maxIndex: number; elevationM: number; persistenceM: number }>;
}

/**
 * Morse-Smale complex of a 1D profile: walk the steepest descent from every
 * maximum to the minima on both sides, which gives the descending manifolds
 * (peak → valley edges) and the ascending manifolds (valley basins).
 */
export function buildMorseSmaleComplex(elevations: readonly number[]): MorseSmaleComplex {
  const criticalPoints = extractCriticalPoints(elevations);
  const maxima = criticalPoints.filter((c) => c.kind === 'maximum');
  const minima = criticalPoints.filter((c) => c.kind === 'minimum');
  const edges: MorseSmaleEdge[] = [];

  const descend = (from: number, direction: -1 | 1): number => {
    let i = from;
    while (i + direction >= 0 && i + direction < elevations.length) {
      const next = i + direction;
      if (elevations[next] > elevations[i]) break;
      i = next;
    }
    return i;
  };

  for (const max of maxima) {
    const left = descend(max.index, -1);
    const right = descend(max.index, 1);
    edges.push({
      fromMaxIndex: max.index,
      toMinIndex: left,
      persistenceM: max.elevationM - elevations[left],
      side: 'left',
    });
    if (right !== left) {
      edges.push({
        fromMaxIndex: max.index,
        toMinIndex: right,
        persistenceM: max.elevationM - elevations[right],
        side: 'right',
      });
    }
  }

  // Ascending manifolds: each minimum owns the interval between its two
  // neighbouring maxima (or the route ends).
  const ascendingManifolds: MorseSmaleBasin[] = minima.map((min) => {
    let start = 0;
    for (let i = min.index - 1; i >= 0; i--) {
      if (elevations[i] > elevations[i + 1]) {
        start = i;
        break;
      }
    }
    let end = elevations.length - 1;
    for (let i = min.index + 1; i < elevations.length; i++) {
      if (elevations[i] > elevations[i - 1]) {
        end = i;
        break;
      }
    }
    let maxElevation = elevations[min.index];
    for (let i = start; i <= end; i++) maxElevation = Math.max(maxElevation, elevations[i]);
    return {
      minIndex: min.index,
      minElevationM: min.elevationM,
      startIndex: start,
      endIndex: end,
      maxElevationM: maxElevation,
    };
  });

  const summitOrder = maxima
    .map((max) => {
      const left = descend(max.index, -1);
      const right = descend(max.index, 1);
      const lowest = Math.min(elevations[left], elevations[right]);
      return { maxIndex: max.index, elevationM: max.elevationM, persistenceM: max.elevationM - lowest };
    })
    .sort((a, b) => b.persistenceM - a.persistenceM || a.maxIndex - b.maxIndex);

  return {
    criticalPoints,
    pairs: computePersistenceDiagram(elevations),
    edges,
    ascendingManifolds,
    summitOrder,
  };
}

// ---------------------------------------------------------------------------
// Named summit climb stages
// ---------------------------------------------------------------------------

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
 * Named summit climb stages from high-persistence passes. Each surviving pair
 * becomes one climb from its basin minimum to the pass, with grade and a
 * lapse-rate/mist weather shift.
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
    const descriptor = climbM > 600 ? 'Great Ascent' : climbM > 260 ? 'Climb' : 'Knoll';
    return {
      id: `summit-${rank + 1}`,
      name: `${summitBand(altitude)} ${descriptor} ${ROMAN[Math.min(rank, ROMAN.length - 1)]}`,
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
