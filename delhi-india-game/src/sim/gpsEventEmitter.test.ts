import test from 'node:test';
import assert from 'node:assert/strict';
import { GpsEventEmitter } from './gpsEventEmitter';

test('GpsEventEmitter dispatches 800m pre-maneuver warning and 200m execution prompt for UER II, Sector 17 Chowk, and NH-5', () => {
  const emitter = new GpsEventEmitter();
  const events: string[] = [];
  emitter.addEventListener('exit-alert', (ev) => {
    const custom = ev as CustomEvent<{ spokenMessage: string }>;
    events.push(custom.detail.spokenMessage);
  });

  // ~780m from UER II Exit 4 (28.532, 76.972)
  const uerApproach = emitter.evaluate({ lat: 28.5252, lon: 76.972, elevationM: 224 }, 90, 'dwarka_expy');
  assert.ok(uerApproach);
  assert.equal(uerApproach.stage, 'approach');
  assert.match(uerApproach.spokenMessage, /800 meters.*UER II/i);

  // ~180m from UER II Exit 4
  const uerImminent = emitter.evaluate({ lat: 28.5305, lon: 76.972, elevationM: 224 }, 80, 'dwarka_expy');
  assert.ok(uerImminent);
  assert.equal(uerImminent.stage, 'imminent');
  assert.match(uerImminent.spokenMessage, /Exit 4/i);

  // ~160m from Sector 17 Chowk (30.7398, 76.7827)
  const chdChowk = emitter.evaluate({ lat: 30.7384, lon: 76.7827, elevationM: 334 }, 45, 'chandigarh_jan_marg');
  assert.ok(chdChowk);
  assert.equal(chdChowk.stage, 'imminent');
  assert.match(chdChowk.spokenMessage, /Sector 17 Chowk.*third exit/i);

  // ~190m from Pinjore / NH-5 (30.805, 76.912)
  const nh5Prompt = emitter.evaluate({ lat: 30.8034, lon: 76.912, elevationM: 430 }, 72, 'pinjore_nh5');
  assert.ok(nh5Prompt);
  assert.match(nh5Prompt.spokenMessage, /Exit 4 now for NH-5 toward Kasauli/i);
  assert.equal(events.length, 4);
});
