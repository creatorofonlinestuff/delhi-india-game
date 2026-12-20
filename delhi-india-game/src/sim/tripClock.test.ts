import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTripPostcard,
  createTripWindowState,
  estimateReturnEtaMinutes,
  evaluateTripWindow,
  formatClock,
  formatEtaMinutes,
  formatTripDuration,
  rebaseTripClock,
  resolveTripContext,
  startTripClock,
  stepTripClock,
  stepTripWindow,
  TIME_COMPRESSION,
  TRIP_WINDOW_GAME_HOURS,
  tripWorldHours,
} from './tripClock';

test('time compression is 15x on the highway and slows through stays and treks', () => {
  assert.equal(TIME_COMPRESSION.highway, 15);
  assert.equal(TIME_COMPRESSION.hotel, 2);
  assert.ok(TIME_COMPRESSION.hotel < TIME_COMPRESSION.trek);
  assert.ok(TIME_COMPRESSION.trek < TIME_COMPRESSION.dhaba);
  assert.ok(TIME_COMPRESSION.dhaba < TIME_COMPRESSION.scenic);
  assert.ok(TIME_COMPRESSION.scenic < TIME_COMPRESSION.hill);
  assert.ok(TIME_COMPRESSION.hill < TIME_COMPRESSION.highway);
  assert.equal(TIME_COMPRESSION.stopped, 1);
});

test('context resolution prioritizes dialogs, foot mode, dhaba and speed', () => {
  const base = {
    speedKmh: 90,
    onFoot: false,
    dialogOpen: false,
    roadClass: 'expressway',
    atDhaba: false,
    atResort: false,
    atTrek: false,
  };
  assert.equal(resolveTripContext(base), 'highway');
  assert.equal(resolveTripContext({ ...base, roadClass: 'hill_myst' }), 'hill');
  assert.equal(resolveTripContext({ ...base, roadClass: 'hill_myst', speedKmh: 25 }), 'scenic');
  assert.equal(resolveTripContext({ ...base, onFoot: true }), 'trek');
  assert.equal(resolveTripContext({ ...base, atDhaba: true }), 'dhaba');
  assert.equal(resolveTripContext({ ...base, dialogOpen: true }), 'hotel');
  assert.equal(resolveTripContext({ ...base, speedKmh: 0 }), 'stopped');
});

test('one real minute on the highway advances 15 in-game minutes', () => {
  const start = startTripClock(14.5);
  const after = stepTripClock(start, 60, 'highway');
  assert.equal(after.advancedGameMinutes, 15);
  assert.ok(Math.abs(after.state.elapsedGameHours - 0.25) < 1e-9);
  assert.equal(formatClock(after.worldHours), '14:45');
  const hotel = stepTripClock(start, 60, 'hotel');
  assert.equal(hotel.advancedGameMinutes, 2);
});

test('world clock wraps past midnight and rebasing keeps the displayed hour fixed', () => {
  const start = startTripClock(23.5);
  const stepped = stepTripClock(start, 120, 'highway').state; // +30 game min
  assert.equal(formatClock(tripWorldHours(stepped)), '00:00');
  const rebased = rebaseTripClock(stepped, 9.25);
  assert.equal(formatClock(tripWorldHours(rebased)), '09:15');
  assert.equal(rebased.elapsedGameHours, stepped.elapsedGameHours);
});

test('duration, ETA and clock formatting are tabular and human readable', () => {
  assert.equal(formatTripDuration(12), '12h 00m');
  assert.equal(formatTripDuration(11.7), '11h 42m');
  assert.equal(formatEtaMinutes(estimateReturnEtaMinutes(68)), '2h 00m');
  assert.equal(formatEtaMinutes(80), '1h 20m');
  assert.equal(formatEtaMinutes(9), '9m');
  assert.equal(formatClock(6.4), '06:24');
});

test('pre-curfew reminders escalate while the trip window counts down', () => {
  const state = createTripWindowState();
  const calm = evaluateTripWindow(state, 3, 40);
  assert.equal(calm.remainingHours, TRIP_WINDOW_GAME_HOURS - 3);
  assert.equal(calm.tone, 'calm');
  assert.equal(calm.canStartNewTrip, true);
  const reminder = evaluateTripWindow(state, 10, 40);
  assert.equal(reminder.tone, 'reminder');
  const urgent = evaluateTripWindow(state, 11.2, 40);
  assert.equal(urgent.tone, 'urgent');
  assert.match(urgent.reminder, /head home/i);
});

test('the 12-hour mark locks outward trips and demands the return drive', () => {
  const state = createTripWindowState();
  const { state: atCurfew, status } = stepTripWindow(state, 12.1, 62, {
    driving: true,
    atHome: false,
  });
  assert.equal(status.curfewActive, true);
  assert.equal(status.returnRequired, true);
  assert.equal(status.canStartNewTrip, false);
  assert.equal(status.tone, 'curfew');
  assert.match(status.reminder, /All Good Things End/);
  assert.ok(status.returnEtaMinutes > 0);
  assert.equal(atCurfew.postcardUnlocked, false);
});

test('returning toward home starts the return leg, and parking unlocks the postcard', () => {
  let { state } = stepTripWindow(createTripWindowState(), 12.2, 80, {
    driving: true,
    atHome: false,
  });
  assert.equal(state.maxDistanceFromHomeKm, 80);
  const approaching = stepTripWindow(state, 12.5, 40, { driving: true, atHome: false });
  state = approaching.state;
  assert.equal(state.returnLegStarted, true);
  assert.equal(state.postcardUnlocked, false);
  const home = stepTripWindow(state, 12.8, 0.4, { driving: true, atHome: true });
  assert.equal(home.state.homeArrived, true);
  assert.equal(home.state.postcardUnlocked, true);
  assert.equal(home.status.curfewActive, false);
  assert.equal(home.status.tone, 'complete');
  assert.equal(home.status.canStartNewTrip, true);
});

test('parking home at curfew without a return leg does not unlock the postcard', () => {
  const { state, status } = stepTripWindow(createTripWindowState(), 12.3, 0, {
    driving: false,
    atHome: true,
  });
  assert.equal(state.returnLegStarted, false);
  assert.equal(state.postcardUnlocked, false);
  assert.equal(status.curfewActive, true);
});

test('memory postcard is deterministic and summarizes the journey', () => {
  const memory = {
    homeLabel: 'B-402, The Palm Grove, Gurugram',
    elapsedGameHours: 12.4,
    distanceKm: 412.6,
    dhabaStops: 3,
    treksWalkedM: 1450,
    peaksVisited: 2,
    destinations: ['Kasauli Ridge', 'Shimla Ridge', 'Narkanda'],
  };
  const a = buildTripPostcard(memory);
  const b = buildTripPostcard(memory);
  assert.deepEqual(a, b);
  assert.equal(a.title, 'All Good Things End');
  assert.match(a.subtitle, /Gurugram/);
  assert.ok(a.stats.some((s) => s.label === 'DISTANCE' && s.value === '413 km'));
  assert.ok(a.lines.some((l) => /3 dhaba stops/.test(l)));
  assert.ok(a.lines.some((l) => /1450 m/.test(l)));
  const quiet = buildTripPostcard({ ...memory, dhabaStops: 0, treksWalkedM: 0, peaksVisited: 0 });
  assert.ok(quiet.lines.some((l) => /thermos/.test(l)));
});
