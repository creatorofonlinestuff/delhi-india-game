import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWindshieldDewIntensity,
  evaluateActiveWorldEvent,
} from './worldEvents';

test('Apple orchards and stalls never appear on low plains and trigger authentically in Himachal hills >= 1050m', () => {
  const plainsEvt = evaluateActiveWorldEvent('spr_gurugram', 0.5, 225, 28.41, 77.02);
  assert.equal(plainsEvt, null);

  const kumarhattiApple = evaluateActiveWorldEvent(
    'himalayan_expy_dharampur',
    0.80,
    1180,
    30.88,
    76.98
  );
  assert.ok(kumarhattiApple && kumarhattiApple.kind === 'apple_orchard');

  const sanawarStall = evaluateActiveWorldEvent('kasauli_old_mall', 0.34, 1480, 30.89, 76.97);
  assert.ok(sanawarStall && sanawarStall.kind === 'apple_stall');
});

test('Dismissed discovery event is suppressed and dew intensity scales with altitude and mist', () => {
  const dismissed = new Set(['evt_sanawar_orchard_stall']);
  const suppressed = evaluateActiveWorldEvent(
    'kasauli_old_mall',
    0.34,
    1480,
    30.89,
    76.97,
    dismissed
  );
  assert.notEqual(suppressed?.id, 'evt_sanawar_orchard_stall');

  const plainsDew = computeWindshieldDewIntensity(225, 4500, false, 0);
  const hillMistDew = computeWindshieldDewIntensity(1650, 180, false, 0.35);
  assert.equal(plainsDew, 0);
  assert.ok(hillMistDew > 0.55);
});
