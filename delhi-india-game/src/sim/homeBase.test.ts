import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyHomePreset,
  computeDepartureReadiness,
  createDefaultHomeBaseConfig,
  createDefaultHomeBaseState,
  deserializeHomeBaseState,
  formatHomeAddress,
  getHomePreset,
  HOME_BASE_PRESETS,
  homeDistanceKm,
  normalizeHomeBaseConfig,
  PRE_TRIP_ROUTINE,
  presetsForCity,
  routineReadiness01,
  serializeHomeBaseState,
  toggleRoutineTask,
} from './homeBase';

test('home presets cover Gurugram, Delhi and Chandigarh with unique ids and real segments', () => {
  assert.ok(HOME_BASE_PRESETS.length >= 8);
  assert.equal(new Set(HOME_BASE_PRESETS.map((p) => p.id)).size, HOME_BASE_PRESETS.length);
  for (const city of ['gurugram', 'delhi', 'chandigarh'] as const) {
    assert.ok(presetsForCity(city).length >= 1, `${city} preset`);
  }
  assert.equal(presetsForCity('gurugram')[0].segmentId, 'spr_gurugram');
  assert.equal(presetsForCity('delhi')[0].segmentId, 'uer_ii');
  assert.ok(getHomePreset('delhi_dwarka')?.segmentId === 'dwarka_expy');
});

test('default home is a Gurugram driveway with a formatted postal address', () => {
  const home = createDefaultHomeBaseConfig();
  assert.equal(home.cityId, 'gurugram');
  assert.equal(home.segmentId, 'spr_gurugram');
  assert.match(formatHomeAddress(home), /Gurugram/);
  assert.match(formatHomeAddress(home), /B-402/);
});

test('applying a preset moves the driveway onto the unified world graph', () => {
  const home = applyHomePreset(createDefaultHomeBaseConfig(), 'delhi_rohini');
  assert.equal(home.cityId, 'delhi');
  assert.equal(home.segmentId, 'delhi_katra_trans_haryana');
  assert.equal(home.locality, 'Rohini / Mukarba Chowk');
  assert.equal(applyHomePreset(home, 'nope').segmentId, home.segmentId);
});

test('normalization repairs partial or invalid saved home configs', () => {
  const repaired = normalizeHomeBaseConfig({ presetId: 'gurugram_cyber_hub', societyName: '  ' });
  assert.equal(repaired.segmentId, 'spr_gurugram');
  assert.equal(repaired.societyName, 'The Palm Grove');
  assert.ok(repaired.drivewayS >= 0);
  assert.equal(normalizeHomeBaseConfig(null).cityId, 'gurugram');
});

test('routine tasks toggle idempotently and ignore unknown ids', () => {
  let state = createDefaultHomeBaseState();
  state = toggleRoutineTask(state, 'pack_bags');
  state = toggleRoutineTask(state, 'pack_bags');
  assert.deepEqual(state.completedTaskIds, []);
  state = toggleRoutineTask(state, 'pack_bags');
  state = toggleRoutineTask(state, 'fuel_tank');
  assert.deepEqual(state.completedTaskIds.sort(), ['fuel_tank', 'pack_bags']);
  const before = state;
  state = toggleRoutineTask(state, 'warp_drive' as never);
  assert.equal(state, before);
});

test('departure readiness requires the essential pack and fuel chores', () => {
  let state = createDefaultHomeBaseState();
  assert.equal(routineReadiness01(state), 0);
  assert.equal(computeDepartureReadiness(state).canDepart, false);
  state = toggleRoutineTask(state, 'pack_bags');
  assert.equal(computeDepartureReadiness(state).canDepart, false);
  state = toggleRoutineTask(state, 'fuel_tank');
  const ready = computeDepartureReadiness(state);
  assert.equal(ready.canDepart, true);
  assert.deepEqual(ready.missingEssential, []);
  assert.ok(ready.totalRoutineMinutes >= 18);
  assert.equal(ready.readiness01, Number((2 / PRE_TRIP_ROUTINE.length).toFixed(3)));
});

test('home state persists through serialization and falls back on corrupt saves', () => {
  let state = createDefaultHomeBaseState();
  state = {
    config: applyHomePreset(state.config, 'delhi_vasant_vihar'),
    completedTaskIds: ['pack_bags', 'hot_chai'],
  };
  const restored = deserializeHomeBaseState(serializeHomeBaseState(state));
  assert.deepEqual(restored.config, state.config);
  assert.deepEqual(restored.completedTaskIds, state.completedTaskIds);

  const corrupt = deserializeHomeBaseState('{not json');
  assert.equal(corrupt.config.cityId, 'gurugram');
  const unknownTask = deserializeHomeBaseState(
    JSON.stringify({ config: {}, completedTaskIds: ['pack_bags', 'teleport'] })
  );
  assert.deepEqual(unknownTask.completedTaskIds, ['pack_bags']);
});

test('home distance is absolute and rounded to 100 m', () => {
  assert.equal(homeDistanceKm(381.5, 400), 18.5);
  assert.equal(homeDistanceKm(0, 12.34), 12.3);
});
