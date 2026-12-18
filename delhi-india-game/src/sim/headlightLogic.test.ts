import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAdaptiveHeadlights } from './headlightLogic';

test('evaluateAdaptiveHeadlights outputs 110-130 deg wide low beam and >= 250m focused high beam on dark Haryana highway', () => {
  const highwayNight = evaluateAdaptiveHeadlights({
    headlightsOn: true,
    beamMode: 'auto',
    visibilityMeters: 2800,
    fogDensity: 0.00025,
    vehiclePitchRad: 0.02,
    roadSlopeDeltaRad: 0.01,
    speedKmh: 108,
    isHillTerrain: false,
    isAmbientDark: true,
  });

  const fullSpreadDeg = (highwayNight.lowBeamAngleRad * 2 * 180) / Math.PI;
  assert.ok(fullSpreadDeg >= 110 && fullSpreadDeg <= 130, `Expected 110-130 deg spread, got ${fullSpreadDeg}`);
  assert.ok(highwayNight.highBeamDistanceM >= 250, 'High beam must throw >= 250m');
  assert.equal(highwayNight.activeBeam, 'high');
  assert.ok(highwayNight.highBeamIntensity > 18);
  assert.ok(highwayNight.pitchStabilizationRad < 0, 'Counter-pitches downward when chassis pitches up');
});

test('evaluateAdaptiveHeadlights widens low beam on hill terrain and auto-dips high beam in Kasauli volumetric fog', () => {
  const hillFog = evaluateAdaptiveHeadlights({
    headlightsOn: true,
    beamMode: 'auto',
    visibilityMeters: 65,
    fogDensity: 0.009,
    vehiclePitchRad: -0.04,
    roadSlopeDeltaRad: -0.05,
    speedKmh: 55,
    isHillTerrain: true,
    isAmbientDark: true,
  });

  const fullSpreadDeg = (hillFog.lowBeamAngleRad * 2 * 180) / Math.PI;
  assert.ok(fullSpreadDeg >= 124 && fullSpreadDeg <= 130, 'Widens beam further for steep cliff hairpins');
  assert.equal(hillFog.activeBeam, 'low');
  assert.ok(hillFog.fogDipFactor > 0.75);
  assert.ok(hillFog.highBeamIntensity < 2.0, 'Auto-dips high beam to prevent blinding fog glare');
  assert.ok(hillFog.curbFillIntensity > 4.5);
  assert.ok(hillFog.pitchStabilizationRad > 0, 'Levels beams up over crest/dive');
});
