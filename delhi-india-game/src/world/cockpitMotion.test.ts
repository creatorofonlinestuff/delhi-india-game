import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WIPER_PARKED_ANGLE_RAD,
  WIPER_PEAK_ANGLE_RAD,
  computeWindshieldMistOpacity,
  computeWiperSweepAngles,
} from './cockpitMotion';

test('computeWiperSweepAngles parks wipers cleanly in clear summer weather', () => {
  const s1 = computeWiperSweepAngles('summer', 0);
  const s2 = computeWiperSweepAngles('summer', 480);
  assert.equal(s1.active, false);
  assert.equal(s1.leftAngleRad, WIPER_PARKED_ANGLE_RAD);
  assert.equal(s2.leftAngleRad, WIPER_PARKED_ANGLE_RAD);
});

test('computeWiperSweepAngles sweeps from parked angle to peak angle in monsoon rain', () => {
  const atStart = computeWiperSweepAngles('monsoon', 0);
  const atMid = computeWiperSweepAngles('monsoon', 480);
  assert.equal(atStart.active, true);
  assert.ok(Math.abs(atStart.leftAngleRad - WIPER_PARKED_ANGLE_RAD) < 0.02);
  assert.ok(
    Math.abs(atMid.leftAngleRad - WIPER_PEAK_ANGLE_RAD) < 0.05,
    `Expected wiper peak ~${WIPER_PEAK_ANGLE_RAD}, got ${atMid.leftAngleRad}`
  );
  assert.ok(atMid.leftAngleRad > atStart.leftAngleRad + 1.0);
});

test('computeWiperSweepAngles runs intermittent mist wipes in winter fog and elevates glass opacity', () => {
  const duringSweep = computeWiperSweepAngles('winter', 600);
  const betweenSweeps = computeWiperSweepAngles('winter', 2200);
  assert.equal(duringSweep.active, true);
  assert.ok(duringSweep.leftAngleRad > WIPER_PARKED_ANGLE_RAD + 0.8);
  assert.equal(betweenSweeps.leftAngleRad, WIPER_PARKED_ANGLE_RAD);

  assert.ok(computeWindshieldMistOpacity('monsoon') > computeWindshieldMistOpacity('summer'));
  assert.ok(computeWindshieldMistOpacity('winter') > computeWindshieldMistOpacity('summer'));
});
