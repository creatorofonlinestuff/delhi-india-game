import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TURN_SIGNAL_HALF_PERIOD_MS,
  computeEngineSynthProfile,
  createTurnSignalState,
  stepTurnSignalState,
  toggleTurnSignalMode,
} from './engineAndIndicatorLogic';

test('computeEngineSynthProfile scales gear, RPM, intake filter, and frequency smoothly with speed and hill gradient', () => {
  const idle = computeEngineSynthProfile({
    speedKmh: 0,
    engineLoad: 0.05,
    gradientPct: 0,
  });
  assert.equal(idle.gear, 1);
  assert.ok(idle.rpm >= 760 && idle.rpm <= 1050);

  const expresswayCruise = computeEngineSynthProfile({
    speedKmh: 118,
    engineLoad: 0.45,
    gradientPct: 0.5,
  });
  assert.equal(expresswayCruise.gear, 6);
  assert.ok(expresswayCruise.fundamentalHz > idle.fundamentalHz * 2);
  assert.ok(expresswayCruise.intakeFilterHz > idle.intakeFilterHz);

  const hillClimb = computeEngineSynthProfile({
    speedKmh: 58,
    engineLoad: 0.92,
    gradientPct: 6.8,
  });
  assert.ok(hillClimb.gear <= 4, 'Steep Dharampur grade downshifts for torque');
  assert.ok(hillClimb.rpm > 3000);
  assert.ok(hillClimb.masterGain > idle.masterGain);
});

test('stepTurnSignalState alternates tick/tock edges on cadence and auto-cancels after turning', () => {
  const st = createTurnSignalState('spr_gurugram');
  const mode = toggleTurnSignalMode(st, 'right', 1000, 'spr_gurugram');
  assert.equal(mode, 'right');

  const p0 = stepTurnSignalState(st, 1000, 0.01, 'spr_gurugram');
  assert.equal(p0.tickEdge, 'tick');
  assert.equal(p0.rightLit, true);
  assert.equal(p0.leftLit, false);

  // Mid half-period: still lit, no duplicate tick edge
  const pMid = stepTurnSignalState(st, 1000 + 180, 0.11, 'spr_gurugram');
  assert.equal(pMid.tickEdge, null);
  assert.equal(pMid.rightLit, true);

  // Next half-period: off beat emits 'tock'
  const p1 = stepTurnSignalState(
    st,
    1000 + TURN_SIGNAL_HALF_PERIOD_MS + 10,
    0.12,
    'spr_gurugram'
  );
  assert.equal(p1.tickEdge, 'tock');
  assert.equal(p1.rightLit, false);

  // Straightening steering after peaking >= 0.085 rad auto-cancels signal
  const pCancel = stepTurnSignalState(
    st,
    1000 + TURN_SIGNAL_HALF_PERIOD_MS * 2 + 10,
    0.01,
    'spr_gurugram'
  );
  assert.equal(pCancel.autoCancelled, true);
  assert.equal(st.mode, 'off');
});

test('Hazard mode lights both sides and ignores steering auto-cancel until manually toggled off', () => {
  const st = createTurnSignalState('nh9_to_kmp');
  toggleTurnSignalMode(st, 'hazard', 2000, 'nh9_to_kmp');

  const p0 = stepTurnSignalState(st, 2000, 0.14, 'nh9_to_kmp');
  assert.equal(p0.leftLit, true);
  assert.equal(p0.rightLit, true);

  // Straightening steering does not cancel hazards
  const p2 = stepTurnSignalState(
    st,
    2000 + TURN_SIGNAL_HALF_PERIOD_MS * 2 + 5,
    0.0,
    'nh9_to_kmp'
  );
  assert.equal(p2.autoCancelled, false);
  assert.equal(p2.leftLit, true);
  assert.equal(p2.rightLit, true);

  const off = toggleTurnSignalMode(st, 'hazard', 3200, 'nh9_to_kmp');
  assert.equal(off, 'off');
});
