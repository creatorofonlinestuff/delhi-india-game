import test from 'node:test';
import assert from 'node:assert/strict';
import { createSilentAdaptationTracker, stepSilentAdaptation } from './silentAdaptation';

test('Silent adaptation adjusts traffic headway and mist bias without exposing UI copy', () => {
  const tracker = createSilentAdaptationTracker();
  let tuning = stepSilentAdaptation(tracker, {
    speedKmh: 118,
    speedLimitKmh: 120,
    gradientPct: 0.2,
    brakeActive: false,
    absSteerAngleRad: 0.02,
    dt: 0.05,
  });

  for (let i = 0; i < 60; i++) {
    tuning = stepSilentAdaptation(tracker, {
      speedKmh: 34,
      speedLimitKmh: 60,
      gradientPct: 6.4,
      brakeActive: true,
      absSteerAngleRad: 0.28,
      dt: 0.05,
    });
  }

  assert.ok(tuning.hillCautionScore > 0.35);
  assert.ok(tuning.trafficSpacingScale > 1.0);
  assert.equal((tuning as unknown as Record<string, unknown>).moodLabel, undefined);
});
