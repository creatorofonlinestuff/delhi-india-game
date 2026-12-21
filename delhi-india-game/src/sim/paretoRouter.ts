/**
 * Multi-objective, time-dependent Pareto routing for the Indian highway
 * multigraph, accelerated by a Contraction Hierarchy.
 *
 * Every directed edge carries a vector weight
 *   w_e(t) = [travelTime(t), tollCost, hazardRisk]
 * where the travel time is a periodic piecewise-linear congestion profile
 * (FASTag queues, night traffic, monsoon slowdowns) projected onto the FIFO
 * cone: a driver may always wait, so the effective arrival function
 * A(t) = t + τ(t) is the least non-decreasing majorant of the raw profile.
 * FIFO makes "arrives earlier with no more cost or risk" a sound dominance
 * relation, which is what keeps the Pareto label sets small.
 *
 * The exact Pareto front is found by A* label setting over the full graph.
 * The admissible, consistent heuristic h(v) is the free-flow shortest-path
 * distance to the target, computed in O(E) by running PHAST on a Contraction
 * Hierarchy of the reversed graph. CH therefore accelerates the search without
 * changing which routes are returned.
 *
 * Deterministic: ties in the queue break on label id (insertion order).
 */

import { ContractionHierarchy, type WeightedEdge } from '../lib/chHierarchy';

export const SECONDS_PER_DAY = 86400;

export interface CongestionPoint {
  /** Hour of day in [0, 24). */
  hour: number;
  /** Travel-time multiplier, 1 = free flow. */
  factor: number;
}

export interface RouteEdgeSpec {
  from: number;
  to: number;
  distanceKm: number;
  freeFlowKmh: number;
  tollCostInr: number;
  /** 0..1 hazard: potholes, black ice, landslide risk, night driving. */
  hazard: number;
  congestion?: readonly CongestionPoint[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function congestionFactorAt(points: readonly CongestionPoint[], hour: number): number {
  if (points.length === 0) return 1;
  const sorted = [...points]
    .filter((p) => Number.isFinite(p.hour) && Number.isFinite(p.factor))
    .sort((a, b) => a.hour - b.hour);
  if (sorted.length === 0) return 1;
  const h = ((hour % 24) + 24) % 24;
  const n = sorted.length;
  let j = 0;
  while (j < n && sorted[j].hour <= h) j++;
  const right = sorted[j % n];
  const rightHour = j < n ? right.hour : right.hour + 24;
  const left = sorted[(j - 1 + n) % n];
  const leftHour = j - 1 >= 0 ? left.hour : left.hour - 24;
  const span = Math.max(1e-6, rightHour - leftHour);
  const u = clamp((h - leftHour) / span, 0, 1);
  return Math.max(0.25, left.factor + (right.factor - left.factor) * u);
}

const PROFILE_DT_S = 300;
const PROFILE_SAMPLES = SECONDS_PER_DAY / PROFILE_DT_S; // 288

/**
 * Periodic FIFO travel-time profile. The raw congestion curve is sampled every
 * 5 minutes over two days and replaced by its running maximum of A(t) = t+τ(t),
 * then stored for one period. Linear interpolation of a non-decreasing sample
 * sequence stays non-decreasing, so FIFO holds exactly at evaluation time.
 */
export class FifoTravelTime {
  private readonly samples: Float64Array;

  constructor(baseTravelS: number, congestion: readonly CongestionPoint[] = []) {
    const base = Math.max(0, baseTravelS);
    const N = PROFILE_SAMPLES;
    const raw = new Float64Array(N * 2);
    for (let k = 0; k < N * 2; k++) {
      const t = k * PROFILE_DT_S;
      const hour = (t / 3600) % 24;
      raw[k] = t + base * congestionFactorAt(congestion, hour);
    }
    const running = new Float64Array(N * 2);
    let best = Number.NEGATIVE_INFINITY;
    for (let k = 0; k < N * 2; k++) {
      best = Math.max(best, raw[k]);
      running[k] = best;
    }
    this.samples = new Float64Array(N);
    for (let i = 0; i < N; i++) this.samples[i] = running[N + i] - SECONDS_PER_DAY;
  }

  /** Earliest arrival time at or after departure, allowing waiting. */
  arrivalAt(departureS: number): number {
    const t = Math.max(0, departureS);
    const day = Math.floor(t / SECONDS_PER_DAY);
    const local = t - day * SECONDS_PER_DAY;
    const x = local / PROFILE_DT_S;
    const i = Math.min(PROFILE_SAMPLES - 1, Math.floor(x));
    const f = x - i;
    const a0 = this.samples[i];
    const a1 = i + 1 < PROFILE_SAMPLES ? this.samples[i + 1] : this.samples[0] + SECONDS_PER_DAY;
    return day * SECONDS_PER_DAY + a0 + (a1 - a0) * f;
  }

  travelTimeAt(departureS: number): number {
    return Math.max(0, this.arrivalAt(departureS) - Math.max(0, departureS));
  }

  /** True when the stored arrival function is non-decreasing on the sample grid. */
  isFifo(): boolean {
    for (let i = 1; i < PROFILE_SAMPLES; i++) {
      if (this.samples[i] + 1e-9 < this.samples[i - 1]) return false;
    }
    return this.samples[0] + SECONDS_PER_DAY + 1e-9 >= this.samples[PROFILE_SAMPLES - 1];
  }
}

interface PreparedEdge {
  spec: RouteEdgeSpec;
  profile: FifoTravelTime;
  freeFlowS: number;
}

export interface ParetoLabelVector {
  /** Absolute arrival time at the node, seconds. */
  timeS: number;
  tollCostInr: number;
  hazard: number;
}

export interface ParetoRoute extends ParetoLabelVector {
  travelTimeS: number;
  distanceKm: number;
  nodes: number[];
  edges: number[];
  category: 'expressway' | 'dhaba' | 'mountain';
  label: string;
}

export interface ParetoQueryOptions {
  from: number;
  to: number;
  /** Absolute departure time in seconds (e.g. 8 am = 28800). */
  departureS: number;
  /** Hard safety bound on label expansions. */
  maxExpansions?: number;
}

interface Label {
  id: number;
  node: number;
  timeS: number;
  cost: number;
  hazard: number;
  distanceKm: number;
  parent: number;
  edge: number;
}

function dominates(a: ParetoLabelVector, b: ParetoLabelVector): boolean {
  return (
    a.timeS <= b.timeS + 1e-9 &&
    a.tollCostInr <= b.tollCostInr + 1e-9 &&
    a.hazard <= b.hazard + 1e-9 &&
    (a.timeS < b.timeS - 1e-9 ||
      a.tollCostInr < b.tollCostInr - 1e-9 ||
      a.hazard < b.hazard - 1e-9)
  );
}

interface HeapEntry {
  labelId: number;
  priority: number;
}

class LabelHeap {
  private readonly items: HeapEntry[] = [];

  get size(): number {
    return this.items.length;
  }

  push(entry: HeapEntry): void {
    this.items.push(entry);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(this.items[i], this.items[parent])) break;
      [this.items[i], this.items[parent]] = [this.items[parent], this.items[i]];
      i = parent;
    }
  }

  pop(): HeapEntry | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop() as HeapEntry;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.items.length && this.less(this.items[left], this.items[smallest])) smallest = left;
        if (right < this.items.length && this.less(this.items[right], this.items[smallest])) smallest = right;
        if (smallest === i) break;
        [this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]];
        i = smallest;
      }
    }
    return top;
  }

  private less(a: HeapEntry, b: HeapEntry): boolean {
    return a.priority !== b.priority ? a.priority < b.priority : a.labelId < b.labelId;
  }
}

export class ParetoRouter {
  readonly nodeCount: number;
  private readonly edges: PreparedEdge[];
  private readonly outgoing: number[][];
  private readonly reverseCh: ContractionHierarchy;
  private readonly forwardCh: ContractionHierarchy;

  constructor(nodeCount: number, edgeSpecs: readonly RouteEdgeSpec[]) {
    this.nodeCount = Math.max(0, nodeCount);
    this.edges = [];
    this.outgoing = Array.from({ length: this.nodeCount }, () => []);
    for (const spec of edgeSpecs) {
      if (spec.from < 0 || spec.from >= this.nodeCount) continue;
      if (spec.to < 0 || spec.to >= this.nodeCount) continue;
      const freeFlowS = (Math.max(0.01, spec.distanceKm) / Math.max(5, spec.freeFlowKmh)) * 3600;
      this.edges.push({
        spec,
        freeFlowS,
        profile: new FifoTravelTime(freeFlowS, spec.congestion ?? []),
      });
      this.outgoing[spec.from].push(this.edges.length - 1);
    }
    const forwardEdges: WeightedEdge[] = this.edges.map((e) => ({
      from: e.spec.from,
      to: e.spec.to,
      weight: e.freeFlowS,
    }));
    const reverseEdges: WeightedEdge[] = this.edges.map((e) => ({
      from: e.spec.to,
      to: e.spec.from,
      weight: e.freeFlowS,
    }));
    this.forwardCh = new ContractionHierarchy(this.nodeCount, forwardEdges);
    this.reverseCh = new ContractionHierarchy(this.nodeCount, reverseEdges);
  }

  get edgeCount(): number {
    return this.edges.length;
  }

  /** Exact free-flow distance field to `target`; the A* heuristic. */
  heuristicTo(target: number): Float64Array {
    return this.reverseCh.distancesFrom(target);
  }

  /** Free-flow point-to-point lower bound from the forward hierarchy. */
  fastestFreeFlowQuery(from: number, to: number): number {
    return this.forwardCh.query(from, to);
  }

  /** Pareto-optimal (time, toll, hazard) routes departing at `departureS`. */
  query(options: ParetoQueryOptions): ParetoRoute[] {
    const { from, to, departureS } = options;
    if (from < 0 || from >= this.nodeCount || to < 0 || to >= this.nodeCount) return [];
    const maxExpansions = Math.max(16, options.maxExpansions ?? 200_000);
    const heuristic = this.heuristicTo(to);

    const labels: Label[] = [];
    const active: number[][] = Array.from({ length: this.nodeCount }, () => []);
    const activeFlag: boolean[] = [];
    const heap = new LabelHeap();
    const targetIds = new Set<number>();
    let expansions = 0;

    const vector = (label: Label): ParetoLabelVector => ({
      timeS: label.timeS,
      tollCostInr: label.cost,
      hazard: label.hazard,
    });

    const insert = (
      node: number,
      timeS: number,
      cost: number,
      hazard: number,
      distanceKm: number,
      parent: number,
      edge: number
    ): boolean => {
      const candidate: ParetoLabelVector = { timeS, tollCostInr: cost, hazard };
      for (const id of active[node]) {
        const other = labels[id];
        if (dominates(vector(other), candidate)) return false;
      }
      // Target-label potential pruning: no future can beat a known route.
      for (const id of active[to]) {
        const other = labels[id];
        const potential: ParetoLabelVector = {
          timeS: timeS + (heuristic[node] ?? 0),
          tollCostInr: cost,
          hazard,
        };
        if (dominates(vector(other), potential)) return false;
      }
      const kept: number[] = [];
      for (const id of active[node]) {
        if (!dominates(candidate, vector(labels[id]))) kept.push(id);
      }
      active[node] = kept;
      const label: Label = {
        id: labels.length,
        node,
        timeS,
        cost,
        hazard,
        distanceKm,
        parent,
        edge,
      };
      labels.push(label);
      activeFlag[label.id] = true;
      active[node].push(label.id);
      if (node === to) targetIds.add(label.id);
      heap.push({ labelId: label.id, priority: timeS + (heuristic[node] ?? 0) });
      return true;
    };

    insert(from, Math.max(0, departureS), 0, 0, 0, -1, -1);

    while (heap.size > 0 && expansions < maxExpansions) {
      const entry = heap.pop() as HeapEntry;
      const label = labels[entry.labelId];
      if (!activeFlag[label.id]) continue;
      if (!active[label.node].includes(label.id)) continue;
      expansions += 1;
      for (const edgeIndex of this.outgoing[label.node]) {
        const edge = this.edges[edgeIndex];
        const nextTime = edge.profile.arrivalAt(label.timeS);
        insert(
          edge.spec.to,
          nextTime,
          label.cost + Math.max(0, edge.spec.tollCostInr),
          clamp(label.hazard + clamp(edge.spec.hazard, 0, 1), 0, 1),
          label.distanceKm + Math.max(0, edge.spec.distanceKm),
          label.id,
          edgeIndex
        );
      }
    }

    const front: Label[] = [];
    for (const id of targetIds) {
      const label = labels[id];
      if (!active[to].includes(id)) continue;
      if (front.some((other) => dominates(vector(other), vector(label)))) continue;
      for (let i = front.length - 1; i >= 0; i--) {
        if (dominates(vector(label), vector(front[i]))) front.splice(i, 1);
      }
      front.push(label);
    }
    front.sort((a, b) => a.timeS - b.timeS || a.cost - b.cost || a.hazard - b.hazard);

    const routes = front.map((label) => {
      const nodes: number[] = [];
      const edges: number[] = [];
      let cursor: Label | undefined = label;
      while (cursor) {
        nodes.push(cursor.node);
        if (cursor.edge >= 0) edges.push(cursor.edge);
        cursor = cursor.parent >= 0 ? labels[cursor.parent] : undefined;
      }
      nodes.reverse();
      edges.reverse();
      return {
        timeS: label.timeS,
        travelTimeS: label.timeS - Math.max(0, departureS),
        tollCostInr: label.cost,
        hazard: label.hazard,
        distanceKm: label.distanceKm,
        nodes,
        edges,
        category: 'dhaba' as ParetoRoute['category'],
        label: '',
      };
    });

    // Categorise the front: fastest is the expressway sprint, the riskiest is
    // the mountain pass expedition, everything in between is the dhaba crawl.
    if (routes.length > 0) {
      let fastest = 0;
      let riskiest = 0;
      for (let i = 1; i < routes.length; i++) {
        if (routes[i].travelTimeS < routes[fastest].travelTimeS) fastest = i;
        if (routes[i].hazard > routes[riskiest].hazard) riskiest = i;
      }
      routes.forEach((route, i) => {
        if (i === fastest) {
          route.category = 'expressway';
          route.label = 'Expressway Sprint';
        } else if (i === riskiest && riskiest !== fastest) {
          route.category = 'mountain';
          route.label = 'Mountain Pass Expedition';
        } else {
          route.category = 'dhaba';
          route.label = 'Dhaba & Heritage Crawl';
        }
      });
    }
    return routes;
  }
}

// ---------------------------------------------------------------------------
// Compact wire format: ~30 bytes per route plus two bytes per node.
// ---------------------------------------------------------------------------

const PAYLOAD_MAGIC = 0x5052; // 'PR'

export interface PackedParetoRoute {
  timeS: number;
  travelTimeS: number;
  tollCostInr: number;
  hazard: number;
  distanceKm: number;
  category: ParetoRoute['category'];
  nodes: number[];
}

export function encodeParetoRoutes(routes: readonly ParetoRoute[]): Uint8Array {
  let size = 3;
  for (const route of routes) size += 27 + route.nodes.length * 2;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint16(0, PAYLOAD_MAGIC, false);
  out[2] = Math.min(255, routes.length);
  let offset = 3;
  for (let i = 0; i < routes.length && i < 255; i++) {
    const route = routes[i];
    view.setFloat32(offset, route.timeS, false);
    view.setFloat32(offset + 4, route.travelTimeS, false);
    view.setFloat32(offset + 8, route.tollCostInr, false);
    view.setFloat32(offset + 12, route.hazard, false);
    view.setFloat32(offset + 16, route.distanceKm, false);
    const categoryCode =
      route.category === 'expressway' ? 0 : route.category === 'mountain' ? 1 : 2;
    out[offset + 20] = categoryCode;
    view.setUint16(offset + 21, route.nodes.length, false);
    offset += 23;
    for (const node of route.nodes) {
      view.setUint16(offset, node & 0xffff, false);
      offset += 2;
    }
  }
  return out.subarray(0, offset);
}

export function decodeParetoRoutes(bytes: Uint8Array): PackedParetoRoute[] {
  if (bytes.length < 3) throw new RangeError('Truncated Pareto payload');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0, false) !== PAYLOAD_MAGIC) throw new RangeError('Bad Pareto payload magic');
  const count = bytes[2];
  const routes: PackedParetoRoute[] = [];
  let offset = 3;
  for (let i = 0; i < count; i++) {
    if (offset + 23 > bytes.length) throw new RangeError('Truncated Pareto route header');
    const timeS = view.getFloat32(offset, false);
    const travelTimeS = view.getFloat32(offset + 4, false);
    const tollCostInr = view.getFloat32(offset + 8, false);
    const hazard = view.getFloat32(offset + 12, false);
    const distanceKm = view.getFloat32(offset + 16, false);
    const categoryCode = bytes[offset + 20];
    const nodeCount = view.getUint16(offset + 21, false);
    offset += 23;
    const nodes: number[] = [];
    for (let k = 0; k < nodeCount; k++) {
      if (offset + 2 > bytes.length) throw new RangeError('Truncated Pareto node list');
      nodes.push(view.getUint16(offset, false));
      offset += 2;
    }
    routes.push({
      timeS,
      travelTimeS,
      tollCostInr,
      hazard,
      distanceKm,
      category: categoryCode === 0 ? 'expressway' : categoryCode === 1 ? 'mountain' : 'dhaba',
      nodes,
    });
  }
  return routes;
}
