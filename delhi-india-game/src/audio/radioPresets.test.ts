import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRadioVolume,
  createInitialRadioState,
  cycleRadioStation,
  getRadioStation,
  RADIO_STATIONS,
} from './radioPresets';

test('Radio presets expose Himachal Nature and Highway Traffic FM stations', () => {
  assert.equal(RADIO_STATIONS.length, 2);
  const nature = getRadioStation('himachal_nature');
  const traffic = getRadioStation('highway_traffic');
  assert.equal(nature.frequencyMhz, '98.3 FM');
  assert.equal(traffic.frequencyMhz, '104.2 FM');
  assert.ok(nature.title.includes('Pine Wind'));
  assert.ok(traffic.title.includes('Expressway'));
});

test('Radio station cycling and volume clamping behave deterministically', () => {
  const init = createInitialRadioState();
  assert.equal(init.enabled, false);
  assert.equal(init.stationId, 'himachal_nature');

  const next = cycleRadioStation(init.stationId);
  assert.equal(next, 'highway_traffic');
  assert.equal(cycleRadioStation(next), 'himachal_nature');

  assert.equal(clampRadioVolume(-0.4), 0);
  assert.equal(clampRadioVolume(1.5), 1);
  assert.equal(clampRadioVolume(0.556), 0.56);
});
