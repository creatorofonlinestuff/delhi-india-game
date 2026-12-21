import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  convoySlipstreamBonus,
  createCorridorDensity,
  decodeDensityVector,
  densityVectorBytes,
  encodeDensityVector,
  godunovFlux,
  lwrCapacityVph,
  lwrCriticalDensity,
  lwrFlux,
  lwrShockSpeedKmh,
  lwrStableDtS,
  lwrWaveSpeed,
  meanFieldHamiltonian,
  meanFieldSlipstreamBonus,
  solveMeanFieldTollGame,
  stepLwrOpen,
  stepLwrPeriodic,
  tollQueueDelayS,
  trackTollShockwave,
  DEFAULT_LWR_PARAMS,
  DEFAULT_MEAN_FIELD_TOLL,
} from './lwrTraffic';

const P = DEFAULT_LWR_PARAMS;

describe('LWR hydrodynamics and mean-field toll game', () => {
  it('has a concave Greenshields fundamental diagram', () => {
    assert.equal(lwrFlux(0, P), 0);
    assert.ok(Math.abs(lwrFlux(P.jamDensityVehKm, P)) < 1e-9);
    assert.ok(Math.abs(lwrCriticalDensity(P) - P.jamDensityVehKm / 2) < 1e-9);
    assert.ok(Math.abs(lwrFlux(lwrCriticalDensity(P), P) - lwrCapacityVph(P)) < 1e-6);
    let previous = -1;
    for (let r = 0; r <= P.jamDensityVehKm; r += 7) {
      const q = lwrFlux(r, P);
      if (r < lwrCriticalDensity(P)) assert.ok(q > previous);
      previous = q;
    }
  });

  it('conserves vehicles with periodic Godunov updates', () => {
    const rho = createCorridorDensity(96, P, 17);
    let current = rho;
    const initial = current.reduce((a, b) => a + b, 0);
    for (let i = 0; i < 120; i++) {
      current = stepLwrPeriodic(current, lwrStableDtS(current, P), P);
      for (const r of current) assert.ok(r >= 0 && r <= P.jamDensityVehKm);
    }
    const final = current.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(final - initial) / initial < 1e-6, `mass drift ${initial} -> ${final}`);
  });

  it('keeps open-boundary densities inside the invariant interval', () => {
    let rho = createCorridorDensity(72, P, 4);
    for (let i = 0; i < 80; i++) {
      rho = stepLwrOpen(rho, lwrStableDtS(rho, P), P, {
        upstreamDemandVph: 2600,
        downstreamCapacityVph: 1800,
      });
      for (const r of rho) assert.ok(Number.isFinite(r) && r >= 0 && r <= P.jamDensityVehKm);
    }
  });

  it('caps the interface flux at the receiving cell supply', () => {
    assert.ok(Math.abs(godunovFlux(20, 30, P) - lwrFlux(20, P)) < 1e-9);
    assert.ok(Math.abs(godunovFlux(140, 150, P) - lwrFlux(150, P)) < 1e-9);
    // Transonic rarefaction: the mathematical fan reaches the sonic flux, but
    // the receiving cell can only accept its supply.
    const transonic = godunovFlux(60, 120, P);
    assert.ok(Math.abs(transonic - lwrFlux(120, P)) < 1e-9);
    assert.ok(transonic <= lwrCapacityVph(P));
  });

  it('computes a stable CFL step', () => {
    const dt = lwrStableDtS(new Float64Array(40).fill(P.jamDensityVehKm * 0.5), P, 5);
    assert.ok(dt > 0 && dt <= 5);
    const shortCells = lwrStableDtS(new Float64Array(40).fill(20), { ...P, cellLengthM: 30 }, 5);
    assert.ok(shortCells < dt);
  });

  it('converges the mean-field toll fixed point', () => {
    const result = solveMeanFieldTollGame();
    assert.ok(result.iterations >= 1);
    assert.ok(result.residual < 0.05, `residual ${result.residual}`);
    assert.ok(result.thetaMain > 0.02 && result.thetaMain < 0.98);
    assert.ok(result.queueVehicles >= 0);
    assert.ok(result.queueDelayS >= 0);
    assert.ok(Number.isFinite(result.mainCostInr) && Number.isFinite(result.altCostInr));
    assert.ok(result.rho.length === DEFAULT_MEAN_FIELD_TOLL.cells);
    for (const r of result.rho) assert.ok(r >= 0 && r <= DEFAULT_MEAN_FIELD_TOLL.jamDensityVehKm);
    assert.ok(result.meanSpeedKmh >= 0 && result.meanSpeedKmh <= DEFAULT_MEAN_FIELD_TOLL.freeFlowKmh);
    assert.ok(result.capacityVph > 0);
    assert.ok(result.shockwaveFrontCell >= 0 && result.shockwaveFrontCell < result.rho.length);
  });

  it('diverts more traffic when the alternate route is faster', () => {
    const fastAlt = solveMeanFieldTollGame({ ...DEFAULT_MEAN_FIELD_TOLL, altRouteMin: 8 });
    const slowAlt = solveMeanFieldTollGame({ ...DEFAULT_MEAN_FIELD_TOLL, altRouteMin: 240 });
    assert.ok(fastAlt.thetaMain < slowAlt.thetaMain, `${fastAlt.thetaMain} vs ${slowAlt.thetaMain}`);
    assert.ok(slowAlt.thetaMain > 0.5);
  });

  it('grows a backward-moving toll shockwave under oversaturated demand', () => {
    const { frontCells, shockSpeedKmh } = trackTollShockwave();
    assert.equal(frontCells.length, 12);
    const firstHalf = frontCells.slice(0, 4).reduce((a, b) => a + b, 0) / 4;
    const lastHalf = frontCells.slice(-4).reduce((a, b) => a + b, 0) / 4;
    assert.ok(lastHalf <= firstHalf + 0.5, `front moved downstream: ${frontCells.join(',')}`);
    assert.ok(shockSpeedKmh <= 0.001, `shock speed ${shockSpeedKmh}`);
  });

  it('computes toll queue delay from queue length and service rate', () => {
    assert.equal(tollQueueDelayS(0, 2880), 0);
    assert.ok(Math.abs(tollQueueDelayS(80, 2880) - 100) < 1e-9);
    assert.ok(tollQueueDelayS(80, 2880) > tollQueueDelayS(40, 2880));
  });

  it('solves the mean-field Hamiltonian over the feasible speed set', () => {
    const free = meanFieldHamiltonian(10, 0.01, P);
    const congested = meanFieldHamiltonian(P.jamDensityVehKm * 0.85, 0.01, P);
    assert.ok(free.speedKmh > congested.speedKmh);
    assert.ok(Number.isFinite(free.hamiltonian) && Number.isFinite(congested.hamiltonian));
    assert.ok(congested.speedKmh <= P.freeFlowKmh);
    // A large positive shadow price pushes the driver faster.
    const priced = meanFieldHamiltonian(P.jamDensityVehKm * 0.3, 0.5, P);
    const unpriced = meanFieldHamiltonian(P.jamDensityVehKm * 0.3, 0, P);
    assert.ok(priced.speedKmh >= unpriced.speedKmh);
  });

  it('rewards convoy slipstream near the drafting sweet spot', () => {
    const close = convoySlipstreamBonus(8, 72);
    const far = convoySlipstreamBonus(60, 72);
    assert.ok(close > far);
    assert.ok(close <= 0.18);
    assert.ok(convoySlipstreamBonus(8, 72) > convoySlipstreamBonus(8, 20));
    assert.ok(convoySlipstreamBonus(8, 72) > convoySlipstreamBonus(8, 130));
    assert.ok(meanFieldSlipstreamBonus(80, 160, 72) >= meanFieldSlipstreamBonus(2, 160, 72));
    assert.ok(meanFieldSlipstreamBonus(158, 160, 72) < meanFieldSlipstreamBonus(80, 160, 72));
  });

  it('packages a full density vector under 500 bytes', () => {
    const rho = createCorridorDensity(256, P, 9);
    const packet = encodeDensityVector(rho, P.jamDensityVehKm);
    assert.ok(packet.length < 500, `${packet.length} chars`);
    assert.ok(densityVectorBytes(256) < 500);
    const decoded = decodeDensityVector(packet, P.jamDensityVehKm);
    assert.equal(decoded.length, 256);
    const quantum = P.jamDensityVehKm / 255;
    for (let i = 0; i < rho.length; i++) assert.ok(Math.abs(decoded[i] - rho[i]) <= quantum);
  });

  it('computes Rankine-Hugoniot shock speeds with the correct sign', () => {
    // A jammed upstream reservoir discharging through a capacity-density front
    // is the classic backward-moving toll shock.
    const backward = lwrShockSpeedKmh(150, lwrCriticalDensity(P), P);
    assert.ok(backward < 0, `expected backward shock, got ${backward}`);
    const near = lwrShockSpeedKmh(40, 40.0001, P);
    assert.ok(Math.abs(near - lwrWaveSpeed(40, P)) < 0.1);
  });
});
