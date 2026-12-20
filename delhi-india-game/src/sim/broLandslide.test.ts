import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BRO_LANDSLIDE_ZONES,
  broConvoyPriority,
  broCyclePhase,
  estimateConvoyClearanceSeconds,
  formatConvoyKind,
  planBroPassage,
  PLAYER_VEHICLE_PRIORITY,
  type BroConvoyVehicle,
} from './broLandslide';

const zone = BRO_LANDSLIDE_ZONES[0];

function convoy(overrides: Partial<BroConvoyVehicle> = {}): BroConvoyVehicle {
  return {
    id: 'convoy-1',
    kind: 'hrtc_volvo',
    direction: 'down',
    distanceToZoneM: 120,
    speedKmh: 32,
    lengthM: 12,
    massTonnes: 16,
    ...overrides,
  };
}

test('BRO zone catalog covers NH-5 rockfall, slip, boulder and washout hazard types', () => {
  assert.ok(BRO_LANDSLIDE_ZONES.length >= 4);
  const ids = new Set(BRO_LANDSLIDE_ZONES.map((z) => z.id));
  assert.equal(ids.size, BRO_LANDSLIDE_ZONES.length);
  const hazards = new Set(BRO_LANDSLIDE_ZONES.map((z) => z.hazard));
  assert.deepEqual([...hazards].sort(), ['boulder', 'rockfall', 'slip', 'washout']);
  for (const z of BRO_LANDSLIDE_ZONES) {
    assert.ok(z.singleLaneLengthM > 50);
    assert.ok(z.clearanceMinutes >= 3);
    assert.match(z.flagman, /BRO Flagman/);
  }
});

test('flagman cycle alternates one-way windows every clearance period', () => {
  const first = broCyclePhase(zone, 0);
  const mid = broCyclePhase(zone, 310);
  const wrap = broCyclePhase(zone, 600);
  assert.equal(first.openDirection, 'up');
  assert.equal(mid.openDirection, 'down');
  assert.equal(wrap.openDirection, 'up');
  assert.equal(wrap.cycleIndex, 1);
  assert.ok(mid.secondsRemaining > 0 && mid.secondsRemaining <= 300);
});

test('player already inside the single-lane gallery proceeds without waiting', () => {
  const decision = planBroPassage({
    zone,
    playerDirection: 'up',
    playerDistanceToZoneM: zone.singleLaneLengthM * 0.5,
    playerSpeedKmh: 28,
    oncoming: [convoy()],
    elapsedInCycleS: 350,
  });
  assert.equal(decision.action, 'proceed');
  assert.equal(decision.waitSeconds, 0);
  assert.equal(decision.laneState, 'player_lane_open');
  assert.notEqual(decision.flagmanSignal, 'red');
});

test('closed flagman window forces a hold bounded by the cycle', () => {
  const decision = planBroPassage({
    zone,
    playerDirection: 'up',
    playerDistanceToZoneM: 400,
    playerSpeedKmh: 55,
    oncoming: [],
    elapsedInCycleS: 350,
  });
  assert.equal(decision.action, 'hold');
  assert.equal(decision.flagmanSignal, 'red');
  assert.ok(decision.waitSeconds > 0 && decision.waitSeconds <= 300);
});

test('clear open window lets the player proceed', () => {
  const decision = planBroPassage({
    zone,
    playerDirection: 'up',
    playerDistanceToZoneM: 400,
    playerSpeedKmh: 55,
    oncoming: [],
    elapsedInCycleS: 20,
  });
  assert.equal(decision.action, 'proceed');
  assert.equal(decision.flagmanSignal, 'green');
  assert.equal(decision.rightOfWay, null);
});

test('oncoming HRTC Volvo coach holds right of way over the player', () => {
  const decision = planBroPassage({
    zone,
    playerDirection: 'up',
    playerDistanceToZoneM: 300,
    playerSpeedKmh: 70,
    oncoming: [convoy()],
    elapsedInCycleS: 20,
  });
  assert.equal(decision.action, 'yield');
  assert.equal(decision.rightOfWay, 'hrtc_volvo');
  assert.ok(decision.priorityGap < 0);
  assert.ok(decision.waitSeconds > 0);
  assert.match(decision.reason, /HRTC Volvo/);
});

test('overloaded apple truck outranks a Volvo and a lighter local jeep does not force a yield', () => {
  assert.ok(broConvoyPriority('apple_truck') > broConvoyPriority('hrtc_volvo'));
  assert.ok(broConvoyPriority('hrtc_volvo') > PLAYER_VEHICLE_PRIORITY);

  const truck = planBroPassage({
    zone,
    playerDirection: 'up',
    playerDistanceToZoneM: 300,
    playerSpeedKmh: 70,
    oncoming: [convoy({ kind: 'apple_truck', massTonnes: 24 })],
    elapsedInCycleS: 20,
  });
  assert.equal(truck.rightOfWay, 'apple_truck');

  const jeep = planBroPassage({
    zone,
    playerDirection: 'up',
    playerDistanceToZoneM: 300,
    playerSpeedKmh: 70,
    oncoming: [convoy({ kind: 'local_jeep', massTonnes: 2 })],
    elapsedInCycleS: 20,
  });
  assert.equal(jeep.action, 'proceed');
});

test('convoy clearance time grows with distance and shrinks with speed', () => {
  const near = estimateConvoyClearanceSeconds([convoy({ distanceToZoneM: 60 })], zone);
  const far = estimateConvoyClearanceSeconds([convoy({ distanceToZoneM: 500 })], zone);
  const fast = estimateConvoyClearanceSeconds(
    [convoy({ distanceToZoneM: 500, speedKmh: 60 })],
    zone
  );
  assert.ok(far > near);
  assert.ok(fast < far);
});

test('passage planning is deterministic and convoy labels are human readable', () => {
  const input = {
    zone,
    playerDirection: 'down' as const,
    playerDistanceToZoneM: 180,
    playerSpeedKmh: 48,
    oncoming: [convoy({ direction: 'up' as const })],
    elapsedInCycleS: 420,
  };
  assert.deepEqual(planBroPassage(input), planBroPassage(input));
  assert.equal(formatConvoyKind('hrtc_volvo'), 'HRTC Volvo coach');
  assert.equal(formatConvoyKind('apple_truck'), 'Overloaded apple truck');
});
