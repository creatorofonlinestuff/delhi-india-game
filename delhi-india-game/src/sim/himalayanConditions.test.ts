import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyHimalayanPhase,
  computeHeadlightOptics,
  computeHimalayanPhaseWeights,
  computeHydroplaningGrip,
  computeNightGlowLevels,
  computeWiperCadence,
  evaluateHimalayanConditions,
  HIMALAYAN_PHASES,
  wiperBladeAngleRad,
} from './himalayanConditions';

test('classifies golden dawn, crisp afternoon, mountain twilight and mountain night from the clock', () => {
  assert.equal(classifyHimalayanPhase(6.6), 'golden_dawn');
  assert.equal(classifyHimalayanPhase(13.0), 'crisp_afternoon');
  assert.equal(classifyHimalayanPhase(18.3), 'mountain_twilight');
  assert.equal(classifyHimalayanPhase(22.8), 'mountain_night');
});

test('heavy monsoon rain overrides the clock into the monsoon mist phase', () => {
  assert.equal(classifyHimalayanPhase(13.0, 0.62, 0.2), 'monsoon_mist');
  assert.equal(classifyHimalayanPhase(22.8, 0, 0.85), 'monsoon_mist');
});

test('phase weights are normalized probabilities across all five phases', () => {
  for (const hours of [3, 6.6, 13, 18.3, 22.8, 23.9]) {
    const weights = computeHimalayanPhaseWeights(hours, 0.4, 0.3);
    const sum = HIMALAYAN_PHASES.reduce((acc, phase) => acc + weights[phase], 0);
    assert.ok(Math.abs(sum - 1) < 0.01, `weights sum ${sum} at ${hours}`);
    for (const phase of HIMALAYAN_PHASES) {
      assert.ok(weights[phase] >= 0 && weights[phase] <= 1);
    }
  }
});

test('wipers stay parked when dry and sweep faster as rain intensifies', () => {
  const dry = computeWiperCadence(0, 90);
  const drizzle = computeWiperCadence(0.25, 90);
  const downpour = computeWiperCadence(0.92, 90);
  assert.equal(dry.mode, 'parked');
  assert.equal(dry.sweepsPerMinute, 0);
  assert.equal(drizzle.mode, 'intermittent');
  assert.equal(downpour.mode, 'fast');
  assert.ok(downpour.sweepsPerMinute > drizzle.sweepsPerMinute);
});

test('wiper blade angle stays inside the parked-to-peak sweep envelope', () => {
  for (const t of [0, 250, 500, 900, 1400, 2100]) {
    const angle = wiperBladeAngleRad(70, t);
    assert.ok(angle >= 0.22 - 1e-9 && angle <= 1.17 + 1e-9, `angle ${angle} at ${t}`);
  }
  assert.equal(wiperBladeAngleRad(0, 1234), 0.22);
});

test('dry asphalt keeps full grip and zero hydroplaning risk', () => {
  const grip = computeHydroplaningGrip(120, 0);
  assert.equal(grip.muScale, 1);
  assert.equal(grip.hydroplaningRisk, 0);
  assert.equal(grip.waterFilmMm, 0);
});

test('monsoon grip drops and hydroplaning risk rises with speed above the Horne threshold', () => {
  const slow = computeHydroplaningGrip(45, 0.8);
  const fast = computeHydroplaningGrip(115, 0.8);
  assert.ok(slow.muScale < 1, 'wet asphalt reduces mu');
  assert.ok(fast.muScale <= slow.muScale, 'higher speed loses at least as much grip');
  assert.ok(fast.hydroplaningRisk > slow.hydroplaningRisk);
  assert.ok(fast.waterFilmMm > 0);
  assert.ok(fast.wetAsphaltSpecular > slow.wetAsphaltSpecular - 1e-9);
});

test('headlights are off in the afternoon, on at night, and high beam throws farther than low beam', () => {
  assert.equal(computeHeadlightOptics('crisp_afternoon', 0).mode, 'off');
  const nightHigh = computeHeadlightOptics('mountain_night', 0.1);
  const nightFog = computeHeadlightOptics('mountain_night', 0.9);
  assert.equal(nightHigh.mode, 'high');
  assert.equal(nightFog.mode, 'low');
  assert.ok(nightHigh.effectiveRangeM > nightFog.effectiveRangeM);
  assert.ok(nightHigh.colorTempK < computeHeadlightOptics('golden_dawn', 0).colorTempK);
  assert.ok(nightHigh.volumetricConeOpacity > 0);
});

test('night glow lights the cable cars, dhaba strings and chevrons only after dark', () => {
  const noon = computeNightGlowLevels('crisp_afternoon');
  const night = computeNightGlowLevels('mountain_night', 0.5);
  assert.equal(noon.cableCarCabins, 0);
  assert.equal(noon.dhabaStringLights, 0);
  assert.ok(night.cableCarCabins > 0.9);
  assert.ok(night.dhabaStringLights > 0.9);
  assert.ok(night.chevronMarkers >= night.dhabaStringLights - 0.1);
});

test('full evaluation is deterministic and bounded for every phase', () => {
  const a = evaluateHimalayanConditions({ hours: 19.2, rainIntensity: 0.7, mistBandStrength: 0.6, speedKmh: 88 });
  const b = evaluateHimalayanConditions({ hours: 19.2, rainIntensity: 0.7, mistBandStrength: 0.6, speedKmh: 88 });
  assert.deepEqual(a, b);
  assert.equal(a.phase, 'monsoon_mist');
  assert.ok(a.grip.muScale >= 0.48 && a.grip.muScale <= 1);
  assert.ok(a.grip.hydroplaningRisk >= 0 && a.grip.hydroplaningRisk <= 1);
  assert.ok(a.wiper.sweepsPerMinute > 0);
  assert.match(a.label, /Monsoon/);
});
