import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WIPER_PARKED_ANGLE_RAD,
  WIPER_PEAK_ANGLE_RAD,
  analogNeedleAngleRad,
  computeAnalogGaugeFractions,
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

test('analog gauge fractions sweep speed, tach, and slowly draining fuel within bounds', () => {
  const parked = computeAnalogGaugeFractions(0, 0);
  assert.equal(parked.speed, 0);
  assert.ok(parked.tach >= 0.16 && parked.tach <= 1);
  assert.equal(parked.fuel, 1);

  const fast = computeAnalogGaugeFractions(120, 260);
  assert.ok(fast.speed > 0.7 && fast.speed <= 1);
  assert.ok(fast.tach > parked.tach);
  assert.ok(fast.fuel < parked.fuel && fast.fuel > 0.08);

  const clamped = computeAnalogGaugeFractions(240, 9999);
  assert.equal(clamped.speed, 1);
  assert.ok(clamped.tach > 0.9 && clamped.tach <= 1);
  assert.equal(clamped.fuel, 0.08);
  assert.ok(computeAnalogGaugeFractions(-80, 0).speed > 0);
});

test('analog needle angle sweeps 270 degrees from lower-left to lower-right', () => {
  const atZero = analogNeedleAngleRad(0);
  const atMid = analogNeedleAngleRad(0.5);
  const atFull = analogNeedleAngleRad(1);
  assert.ok(Math.abs(Math.abs(atZero - atMid) - Math.PI * 0.75) < 1e-6);
  assert.ok(atZero > atMid && atMid > atFull);
  assert.equal(analogNeedleAngleRad(-3), atZero);
  assert.equal(analogNeedleAngleRad(4), atFull);
});
