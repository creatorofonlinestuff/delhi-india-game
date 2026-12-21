/**
 * Bishop (rotation-minimising) road framing, clothoid banking, rock-cut tunnel
 * sections and an analytic corridor-clearance field.
 *
 * A Frenet frame flips its normal at inflection points and twists violently
 * through S-bends, which makes road ribbons pinch and cliff walls clip the
 * carriageway. The double-reflection method (Wang et al., 2008) transports the
 * normal along the centreline with the minimum possible rotation, so the frame
 * is continuous even at zero curvature.
 *
 * Banking is a clothoid: curvature ramps linearly from zero over a transition
 * length, and the superelevation follows tan θ = v²κ/g, clamped to a maximum.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface RoadCenterlinePoint extends Vec3 {
  /** Optional arc length; computed from the polyline when omitted. */
  s?: number;
}

export interface RoadFrame {
  position: Vec3;
  tangent: Vec3;
  normal: Vec3;
  binormal: Vec3;
  sM: number;
  curvaturePerM: number;
  bankRad: number;
}

export interface TunnelRange {
  startS: number;
  endS: number;
  /** Wall distance from the centreline at the springline. */
  halfWidthM: number;
  /** Crown height above the road surface. */
  crownHeightM: number;
  /** Springline height above the road surface. */
  springlineM?: number;
}

export interface BishopRoadOptions {
  roadWidthM?: number;
  shoulderM?: number;
  bankMaxDeg?: number;
  designSpeedKmh?: number;
  bankTransitionM?: number;
  tunnelRanges?: TunnelRange[];
  archSegments?: number;
  uvScaleM?: number;
  surfaceOffsetM?: number;
}

export interface RoadMeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  tunnelPositions: Float32Array;
  tunnelNormals: Float32Array;
  tunnelUvs: Float32Array;
  tunnelIndices: Uint32Array;
  frames: RoadFrame[];
  bankingRad: Float32Array;
  lengthM: number;
}

export function v3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function addV3(a: Vec3, b: Vec3): Vec3 {
  return v3(a.x + b.x, a.y + b.y, a.z + b.z);
}

export function subV3(a: Vec3, b: Vec3): Vec3 {
  return v3(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function scaleV3(a: Vec3, k: number): Vec3 {
  return v3(a.x * k, a.y * k, a.z * k);
}

export function dotV3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function crossV3(a: Vec3, b: Vec3): Vec3 {
  return v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}

export function lengthV3(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function normalizeV3(a: Vec3): Vec3 {
  const len = lengthV3(a);
  return len > 1e-12 ? scaleV3(a, 1 / len) : v3(0, 1, 0);
}

export function lerpV3(a: Vec3, b: Vec3, t: number): Vec3 {
  return v3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Arc length at every centreline point. */
export function computeArcLengths(points: readonly Vec3[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) {
    out.push(out[i - 1] + lengthV3(subV3(points[i], points[i - 1])));
  }
  return out;
}

/** Central-difference tangents, unit length, with endpoint one-sided fallbacks. */
export function computeTangents(points: readonly Vec3[]): Vec3[] {
  return points.map((point, i) => {
    const previous = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const delta = subV3(next, previous);
    if (lengthV3(delta) < 1e-9) {
      if (i > 0) return normalizeV3(subV3(point, points[i - 1]));
      if (i < points.length - 1) return normalizeV3(subV3(points[i + 1], point));
      return v3(0, 0, -1);
    }
    return normalizeV3(delta);
  });
}

/**
 * Double-reflection rotation-minimising frames. Returns unit tangent, normal
 * and binormal for every point, with no twist flips at inflections.
 */
export function computeRotationMinimizingFrames(
  points: readonly Vec3[]
): Array<{ tangent: Vec3; normal: Vec3; binormal: Vec3 }> {
  const n = points.length;
  if (n === 0) return [];
  const tangents = computeTangents(points);
  // Seed with world up projected into the normal plane (roads are mostly
  // horizontal); fall back to +X when the road is near-vertical.
  const t0 = tangents[0];
  const up = Math.abs(t0.y) < 0.92 ? v3(0, 1, 0) : v3(1, 0, 0);
  let normal = normalizeV3(subV3(up, scaleV3(t0, dotV3(up, t0))));
  if (lengthV3(normal) < 0.5) normal = normalizeV3(crossV3(t0, v3(0, 0, 1)));
  const frames: Array<{ tangent: Vec3; normal: Vec3; binormal: Vec3 }> = [
    { tangent: t0, normal, binormal: normalizeV3(crossV3(t0, normal)) },
  ];

  for (let i = 1; i < n; i++) {
    const previous = frames[i - 1];
    const v1 = subV3(points[i], points[i - 1]);
    const c1 = dotV3(v1, v1);
    const t = tangents[i];
    let q: Vec3;
    if (c1 < 1e-12) {
      q = previous.normal;
    } else {
      // First reflection across the plane normal to the chord.
      const rL = subV3(previous.normal, scaleV3(v1, (2 / c1) * dotV3(v1, previous.normal)));
      const tL = subV3(previous.tangent, scaleV3(v1, (2 / c1) * dotV3(v1, previous.tangent)));
      // Second reflection maps the reflected tangent onto the target tangent.
      const v2 = subV3(tL, t);
      const c2 = dotV3(v2, v2);
      q = c2 < 1e-12 ? rL : subV3(rL, scaleV3(v2, (2 / c2) * dotV3(v2, rL)));
    }
    // Re-project against numerical drift, then re-orthonormalise.
    q = normalizeV3(subV3(q, scaleV3(t, dotV3(q, t))));
    frames.push({ tangent: t, normal: q, binormal: normalizeV3(crossV3(t, q)) });
  }
  return frames;
}

/** Signed horizontal curvature (1/m): heading change per metre, + = right turn. */
export function computeSignedCurvature(points: readonly Vec3[], arcLengths?: readonly number[]): number[] {
  const s = arcLengths ?? computeArcLengths(points);
  const tangents = computeTangents(points);
  const heading = tangents.map((t) => Math.atan2(t.x, -t.z));
  const curvature = new Array<number>(points.length).fill(0);
  for (let i = 1; i < points.length; i++) {
    let delta = heading[i] - heading[i - 1];
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const ds = Math.max(1e-6, s[i] - s[i - 1]);
    curvature[i] = delta / ds;
  }
  if (points.length > 1) curvature[0] = curvature[1];
  return curvature;
}

/**
 * Clothoid transition: inside each constant-sign curvature run, ramp linearly
 * from zero over `transitionM` at both ends. Curvature is therefore continuous
 * (C0) and its integral (heading) is C1, which is what a real clothoid gives.
 */
export function applyClothoidTransitions(
  curvature: readonly number[],
  sM: readonly number[],
  transitionM: number
): number[] {
  const n = curvature.length;
  const out = new Array<number>(n).fill(0);
  const transition = Math.max(1, transitionM);
  let start = 0;
  while (start < n) {
    const sign = Math.sign(curvature[start]);
    if (sign === 0) {
      out[start] = 0;
      start += 1;
      continue;
    }
    let end = start;
    while (end + 1 < n && Math.sign(curvature[end + 1]) === sign) end += 1;
    let peak = 0;
    for (let i = start; i <= end; i++) if (Math.abs(curvature[i]) > Math.abs(peak)) peak = curvature[i];
    for (let i = start; i <= end; i++) {
      const fromStart = sM[i] - sM[start];
      const fromEnd = sM[end] - sM[i];
      const ramp = Math.min(1, fromStart / transition, fromEnd / transition);
      out[i] = peak * Math.max(0, ramp);
    }
    start = end + 1;
  }
  return out;
}

/** Superelevation angle from tan θ = v²κ/g, clamped to the design maximum. */
export function computeBankAngleRad(
  curvaturePerM: number,
  speedKmh: number,
  maxBankDeg = 8
): number {
  const v = Math.max(1, speedKmh) / 3.6;
  const g = 9.81;
  const raw = Math.atan((v * v * curvaturePerM) / g);
  const max = (maxBankDeg * Math.PI) / 180;
  return clamp(raw, -max, max);
}

/** Quintic Hermite window with zero first and second derivatives at both ends. */
export function quinticFalloff(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

export function buildRoadFrames(
  points: readonly RoadCenterlinePoint[],
  options: BishopRoadOptions = {}
): RoadFrame[] {
  const basePoints: Vec3[] = points.map((p) => v3(p.x, p.y, p.z));
  const arc = points.every((p) => typeof p.s === 'number')
    ? points.map((p) => p.s as number)
    : computeArcLengths(basePoints);
  const frames = computeRotationMinimizingFrames(basePoints);
  const rawCurvature = computeSignedCurvature(basePoints, arc);
  const curvature = applyClothoidTransitions(rawCurvature, arc, options.bankTransitionM ?? 45);
  const speed = options.designSpeedKmh ?? 70;
  const maxBank = options.bankMaxDeg ?? 8;
  return frames.map((frame, i) => ({
    position: basePoints[i],
    tangent: frame.tangent,
    normal: frame.normal,
    binormal: frame.binormal,
    sM: arc[i],
    curvaturePerM: curvature[i],
    bankRad: computeBankAngleRad(curvature[i], speed, maxBank),
  }));
}

function pushRing(
  positions: number[],
  normals: number[],
  uvs: number[],
  frame: RoadFrame,
  lateral: Vec3,
  yOffsetM: number,
  u: number,
  v: number,
  normal: Vec3
): void {
  positions.push(
    frame.position.x + lateral.x,
    frame.position.y + yOffsetM + lateral.y,
    frame.position.z + lateral.z
  );
  normals.push(normal.x, normal.y, normal.z);
  uvs.push(u, v);
}

/**
 * Builds the carriageway ribbon plus rock-cut tunnel walls. Banking rotates the
 * cross-section around the tangent so the outside edge of a curve rises.
 */
export function buildBishopRoadMesh(
  points: readonly RoadCenterlinePoint[],
  options: BishopRoadOptions = {}
): RoadMeshData {
  const frames = buildRoadFrames(points, options);
  const width = Math.max(2, options.roadWidthM ?? 9);
  const half = width / 2;
  const surfaceOffset = options.surfaceOffsetM ?? 0;
  const uvScale = Math.max(1, options.uvScaleM ?? 20);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const cosB = Math.cos(frame.bankRad);
    const sinB = Math.sin(frame.bankRad);
    // Right edge drops as the bank angle grows: right = B·cosθ − N·sinθ.
    const lateral = v3(
      frame.binormal.x * cosB - frame.normal.x * sinB,
      frame.binormal.y * cosB - frame.normal.y * sinB,
      frame.binormal.z * cosB - frame.normal.z * sinB
    );
    const left = scaleV3(lateral, -half);
    const right = scaleV3(lateral, half);
    const surfaceNormal = frame.normal;
    const v = frame.sM / uvScale;
    pushRing(positions, normals, uvs, frame, left, surfaceOffset, 0, v, surfaceNormal);
    pushRing(positions, normals, uvs, frame, right, surfaceOffset, 1, v, surfaceNormal);
    if (i > 0) {
      const a = (i - 1) * 2;
      const b = a + 1;
      const c = i * 2;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  // --- Rock-cut tunnel walls.
  const tunnelPositions: number[] = [];
  const tunnelNormals: number[] = [];
  const tunnelUvs: number[] = [];
  const tunnelIndices: number[] = [];
  const archSegments = Math.max(6, options.archSegments ?? 14);
  const ranges = options.tunnelRanges ?? [];
  for (const range of ranges) {
    const ringIndices: number[] = [];
    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i];
      if (frame.sM < range.startS || frame.sM > range.endS) continue;
      const crown = range.crownHeightM;
      const springline = range.springlineM ?? crown * 0.45;
      const centre = v3(
        frame.position.x,
        frame.position.y + springline * 0.5,
        frame.position.z
      );
      const base = tunnelPositions.length / 3;
      for (let k = 0; k <= archSegments; k++) {
        const theta = Math.PI * (1 - k / archSegments); // π → 0, left to right
        const lateral = Math.cos(theta) * range.halfWidthM;
        const vertical = springline + Math.sin(theta) * (crown - springline);
        const p = v3(
          frame.position.x + frame.binormal.x * lateral + frame.normal.x * vertical,
          frame.position.y + frame.binormal.y * lateral + frame.normal.y * vertical,
          frame.position.z + frame.binormal.z * lateral + frame.normal.z * vertical
        );
        const inward = normalizeV3(subV3(centre, p));
        tunnelPositions.push(p.x, p.y, p.z);
        tunnelNormals.push(inward.x, inward.y, inward.z);
        tunnelUvs.push(k / archSegments, frame.sM / uvScale);
      }
      ringIndices.push(base);
    }
    const ringSize = archSegments + 1;
    for (let r = 1; r < ringIndices.length; r++) {
      const prev = ringIndices[r - 1];
      const curr = ringIndices[r];
      for (let k = 0; k < archSegments; k++) {
        const a = prev + k;
        const b = a + 1;
        const c = curr + k;
        const d = c + 1;
        tunnelIndices.push(a, c, b, b, c, d);
      }
    }
  }

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices),
    tunnelPositions: Float32Array.from(tunnelPositions),
    tunnelNormals: Float32Array.from(tunnelNormals),
    tunnelUvs: Float32Array.from(tunnelUvs),
    tunnelIndices: Uint32Array.from(tunnelIndices),
    frames,
    bankingRad: Float32Array.from(frames.map((f) => f.bankRad)),
    lengthM: frames.length > 0 ? frames[frames.length - 1].sM : 0,
  };
}

export interface RoadCorridor {
  centreline: RoadFrame[];
  roadHalfWidthM: number;
  shoulderM: number;
  tunnels: TunnelRange[];
}

export function createRoadCorridor(
  points: readonly RoadCenterlinePoint[],
  options: BishopRoadOptions = {}
): RoadCorridor {
  const frames = buildRoadFrames(points, options);
  return {
    centreline: frames,
    roadHalfWidthM: Math.max(1, (options.roadWidthM ?? 9) / 2),
    shoulderM: Math.max(0, options.shoulderM ?? 1.5),
    tunnels: options.tunnelRanges ?? [],
  };
}

export interface CorridorSample {
  clearanceM: number;
  distanceToCentrelineM: number;
  lateralM: number;
  sM: number;
  segmentIndex: number;
  inTunnel: boolean;
  effectiveHalfWidthM: number;
}

/**
 * Analytic corridor clearance at a world (x, z): effective half-width minus the
 * planar distance to the nearest centreline point. Positive inside the
 * carriageway/shoulder, zero at the edge, negative in the cliff face.
 */
export function sampleRoadCorridor(corridor: RoadCorridor, x: number, z: number): CorridorSample {
  const frames = corridor.centreline;
  if (frames.length === 0) {
    return {
      clearanceM: Number.NEGATIVE_INFINITY,
      distanceToCentrelineM: Number.POSITIVE_INFINITY,
      lateralM: 0,
      sM: 0,
      segmentIndex: -1,
      inTunnel: false,
      effectiveHalfWidthM: 0,
    };
  }
  if (frames.length === 1) {
    const f = frames[0];
    const d = Math.hypot(x - f.position.x, z - f.position.z);
    const tunnel = corridor.tunnels.find((t) => f.sM >= t.startS && f.sM <= t.endS);
    const half = tunnel ? tunnel.halfWidthM : corridor.roadHalfWidthM + corridor.shoulderM;
    return {
      clearanceM: half - d,
      distanceToCentrelineM: d,
      lateralM: 0,
      sM: f.sM,
      segmentIndex: 0,
      inTunnel: Boolean(tunnel),
      effectiveHalfWidthM: half,
    };
  }

  let bestDistance = Number.POSITIVE_INFINITY;
  let bestS = 0;
  let bestSegment = 0;
  let bestT = 0;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].position;
    const b = frames[i].position;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lengthSq = abx * abx + abz * abz;
    const t = lengthSq > 1e-12 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / lengthSq, 0, 1) : 0;
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestDistance) {
      bestDistance = d;
      bestT = t;
      bestSegment = i - 1;
      bestS = frames[i - 1].sM + t * (frames[i].sM - frames[i - 1].sM);
    }
  }

  const tunnel = corridor.tunnels.find((t) => bestS >= t.startS && bestS <= t.endS);
  const effectiveHalfWidth = tunnel
    ? Math.min(tunnel.halfWidthM, corridor.roadHalfWidthM + corridor.shoulderM)
    : corridor.roadHalfWidthM + corridor.shoulderM;
  const roadPoint = {
    x: frames[bestSegment].position.x + (frames[bestSegment + 1].position.x - frames[bestSegment].position.x) * bestT,
    z: frames[bestSegment].position.z + (frames[bestSegment + 1].position.z - frames[bestSegment].position.z) * bestT,
  };
  const lateral = Math.hypot(x - roadPoint.x, z - roadPoint.z);
  return {
    clearanceM: effectiveHalfWidth - bestDistance,
    distanceToCentrelineM: bestDistance,
    lateralM: lateral,
    sM: bestS,
    segmentIndex: bestSegment,
    inTunnel: Boolean(tunnel),
    effectiveHalfWidthM: effectiveHalfWidth,
  };
}

/** Convenience wrapper around {@link sampleRoadCorridor}. */
export function getRoadCorridorClearance(corridor: RoadCorridor, x: number, z: number): number {
  return sampleRoadCorridor(corridor, x, z).clearanceM;
}

/** Curried clearance field for terrain carving and collision queries. */
export function createCorridorClearanceField(
  corridor: RoadCorridor
): (x: number, z: number) => number {
  return (x, z) => getRoadCorridorClearance(corridor, x, z);
}
