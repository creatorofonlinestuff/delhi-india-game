import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addWalkedDistance,
  advanceDestinationTime,
  applyTimePreset,
  canExitVehicle,
  checkInToRoom,
  createFootExplorationState,
  DESTINATION_LODGES,
  discoverTrekWaypoint,
  enterFootMode,
  getCafeItem,
  getRoom,
  isSummitReached,
  orderCafeItem,
  resolveDestinationLodge,
  returnToVehicle,
  stepFootStamina,
  trekProgress01,
} from './destinationLife';

const kasauli = resolveDestinationLodge('kasauli_pinecrest');

test('lodge catalog covers Kasauli, Shimla, Narkanda, Rampur, Rishikesh and Manali with rooms, cafe and trails', () => {
  assert.equal(DESTINATION_LODGES.length, 6);
  const cities = DESTINATION_LODGES.map((l) => l.cityId).sort();
  assert.deepEqual(cities, ['kasauli', 'manali', 'narkanda', 'rampur', 'rishikesh', 'shimla']);
  for (const lodge of DESTINATION_LODGES) {
    assert.equal(lodge.rooms.length, 3);
    assert.ok(lodge.cafe.length >= 4);
    assert.ok(lodge.trail.waypoints.length >= 3);
    assert.equal(lodge.trail.waypoints[lodge.trail.waypoints.length - 1].kind, 'summit');
  }
});

test('segment and city queries resolve to the matching lodge', () => {
  assert.equal(resolveDestinationLodge('nh5_narkanda').cityId, 'shimla');
  assert.equal(resolveDestinationLodge('kasauli_old_mall').cityId, 'kasauli');
  assert.equal(resolveDestinationLodge('nh5_rampur_bushahr').cityId, 'rampur');
  assert.equal(resolveDestinationLodge('unknown_segment').id, DESTINATION_LODGES[0].id);
});

test('vehicle can only be exited at near-zero speed (or with the handbrake)', () => {
  assert.equal(canExitVehicle(0), true);
  assert.equal(canExitVehicle(5.9), true);
  assert.equal(canExitVehicle(7), false);
  assert.equal(canExitVehicle(12, true), true);
  assert.equal(canExitVehicle(30, true), false);
});

test('foot mode enter/return transitions preserve exploration progress', () => {
  const walking = enterFootMode(createFootExplorationState());
  assert.equal(walking.mode, 'on_foot');
  assert.equal(returnToVehicle(walking).mode, 'driving');
  assert.deepEqual(walking.discoveredWaypointIds, []);
});

test('sprint stamina drains and regenerates, clamped to [0,1]', () => {
  let state = enterFootMode(createFootExplorationState());
  const start = state.stamina01;
  state = stepFootStamina(state, { sprinting: true, moving: true, dtS: 2, grounded: true });
  assert.ok(state.stamina01 < start);
  const drained = state.stamina01;
  state = stepFootStamina(state, { sprinting: false, moving: true, dtS: 3, grounded: true });
  assert.ok(state.stamina01 > drained);
  const long = stepFootStamina(state, { sprinting: true, moving: true, dtS: 500, grounded: true });
  assert.ok(long.stamina01 >= 0 && long.stamina01 <= 1);
});

test('checked-in rooms restore energy and hydration and reject invalid rooms', () => {
  const state = enterFootMode(createFootExplorationState());
  const ok = checkInToRoom(state, kasauli, 'valley_suite');
  assert.ok(ok.room);
  assert.equal(ok.state.checkedInRoomId, 'valley_suite');
  assert.ok(ok.state.energy01 >= state.energy01);
  assert.ok(ok.state.hydration01 >= state.hydration01);
  const bad = checkInToRoom(state, kasauli, 'penthouse' as never);
  assert.equal(bad.room, null);
  assert.equal(bad.state.checkedInRoomId, null);
});

test('check-in requires being on foot at reception', () => {
  const driving = createFootExplorationState();
  const res = checkInToRoom(driving, kasauli, 'standard_pine');
  assert.equal(res.room, null);
  assert.match(res.message, /Walk to reception/);
});

test('cafe orders restore hydration, mark the visit and avoid duplicate menu entries', () => {
  const state = enterFootMode(createFootExplorationState());
  const first = orderCafeItem(state, kasauli, 'pahadi_chai');
  assert.ok(first.item);
  assert.equal(first.state.visitedCafe, true);
  assert.ok(first.state.hydration01 >= state.hydration01);
  const second = orderCafeItem(first.state, kasauli, 'pahadi_chai');
  assert.equal(second.state.orderedItemIds.length, 1);
  const missing = orderCafeItem(state, kasauli, 'pizza' as never);
  assert.equal(missing.item, null);
});

test('trek waypoints discover once, advance progress and complete at the summit', () => {
  let state = enterFootMode(createFootExplorationState());
  const ids = kasauli.trail.waypoints.map((w) => w.id);
  assert.equal(trekProgress01(state, kasauli), 0);
  for (const id of ids) {
    const res = discoverTrekWaypoint(state, kasauli, id);
    assert.equal(res.discovered, true);
    state = res.state;
  }
  assert.equal(trekProgress01(state, kasauli), 1);
  assert.equal(isSummitReached(state, kasauli), true);
  const repeat = discoverTrekWaypoint(state, kasauli, ids[0]);
  assert.equal(repeat.discovered, false);
  assert.equal(repeat.progress01, 1);
});

test('unknown waypoints are ignored and time presets map to distinct hours', () => {
  const state = enterFootMode(createFootExplorationState());
  const res = discoverTrekWaypoint(state, kasauli, 'nowhere');
  assert.equal(res.waypoint, null);
  assert.equal(res.discovered, false);
  const hours = new Set([
    advanceDestinationTime('sunrise_tea'),
    advanceDestinationTime('golden_sunset'),
    advanceDestinationTime('starry_night'),
  ]);
  assert.equal(hours.size, 3);
  assert.equal(applyTimePreset(state, 'starry_night').timePreset, 'starry_night');
});

test('walked distance accumulates and room/cafe lookups resolve catalog entries', () => {
  let state = enterFootMode(createFootExplorationState());
  state = addWalkedDistance(state, 12.5);
  state = addWalkedDistance(state, -4);
  assert.equal(state.distanceWalkedM, 12.5);
  assert.equal(getRoom(kasauli, 'fireplace_attic')?.id, 'fireplace_attic');
  assert.equal(getCafeItem(kasauli, 'siddu')?.label, 'Siddu');
});
