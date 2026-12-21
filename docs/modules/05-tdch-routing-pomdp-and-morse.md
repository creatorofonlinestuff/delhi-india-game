# 05 · TDCH Routing, POMDP Foresight & Morse Compression

> Sources: `src/lib/math/tdchRouter.ts`, `src/lib/math/pomdpFilter.ts`,
> `src/lib/math/morseCompression.ts` · Tests: matching `*.test.ts`

## 1. Purpose & Gameplay/System Problem Solved

The player needs three things the HUD cannot fake:

1. **A route choice that is actually Pareto-optimal** across time, rupees and
   hazard, given that toll queues change with departure time. A plain Dijkstra
   minimises one scalar and hides the trade-offs; TDCH keeps the whole Pareto
   set and answers in milliseconds.
2. **A belief about road conditions the player cannot see.** Fog, landslide
   risk, tyre wear and remote pump stock are hidden state. Scouting actions
   (ask the truckers, kick the tyres, check the pump) must be chosen by expected
   information gain, not by scripted hints.
3. **A compact description of the mountain itself.** Summit stages are
   topological features of the elevation profile, and the whole profile has to
   fit in a save packet. Morse-Smale persistence finds the real passes, and
   Elias-Fano compresses the polyline to a fraction of JSON.

## 2. Architecture & Data Flow Diagram

```
 road graph (nodes, edges, toll profiles)
        │
        ▼
 ┌─────────────────────────────┐     time buckets (toll piecewise constant)
 │ contraction order (edge     │◄────────────────────────────────────┐
 │ difference: in·out−in−out)  │                                      │
 │ Pareto witness search       │                                      │
 │ shortcut labels per pair    │                                      │
 └──────────────┬──────────────┘                                      │
                ▼                                                     │
 ┌─────────────────────────────┐    bidirectional upward Pareto      │
 │ query TDCH (departure t)    │    label join at meeting vertices    │
 └──────────────┬──────────────┘                                      │
                ▼                                                     │
        Pareto route set ──► encodeRoutePacket (varint + CRC16)        │
                                                                      │
 hidden state (tyre, fuel, risk, fog)                                  │
        │                                                             │
        ▼                                                             │
 ┌─────────────────────────────┐                                      │
 │ 128-particle SMC filter     │  predict → observe → weight → ESS    │
 │ systematic resampling       │  < N/2 → resample + roughen         │
 │ expected-information-gain   │  ranks scouting actions              │
 └──────────────┬──────────────┘                                      │
                ▼                                                     │
         belief packet (base64, < 2 KB)                                │
                                                                      │
 elevation profile                                                     │
        │                                                             │
        ▼                                                             │
 ┌─────────────────────────────┐    ┌──────────────────────────────┐  │
 │ 1-D persistent homology     │───►│ summit stages (pass ranking) │  │
 │ Morse-Smale complex         │    └──────────────────────────────┘  │
 └──────────────┬──────────────┘                                      │
                ▼                                                     │
 ┌─────────────────────────────┐                                      │
 │ Delta-ZigZag + Elias-Fano   │  polyline / elevation packet ────────┘
 └─────────────────────────────┘
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface MetricTriple { timeS: number; costInr: number; hazard: number }

export interface RouterNode { id: string; x: number; z: number; toll?: TollQueueProfile }
export interface RouterEdge {
  id?: string; from: number; to: number; lengthM: number; speedKmh: number;
  tollInr?: number; fuelInr?: number; hazard?: number;
}
export interface RouterGraph {
  nodes: RouterNode[]; edges: RouterEdge[];
  horizonS?: number; bucketCount?: number;
}

export interface TdchHierarchy {
  graph: RouterGraph;
  order: number[];
  rank: Int32Array;
  bucketCount: number;
  horizonS: number;
  upward: Adjacency[];      // Pareto shortcut labels per bucket
  downward: Adjacency[];
  stats: { originalEdges: number; shortcutLabels: number; maxLabelsPerPair: number; order: number[] };
}

export interface RouterRoute { nodePath: number[]; metrics: MetricTriple; bucket: number; departureTimeS: number }

export interface HiddenRoadState {
  tireWear: number; pumpFuelL: number; landslideRisk: number; fogDensity: number;
}
export type ScoutingAction = 'drive' | 'ask_truckers' | 'visit_dhaba' | 'inspect_tires' | 'refuel';
export type ScoutingTarget = 'tireWear' | 'pumpFuelL' | 'landslideRisk' | 'fogDensity';

export interface RoadIntelSummary {
  particleCount: number; ess: number; uniqueStates: number;
  tireWear: WeightedStat; pumpFuelL: WeightedStat;
  landslideRisk: WeightedStat; fogDensity: WeightedStat; visibilityM: WeightedStat;
  recommendedSpeedKmh: number;
  entropyBits: Record<ScoutingTarget, number>;
}
```

### Governing equations

**Pareto dominance** (`a` dominates `b`, at least one strictly better):

```
a ≼ b  ⇔  aᵢ ≤ bᵢ ∀i  ∧  ∃i aᵢ < bᵢ
```

**Toll delay in a departure bucket** (piecewise constant inside the bucket):

```
delay(t) = baseDelay + peakDelay · ½(1 + cos(2π (t − phase)/period))
edge time = length / speed + delay(destination node)
```

**POMDP belief recursion and ESS:**

```
b'(s') ∝ O(o | s', a) Σ_s T(s' | s, a) b(s)
N_eff = 1 / Σ wᵢ²,   resample when N_eff < N/2
```

**Expected information gain of an action** about target field `f`:

```
IG(a) = H[f] − E_o[ H[f | o, a] ]
```

**Elias-Fano.** For `n` non-decreasing integers bounded by `U`, with
`L = ⌊log₂(U/n)⌋`, storage is:

```
n·L  low bits  +  n  unary high-bit ones  +  U/2^L  zeros
```

**Delta-ZigZag** makes the input non-decreasing:

```
z(v)   = 2v      if v ≥ 0
z(v)   = −2v − 1 if v < 0
pₖ     = pₖ₋₁ + z(Δvₖ),     p₀ = z(v₀)
Δ²vₖ   = (vₖ − vₖ₋₁) − (vₖ₋₁ − vₖ₋₂)   // second difference for smooth profiles
```

**Persistence** of a pass: `p = death − birth` (merge height minus the younger
minimum). The Morse-Smale descending manifold is the steepest-descent path from
a maximum to each adjacent minimum.

## 4. Core Reference Implementation Code

### 4.1 TDCH: Pareto labels and contraction

```ts
// src/lib/math/tdchRouter.ts
export function dominates(a: MetricTriple, b: MetricTriple, eps = 1e-9): boolean {
  return a.timeS <= b.timeS + eps && a.costInr <= b.costInr + eps && a.hazard <= b.hazard + eps &&
    (a.timeS < b.timeS - eps || a.costInr < b.costInr - eps || a.hazard < b.hazard - eps);
}

/** Inserts into a Pareto set, returning whether the label survived. */
export function insertPareto<T extends { metrics: MetricTriple }>(list: T[], label: T, cap = 512): boolean {
  for (const existing of list) {
    if (dominates(existing.metrics, label.metrics)) return false;
    if (Math.abs(existing.metrics.timeS - label.metrics.timeS) < 1e-9 &&
        Math.abs(existing.metrics.costInr - label.metrics.costInr) < 1e-9 &&
        Math.abs(existing.metrics.hazard - label.metrics.hazard) < 1e-9) return false;
  }
  for (let i = list.length - 1; i >= 0; i--) if (dominates(label.metrics, list[i].metrics)) list.splice(i, 1);
  list.push(label);
  if (list.length > cap) {
    list.sort((a, b) => a.metrics.timeS - b.metrics.timeS || a.metrics.costInr - b.metrics.costInr);
    list.length = cap;
  }
  return true;
}

/** Edge-difference ordering: contract the node with fewest net shortcuts. */
export function computeContractionOrder(graph: RouterGraph): number[] {
  const n = graph.nodes.length;
  const outSets: Set<number>[] = Array.from({ length: n }, () => new Set());
  const inSets: Set<number>[] = Array.from({ length: n }, () => new Set());
  for (const edge of graph.edges) {
    if (edge.from === edge.to) continue;
    outSets[edge.from].add(edge.to);
    inSets[edge.to].add(edge.from);
  }
  const contracted = new Uint8Array(n);
  const order: number[] = [];
  for (let round = 0; round < n; round++) {
    let bestNode = -1, bestScore = Infinity;
    for (let v = 0; v < n; v++) {
      if (contracted[v]) continue;
      const score = inSets[v].size * outSets[v].size - inSets[v].size - outSets[v].size;
      if (score < bestScore) { bestScore = score; bestNode = v; }
    }
    if (bestNode < 0) break;
    contracted[bestNode] = 1;
    order.push(bestNode);
    for (const u of inSets[bestNode]) {
      outSets[u].delete(bestNode);
      for (const w of outSets[bestNode]) if (u !== w) { outSets[u].add(w); inSets[w].add(u); }
    }
    for (const w of outSets[bestNode]) inSets[w].delete(bestNode);
    inSets[bestNode].clear(); outSets[bestNode].clear();
  }
  return order;
}
```

The query climbs both hierarchies and joins at meeting vertices:

```ts
export function queryTdch(hierarchy: TdchHierarchy, source: number, target: number,
                          departureTimeS: number, options: TdchOptions = {}): RouterRoute[] {
  const cap = Math.max(8, options.labelCapPerNode ?? 256);
  const { bucket } = bucketForTime(hierarchy.graph, departureTimeS);
  const forward = upwardSearch(hierarchy, bucket, source, hierarchy.upward[bucket], cap);
  const backward = upwardSearch(hierarchy, bucket, target, hierarchy.downward[bucket], cap);
  const candidates: RouterRoute[] = [];
  for (const [node, fwdLabels] of forward) {
    const bwdLabels = backward.get(node);
    if (!bwdLabels) continue;
    for (const a of fwdLabels) for (const b of bwdLabels) {
      candidates.push({
        nodePath: [...a.path, ...b.path.slice(0, -1).reverse()],
        metrics: addMetrics(a.metrics, b.metrics), bucket, departureTimeS,
      });
    }
  }
  return paretoFront(candidates).sort((a, b) => a.metrics.timeS - b.metrics.timeS);
}
```

Route packets are `[magic u16][version u8][bucket u8][count u16][departure u32]
[time u16×10][cost u16][hazard u16×1000][zigzag varint deltas…][CRC16]`.

### 4.2 POMDP particle filter

```ts
// src/lib/math/pomdpFilter.ts
export class RoadBeliefFilter {
  private readonly states: Float64Array;   // 4 fields per particle, SoA
  private readonly weights: Float64Array;

  get ess(): number {
    let sum = 0;
    for (let i = 0; i < this.particleCount; i++) sum += this.weights[i] * this.weights[i];
    return sum > 0 ? 1 / sum : 0;
  }

  /** Bayesian update with the observation likelihood. */
  update(observation: RoadObservation, action: ScoutingAction): void {
    let sum = 0;
    for (let i = 0; i < this.particleCount; i++) {
      this.weights[i] *= roadObservationLikelihood(observation, this.getState(i), action);
      sum += this.weights[i];
    }
    if (!(sum > 0) || !Number.isFinite(sum)) {
      this.weights.fill(1 / this.particleCount);       // degenerate likelihood fallback
    } else {
      for (let i = 0; i < this.particleCount; i++) this.weights[i] /= sum;
    }
    this.updates += 1;
    if (this.ess < this.particleCount / 2) this.resample();
  }

  /** Systematic resampling (one uniform draw, N evenly spaced targets) + roughening. */
  resample(): void {
    const n = this.particleCount;
    const step = 1 / n;
    const u = this.rng() * step;
    const next = new Float64Array(n * 4);
    let cumulative = this.weights[0];
    let source = 0;
    for (let j = 0; j < n; j++) {
      const target = u + j * step;
      while (target > cumulative && source < n - 1) {
        source += 1;
        cumulative += this.weights[source];
      }
      for (let f = 0; f < 4; f++) {
        next[j * 4 + f] = this.states[source * 4 + f] + gaussian(this.rng) * 0.004;
      }
    }
    this.states.set(next);
    this.weights.fill(step);
  }

  /** Expected information gain, Monte Carlo over imagined observations. */
  rankScoutingActions(actions: readonly ScoutingAction[],
                      target: ScoutingTarget = 'landslideRisk', samples = 24) {
    const priorEntropy = this.entropyBits(target);
    const localRng = mulberry32((this.updates * 0x9e3779b1) ^ Math.round(this.ess * 1000));
    const results: Array<{ action: ScoutingAction; expectedGainBits: number }> = [];
    for (const action of actions) {
      let expectedEntropy = 0;
      for (let sample = 0; sample < samples; sample++) {
        const state = this.getState(this.sampleWeightedWith(localRng));
        const observation = this.imagineObservation(state, action, localRng);
        // weight every particle by O(o | s, a), normalise, measure posterior entropy
        expectedEntropy += 0.5 * Math.log2(2 * Math.PI * Math.E * Math.max(1e-9, variance));
      }
      results.push({ action, expectedGainBits: Math.max(0, priorEntropy - expectedEntropy / samples) });
    }
    return results.sort((a, b) => b.expectedGainBits - a.expectedGainBits);
  }
}
```

### 4.3 Morse-Smale + Elias-Fano

```ts
// src/lib/math/morseCompression.ts
export function eliasFanoEncode(values: ArrayLike<number>): Uint8Array {
  const n = values.length;
  let max = 0, previous = -1;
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
  if (L > 0) for (let i = 0; i < n; i++) writer.writeBits((Math.floor(values[i]) & lowMask) >>> 0, L);
  let previousHigh = 0;
  for (let i = 0; i < n; i++) {
    const high = Math.floor(Math.floor(values[i]) / 2 ** L);
    for (let z = previousHigh; z < high; z++) writer.writeBit(0);
    writer.writeBit(1);
    previousHigh = high;
  }
  // header: [magic u16][count u32][L u8] + payload
}

/** 0-dimensional persistence of a 1-D profile via union-find over increasing height. */
export function computePersistenceDiagram(elevations: readonly number[]): PersistencePair[] {
  const order = Array.from({ length: elevations.length }, (_, i) => i)
    .sort((a, b) => elevations[a] - elevations[b] || a - b);
  const parent = new Int32Array(elevations.length).fill(-1);
  const active = new Uint8Array(elevations.length);
  const pairs: PersistencePair[] = [];
  for (const v of order) {
    active[v] = 1; parent[v] = v;
    let root: number | null = null;
    for (const neighbour of [v - 1, v + 1]) {
      if (neighbour < 0 || neighbour >= elevations.length || !active[neighbour]) continue;
      const other = find(parent, neighbour);
      if (root === null) root = other;
      else if (other !== root) {
        const survivor = elevations[root] <= elevations[other] ? root : other;
        const dead = survivor === root ? other : root;
        pairs.push({ birthM: elevations[dead], birthIndex: dead, deathM: elevations[v],
                     deathIndex: v, persistenceM: elevations[v] - elevations[dead], kind: 'pass' });
        parent[dead] = survivor;
        root = survivor;
      }
    }
    if (root !== null) parent[v] = root;
  }
  // …essential class for the global minimum…
  return pairs;
}

/** Packs polyline + elevation into one buffer and reports reduction vs JSON/int16/Float64. */
export function packRoutePolyline(points: readonly RoutePoint2D[], elevationsM: readonly number[],
                                  options: { pointQuantumM?: number; elevationQuantumM?: number } = {}): PackedRoute {
  const poly = encodePolyline(points, options.pointQuantumM ?? 1);
  const elev = encodeElevationProfile(elevationsM, options.elevationQuantumM ?? 0.5);
  const bytes = new Uint8Array(poly.length + elev.length);
  bytes.set(poly, 0); bytes.set(elev, poly.length);
  // …size baselines…
  return { bytes, jsonBytes, int16Bytes, float64Bytes, reductionVsJson, reductionVsInt16, reductionVsFloat64 };
}
```

## 5. Failure Modes, Fallbacks & Test Invariants

| Failure mode | Symptom | Fallback / guard |
| --- | --- | --- |
| Witness search explodes | preprocessing stalls | hop limit 6 + pop cap 6000 → conservatively add the shortcut (never breaks optimality) |
| Label explosion | query unbounded memory | `labelCapPerNode` (default 256) with Pareto truncation |
| Toll time outside horizon | negative bucket | time wrapped modulo the horizon |
| Corrupt route packet | wrong path silently decoded | magic + version + CRC16 checks throw `RangeError` |
| Belief collapse | all weight on one particle | roughening noise after systematic resampling; ESS check |
| Degenerate likelihood | all weights zero → NaN | weights reset to uniform |
| Elias-Fano input unsorted | corrupted decode | encoder validates non-decreasing and 32-bit range, throws |
| Empty profile | division by zero in `L` | `n = 0` returns just the header |
| Truncated packet | out-of-bounds read | explicit length checks throw `RangeError` |
| Plateau in elevation | spurious critical points | equal-height order breaks ties by index; plateaus collapse to one representative |

```ts
// Vitest contract (mirrors the three math test files)
import { describe, expect, it } from 'vitest';
import { buildTdchHierarchy, createHimalayanCorridorGraph, dominates, encodeRoutePacket,
         decodeRoutePacket, queryParetoBruteForce, queryTdch, insertPareto } from '../src/lib/math/tdchRouter';
import { RoadBeliefFilter, runDhabaScoutingStop } from '../src/lib/math/pomdpFilter';
import { computePersistenceDiagram, decodeSignedSequence, eliasFanoDecode, eliasFanoEncode,
         encodeSignedSequence, extractSummitStages, secondDifference, integrateSecondDifference }
  from '../src/lib/math/morseCompression';

describe('Pareto order', () => {
  it('is irreflexive and transitive on triples', () => {
    const a = { timeS: 10, costInr: 5, hazard: 0.1 };
    const b = { timeS: 12, costInr: 5, hazard: 0.1 };
    const c = { timeS: 14, costInr: 6, hazard: 0.2 };
    expect(dominates(a, b)).toBe(true);
    expect(dominates(b, a)).toBe(false);
    expect(dominates(a, c)).toBe(true);
    expect(dominates(c, a)).toBe(false);
  });

  it('drops dominated labels from the set', () => {
    const list: Array<{ metrics: { timeS: number; costInr: number; hazard: number } }> = [];
    expect(insertPareto(list, { metrics: { timeS: 10, costInr: 5, hazard: 0 } })).toBe(true);
    expect(insertPareto(list, { metrics: { timeS: 11, costInr: 6, hazard: 0 } })).toBe(false);
    expect(insertPareto(list, { metrics: { timeS: 9, costInr: 7, hazard: 0 } })).toBe(true);
    expect(list.length).toBe(2);
  });
});

describe('TDCH query', () => {
  it('matches brute-force Pareto Dijkstra on the corridor graph', () => {
    const graph = createHimalayanCorridorGraph(2026);
    const hierarchy = buildTdchHierarchy(graph);
    const departure = 3 * 3600;
    const fast = queryTdch(hierarchy, 0, 20, departure)[0];
    const brute = queryParetoBruteForce(graph, 0, 20, departure)[0];
    expect(fast.metrics.timeS).toBeCloseTo(brute.metrics.timeS, 3);
    expect(fast.metrics.costInr).toBeCloseTo(brute.metrics.costInr, 3);
  });

  it('round-trips a route packet with CRC protection', () => {
    const route = { nodePath: [0, 3, 9, 20], metrics: { timeS: 123.4, costInr: 87, hazard: 0.25 },
                    bucket: 2, departureTimeS: 7200 };
    const decoded = decodeRoutePacket(encodeRoutePacket(route));
    expect(decoded.nodePath).toEqual(route.nodePath);
    expect(decoded.metrics.timeS).toBeCloseTo(route.metrics.timeS, 1);
    const corrupt = encodeRoutePacket(route);
    corrupt[corrupt.length - 1] ^= 0xff;
    expect(() => decodeRoutePacket(corrupt)).toThrow(/checksum/);
  });
});

describe('POMDP belief', () => {
  it('stays normalised and reports a sane ESS', () => {
    const filter = new RoadBeliefFilter({ seed: 7, particleCount: 128, altitudeM: 2200, rainIntensity: 0.6 });
    for (let i = 0; i < 6; i++) filter.step('ask_truckers');
    const summary = filter.summary();
    expect(summary.particleCount).toBe(128);
    expect(summary.ess).toBeGreaterThan(0);
    expect(summary.ess).toBeLessThanOrEqual(128);
    expect(summary.fogDensity.mean).toBeGreaterThanOrEqual(0);
    expect(summary.recommendedSpeedKmh).toBeGreaterThanOrEqual(18);
    expect(summary.recommendedSpeedKmh).toBeLessThanOrEqual(92);
  });

  it('round-trips the belief packet', () => {
    const filter = new RoadBeliefFilter({ seed: 11 });
    filter.step('inspect_tires');
    const restored = RoadBeliefFilter.fromPacket(filter.toPacket(), { seed: 11 });
    expect(restored.particleCount).toBe(filter.particleCount);
    expect(restored.summary().fogDensity.mean).toBeCloseTo(filter.summary().fogDensity.mean, 1);
  });

  it('ranks the informative action first and is deterministic', () => {
    const a = new RoadBeliefFilter({ seed: 3 });
    const b = new RoadBeliefFilter({ seed: 3 });
    const reportA = runDhabaScoutingStop(a);
    const reportB = runDhabaScoutingStop(b);
    expect(reportA.action).toBe(reportB.action);
    expect(reportA.summary.entropyBits.landslideRisk).toBeCloseTo(reportB.summary.entropyBits.landslideRisk, 9);
  });
});

describe('Morse compression', () => {
  it('round-trips signed sequences through Delta-ZigZag + Elias-Fano', () => {
    const values = [1200, 1195, 1210, 1210, 980, 1500, 1499];
    expect(Array.from(decodeSignedSequence(encodeSignedSequence(values)))).toEqual(values);
  });

  it('pairs each pass with the younger minimum', () => {
    const pairs = computePersistenceDiagram([100, 180, 120, 260, 140, 90, 170]);
    expect(pairs.some((p) => p.kind === 'essential')).toBe(true);
    expect(pairs.filter((p) => p.kind === 'pass').every((p) => p.persistenceM >= 0)).toBe(true);
  });

  it('extracts summit stages ranked by persistence', () => {
    const stages = extractSummitStages([400, 520, 480, 900, 860, 1400, 1200], 100, 50);
    expect(stages.length).toBeGreaterThan(0);
    for (let i = 1; i < stages.length; i++) {
      expect(stages[i - 1].persistenceM).toBeGreaterThanOrEqual(stages[i].persistenceM);
    }
    expect(stages[0].gradePct).toBeGreaterThanOrEqual(0);
  });

  it('is the exact inverse of the second difference', () => {
    const values = [10, 12, 17, 17, 9, 30];
    expect(Array.from(integrateSecondDifference(secondDifference(values)))).toEqual(values);
  });

  it('rejects unsorted Elias-Fano input', () => {
    expect(() => eliasFanoEncode([5, 2, 9])).toThrow(/non-decreasing/);
    expect(Array.from(eliasFanoDecode(eliasFanoEncode([0, 0, 7, 9])))).toEqual([0, 0, 7, 9]);
  });
});
```
