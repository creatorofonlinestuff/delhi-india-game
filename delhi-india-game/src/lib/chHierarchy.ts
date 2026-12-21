/**
 * Contraction Hierarchies (CH) for directed weighted graphs.
 *
 * Nodes are eliminated in order of their edge-difference score; eliminating a
 * node inserts shortcut edges wherever no witness path of equal-or-shorter
 * length already exists. The resulting hierarchy answers shortest paths by
 * searching only upward edges, then sweeping downward in rank order (PHAST).
 *
 * In this project the hierarchy is used two ways:
 *  - `distancesFrom(source)` gives an exact free-flow distance field that is an
 *    admissible, consistent A* heuristic for the time-dependent Pareto router.
 *  - `query(a, b)` is the point-to-point variant.
 *
 * Deterministic: ties in the elimination order break on node id.
 */

export interface WeightedEdge {
  from: number;
  to: number;
  weight: number;
}

class MinHeap<T> {
  private readonly items: T[] = [];
  constructor(private readonly less: (a: T, b: T) => boolean) {}

  get size(): number {
    return this.items.length;
  }

  push(value: T): void {
    this.items.push(value);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(this.items[i], this.items[parent])) break;
      [this.items[i], this.items[parent]] = [this.items[parent], this.items[i]];
      i = parent;
    }
  }

  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop() as T;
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
}

interface QueueEntry {
  node: number;
  distance: number;
}

const queueLess = (a: QueueEntry, b: QueueEntry): boolean =>
  a.distance !== b.distance ? a.distance < b.distance : a.node < b.node;

export class ContractionHierarchy {
  readonly nodeCount: number;
  readonly rank: Int32Array;
  private readonly up: Array<Array<{ to: number; w: number }>>;
  private readonly down: Array<Array<{ to: number; w: number }>>;
  readonly shortcutCount: number;

  constructor(nodeCount: number, edges: readonly WeightedEdge[]) {
    this.nodeCount = Math.max(0, nodeCount);
    const n = this.nodeCount;
    const out: Array<Map<number, number>> = Array.from({ length: n }, () => new Map());
    const inn: Array<Map<number, number>> = Array.from({ length: n }, () => new Map());
    const finalOut: Array<Map<number, number>> = Array.from({ length: n }, () => new Map());
    for (const edge of edges) {
      if (edge.from < 0 || edge.from >= n || edge.to < 0 || edge.to >= n) continue;
      if (!Number.isFinite(edge.weight) || edge.weight < 0) continue;
      const existing = out[edge.from].get(edge.to);
      if (existing === undefined || edge.weight < existing) {
        out[edge.from].set(edge.to, edge.weight);
        inn[edge.to].set(edge.from, edge.weight);
        finalOut[edge.from].set(edge.to, edge.weight);
      }
    }

    this.rank = new Int32Array(n).fill(-1);
    const active = new Uint8Array(n).fill(1);
    const score = (v: number): number => {
      const inDeg = inn[v].size;
      const outDeg = out[v].size;
      return inDeg * outDeg - inDeg - outDeg;
    };

    let shortcuts = 0;
    let nextRank = 0;
    for (let contraction = 0; contraction < n; contraction++) {
      let best = -1;
      let bestScore = Number.POSITIVE_INFINITY;
      for (let v = 0; v < n; v++) {
        if (!active[v]) continue;
        const s = score(v);
        if (s < bestScore) {
          bestScore = s;
          best = v;
        }
      }
      if (best < 0) break;
      const v = best;
      for (const [u, wu] of inn[v]) {
        for (const [w, wv] of out[v]) {
          if (u === w) continue;
          const via = wu + wv;
          const direct = out[u].get(w);
          if (direct !== undefined && direct <= via) continue;
          if (this.witnessDistance(out, u, w, via, v) <= via) continue;
          out[u].set(w, via);
          inn[w].set(u, via);
          const known = finalOut[u].get(w);
          if (known === undefined || via < known) {
            finalOut[u].set(w, via);
            shortcuts += 1;
          }
        }
      }
      active[v] = 0;
      this.rank[v] = nextRank++;
      for (const u of inn[v].keys()) out[u].delete(v);
      for (const w of out[v].keys()) inn[w].delete(v);
      inn[v].clear();
      out[v].clear();
    }
    // Nodes never picked (should not happen) keep the tail ranks.
    for (let v = 0; v < n; v++) if (this.rank[v] < 0) this.rank[v] = nextRank++;

    this.shortcutCount = shortcuts;
    this.up = Array.from({ length: n }, () => []);
    this.down = Array.from({ length: n }, () => []);
    for (let u = 0; u < n; u++) {
      for (const [v, w] of finalOut[u]) {
        if (this.rank[u] < this.rank[v]) this.up[u].push({ to: v, w });
        else this.down[u].push({ to: v, w });
      }
    }
  }

  private witnessDistance(
    out: ReadonlyArray<Map<number, number>>,
    source: number,
    target: number,
    limit: number,
    banned: number
  ): number {
    const dist = new Map<number, number>([[source, 0]]);
    const heap = new MinHeap<QueueEntry>(queueLess);
    heap.push({ node: source, distance: 0 });
    while (heap.size > 0) {
      const current = heap.pop() as QueueEntry;
      if (current.distance > (dist.get(current.node) ?? Number.POSITIVE_INFINITY)) continue;
      if (current.node === target) return current.distance;
      if (current.distance > limit) return Number.POSITIVE_INFINITY;
      for (const [next, weight] of out[current.node]) {
        if (next === banned) continue;
        const nd = current.distance + weight;
        if (nd > limit) continue;
        if (nd < (dist.get(next) ?? Number.POSITIVE_INFINITY)) {
          dist.set(next, nd);
          heap.push({ node: next, distance: nd });
        }
      }
    }
    return Number.POSITIVE_INFINITY;
  }

  /**
   * Exact one-to-all shortest distances by PHAST: upward Dijkstra from the
   * source, then a downward sweep in decreasing rank order.
   */
  distancesFrom(source: number): Float64Array {
    const n = this.nodeCount;
    const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
    if (source < 0 || source >= n) return dist;
    dist[source] = 0;
    const heap = new MinHeap<QueueEntry>(queueLess);
    heap.push({ node: source, distance: 0 });
    while (heap.size > 0) {
      const current = heap.pop() as QueueEntry;
      if (current.distance > dist[current.node]) continue;
      for (const edge of this.up[current.node]) {
        const nd = current.distance + edge.w;
        if (nd < dist[edge.to]) {
          dist[edge.to] = nd;
          heap.push({ node: edge.to, distance: nd });
        }
      }
    }
    const order = Array.from({ length: n }, (_, i) => i).sort(
      (a, b) => this.rank[b] - this.rank[a]
    );
    for (const node of order) {
      const d = dist[node];
      if (!Number.isFinite(d)) continue;
      for (const edge of this.down[node]) {
        const nd = d + edge.w;
        if (nd < dist[edge.to]) dist[edge.to] = nd;
      }
    }
    return dist;
  }

  query(from: number, to: number): number {
    return this.distancesFrom(from)[to] ?? Number.POSITIVE_INFINITY;
  }
}
