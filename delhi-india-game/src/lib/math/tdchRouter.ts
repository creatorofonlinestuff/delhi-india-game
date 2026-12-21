/**
 * Multi-objective time-dependent contraction hierarchies (TDCH) for the
 * expedition route planner.
 *
 * Three additive criteria are tracked as a Pareto set:
 *   - time  : free-flow travel + FASTag toll-queue delay at the departure bucket
 *   - cost  : toll + fuel rupees
 *   - hazard: weather/pothole/landslide exposure
 *
 * Preprocessing contracts nodes in edge-difference order. For every pair of
 * neighbours a shortcut is added unless an exhaustive Pareto witness path
 * already dominates it, so every non-dominated source→target path survives in
 * the hierarchy. Queries run a bidirectional upward Pareto label search and
 * join the labels at meeting vertices. Toll queues are piecewise-constant per
 * departure bucket, which keeps every edge metric static inside a query and
 * makes the hierarchy exact for that bucket.
 */

export interface TollQueueProfile {
  /** Minimum clearance time, seconds. */
  baseDelayS: number;
  /** Extra delay at the queue peak, seconds. */
  peakDelayS: number;
  /** Queue cycle, seconds (e.g. a shift change). */
  periodS: number;
  phaseS: number;
}

export interface RouterNode {
  id: string;
  x: number;
  z: number;
  toll?: TollQueueProfile;
}

export interface RouterEdge {
  id?: string;
  from: number;
  to: number;
  lengthM: number;
  speedKmh: number;
  tollInr?: number;
  fuelInr?: number;
  hazard?: number;
}

export interface RouterGraph {
  nodes: RouterNode[];
  edges: RouterEdge[];
  /** Time-of-day horizon for the queue profile, seconds. */
  horizonS?: number;
  bucketCount?: number;
}

export interface MetricTriple {
  timeS: number;
  costInr: number;
  hazard: number;
}

export const ZERO_METRIC: MetricTriple = { timeS: 0, costInr: 0, hazard: 0 };

export function addMetrics(a: MetricTriple, b: MetricTriple): MetricTriple {
  return {
    timeS: a.timeS + b.timeS,
    costInr: a.costInr + b.costInr,
    hazard: a.hazard + b.hazard,
  };
}

export function dominates(a: MetricTriple, b: MetricTriple, eps = 1e-9): boolean {
  return (
    a.timeS <= b.timeS + eps &&
    a.costInr <= b.costInr + eps &&
    a.hazard <= b.hazard + eps &&
    (a.timeS < b.timeS - eps || a.costInr < b.costInr - eps || a.hazard < b.hazard - eps)
  );
}

export function metricKey(m: MetricTriple): string {
  return `${m.timeS.toFixed(3)}|${m.costInr.toFixed(3)}|${m.hazard.toFixed(4)}`;
}

/** Inserts into a Pareto set, returning whether the label survived. */
export function insertPareto<T extends { metrics: MetricTriple }>(
  list: T[],
  label: T,
  cap = 512
): boolean {
  for (const existing of list) {
    if (dominates(existing.metrics, label.metrics)) return false;
    if (
      Math.abs(existing.metrics.timeS - label.metrics.timeS) < 1e-9 &&
      Math.abs(existing.metrics.costInr - label.metrics.costInr) < 1e-9 &&
      Math.abs(existing.metrics.hazard - label.metrics.hazard) < 1e-9
    ) {
      return false;
    }
  }
  for (let i = list.length - 1; i >= 0; i--) {
    if (dominates(label.metrics, list[i].metrics)) list.splice(i, 1);
  }
  list.push(label);
  if (list.length > cap) {
    list.sort((a, b) => a.metrics.timeS - b.metrics.timeS || a.metrics.costInr - b.metrics.costInr);
    list.length = cap;
  }
  return true;
}

export function paretoFront<T extends { metrics: MetricTriple }>(labels: T[]): T[] {
  const out: T[] = [];
  const sorted = [...labels].sort(
    (a, b) =>
      a.metrics.timeS - b.metrics.timeS ||
      a.metrics.costInr - b.metrics.costInr ||
      a.metrics.hazard - b.metrics.hazard
  );
  for (const label of sorted) insertPareto(out, label, Number.POSITIVE_INFINITY);
  return out;
}

export function tollDelayAt(profile: TollQueueProfile | undefined, timeS: number): number {
  if (!profile) return 0;
  const period = Math.max(1, profile.periodS);
  const phase = ((timeS - profile.phaseS) / period) * Math.PI * 2;
  const wave = 0.5 * (1 + Math.cos(phase));
  return profile.baseDelayS + profile.peakDelayS * wave;
}

export function bucketForTime(graph: RouterGraph, timeS: number): {
  bucket: number;
  bucketCount: number;
  bucketMidS: number;
  horizonS: number;
} {
  const horizonS = graph.horizonS ?? 86_400;
  const bucketCount = Math.max(1, Math.floor(graph.bucketCount ?? 4));
  const wrapped = ((timeS % horizonS) + horizonS) % horizonS;
  const width = horizonS / bucketCount;
  const bucket = Math.min(bucketCount - 1, Math.floor(wrapped / width));
  return { bucket, bucketCount, bucketMidS: (bucket + 0.5) * width, horizonS };
}

/** Static metric of every edge in one departure bucket. */
export function computeBucketEdgeMetrics(graph: RouterGraph, bucketMidS: number): MetricTriple[] {
  return graph.edges.map((edge) => {
    const v = Math.max(5, edge.speedKmh) / 3.6;
    const queue = tollDelayAt(graph.nodes[edge.to]?.toll, bucketMidS);
    return {
      timeS: edge.lengthM / v + queue,
      costInr: (edge.tollInr ?? 0) + (edge.fuelInr ?? 0),
      hazard: edge.hazard ?? 0,
    };
  });
}

interface ContractedLabel {
  metrics: MetricTriple;
  path: number[];
}

type Adjacency = Array<Map<number, ContractedLabel[]>>;

function cloneAdjacency(adj: Adjacency): Adjacency {
  const out: Adjacency = new Array(adj.length);
  for (let i = 0; i < adj.length; i++) {
    const map = new Map<number, ContractedLabel[]>();
    for (const [target, labels] of adj[i]) {
      map.set(
        target,
        labels.map((l) => ({ metrics: { ...l.metrics }, path: [...l.path] }))
      );
    }
    out[i] = map;
  }
  return out;
}

function buildAdjacency(graph: RouterGraph, metrics: MetricTriple[]): Adjacency {
  const adj: Adjacency = graph.nodes.map(() => new Map());
  for (let e = 0; e < graph.edges.length; e++) {
    const edge = graph.edges[e];
    const list = adj[edge.from].get(edge.to) ?? [];
    insertPareto(
      list,
      { metrics: metrics[e], path: [edge.from, edge.to] },
      Number.POSITIVE_INFINITY
    );
    adj[edge.from].set(edge.to, list);
  }
  return adj;
}

/**
 * Edge-difference ordering: repeatedly contract the node whose contraction
 * creates the fewest net shortcuts (`in·out - in - out`). Degrees are kept
 * exact on the remaining graph.
 */
export function computeContractionOrder(graph: RouterGraph): number[] {
  const n = graph.nodes.length;
  const outSets: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  const inSets: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (const edge of graph.edges) {
    if (edge.from === edge.to) continue;
    outSets[edge.from].add(edge.to);
    inSets[edge.to].add(edge.from);
  }
  const contracted = new Uint8Array(n);
  const order: number[] = [];
  for (let round = 0; round < n; round++) {
    let bestNode = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let v = 0; v < n; v++) {
      if (contracted[v]) continue;
      const indeg = inSets[v].size;
      const outdeg = outSets[v].size;
      const score = indeg * outdeg - indeg - outdeg;
      if (score < bestScore) {
        bestScore = score;
        bestNode = v;
      }
    }
    if (bestNode < 0) break;
    contracted[bestNode] = 1;
    order.push(bestNode);
    for (const u of inSets[bestNode]) {
      outSets[u].delete(bestNode);
      for (const w of outSets[bestNode]) {
        if (u !== w) {
          outSets[u].add(w);
          inSets[w].add(u);
        }
      }
    }
    for (const w of outSets[bestNode]) {
      inSets[w].delete(bestNode);
    }
    inSets[bestNode].clear();
    outSets[bestNode].clear();
  }
  return order;
}

/**
 * Pareto witness search in the remaining graph (intermediate vertices must have
 * a higher rank than the node being contracted). If the hop limit is reached
 * without a dominating label the shortcut is added conservatively.
 */
function witnessDominates(
  adj: Adjacency,
  rank: Int32Array,
  currentRank: number,
  start: number,
  target: number,
  candidate: MetricTriple,
  hopLimit: number
): boolean {
  const labels: Array<ContractedLabel[]> = Array.from({ length: adj.length }, () => []);
  labels[start] = [{ metrics: ZERO_METRIC, path: [] }];
  const queue: Array<{ node: number; hops: number; metrics: MetricTriple }> = [
    { node: start, hops: 0, metrics: ZERO_METRIC },
  ];
  let pops = 0;
  const popCap = 6000;
  while (queue.length > 0) {
    if (++pops > popCap) return false; // conservative: add the shortcut
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].metrics.timeS < queue[bestIdx].metrics.timeS) bestIdx = i;
    }
    const current = queue.splice(bestIdx, 1)[0];
    if (current.hops >= hopLimit) continue;
    for (const [next, edgeLabels] of adj[current.node]) {
      if (next !== target && rank[next] <= currentRank) continue;
      if (next === start) continue;
      for (const edgeLabel of edgeLabels) {
        const metrics = addMetrics(current.metrics, edgeLabel.metrics);
        if (target === next && dominates(metrics, candidate)) return true;
        const inserted = insertPareto(
          labels[next],
          { metrics, path: [] },
          Number.POSITIVE_INFINITY
        );
        if (inserted && next !== target) {
          queue.push({ node: next, hops: current.hops + 1, metrics });
        }
      }
    }
  }
  return false;
}

export interface TdchOptions {
  /** Pareto labels kept per vertex during queries. */
  labelCapPerNode?: number;
  /** Witness path hop bound; conservative shortcut insertion when hit. */
  witnessHopLimit?: number;
}

export interface TdchHierarchy {
  graph: RouterGraph;
  order: number[];
  rank: Int32Array;
  bucketCount: number;
  horizonS: number;
  /** Per bucket, upward adjacency with Pareto shortcut labels. */
  upward: Adjacency[];
  downward: Adjacency[];
  stats: {
    originalEdges: number;
    shortcutLabels: number;
    maxLabelsPerPair: number;
    order: number[];
  };
}

function reverseAdjacency(adj: Adjacency): Adjacency {
  const out: Adjacency = adj.map(() => new Map());
  for (let from = 0; from < adj.length; from++) {
    for (const [to, labels] of adj[from]) {
      const list = out[to].get(from) ?? [];
      for (const label of labels) {
        list.push({
          metrics: { ...label.metrics },
          path: [...label.path].reverse(),
        });
      }
      out[to].set(from, list);
    }
  }
  return out;
}

export function buildTdchHierarchy(graph: RouterGraph, options: TdchOptions = {}): TdchHierarchy {
  const n = graph.nodes.length;
  const order = computeContractionOrder(graph);
  const rank = new Int32Array(n).fill(n);
  order.forEach((node, index) => {
    rank[node] = index;
  });
  const horizonS = graph.horizonS ?? 86_400;
  const bucketCount = Math.max(1, Math.floor(graph.bucketCount ?? 4));
  const witnessHopLimit = Math.max(2, options.witnessHopLimit ?? 6);
  const upward: Adjacency[] = [];
  let shortcutLabels = 0;
  let maxLabelsPerPair = 0;

  for (let bucket = 0; bucket < bucketCount; bucket++) {
    const bucketMidS = ((bucket + 0.5) * horizonS) / bucketCount;
    const metrics = computeBucketEdgeMetrics(graph, bucketMidS);
    const adj = buildAdjacency(graph, metrics);
    for (const v of order) {
      const currentRank = rank[v];
      const inNeighbors = new Map<number, ContractedLabel[]>();
      for (let u = 0; u < n; u++) {
        const labels = adj[u].get(v);
        if (labels && labels.length > 0) inNeighbors.set(u, labels);
      }
      const outNeighbors = new Map(adj[v]);
      for (const [u, inLabels] of inNeighbors) {
        for (const [w, outLabels] of outNeighbors) {
          if (u === w) continue;
          for (const a of inLabels) {
            for (const b of outLabels) {
              const candidate = addMetrics(a.metrics, b.metrics);
              if (
                witnessDominates(adj, rank, currentRank, u, w, candidate, witnessHopLimit)
              ) {
                continue;
              }
              const path = [...a.path, ...b.path.slice(1)];
              const list = adj[u].get(w) ?? [];
              if (insertPareto(list, { metrics: candidate, path }, Number.POSITIVE_INFINITY)) {
                adj[u].set(w, list);
                shortcutLabels++;
              }
            }
          }
        }
      }
    }
    for (let from = 0; from < n; from++) {
      for (const labels of adj[from].values()) {
        maxLabelsPerPair = Math.max(maxLabelsPerPair, labels.length);
      }
    }
    upward.push(adj);
  }

  return {
    graph,
    order,
    rank,
    bucketCount,
    horizonS,
    upward,
    downward: upward.map(reverseAdjacency),
    stats: {
      originalEdges: graph.edges.length,
      shortcutLabels,
      maxLabelsPerPair,
      order,
    },
  };
}

export interface RouterRoute {
  nodePath: number[];
  metrics: MetricTriple;
  bucket: number;
  departureTimeS: number;
}

export interface RouteWeights {
  time: number;
  cost: number;
  hazard: number;
}

export const DEFAULT_ROUTE_WEIGHTS: RouteWeights = { time: 1, cost: 0.01, hazard: 5 };

function scalarKey(metrics: MetricTriple, weights: RouteWeights): number {
  return (
    metrics.timeS * weights.time +
    metrics.costInr * weights.cost +
    metrics.hazard * weights.hazard
  );
}

interface SearchLabel extends ContractedLabel {
  node: number;
}

/** Small binary min-heap so Pareto expansion is O(log n) instead of a linear scan. */
class MinHeap<T> {
  private readonly items: T[] = [];
  constructor(private readonly compare: (a: T, b: T) => number) {}

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    const items = this.items;
    items.push(item);
    let index = items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.compare(items[index], items[parent]) >= 0) break;
      [items[index], items[parent]] = [items[parent], items[index]];
      index = parent;
    }
  }

  pop(): T | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < items.length && this.compare(items[left], items[smallest]) < 0) smallest = left;
        if (right < items.length && this.compare(items[right], items[smallest]) < 0) smallest = right;
        if (smallest === index) break;
        [items[index], items[smallest]] = [items[smallest], items[index]];
        index = smallest;
      }
    }
    return top;
  }
}

function sameMetrics(a: MetricTriple, b: MetricTriple): boolean {
  return (
    Math.abs(a.timeS - b.timeS) < 1e-9 &&
    Math.abs(a.costInr - b.costInr) < 1e-9 &&
    Math.abs(a.hazard - b.hazard) < 1e-9
  );
}

function paretoInsertLabel(
  labels: Map<number, SearchLabel[]>,
  node: number,
  label: SearchLabel,
  cap: number
): boolean {
  const list = labels.get(node) ?? [];
  const inserted = insertPareto(list, label, cap);
  if (inserted) labels.set(node, list);
  return inserted;
}

function upwardSearch(
  hierarchy: TdchHierarchy,
  bucket: number,
  start: number,
  adjacency: Adjacency,
  cap: number
): Map<number, SearchLabel[]> {
  const labels = new Map<number, SearchLabel[]>();
  const startLabel: SearchLabel = { node: start, metrics: ZERO_METRIC, path: [start] };
  labels.set(start, [startLabel]);
  const queue = new MinHeap<SearchLabel>(
    (a, b) =>
      a.metrics.timeS + a.metrics.costInr * 0.01 + a.metrics.hazard * 5 -
      (b.metrics.timeS + b.metrics.costInr * 0.01 + b.metrics.hazard * 5)
  );
  queue.push(startLabel);
  while (queue.size > 0) {
    const current = queue.pop()!;
    const currentSet = labels.get(current.node) ?? [];
    if (!currentSet.some((l) => sameMetrics(l.metrics, current.metrics))) continue;
    for (const [next, edgeLabels] of adjacency[current.node]) {
      if (hierarchy.rank[next] <= hierarchy.rank[current.node]) continue;
      for (const edgeLabel of edgeLabels) {
        const metrics = addMetrics(current.metrics, edgeLabel.metrics);
        const path =
          edgeLabel.path[0] === current.node
            ? [...current.path, ...edgeLabel.path.slice(1)]
            : [...current.path, ...edgeLabel.path];
        const label: SearchLabel = { node: next, metrics, path };
        if (paretoInsertLabel(labels, next, label, cap)) queue.push(label);
      }
    }
  }
  return labels;
}

/**
 * Pareto query for one departure time. Both directions climb the hierarchy;
 * labels are joined at every meeting vertex.
 */
export function queryTdch(
  hierarchy: TdchHierarchy,
  source: number,
  target: number,
  departureTimeS: number,
  options: TdchOptions = {}
): RouterRoute[] {
  const cap = Math.max(8, options.labelCapPerNode ?? 256);
  if (source === target) {
    return [{ nodePath: [source], metrics: ZERO_METRIC, bucket: 0, departureTimeS }];
  }
  const { bucket } = bucketForTime(hierarchy.graph, departureTimeS);
  const forward = upwardSearch(hierarchy, bucket, source, hierarchy.upward[bucket], cap);
  const backward = upwardSearch(hierarchy, bucket, target, hierarchy.downward[bucket], cap);
  const candidates: RouterRoute[] = [];
  for (const [node, fwdLabels] of forward) {
    const bwdLabels = backward.get(node);
    if (!bwdLabels) continue;
    for (const a of fwdLabels) {
      for (const b of bwdLabels) {
        const metrics = addMetrics(a.metrics, b.metrics);
        // Backward labels run target→meeting; reverse the tail for a forward path.
        const nodePath = [...a.path, ...b.path.slice(0, -1).reverse()];
        candidates.push({ nodePath, metrics, bucket, departureTimeS });
      }
    }
  }
  const front = paretoFront(candidates);
  return front.sort((a, b) => a.metrics.timeS - b.metrics.timeS || a.metrics.costInr - b.metrics.costInr);
}

/** Exact reference: Pareto Dijkstra on the original graph for one bucket. */
export function queryParetoBruteForce(
  graph: RouterGraph,
  source: number,
  target: number,
  departureTimeS: number,
  cap = 4096
): RouterRoute[] {
  const { bucket, bucketMidS } = bucketForTime(graph, departureTimeS);
  const metrics = computeBucketEdgeMetrics(graph, bucketMidS);
  const out: Array<Array<{ to: number; edge: number }>> = graph.nodes.map(() => []);
  graph.edges.forEach((edge, index) => {
    out[edge.from].push({ to: edge.to, edge: index });
  });
  const labels: Array<Array<{ metrics: MetricTriple; path: number[] }>> = graph.nodes.map(() => []);
  const queue: Array<{ node: number; metrics: MetricTriple; path: number[] }> = [
    { node: source, metrics: ZERO_METRIC, path: [source] },
  ];
  labels[source].push(queue[0]);
  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].metrics.timeS < queue[bestIdx].metrics.timeS) bestIdx = i;
    }
    const current = queue.splice(bestIdx, 1)[0];
    const stillThere = labels[current.node].some(
      (l) => metricKey(l.metrics) === metricKey(current.metrics)
    );
    if (!stillThere) continue;
    for (const { to, edge } of out[current.node]) {
      const nextMetrics = addMetrics(current.metrics, metrics[edge]);
      const path = [...current.path, to];
      const inserted = insertPareto(labels[to], { metrics: nextMetrics, path }, cap);
      if (inserted) queue.push({ node: to, metrics: nextMetrics, path });
    }
  }
  return paretoFront(labels[target]).map((label) => ({
    nodePath: label.path,
    metrics: label.metrics,
    bucket,
    departureTimeS,
  }));
}

// ---------------------------------------------------------------------------
// Route packet
// ---------------------------------------------------------------------------

const ROUTE_MAGIC = 0x5254; // "RT"
const ROUTE_VERSION = 1;
const ROUTE_PACKET_LIMIT = 2560;

function crc16(bytes: Uint8Array, end = bytes.length): number {
  let crc = 0xffff;
  for (let i = 0; i < end; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

function writeVarint(bytes: number[], value: number): void {
  let v = value >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
}

function readVarint(bytes: Uint8Array, cursor: { index: number }): number {
  let result = 0;
  let shift = 0;
  for (;;) {
    const b = bytes[cursor.index++];
    if (b === undefined) throw new RangeError('Truncated route packet varint');
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return result >>> 0;
    shift += 7;
    if (shift > 35) throw new RangeError('Route packet varint too long');
  }
}

export function encodeRoutePacket(route: RouterRoute): Uint8Array {
  const bytes: number[] = [];
  bytes.push(ROUTE_MAGIC & 0xff, ROUTE_MAGIC >>> 8, ROUTE_VERSION, route.bucket & 0xff);
  const writeU16 = (v: number) => bytes.push(v & 0xff, (v >>> 8) & 0xff);
  const writeU32 = (v: number) =>
    bytes.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  writeU16(route.nodePath.length);
  writeU32(Math.round(route.departureTimeS));
  writeU16(Math.min(0xffff, Math.round(route.metrics.timeS * 10)));
  writeU16(Math.min(0xffff, Math.round(route.metrics.costInr)));
  writeU16(Math.min(0xffff, Math.round(route.metrics.hazard * 1000)));
  let previous = 0;
  for (const node of route.nodePath) {
    const delta = node - previous;
    previous = node;
    writeVarint(bytes, delta >= 0 ? delta * 2 : -delta * 2 - 1);
  }
  const out = new Uint8Array(bytes.length + 2);
  out.set(bytes, 0);
  const crc = crc16(out, out.length - 2);
  out[out.length - 2] = crc & 0xff;
  out[out.length - 1] = crc >>> 8;
  return out;
}

export function decodeRoutePacket(
  packet: Uint8Array
): Omit<RouterRoute, 'nodePath'> & { nodePath: number[] } {
  if (packet.length < 12) throw new RangeError('Route packet too short');
  const magic = packet[0] | (packet[1] << 8);
  if (magic !== ROUTE_MAGIC) throw new RangeError('Bad route packet magic');
  if (packet[2] !== ROUTE_VERSION) throw new RangeError('Unsupported route packet version');
  const expected = packet[packet.length - 2] | (packet[packet.length - 1] << 8);
  if (crc16(packet, packet.length - 2) !== expected) throw new RangeError('Route packet checksum mismatch');
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const bucket = packet[3];
  const count = view.getUint16(4, true);
  const departureTimeS = view.getUint32(6, true);
  const timeS = view.getUint16(10, true) / 10;
  const costInr = view.getUint16(12, true);
  const hazard = view.getUint16(14, true) / 1000;
  const cursor = { index: 16 };
  const nodePath: number[] = [];
  let previous = 0;
  for (let i = 0; i < count; i++) {
    const zig = readVarint(packet, cursor);
    const delta = zig % 2 === 0 ? zig / 2 : -(zig + 1) / 2;
    previous += delta;
    nodePath.push(previous);
  }
  return { nodePath, metrics: { timeS, costInr, hazard }, bucket, departureTimeS };
}

export function routePacketFits(packet: Uint8Array): boolean {
  return packet.length <= ROUTE_PACKET_LIMIT;
}

export const ROUTE_PACKET_MAX_BYTES = ROUTE_PACKET_LIMIT;

// ---------------------------------------------------------------------------
// Deterministic Himalayan corridor graph
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A deterministic NCR → Kasauli-style corridor with a hill bypass, three
 * FASTag plazas and weather/pothole hazard zones. Used by the HUD and tests.
 */
export function createHimalayanCorridorGraph(seed = 2026): RouterGraph {
  const rand = mulberry32(seed);
  const nodes: RouterNode[] = [];
  const edges: RouterEdge[] = [];
  const mainCount = 34;
  for (let i = 0; i < mainCount; i++) {
    nodes.push({
      id: `nh5-${i}`,
      x: 90 * Math.sin(i * 0.31) + (rand() - 0.5) * 12,
      z: -i * 780,
    });
  }
  // Hill bypass between main nodes 9 and 19.
  const bypassStart = nodes.length;
  for (let i = 0; i < 6; i++) {
    nodes.push({
      id: `bypass-${i}`,
      x: 260 + i * 70 + (rand() - 0.5) * 10,
      z: -(9 + (i + 1) * 1.4) * 780,
    });
  }
  nodes[8].toll = { baseDelayS: 45, peakDelayS: 260, periodS: 21_600, phaseS: 5_400 };
  nodes[21].toll = { baseDelayS: 30, peakDelayS: 180, periodS: 14_400, phaseS: 3_600 };
  nodes[29].toll = { baseDelayS: 20, peakDelayS: 120, periodS: 10_800, phaseS: 1_800 };

  const connect = (a: number, b: number, toll = 0) => {
    const na = nodes[a];
    const nb = nodes[b];
    const lengthM = Math.hypot(nb.x - na.x, nb.z - na.z);
    const hazard = rand() < 0.22 ? 0.35 + rand() * 0.5 : rand() * 0.12;
    const speedKmh = 62 + rand() * 26;
    const fuel = (lengthM / 1000) * 5.4;
    edges.push({ id: `e-${a}-${b}`, from: a, to: b, lengthM, speedKmh, fuelInr: fuel, hazard, tollInr: toll });
    edges.push({ id: `e-${b}-${a}`, from: b, to: a, lengthM, speedKmh, fuelInr: fuel, hazard, tollInr: toll });
  };
  for (let i = 0; i < mainCount - 1; i++) {
    const toll = i + 1 === 8 || i + 1 === 21 || i + 1 === 29 ? 135 : 0;
    connect(i, i + 1, toll);
  }
  connect(9, bypassStart, 0);
  for (let i = 0; i < 5; i++) connect(bypassStart + i, bypassStart + i + 1, i === 2 ? 90 : 0);
  connect(bypassStart + 5, 19, 0);
  // A short scenic dead-end spur that must never be chosen for through trips.
  const spur = nodes.length;
  nodes.push({ id: 'viewpoint-spur', x: -220, z: -14 * 780 });
  connect(14, spur, 0);
  return { nodes, edges, horizonS: 86_400, bucketCount: 4 };
}
