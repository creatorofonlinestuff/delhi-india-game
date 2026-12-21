import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  bucketForTime,
  buildTdchHierarchy,
  computeBucketEdgeMetrics,
  createHimalayanCorridorGraph,
  decodeRoutePacket,
  dominates,
  encodeRoutePacket,
  insertPareto,
  metricKey,
  queryParetoBruteForce,
  queryTdch,
  ROUTE_PACKET_MAX_BYTES,
  routePacketFits,
  tollDelayAt,
  type MetricTriple,
  type RouterGraph,
} from './tdchRouter';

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

function randomGraph(seed: number, n: number, extraEdges: number): RouterGraph {
  const rand = mulberry32(seed);
  const nodes = Array.from({ length: n }, (_, i) => ({
    id: `n${i}`,
    x: rand() * 1000,
    z: -i * 500,
    toll:
      i > 0 && i < n - 1 && rand() < 0.3
        ? { baseDelayS: 20, peakDelayS: 150, periodS: 7200, phaseS: rand() * 7200 }
        : undefined,
  }));
  const edges = [];
  for (let i = 0; i < n - 1; i++) {
    const lengthM = 300 + rand() * 900;
    const speedKmh = 45 + rand() * 45;
    const hazard = rand() * 0.6;
    const fuelInr = (lengthM / 1000) * 5;
    const tollInr = nodes[i + 1].toll ? 80 : 0;
    edges.push({ from: i, to: i + 1, lengthM, speedKmh, hazard, fuelInr, tollInr });
    edges.push({ from: i + 1, to: i, lengthM, speedKmh, hazard, fuelInr, tollInr });
  }
  for (let e = 0; e < extraEdges; e++) {
    const a = Math.floor(rand() * n);
    const b = Math.floor(rand() * n);
    if (a === b) continue;
    const lengthM = 200 + rand() * 1200;
    edges.push({
      from: a,
      to: b,
      lengthM,
      speedKmh: 40 + rand() * 50,
      hazard: rand() * 0.8,
      fuelInr: (lengthM / 1000) * 5,
      tollInr: 0,
    });
  }
  return { nodes, edges, horizonS: 86_400, bucketCount: 3 };
}

function frontKeys(routes: Array<{ metrics: MetricTriple }>): string[] {
  return routes.map((r) => metricKey(r.metrics)).sort();
}

function pathMetrics(graph: RouterGraph, path: number[], bucketMidS: number): MetricTriple | null {
  const metrics = computeBucketEdgeMetrics(graph, bucketMidS);
  let total = { timeS: 0, costInr: 0, hazard: 0 };
  for (let i = 0; i < path.length - 1; i++) {
    const edgeIndex = graph.edges.findIndex(
      (e) => e.from === path[i] && e.to === path[i + 1]
    );
    if (edgeIndex < 0) return null;
    total = {
      timeS: total.timeS + metrics[edgeIndex].timeS,
      costInr: total.costInr + metrics[edgeIndex].costInr,
      hazard: total.hazard + metrics[edgeIndex].hazard,
    };
  }
  return total;
}

describe('TDCH Pareto router', () => {
  it('orders metrics by Pareto dominance', () => {
    const a = { timeS: 10, costInr: 5, hazard: 1 };
    const b = { timeS: 12, costInr: 6, hazard: 1 };
    assert.equal(dominates(a, b), true);
    assert.equal(dominates(b, a), false);
    assert.equal(dominates(a, { ...a }), false, 'equal points do not strictly dominate');
    const set: Array<{ metrics: MetricTriple }> = [];
    assert.equal(insertPareto(set, { metrics: a }), true);
    assert.equal(insertPareto(set, { metrics: b }), false);
    assert.equal(insertPareto(set, { metrics: { timeS: 8, costInr: 9, hazard: 0.5 } }), true);
    assert.equal(set.length, 2);
  });

  it('keeps FASTag delay inside base and peak bounds over the cycle', () => {
    const profile = { baseDelayS: 30, peakDelayS: 120, periodS: 3600, phaseS: 450 };
    for (let t = 0; t < 7200; t += 137) {
      const d = tollDelayAt(profile, t);
      assert.ok(d >= 29.999 && d <= 150.001, `delay ${d} at ${t}`);
    }
    assert.equal(tollDelayAt(undefined, 100), 0);
  });

  it('matches exact Pareto fronts on random small graphs', () => {
    for (const seed of [7, 21, 99]) {
      const graph = randomGraph(seed, 9, 6);
      const hierarchy = buildTdchHierarchy(graph);
      for (let bucket = 0; bucket < graph.bucketCount!; bucket++) {
        const departure = (bucket + 0.5) * (86_400 / graph.bucketCount!);
        const fast = queryTdch(hierarchy, 0, graph.nodes.length - 1, departure);
        const exact = queryParetoBruteForce(graph, 0, graph.nodes.length - 1, departure);
        if (exact.length === 0) {
          assert.equal(fast.length, 0);
          continue;
        }
        assert.ok(fast.length > 0, `seed ${seed} bucket ${bucket} returned nothing`);
        assert.deepEqual(frontKeys(fast), frontKeys(exact), `seed ${seed} bucket ${bucket}`);
      }
    }
  });

  it('returns realisable corridor routes and matches the exact front', () => {
    const graph = createHimalayanCorridorGraph(11);
    const hierarchy = buildTdchHierarchy(graph);
    const departure = 7 * 3600 + 1200;
    const routes = queryTdch(hierarchy, 0, 33, departure);
    const exact = queryParetoBruteForce(graph, 0, 33, departure);
    assert.ok(routes.length >= 1);
    assert.deepEqual(frontKeys(routes), frontKeys(exact));
    const mid = bucketForTime(graph, departure).bucketMidS;
    for (const route of routes) {
      assert.equal(route.nodePath[0], 0);
      assert.equal(route.nodePath[route.nodePath.length - 1], 33);
      const summed = pathMetrics(graph, route.nodePath, mid);
      assert.ok(summed, 'every hop must be a real road edge');
      assert.ok(Math.abs(summed.timeS - route.metrics.timeS) < 1e-6);
      assert.ok(Math.abs(summed.costInr - route.metrics.costInr) < 1e-6);
      assert.ok(Math.abs(summed.hazard - route.metrics.hazard) < 1e-6);
    }
  });

  it('packages a full corridor route in well under 2.5 KB and round-trips it', () => {
    const graph = createHimalayanCorridorGraph(5);
    const hierarchy = buildTdchHierarchy(graph);
    const routes = queryTdch(hierarchy, 0, 33, 16 * 3600);
    assert.ok(routes.length > 0);
    for (const route of routes) {
      const packet = encodeRoutePacket(route);
      assert.ok(routePacketFits(packet), `${packet.length} bytes`);
      assert.ok(packet.length < 256, `expected a compact packet, got ${packet.length}`);
      const decoded = decodeRoutePacket(packet);
      assert.deepEqual(decoded.nodePath, route.nodePath);
      assert.equal(decoded.bucket, route.bucket);
      assert.ok(Math.abs(decoded.metrics.timeS - route.metrics.timeS) <= 0.05);
      assert.ok(Math.abs(decoded.metrics.costInr - route.metrics.costInr) <= 0.5);
      assert.ok(Math.abs(decoded.metrics.hazard - route.metrics.hazard) <= 0.001);
      packet[packet.length - 3] ^= 0xff;
      assert.throws(() => decodeRoutePacket(packet), /checksum/);
    }
    assert.equal(ROUTE_PACKET_MAX_BYTES, 2560);
  });

  it('queries the corridor Pareto front in under 5 ms on average', () => {
    const graph = createHimalayanCorridorGraph(3);
    const hierarchy = buildTdchHierarchy(graph);
    // Warm caches.
    for (let i = 0; i < 5; i++) queryTdch(hierarchy, 0, 33, i * 9000);
    const runs = 25;
    const start = performance.now();
    for (let i = 0; i < runs; i++) queryTdch(hierarchy, 0, 33, i * 3600);
    const average = (performance.now() - start) / runs;
    assert.ok(average < 5, `average query ${average.toFixed(3)} ms`);
  });

  it('is deterministic and keeps the hierarchy order consistent', () => {
    const graph = createHimalayanCorridorGraph(8);
    const a = buildTdchHierarchy(graph);
    const b = buildTdchHierarchy(graph);
    assert.deepEqual(a.order, b.order);
    assert.equal(a.stats.shortcutLabels, b.stats.shortcutLabels);
    assert.equal(new Set(a.order).size, graph.nodes.length);
    assert.deepEqual(
      frontKeys(queryTdch(a, 0, 33, 12 * 3600)),
      frontKeys(queryTdch(b, 0, 33, 12 * 3600))
    );
  });
});
