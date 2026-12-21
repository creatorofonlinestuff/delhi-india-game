import assert from 'node:assert/strict';
import test from 'node:test';
import { ContractionHierarchy, type WeightedEdge } from './chHierarchy';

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

function dijkstra(n: number, edges: readonly WeightedEdge[], source: number): Float64Array {
  const out: Array<Array<{ to: number; w: number }>> = Array.from({ length: n }, () => []);
  for (const e of edges) out[e.from].push({ to: e.to, w: e.weight });
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  dist[source] = 0;
  const done = new Uint8Array(n);
  for (;;) {
    let u = -1;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < n; i++) {
      if (!done[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u < 0) break;
    done[u] = 1;
    for (const e of out[u]) {
      if (dist[u] + e.w < dist[e.to]) dist[e.to] = dist[u] + e.w;
    }
  }
  return dist;
}

function randomGraph(n: number, density: number, seed: number): WeightedEdge[] {
  const rng = mulberry32(seed);
  const edges: WeightedEdge[] = [];
  for (let from = 0; from < n; from++) {
    for (let to = 0; to < n; to++) {
      if (from === to || rng() > density) continue;
      edges.push({ from, to, weight: 1 + Math.floor(rng() * 60) });
    }
  }
  return edges;
}

test('CH distance fields match Dijkstra exactly on random directed graphs', () => {
  for (const seed of [1, 7, 42, 2026]) {
    const n = 26;
    const edges = randomGraph(n, 0.16, seed);
    const ch = new ContractionHierarchy(n, edges);
    for (let source = 0; source < n; source++) {
      const expected = dijkstra(n, edges, source);
      const actual = ch.distancesFrom(source);
      for (let v = 0; v < n; v++) {
        const e = expected[v];
        const a = actual[v];
        if (Number.isFinite(e)) assert.ok(Math.abs(a - e) < 1e-9, `seed ${seed} ${source}->${v}: ${a} vs ${e}`);
        else assert.equal(a, Number.POSITIVE_INFINITY, `seed ${seed} ${source}->${v} should be unreachable`);
      }
    }
  }
});

test('CH point-to-point query agrees with the distance field', () => {
  const n = 18;
  const edges = randomGraph(n, 0.25, 99);
  const ch = new ContractionHierarchy(n, edges);
  for (let a = 0; a < n; a += 3) {
    for (let b = 0; b < n; b += 4) {
      assert.equal(ch.query(a, b), ch.distancesFrom(a)[b]);
    }
  }
});

test('disconnected components stay at infinity and self distance is zero', () => {
  const ch = new ContractionHierarchy(3, [{ from: 0, to: 1, weight: 4 }]);
  const d = ch.distancesFrom(0);
  assert.equal(d[0], 0);
  assert.equal(d[1], 4);
  assert.equal(d[2], Number.POSITIVE_INFINITY);
  assert.equal(ch.query(2, 0), Number.POSITIVE_INFINITY);
});

test('edge order and duplicate edges do not change the result', () => {
  const edges: WeightedEdge[] = [
    { from: 0, to: 1, weight: 10 },
    { from: 1, to: 2, weight: 5 },
    { from: 0, to: 2, weight: 20 },
    { from: 0, to: 1, weight: 3 },
  ];
  const shuffled = [edges[3], edges[1], edges[0], edges[2]];
  const a = new ContractionHierarchy(3, edges);
  const b = new ContractionHierarchy(3, shuffled);
  for (let s = 0; s < 3; s++) {
    assert.deepEqual(Array.from(a.distancesFrom(s)), Array.from(b.distancesFrom(s)));
  }
  assert.equal(a.query(0, 2), 8);
});

test('elimination ranks form a permutation', () => {
  const n = 20;
  const ch = new ContractionHierarchy(n, randomGraph(n, 0.2, 5));
  const seen = new Set(Array.from(ch.rank));
  assert.equal(seen.size, n);
  for (let i = 0; i < n; i++) assert.ok(ch.rank[i] >= 0 && ch.rank[i] < n);
  assert.ok(ch.shortcutCount >= 0);
});
