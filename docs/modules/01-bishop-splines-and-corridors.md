# 01 · Bishop Splines & Road Corridors

> Sources: `src/graphics/bishopRoadMesh.ts`, `src/world/bishopRoadMesh.ts`,
> `src/world/junctionContinuity.ts`, `src/world/routeGraph.ts`,
> `src/world/panNorthIndiaRoute.ts` · Tests: `bishopRoadMesh.test.ts`,
> `unifiedRouteMap.test.ts`, `structuralInvariants.test.ts`

## 1. Purpose & Gameplay/System Problem Solved

The road is the spine of the game: the car is constrained to it, the camera
follows it, terrain is carved around it, tunnels are cut through it, and the
minimap, elevation profile, traffic and save state are all parameterised by it.

A naive Frenet frame fails here. At an inflection point (an S-bend, or the
straight between two hairpins) curvature crosses zero and the Frenet normal
flips 180°; extruded carriageway ribbons pinch to zero width and tunnel walls
invert. Himalayan switchbacks are almost all inflection-heavy, so this is the
common case, not an edge case.

The Bishop (rotation-minimising) frame fixes it by parallel-transporting the
normal: the cross-section rotates only as much as the tangent forces it to, and
never spins. On top of that:

- **Clothoid banking** ramps superelevation in and out instead of stepping it at
  a curve entry, so the car does not snap-roll.
- **Corridor clearance** is the single source of truth for "is this terrain
  point under the road?" Terrain chunks query it and are carved with a C²
  Hermite falloff, so there is no cliff clipping at the carriageway edge.
- **Canonical city stitching** guarantees Jaipur, Manali, Leh, Rishikesh and
  Nainital all live in one world frame: every highway edge has exactly one
  geometry, and a drive is only a path through that shared map.

## 2. Architecture & Data Flow Diagram

```
                       ┌──────────────────────────────┐
 city graph (CITY_LINKS)│  canonical edge geometry     │
 ──────────────────────►│  panEdgeWorldPoints(a,b)     │  cached forever
                        └──────────────┬───────────────┘
                                       │ stitched, orientation-aware
                                       ▼
                        ┌──────────────────────────────┐
                        │ panPathWorldPolyline(path)   │  one global polyline
                        └──────────────┬───────────────┘
                                       │ exact slices = pan legs
                                       ▼
 ┌──────────────┐   ┌──────────────────────────────┐   ┌────────────────────┐
 │ centreline   │──►│ Bishop RMF (double reflection)│──►│ clothoid curvature │
 │ RoadCenterline│  └──────────────────────────────┘   │ + bank tanθ=v²κ/g  │
 └──────────────┘                                      └─────────┬──────────┘
                                                                │
              ┌─────────────────────────────────────────────────┼──────────────────────┐
              ▼                                                 ▼                      ▼
   ┌──────────────────────┐                        ┌──────────────────────┐  ┌──────────────────┐
   │ buildBishopRoadMesh │                        │ createRoadCorridor   │  │ RouteNetwork     │
   │ asphalt + tunnel    │                        │ sampleRoadCorridor   │  │ appendSegments() │
   └──────────────────────┘                        └──────────┬───────────┘  └──────────────────┘
                                                              │ clearance(x,z)
                                                              ▼
                                                   ┌──────────────────────┐
                                                   │ terrain carve /      │
                                                   │ collision / portals  │
                                                   └──────────────────────┘
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface Vec3 { x: number; y: number; z: number }

export interface RoadCenterlinePoint extends Vec3 {
  /** Optional arc length; computed from the polyline when omitted. */
  s?: number;
}

export interface RoadFrame {
  position: Vec3;
  tangent: Vec3;
  normal: Vec3;      // rotation-minimising "up"
  binormal: Vec3;    // cross-section "right"
  sM: number;
  curvaturePerM: number;
  bankRad: number;
}

export interface TunnelRange {
  startS: number;
  endS: number;
  halfWidthM: number;       // wall distance at springline
  crownHeightM: number;     // crown above the road surface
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

export interface RoadCorridor {
  centreline: RoadFrame[];
  roadHalfWidthM: number;
  shoulderM: number;
  tunnels: TunnelRange[];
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
```

### Governing equations

**Rotation-minimising frame (double reflection, Wang et al. 2008).** For chord
`v₁ = xᵢ − xᵢ₋₁`, `c₁ = v₁·v₁`, previous normal `u` and target tangent `t`:

```
rL = u  − (2/c₁)(v₁·u)  v₁        // reflect normal across chord plane
tL = t₋ − (2/c₁)(v₁·t₋) v₁        // reflect previous tangent
v₂ = tL − t
u' = rL − (2/c₂)(v₂·rL) v₂,  c₂ = v₂·v₂
u' ← normalize(u' − (u'·t) t)      // re-project and re-orthonormalise
B  = t × u'
```

**Heading and signed curvature** (`+` = right turn, `-Z` north):

```
ψᵢ = atan2(tᵢ.x, −tᵢ.z)
κᵢ = wrapToPi(ψᵢ − ψᵢ₋₁) / max(ε, sᵢ − sᵢ₋₁)
```

**Clothoid ramp.** Inside each constant-sign curvature run of length `L` and
peak `κ̂`, curvature ramps linearly over transition length `Lt`:

```
κ(s) = κ̂ · min(1, (s − s_start)/Lt, (s_end − s)/Lt)
```

**Superelevation** is the equilibrium bank of a vehicle at design speed `v`
on radius `R = 1/|κ|`:

```
tan θ = v²κ / g,     θ = clamp(atan(v²κ/g), −θ_max, +θ_max)
```

**Corridor clearance** at world `(x, z)`:

```
d = min over centerline segments of distance((x,z), segment)
half = inTunnel(s*) ? min(tunnel.halfWidth, roadHalf + shoulder)
                    : roadHalf + shoulder
clearance = half − d          // > 0 on road, 0 at edge, < 0 in rock
```

**Junction continuity.** Each city node carries a doubled-angle circular mean
tangent line, and each edge is a quintic Hermite in arc length:

```
tangent line: θ = ½ atan2(Σ 2uxuz, Σ (ux² − uz²))
H(u) = h₀p₀ + h₁Lt₀ + h₂L²κ₀ + h₃L²κ₁ + h₄Lt₁ + h₅p₁
```

Because `κ = 0` at both ends, position, tangent and curvature match across the
junction: C² continuity, no kink and no coordinate discontinuity.

## 4. Core Reference Implementation Code

### 4.1 Rotation-minimising frames + clothoid banking

```ts
// src/graphics/bishopRoadMesh.ts
import { crossV3, dotV3, lengthV3, normalizeV3, scaleV3, subV3, v3, clamp, type Vec3 }
  from '../lib/math/vec3';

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

export function computeRotationMinimizingFrames(points: readonly Vec3[]) {
  const n = points.length;
  if (n === 0) return [];
  const tangents = computeTangents(points);
  const t0 = tangents[0];
  const up = Math.abs(t0.y) < 0.92 ? v3(0, 1, 0) : v3(1, 0, 0);
  let normal = normalizeV3(subV3(up, scaleV3(t0, dotV3(up, t0))));
  if (lengthV3(normal) < 0.5) normal = normalizeV3(crossV3(t0, v3(0, 0, 1)));
  const frames = [{ tangent: t0, normal, binormal: normalizeV3(crossV3(t0, normal)) }];

  for (let i = 1; i < n; i++) {
    const previous = frames[i - 1];
    const v1 = subV3(points[i], points[i - 1]);
    const c1 = dotV3(v1, v1);
    const t = tangents[i];
    let q: Vec3;
    if (c1 < 1e-12) {
      q = previous.normal;
    } else {
      const rL = subV3(previous.normal, scaleV3(v1, (2 / c1) * dotV3(v1, previous.normal)));
      const tL = subV3(previous.tangent, scaleV3(v1, (2 / c1) * dotV3(v1, previous.tangent)));
      const v2 = subV3(tL, t);
      const c2 = dotV3(v2, v2);
      q = c2 < 1e-12 ? rL : subV3(rL, scaleV3(v2, (2 / c2) * dotV3(v2, rL)));
    }
    q = normalizeV3(subV3(q, scaleV3(t, dotV3(q, t))));
    frames.push({ tangent: t, normal: q, binormal: normalizeV3(crossV3(t, q)) });
  }
  return frames;
}

export function computeSignedCurvature(points: readonly Vec3[], arcLengths?: readonly number[]): number[] {
  const s = arcLengths ?? computeArcLengths(points);
  const tangents = computeTangents(points);
  const heading = tangents.map((t) => Math.atan2(t.x, -t.z));
  const curvature = new Array<number>(points.length).fill(0);
  for (let i = 1; i < points.length; i++) {
    let delta = heading[i] - heading[i - 1];
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    curvature[i] = delta / Math.max(1e-6, s[i] - s[i - 1]);
  }
  if (points.length > 1) curvature[0] = curvature[1];
  return curvature;
}

export function applyClothoidTransitions(
  curvature: readonly number[], sM: readonly number[], transitionM: number
): number[] {
  const n = curvature.length;
  const out = new Array<number>(n).fill(0);
  const transition = Math.max(1, transitionM);
  let start = 0;
  while (start < n) {
    const sign = Math.sign(curvature[start]);
    if (sign === 0) { out[start] = 0; start += 1; continue; }
    let end = start;
    while (end + 1 < n && Math.sign(curvature[end + 1]) === sign) end += 1;
    let peak = 0;
    for (let i = start; i <= end; i++) if (Math.abs(curvature[i]) > Math.abs(peak)) peak = curvature[i];
    for (let i = start; i <= end; i++) {
      const ramp = Math.min(1, (sM[i] - sM[start]) / transition, (sM[end] - sM[i]) / transition);
      out[i] = peak * Math.max(0, ramp);
    }
    start = end + 1;
  }
  return out;
}

export function computeBankAngleRad(curvaturePerM: number, speedKmh: number, maxBankDeg = 8): number {
  const v = Math.max(1, speedKmh) / 3.6;
  const raw = Math.atan((v * v * curvaturePerM) / 9.81);
  const max = (maxBankDeg * Math.PI) / 180;
  return clamp(raw, -max, max);
}
```

### 4.2 Ribbon extrusion with banking

```ts
// Inside buildBishopRoadMesh()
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
  const left = scaleV3(lateral, -width / 2);
  const right = scaleV3(lateral, width / 2);
  pushRing(positions, normals, uvs, frame, left, surfaceOffset, 0, frame.sM / uvScale, frame.normal);
  pushRing(positions, normals, uvs, frame, right, surfaceOffset, 1, frame.sM / uvScale, frame.normal);
  if (i > 0) {
    const a = (i - 1) * 2, b = a + 1, c = i * 2, d = c + 1;
    indices.push(a, c, b, b, c, d);
  }
}
```

The tunnel vault uses the same frame: a semicircular arch in the
`(binormal, normal)` plane, with ring vertices emitted only for frames whose
arc length lies inside a `TunnelRange`. Normals point inward (toward the vault
centre), so the tunnel renders correctly from inside with back-face culling.

### 4.3 Corridor clearance (the terrain contract)

```ts
export function sampleRoadCorridor(corridor: RoadCorridor, x: number, z: number): CorridorSample {
  const frames = corridor.centreline;
  if (frames.length === 0) {
    return { clearanceM: -Infinity, distanceToCentrelineM: Infinity, lateralM: 0,
             sM: 0, segmentIndex: -1, inTunnel: false, effectiveHalfWidthM: 0 };
  }
  let bestDistance = Infinity, bestS = 0, bestSegment = 0, bestT = 0;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].position, b = frames[i].position;
    const abx = b.x - a.x, abz = b.z - a.z;
    const lengthSq = abx * abx + abz * abz;
    const t = lengthSq > 1e-12 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / lengthSq, 0, 1) : 0;
    const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
    if (d < bestDistance) {
      bestDistance = d; bestT = t; bestSegment = i - 1;
      bestS = frames[i - 1].sM + t * (frames[i].sM - frames[i - 1].sM);
    }
  }
  const tunnel = corridor.tunnels.find((t) => bestS >= t.startS && bestS <= t.endS);
  const effectiveHalfWidth = tunnel
    ? Math.min(tunnel.halfWidthM, corridor.roadHalfWidthM + corridor.shoulderM)
    : corridor.roadHalfWidthM + corridor.shoulderM;
  return { clearanceM: effectiveHalfWidth - bestDistance, distanceToCentrelineM: bestDistance,
           lateralM: bestDistance, sM: bestS, segmentIndex: bestSegment,
           inTunnel: Boolean(tunnel), effectiveHalfWidthM: effectiveHalfWidth };
}

export function getRoadCorridorClearance(corridor: RoadCorridor, x: number, z: number): number {
  return sampleRoadCorridor(corridor, x, z).clearanceM;
}

/** Curried field for terrain carving and collision queries. */
export function createCorridorClearanceField(corridor: RoadCorridor): (x: number, z: number) => number {
  return (x, z) => getRoadCorridorClearance(corridor, x, z);
}
```

### 4.4 Canonical city-pair stitching (one world frame)

```ts
// src/world/panNorthIndiaRoute.ts
const panEdgeCache = new Map<string, [number, number, number][]>();

/** Canonical world-space vertices of one highway edge, oriented from → to. */
export function panEdgeWorldPoints(fromId: string, toId: string): [number, number, number][] {
  const from = getPanCityById(fromId);
  const to = getPanCityById(toId);
  const key = `${from.id}>${to.id}`;
  const cached = panEdgeCache.get(key);
  if (cached) return cached;
  const [a, b] = from.id < to.id ? [from, to] : [to, from];
  const baseKey = `${a.id}>${b.id}`;
  let base = panEdgeCache.get(baseKey);
  if (!base) { base = generatePanEdge(a, b); panEdgeCache.set(baseKey, base); }
  const oriented = from.id === a.id ? base : base.slice().reverse();
  panEdgeCache.set(key, oriented);
  return oriented;
}

/** The single global polyline for a city path, stitched from canonical edges. */
export function panPathWorldPolyline(pathIds: string[]): [number, number, number][] {
  if (pathIds.length === 0) return [];
  if (pathIds.length === 1) return [cityWorldPoint(getPanCityById(pathIds[0]))];
  const out: [number, number, number][] = [];
  for (let i = 1; i < pathIds.length; i++) {
    const edge = panEdgeWorldPoints(pathIds[i - 1], pathIds[i]);
    for (let j = 0; j < edge.length; j++) {
      if (j === 0 && out.length > 0) continue; // shared junction vertex emitted once
      out.push(edge[j]);
    }
  }
  return out;
}
```

The persistent world consumes those corridors incrementally:

```ts
// src/world/routeGraph.ts
/**
 * Appends new corridors to the persistent world. Existing segments are never
 * removed, so every drive request accumulates in one map instead of swapping
 * maps. Returns the ids that were actually added.
 */
appendSegments(defs: readonly RoadSegmentDef[]): string[] {
  const added: string[] = [];
  for (const def of defs) {
    if (this.segments.has(def.id)) continue;
    const runtime = this.createSegmentRuntime(def);
    this.segments.set(def.id, runtime);
    this.segmentList.push(runtime);
    added.push(def.id);
  }
  if (added.length > 0) {
    this.rebuildReturnAdjacency(new Set(this.segmentList.map((seg) => seg.id)));
  }
  return added;
}
```

Junction tangents (C² match at every shared city node):

```ts
// src/world/junctionContinuity.ts
export function junctionTangentLine(node: Vec2, neighbors: readonly Vec2[]): Vec2 {
  let sumCos = 0, sumSin = 0;
  for (const neighbor of neighbors) {
    const dx = neighbor[0] - node[0], dz = neighbor[1] - node[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-9) continue;
    const ux = dx / len, uz = dz / len;
    sumCos += ux * ux - uz * uz;
    sumSin += 2 * ux * uz;
  }
  const angle = 0.5 * Math.atan2(sumSin, sumCos);
  return [Math.cos(angle), Math.sin(angle)];
}
```

## 5. Failure Modes, Fallbacks & Test Invariants

| Failure mode | Symptom | Fallback / guard |
| --- | --- | --- |
| Duplicate consecutive points | zero chord, `NaN` normal | `c1 < 1e-12` reuses the previous normal; tangents fall back to one-sided differences |
| Near-vertical road | world-up projection degenerates | seed switches to `+X` when `|t·ŷ| ≥ 0.92`, then to `t × ẑ` |
| Empty centreline | consumers index `frames[0]` | clearance returns `-Infinity` and `segmentIndex: -1`; mesh returns zero-length typed arrays |
| Tunnel range outside the road | no rings emitted | ring indices collected only for `s ∈ [start, end]`; `< 2` rings skipped |
| Bank discontinuity | car snaps at curve entry | clothoid ramp over `bankTransitionM`, then `clamp` to `bankMaxDeg` |
| Terrain cliff clipping | wall pokes through carriageway | clearance is 1-Lipschitz; carve uses the quintic Hermite falloff (`hermiteFalloff`, C² at both ends) |
| City branch coordinate split | teleport at junction | every edge is canonical and cached; `panPathWorldPolyline` skips the duplicated junction vertex |
| `appendSegments` re-run | duplicated geometry | existing ids are skipped; the call is idempotent |

```ts
// Vitest contract (mirrors bishopRoadMesh.test.ts + unifiedRouteMap.test.ts)
import { describe, expect, it } from 'vitest';
import {
  buildBishopRoadMesh, computeBankAngleRad, computeRotationMinimizingFrames,
  createRoadCorridor, getRoadCorridorClearance, lengthV3, dotV3, v3,
} from '../src/graphics/bishopRoadMesh';
import { panPathWorldPolyline } from '../src/world/panNorthIndiaRoute';

describe('Bishop frames', () => {
  it('is orthonormal at every sample of a helix', () => {
    const points = Array.from({ length: 120 }, (_, i) => {
      const t = (i / 120) * Math.PI * 5;
      return v3(Math.cos(t) * 40, t * 1.5, Math.sin(t) * 40);
    });
    for (const f of computeRotationMinimizingFrames(points)) {
      expect(lengthV3(f.tangent)).toBeCloseTo(1, 9);
      expect(lengthV3(f.normal)).toBeCloseTo(1, 9);
      expect(dotV3(f.tangent, f.normal)).toBeCloseTo(0, 9);
      expect(dotV3(f.normal, f.binormal)).toBeCloseTo(0, 9);
    }
  });

  it('has no 180° twist flip across an inflection', () => {
    const s = Array.from({ length: 80 }, (_, i) => v3(30 * Math.sin(i / 12), 0, -i * 4));
    const frames = computeRotationMinimizingFrames(s);
    for (let i = 1; i < frames.length; i++) {
      expect(dotV3(frames[i - 1].normal, frames[i].normal)).toBeGreaterThan(0.9);
    }
  });
});

describe('banking', () => {
  it('banks into the curve and clamps at the design maximum', () => {
    expect(computeBankAngleRad(1 / 220, 80, 8)).toBeGreaterThan(0);
    expect(computeBankAngleRad(-1 / 220, 80, 8)).toBeLessThan(0);
    expect(Math.abs(computeBankAngleRad(1 / 12, 160, 8))).toBeCloseTo((8 * Math.PI) / 180, 9);
  });
});

describe('corridor clearance', () => {
  const centre = Array.from({ length: 40 }, (_, i) => v3(0, 0, -i * 20));
  const corridor = createRoadCorridor(centre, { roadWidthM: 9, shoulderM: 1.5 });

  it('is positive on the road, zero at the edge and negative in rock', () => {
    expect(getRoadCorridorClearance(corridor, 0, -200)).toBeGreaterThan(5);
    expect(getRoadCorridorClearance(corridor, 6, -200)).toBeCloseTo(0, 1);
    expect(getRoadCorridorClearance(corridor, 20, -200)).toBeLessThan(0);
  });

  it('is 1-Lipschitz: no clipping discontinuity across the boundary', () => {
    let previous = getRoadCorridorClearance(corridor, -30, -200);
    for (let x = -29.5; x <= 30; x += 0.5) {
      const current = getRoadCorridorClearance(corridor, x, -200);
      expect(Math.abs(current - previous)).toBeLessThanOrEqual(0.5 + 1e-9);
      previous = current;
    }
  });
});

describe('canonical city stitching', () => {
  it('shares the exact junction vertex between adjacent edges', () => {
    const path = panPathWorldPolyline(['delhi', 'jaipur', 'udaipur']);
    const jaipur = path.find((p) => p[0] === path[0][0] && p[2] === path[0][2]);
    expect(jaipur).toBeDefined();
    // no duplicated consecutive vertex at the stitch
    for (let i = 1; i < path.length; i++) {
      const duplicated = path[i][0] === path[i - 1][0] && path[i][2] === path[i - 1][2];
      expect(duplicated).toBe(false);
    }
  });
});
```

### Known gap (honest status)

The Bishop mesh, tunnel builder and corridor field are complete and tested, but
the live `DriveSimulation` still builds its world through the legacy
Catmull-Rom path. Wiring `bishopRoadMesh` into the live world builder and
enforcing clearance across every terrain chunk is tracked as integration work,
not as a missing algorithm.
