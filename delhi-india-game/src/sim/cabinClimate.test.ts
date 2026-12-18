import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCabinClimateAction,
  clampTargetCabinTempC,
  createInitialCabinClimateState,
  stepCabinClimateState,
} from './cabinClimate';
import { computeWindshieldMistOpacity } from '../world/cockpitMotion';

test('clampTargetCabinTempC bounds temperature between 16 and 28 C', () => {
  assert.equal(clampTargetCabinTempC(10), 16);
  assert.equal(clampTargetCabinTempC(35), 28);
  assert.equal(clampTargetCabinTempC(20.4), 20);
  assert.equal(clampTargetCabinTempC(Number.NaN), 22);
});

test('applyCabinClimateAction updates AC setpoint, cooling/heating, and defroster state', () => {
  let state = createInitialCabinClimateState(30);
  state = applyCabinClimateAction(state, { type: 'set_temp', targetTempC: 19 });
  assert.equal(state.acEnabled, true);
  assert.equal(state.targetTempC, 19);

  state = applyCabinClimateAction(state, { type: 'delta_temp', deltaC: -2 });
  assert.equal(state.targetTempC, 17);

  state = applyCabinClimateAction(state, { type: 'defroster', enabled: true });
  assert.equal(state.defrosterActive, true);
  assert.ok(state.fanLevel >= 4);

  state = applyCabinClimateAction(state, { type: 'set_mode', mode: 'off' });
  assert.equal(state.acEnabled, false);
  assert.equal(state.fanLevel, 0);
});

test('stepCabinClimateState clears windshield mist asymptotically when defroster is ON', () => {
  let state = createInitialCabinClimateState(14);
  state = { ...state, defrostProgress: 0.15, defrosterActive: true };
  for (let i = 0; i < 40; i++) {
    state = stepCabinClimateState(state, 12, 0.9, 0.25);
  }
  assert.ok(state.defrostProgress > 0.95);

  const foggedOpacity = computeWindshieldMistOpacity('winter', false, true, 0.85, 0);
  const defrostedOpacity = computeWindshieldMistOpacity(
    'winter',
    false,
    true,
    0.85,
    state.defrostProgress
  );
  assert.ok(defrostedOpacity < foggedOpacity * 0.25);
});
