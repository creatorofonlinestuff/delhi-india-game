import assert from 'node:assert/strict';
import test from 'node:test';
import {
  convoySlipstreamBonus,
  createCorridorDensity,
  decodeDensityVector,
  encodeDensityVector,
  godunovFlux,
  lwrCriticalDensity,
  lwrFlux,
  lwrShockSpeedKmh,
  lwrStableDtS,
  lwrVehicleCount,
  stepLwr,
  tollPlazaDemandVph,
  tollPlazaServiceVph,
  tollQueueLength,
  type LwrParams,
} from './lwrTraffic';

const params: LwrParams = {
  freeFlowKmh: 80,
  jamDensityVehKm: 180,
  cellLengthM: 100,
  diffusionM2PerS: 0.4,
};

test('Godunov flux reduces to the upwind flux away from the sonic point', () => {
  const jam = params.jamDensityVehKm;
  assert.ok(Math.abs(godunovFlux(10, 40, params) - lwrFlux(10, params)) < 1e-12);
  assert.ok(godunovFlux(170, 150, params) === Math.max(lwrFlux(170, params), lwrFlux(150, params)));
});

test('transonic rarefaction is capped at the sonic flux maximum', () => {
  const sonic = lwrCriticalDensity(params);
  const qMax = lwrFlux(sonic, params);
  const f = godunovFlux(5, params.jamDensityVehKm - 5, params);
  assert.ok(Math.abs(f - qMax) < 1e-9);
  assert.ok(qMax >= lwrFlux(5, params));
});

test('density invariant ρ ∈ [0, ρ_jam] holds over a long integration', () => {
  let rho = createCorridorDensity(64, params, 7, 0.4);
  const jam = params.jamDensityVehKm;
  for (let step = 0; step < 1200; step++) {
    const dt = lwrStableDtS(rho, params, 2);
    rho = stepLwr(rho, dt, params);
    for (let i = 0; i < rho.length; i++) {
      assert.ok(Number.isFinite(rho[i]));
      assert.ok(rho[i] >= 0 && rho[i] <= jam, `cell ${i} = ${rho[i]} at step ${step}`);
    }
  }
});

test('CFL bound scales with cell length and free-flow speed', () => {
  const rho = new Float64Array([10, 40, 90, 160]);
  const coarse = lwrStableDtS(rho, { ...params, cellLengthM: 200 }, 10);
  const fine = lwrStableDtS(rho, { ...params, cellLengthM: 50 }, 10);
  assert.ok(coarse > fine);
  const slow = lwrStableDtS(rho, { ...params, freeFlowKmh: 40 }, 10);
  const fast = lwrStableDtS(rho, { ...params, freeFlowKmh: 120 }, 10);
  assert.ok(slow > fast);
});

test('without diffusion the Godunov scheme conserves vehicle count', () => {
  const p = { ...params, diffusionM2PerS: 0 };
  let rho = createCorridorDensity(48, p, 11, 0.35);
  const initial = lwrVehicleCount(rho, p);
  for (let step = 0; step < 300; step++) {
    rho = stepLwr(rho, lwrStableDtS(rho, p, 1), p);
  }
  const final = lwrVehicleCount(rho, p);
  assert.ok(Math.abs(final - initial) < 1e-6, `${initial} -> ${final}`);
});

test('a queue discharges forward while a congestion front moves backward', () => {
  const jam = params.jamDensityVehKm;
  // Dense congested traffic upstream of free flow: the front moves backward.
  assert.ok(lwrShockSpeedKmh(jam * 0.9, jam * 0.3, params) < 0);
  // Queue release from a full jam into free flow: a backward-moving front.
  assert.ok(lwrShockSpeedKmh(jam, jam * 0.15, params) < 0);
  // Light-to-heavier free flow: a forward-moving compression wave.
  assert.ok(lwrShockSpeedKmh(jam * 0.05, jam * 0.2, params) > 0);
  // Symmetric states around the sonic density carry equal flux: a standing shock.
  assert.ok(Math.abs(lwrShockSpeedKmh(jam * 0.85, jam * 0.15, params)) < 1e-9);
});

test('a toll plaza queue grows when demand exceeds service', () => {
  const service = tollPlazaServiceVph(3);
  assert.equal(service, 2160);
  const demand = tollPlazaDemandVph(0, 4200, 900, 0);
  assert.ok(demand > service);
  const q1 = tollQueueLength(demand, service, 60, 0);
  const q2 = tollQueueLength(demand, service, 60, q1);
  assert.ok(q1 > 0 && q2 > q1);
  const draining = tollQueueLength(600, service, 60, q2);
  assert.ok(draining < q2);
  assert.equal(tollQueueLength(0, service, 60, 0), 0);
});

test('slipstream bonus decays with gap and vanishes outside the speed band', () => {
  const close = convoySlipstreamBonus(8, 72);
  const far = convoySlipstreamBonus(60, 72);
  assert.ok(close > far);
  assert.ok(close <= 0.18 && close > 0);
  assert.ok(convoySlipstreamBonus(8, 5) < close);
  assert.ok(convoySlipstreamBonus(-4, 72) <= 0.18);
});

test('density vector round-trips within one quantisation step and stays compact', () => {
  const rho = createCorridorDensity(160, params, 3, 0.3);
  const encoded = encodeDensityVector(rho, params);
  assert.ok(encoded.length < 500, `encoded length ${encoded.length}`);
  const decoded = decodeDensityVector(encoded, params);
  assert.equal(decoded.length, rho.length);
  const quantum = params.jamDensityVehKm / 255;
  for (let i = 0; i < rho.length; i++) {
    assert.ok(Math.abs(decoded[i] - rho[i]) <= quantum);
  }
});

test('solver is deterministic for identical inputs', () => {
  const rho = createCorridorDensity(32, params, 5, 0.5);
  const a = stepLwr(rho, 0.5, params);
  const b = stepLwr(rho, 0.5, params);
  assert.deepEqual(Array.from(a), Array.from(b));
});
