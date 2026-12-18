import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTelemetryMarkdownDebrief,
  createInitialRouteMathState,
  evaluateLapseTemperatureC,
  evaluatePiecewiseElevationM,
  evaluatePlateauSaturation,
  MATH_CORRIDOR_INTERCHANGES,
  stepRouteMathInspector,
} from './routeMathEngine';

test('evaluatePiecewiseElevationM follows three piecewise linear climb regimes', () => {
  const start = evaluatePiecewiseElevationM(0);
  const midPlains = evaluatePiecewiseElevationM(100);
  const zirakpur = evaluatePiecewiseElevationM(205);
  const dharampur = evaluatePiecewiseElevationM(252);
  const kasauli = evaluatePiecewiseElevationM(285);

  assert.equal(start.elevationM, 216);
  assert.equal(start.regime, 'plains');
  assert.ok(midPlains.slopeMPerKm > 0.45 && midPlains.slopeMPerKm < 0.6);
  assert.equal(zirakpur.elevationM, 320);
  assert.ok(dharampur.elevationM === 1190);
  assert.equal(dharampur.regime, 'shivalik_ramp');
  assert.equal(kasauli.elevationM, 1927);
  assert.equal(kasauli.regime, 'kasauli_ascent');
  assert.ok(kasauli.slopeMPerKm > dharampur.slopeMPerKm);
});

test('evaluateLapseTemperatureC applies -6.5 C per 1,000 m tropospheric lapse rate', () => {
  assert.equal(evaluateLapseTemperatureC(216), 34.0);
  assert.equal(evaluateLapseTemperatureC(1216), 27.5);
  assert.ok(evaluateLapseTemperatureC(1927) < 23.5);
});

test('stepRouteMathInspector guarantees strictly monotonic distance and non-decreasing wear', () => {
  let state = createInitialRouteMathState();
  let prevKm = -1;
  let prevWear = -1;

  for (let i = 0; i < 60; i++) {
    state = stepRouteMathInspector(state, {
      dt: 0.25,
      elapsedSec: (i + 1) * 0.25,
      speedKmh: 95,
      brakeLoad: i % 5 === 0 ? 0.6 : 0,
      engineLoad: 0.65,
      brakeTempC: 82,
      curvatureAbs: 0.04,
    });
    assert.ok(state.cumulativeDistanceKm >= prevKm);
    assert.ok(state.cumulativeWearIndex >= prevWear);
    prevKm = state.cumulativeDistanceKm;
    prevWear = state.cumulativeWearIndex;
  }

  assert.ok(state.cumulativeDistanceKm > 0);
  assert.ok(state.samples.length > 5);
  assert.equal(MATH_CORRIDOR_INTERCHANGES.length, 6);
  const md = buildTelemetryMarkdownDebrief(state);
  assert.ok(md.includes('NH-48 → NH-44 → NH-5 Mathematical Telemetry Debrief'));
});

test('evaluatePlateauSaturation converges asymptotically without overshooting ceiling', () => {
  let val = 50;
  for (let i = 0; i < 40; i++) {
    val = evaluatePlateauSaturation(val, 100, 0.4, 0.2);
  }
  assert.ok(val > 97 && val <= 100);
});
