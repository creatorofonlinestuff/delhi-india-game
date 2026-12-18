import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceTimeOfDayHours,
  DEFAULT_START_TIME_HOURS,
  evaluateContinuousTimeLighting,
  formatClockAmPm,
  parseTimeCommandValue,
  REAL_SECONDS_PER_GAME_HOUR,
} from './timeOfDay';

test('Time-of-day scale strictly locks 1.5 real minutes = 1 in-game hour (9 real min = 6 hr drive)', () => {
  assert.equal(REAL_SECONDS_PER_GAME_HOUR, 90);
  assert.equal(DEFAULT_START_TIME_HOURS, 14.5);
  assert.equal(formatClockAmPm(DEFAULT_START_TIME_HOURS), '2:30 PM');

  // Advancing 90 real seconds (1.5 minutes) advances exactly 1 in-game hour
  const afterOneHour = advanceTimeOfDayHours(DEFAULT_START_TIME_HOURS, 90);
  assert.ok(Math.abs(afterOneHour - 15.5) < 1e-6);
  assert.equal(formatClockAmPm(afterOneHour), '3:30 PM');

  // Advancing 540 real seconds (9 minutes) advances exactly 6 in-game hours: 2:30 PM -> 8:30 PM
  const afterSixHours = advanceTimeOfDayHours(DEFAULT_START_TIME_HOURS, 540);
  assert.ok(Math.abs(afterSixHours - 20.5) < 1e-6);
  assert.equal(formatClockAmPm(afterSixHours), '8:30 PM');

  // Crossing midnight rolls cleanly to AM
  const afterMidnight = advanceTimeOfDayHours(23.5, 90);
  assert.ok(Math.abs(afterMidnight - 0.5) < 1e-6);
  assert.equal(formatClockAmPm(afterMidnight), '12:30 AM');
});

test('parseTimeCommandValue parses 24h HHMM, HH:MM, AM/PM strings, and numeric hours', () => {
  assert.equal(parseTimeCommandValue('1700'), 17.0);
  assert.equal(parseTimeCommandValue('2230'), 22.5);
  assert.equal(parseTimeCommandValue('5pm'), 17.0);
  assert.equal(parseTimeCommandValue('11:15pm'), 23.25);
  assert.equal(parseTimeCommandValue('6:30am'), 6.5);
  assert.equal(parseTimeCommandValue('12am'), 0);
  assert.equal(parseTimeCommandValue('12pm'), 12);
  assert.equal(parseTimeCommandValue('invalid'), null);
});

test('evaluateContinuousTimeLighting transitions smoothly from golden 5 PM -> dusk -> night', () => {
  const afternoon = evaluateContinuousTimeLighting(17.0, 'summer', 0.2);
  const sunset = evaluateContinuousTimeLighting(18.0, 'summer', 0.2);
  const dusk = evaluateContinuousTimeLighting(18.75, 'summer', 0.2);
  const night = evaluateContinuousTimeLighting(22.0, 'summer', 0.2);

  assert.ok(afternoon.elevDeg > sunset.elevDeg);
  assert.ok(sunset.elevDeg > dusk.elevDeg);
  assert.ok(dusk.elevDeg > night.elevDeg);
  assert.ok(afternoon.dirIntensity > dusk.dirIntensity);
  assert.ok(dusk.dirIntensity > night.dirIntensity);
  assert.ok(night.lampBoost > dusk.lampBoost);
  assert.ok(dusk.lampBoost > afternoon.lampBoost);
  assert.equal(night.headlightsOn, true);
  assert.ok(night.skyDomeTheme.starVisibility > 0.8);
});
