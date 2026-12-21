import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeParetoRoutes,
  encodeParetoRoutes,
  FifoTravelTime,
  ParetoRouter,
  SECONDS_PER_DAY,
  type RouteEdgeSpec,
} from './paretoRouter';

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

test('FIFO projection makes an adversarial congestion dip non-decreasing', () => {
  const profile = new FifoTravelTime(600, [
    { hour: 7, factor: 2.2 },
    { hour: 9, factor: 0.35 },
    { hour: 18, factor: 2.6 },
  ]);
  assert.ok(profile.isFifo());
  let previous = -Infinity;
  for (let t = 0; t < SECONDS_PER_DAY * 2; t += 120) {
    const arrival = profile.arrivalAt(t);
    assert.ok(arrival + 1e-6 >= previous, `arrival dropped at t=${t}`);
    assert.ok(arrival >= t - 1e-9);
    previous = arrival;
  }
});

test('congestion is time dependent but periodic', () => {
  const profile = new FifoTravelTime(600, [
    { hour: 3, factor: 1 },
    { hour: 18, factor: 2.4 },
  ]);
  const morning = profile.travelTimeAt(3 * 3600);
  const evening = profile.travelTimeAt(18 * 3600);
  assert.ok(evening > morning + 300);
  assert.ok(Math.abs(profile.arrivalAt(3 * 3600 + SECONDS_PER_DAY) - (profile.arrivalAt(3 * 3600) + SECONDS_PER_DAY)) < 1e-6);
});

function bruteForceFront(
  nodeCount: number,
  specs: readonly RouteEdgeSpec[],
  from: number,
  to: number,
  departureS: number
): Array<{ timeS: number; cost: number; hazard: number }> {
  const profiles = specs.map((s) => new FifoTravelTime((s.distanceKm / s.freeFlowKmh) * 3600, s.congestion ?? []));
  const out: number[][] = Array.from({ length: nodeCount }, () => []);
  specs.forEach((s, i) => out[s.from].push(i));
  const results: Array<{ timeS: number; cost: number; hazard: number }> = [];
  const visited = new Set<number>([from]);
  const walk = (node: number, timeS: number, cost: number, hazard: number): void => {
    if (node === to) {
      results.push({ timeS, cost, hazard });
      return;
    }
    for (const edgeIndex of out[node]) {
      const spec = specs[edgeIndex];
      if (visited.has(spec.to)) continue;
      visited.add(spec.to);
      walk(
        spec.to,
        profiles[edgeIndex].arrivalAt(timeS),
        cost + spec.tollCostInr,
        Math.min(1, hazard + spec.hazard)
      );
      visited.delete(spec.to);
    }
  };
  walk(from, departureS, 0, 0);
  const front: Array<{ timeS: number; cost: number; hazard: number }> = [];
  for (const candidate of results) {
    const dominated = front.some(
      (other) =>
        other.timeS <= candidate.timeS + 1e-6 &&
        other.cost <= candidate.cost + 1e-6 &&
        other.hazard <= candidate.hazard + 1e-6
    );
    if (dominated) continue;
    for (let i = front.length - 1; i >= 0; i--) {
      const other = front[i];
      if (
        candidate.timeS <= other.timeS + 1e-6 &&
        candidate.cost <= other.cost + 1e-6 &&
        candidate.hazard <= other.hazard + 1e-6
      ) {
        front.splice(i, 1);
      }
    }
    front.push(candidate);
  }
  return front;
}

function compareFronts(
  actual: Array<{ timeS: number; tollCostInr: number; hazard: number }>,
  expected: Array<{ timeS: number; cost: number; hazard: number }>
): void {
  const key = (v: { timeS: number; cost: number; hazard: number }) =>
    `${v.timeS.toFixed(2)}|${v.cost.toFixed(2)}|${v.hazard.toFixed(4)}`;
  const actualSet = new Set(actual.map((r) => key({ timeS: r.timeS, cost: r.tollCostInr, hazard: r.hazard })));
  const expectedSet = new Set(expected.map(key));
  assert.deepEqual([...actualSet].sort(), [...expectedSet].sort());
}

const corridor: RouteEdgeSpec[] = [
  { from: 0, to: 1, distanceKm: 40, freeFlowKmh: 100, tollCostInr: 90, hazard: 0.05, congestion: [{ hour: 8, factor: 1.9 }, { hour: 20, factor: 0.9 }] },
  { from: 1, to: 3, distanceKm: 42, freeFlowKmh: 90, tollCostInr: 60, hazard: 0.08 },
  { from: 0, to: 2, distanceKm: 46, freeFlowKmh: 80, tollCostInr: 0, hazard: 0.18 },
  { from: 2, to: 3, distanceKm: 40, freeFlowKmh: 72, tollCostInr: 20, hazard: 0.22 },
  { from: 1, to: 2, distanceKm: 12, freeFlowKmh: 55, tollCostInr: 0, hazard: 0.06 },
  { from: 0, to: 3, distanceKm: 120, freeFlowKmh: 110, tollCostInr: 180, hazard: 0.03, congestion: [{ hour: 9, factor: 2.4 }] },
];

test('Pareto front matches exhaustive simple-path enumeration', () => {
  const router = new ParetoRouter(4, corridor);
  for (const departureS of [3 * 3600, 8 * 3600, 19 * 3600]) {
    const routes = router.query({ from: 0, to: 3, departureS });
    const brute = bruteForceFront(4, corridor, 0, 3, departureS);
    compareFronts(routes, brute);
    assert.ok(routes.length >= 2, `expected multiple trade-offs, got ${routes.length}`);
  }
});

test('Pareto front stays exact on random directed graphs', () => {
  const rng = mulberry32(2026);
  for (let trial = 0; trial < 6; trial++) {
    const n = 5;
    const specs: RouteEdgeSpec[] = [];
    for (let from = 0; from < n; from++) {
      for (let to = 0; to < n; to++) {
        if (from === to || rng() > 0.45) continue;
        specs.push({
          from,
          to,
          distanceKm: 5 + rng() * 40,
          freeFlowKmh: 45 + rng() * 65,
          tollCostInr: Math.round(rng() * 120),
          hazard: rng() * 0.4,
          congestion: rng() > 0.5 ? [{ hour: 8 + rng() * 2, factor: 1.2 + rng() }] : undefined,
        });
      }
    }
    if (specs.length === 0) continue;
    const router = new ParetoRouter(n, specs);
    const routes = router.query({ from: 0, to: n - 1, departureS: 7 * 3600 });
    const brute = bruteForceFront(n, specs, 0, n - 1, 7 * 3600);
    compareFronts(routes, brute);
  }
});

test('returned routes are internally consistent and non-dominated', () => {
  const router = new ParetoRouter(4, corridor);
  const routes = router.query({ from: 0, to: 3, departureS: 8 * 3600 });
  for (const route of routes) {
    assert.equal(route.nodes[0], 0);
    assert.equal(route.nodes[route.nodes.length - 1], 3);
    assert.equal(route.edges.length, route.nodes.length - 1);
    assert.ok(route.travelTimeS > 0);
    assert.ok(route.hazard >= 0 && route.hazard <= 1);
    assert.ok(route.tollCostInr >= 0);
    assert.ok(route.label.length > 0);
  }
  for (let i = 0; i < routes.length; i++) {
    for (let j = 0; j < routes.length; j++) {
      if (i === j) continue;
      const a = routes[i];
      const b = routes[j];
      const dominated =
        b.timeS <= a.timeS && b.tollCostInr <= a.tollCostInr && b.hazard <= a.hazard &&
        (b.timeS < a.timeS || b.tollCostInr < a.tollCostInr || b.hazard < a.hazard);
      assert.ok(!dominated, `route ${i} is dominated by route ${j}`);
    }
  }
});

test('the CH heuristic is admissible against real travel times', () => {
  const router = new ParetoRouter(4, corridor);
  const h = router.heuristicTo(3);
  const routes = router.query({ from: 0, to: 3, departureS: 8 * 3600 });
  for (const route of routes) {
    assert.ok(h[0] <= route.travelTimeS + 1e-6, `h ${h[0]} > actual ${route.travelTimeS}`);
  }
});

test('same query is deterministic and midnight returns the same front shape', () => {
  const router = new ParetoRouter(4, corridor);
  const a = router.query({ from: 0, to: 3, departureS: 9 * 3600 });
  const b = router.query({ from: 0, to: 3, departureS: 9 * 3600 });
  assert.deepEqual(a, b);
  const early = router.query({ from: 0, to: 3, departureS: 3 * 3600 });
  const rush = router.query({ from: 0, to: 3, departureS: 8 * 3600 });
  const fastest = (routes: typeof a) => Math.min(...routes.map((r) => r.travelTimeS));
  assert.ok(fastest(rush) > fastest(early), 'rush hour should be slower than 3 am');
});

test('compact payload round-trips and stays well under 2.5 KB', () => {
  const router = new ParetoRouter(4, corridor);
  const routes = router.query({ from: 0, to: 3, departureS: 8 * 3600 });
  const bytes = encodeParetoRoutes(routes);
  assert.ok(bytes.length < 2500, `${bytes.length} bytes`);
  const decoded = decodeParetoRoutes(bytes);
  assert.equal(decoded.length, routes.length);
  for (let i = 0; i < routes.length; i++) {
    assert.deepEqual(decoded[i].nodes, routes[i].nodes);
    assert.ok(Math.abs(decoded[i].timeS - routes[i].timeS) < 0.5);
    assert.ok(Math.abs(decoded[i].tollCostInr - routes[i].tollCostInr) < 0.5);
    assert.equal(decoded[i].category, routes[i].category);
  }
});

test('unroutable pairs and out-of-range nodes return an empty front', () => {
  const router = new ParetoRouter(4, corridor);
  assert.deepEqual(router.query({ from: 3, to: 0, departureS: 0 }), []);
  assert.deepEqual(router.query({ from: -1, to: 3, departureS: 0 }), []);
  assert.deepEqual(router.query({ from: 0, to: 9, departureS: 0 }), []);
});
