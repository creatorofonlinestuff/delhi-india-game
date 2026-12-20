import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteNetwork } from '../world/routeGraph';
import { computeSpeedometerNeedleDeg } from '../ui/hudLogic';
import { formatClusterSnapshot } from '../world/cockpit';
import {
  computeEffectiveMaxSpeed,
  computeRampHandlingParams,
  computeVelocityDisplaySpeedKmh,
  createInitialExploreState,
  createInitialPlayerState,
  enterExploreMode,
  getWeatherGripMultiplier,
  jumpPlayerToSegment,
  reversePlayerDirection,
  spawnTrafficVehicle,
  stepExploreMovement,
  stepPlayerVehicle,
  stepTrafficVehicles,
  VehicleConfig,
} from './vehiclePhysics';

const DEFAULT_CFG: VehicleConfig = {
  speedLimitEnforced: true,
  customMaxSpeedKmh: 125,
  weatherMode: 'summer',
  timeOfDay: 'day',
  hillVisibility: 'auto',
};

test('Player starts at White Building on SPR with zero initial traffic and valid GPS', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  assert.equal(state.segmentId, 'spr_gurugram');
  assert.equal(state.tripDirection, 1);
  assert.equal(state.speedKmh, 0);
  assert.equal(state.odometerKm, 0);
  assert.equal(state.aerialKm, 0);
  assert.ok(Math.abs(state.gps.lat - 28.407) < 0.02);
});

test('Circular speedometer needle angle maps 0..160 km/h across -130..+130 degrees', () => {
  assert.equal(computeSpeedometerNeedleDeg(0), -130);
  assert.equal(computeSpeedometerNeedleDeg(80), 0);
  assert.equal(computeSpeedometerNeedleDeg(160), 130);
  assert.equal(computeSpeedometerNeedleDeg(210), 130);
});

test('Weather grip multiplier lowers traction in monsoon vs summer', () => {
  assert.ok(getWeatherGripMultiplier('monsoon') < getWeatherGripMultiplier('winter'));
  assert.ok(getWeatherGripMultiplier('winter') < getWeatherGripMultiplier('summer'));
});

test('Speed limit enforcement caps speed at zone limit when enabled and unlocks when disabled', () => {
  assert.equal(
    computeEffectiveMaxSpeed(85, { speedLimitEnforced: true, customMaxSpeedKmh: 140 }),
    85
  );
  assert.equal(
    computeEffectiveMaxSpeed(85, { speedLimitEnforced: false, customMaxSpeedKmh: 140 }),
    140
  );
});

test('Driving forward advances odometer km and transitions SPR -> Dwarka Expressway', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  const input = {
    throttle: true,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };

  for (let i = 0; i < 450; i++) {
    stepPlayerVehicle(net, state, input, DEFAULT_CFG, 0.05);
    assert.ok(
      state.aerialKm <= state.odometerKm + 1e-6,
      `Step ${i}: aerialKm (${state.aerialKm.toFixed(2)}) must never exceed odometerKm (${state.odometerKm.toFixed(2)})`
    );
  }

  assert.equal(state.segmentId, 'dwarka_expy');
  assert.ok(
    state.odometerKm > 5.0,
    `Odometer (${state.odometerKm.toFixed(2)}) advanced past SPR`
  );
  assert.ok(
    state.speedKmh >= 115,
    `Speed (${state.speedKmh.toFixed(1)}) reached Dwarka Expy pace`
  );
  assert.ok(state.aerialKm > 0 && state.aerialKm <= state.odometerKm);
});

test('Spawning traffic cars adds vehicles and advances them along the road network', () => {
  const net = new RouteNetwork();
  const player = createInitialPlayerState(net);
  const traffic = [
    spawnTrafficVehicle(net, player, 1, 1.0),
    spawnTrafficVehicle(net, player, 2, 1.0),
  ];
  assert.equal(traffic.length, 2);
  const startS = traffic[0].s;
  stepTrafficVehicles(net, traffic, DEFAULT_CFG, 0.05);
  assert.ok(traffic[0].s > startS, 'Traffic vehicle moves forward');
});

test('Reaching the end of Joharji -> Tata Myst triggers arrival at Tata Myst, Kasauli', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  jumpPlayerToSegment(net, state, 'joharji_tata_myst', 0.90, 378);
  const input = {
    throttle: true,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };
  let arrived = false;
  for (let i = 0; i < 120; i++) {
    const res = stepPlayerVehicle(net, state, input, DEFAULT_CFG, 0.05);
    if (res.arrivedNow) arrived = true;
  }
  assert.ok(arrived || state.arrivedAtDestination, 'Player arrives at Tata Myst, Kasauli');
  assert.equal(state.destinationReached, 'tata_myst');
});

test('Turning around supports bidirectional drive south from Tata Myst back to White Building Gurugram', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  jumpPlayerToSegment(net, state, 'joharji_tata_myst', 0.92, 379);
  reversePlayerDirection(net, state);
  assert.equal(state.tripDirection, -1);

  const input = {
    throttle: true,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };
  for (let i = 0; i < 60; i++) {
    stepPlayerVehicle(net, state, input, DEFAULT_CFG, 0.05);
  }
  assert.ok(state.s < net.getSegment('joharji_tata_myst').worldLength - 50, 'Southbound motion decreases s');

  // Verify arrival back at White Building when finishing SPR southbound
  jumpPlayerToSegment(net, state, 'spr_gurugram', 0.12, 750);
  reversePlayerDirection(net, state);
  assert.equal(state.tripDirection, -1);
  let returnedHome = false;
  for (let i = 0; i < 120; i++) {
    const res = stepPlayerVehicle(net, state, input, DEFAULT_CFG, 0.05);
    if (res.arrivedNow) returnedHome = true;
  }
  assert.ok(returnedHome || state.arrivedAtDestination, 'Player arrives back at White Building Gurugram');
  assert.equal(state.destinationReached, 'white_building');
});

test('Night and hillVisibility modes preserve deterministic physics stepping', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  const nightCfg: VehicleConfig = {
    ...DEFAULT_CFG,
    weatherMode: 'monsoon',
    timeOfDay: 'night',
    hillVisibility: 'far',
  };
  const input = {
    throttle: true,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };
  for (let i = 0; i < 40; i++) {
    stepPlayerVehicle(net, state, input, nightCfg, 0.05);
  }
  assert.ok(state.speedKmh > 15, 'Vehicle accelerates smoothly under night/monsoon/far-hill config');
});

test('Spawning Indian commercial/two-wheeler kinds works on narrow 2-lane hill roads', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  jumpPlayerToSegment(net, state, 'kumarhatti_nahan_joharji', 0.25, 364);

  const ace = spawnTrafficVehicle(net, state, 10, 1.0, {
    kind: 'tata_ace',
    aheadMeters: 70,
    oncoming: true,
  });
  const moto = spawnTrafficVehicle(net, state, 11, 1.0, {
    kind: 'motorcycle',
    aheadMeters: 42,
    oncoming: true,
  });
  const truck = spawnTrafficVehicle(net, state, 12, 1.0, {
    kind: 'truck',
    aheadMeters: 95,
    oncoming: false,
  });

  assert.equal(ace.kind, 'tata_ace');
  assert.equal(ace.direction, -1);
  assert.ok(ace.laneOffset > 0, 'Southbound oncoming Tata Ace keeps positive right offset');
  assert.equal(moto.kind, 'motorcycle');
  assert.equal(moto.direction, -1);
  assert.equal(truck.kind, 'truck');
  assert.equal(truck.direction, 1);
  assert.ok(truck.laneOffset < 0, 'Northbound truck keeps negative left-hand offset');
});

test('Cockpit digital cluster formats speed, gear, hill temperature, and corridor badge accurately', () => {
  const hillSnap = formatClusterSnapshot(40.2, 1340, 'Nahan Road (Kumarhatti → Joharji)');
  assert.equal(hillSnap.speedText, '40');
  assert.equal(hillSnap.gearText, 'D');
  assert.equal(hillSnap.tempText, '18°C');
  assert.equal(hillSnap.roadBadge, 'NAHAN RD');

  const parkedSnap = formatClusterSnapshot(0, 225, 'Dwarka Expressway (NH-248BB)');
  assert.equal(parkedSnap.speedText, '0');
  assert.equal(parkedSnap.gearText, 'P');
  assert.equal(parkedSnap.tempText, '24°C');
  assert.equal(parkedSnap.roadBadge, 'NH-248BB');

  const reverseSnap = formatClusterSnapshot(-12, 350, 'Chandigarh Jan Marg');
  assert.equal(reverseSnap.speedText, '12');
  assert.equal(reverseSnap.gearText, 'R');
});

test('Explore mode steps out of the car and walks smoothly grounded on terrain and Chandigarh plazas', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  jumpPlayerToSegment(net, state, 'chandigarh_jan_marg', 0.34, 328);

  const explore = createInitialExploreState();
  assert.equal(explore.active, false);

  enterExploreMode(state, net, explore);
  assert.equal(explore.active, true);
  assert.ok(explore.position.distanceTo(state.worldPosition) >= 2.5);
  assert.ok(Math.abs((explore.position.y - explore.groundY) - 1.72) < 0.05);

  const startWalkX = explore.position.x;
  const startWalkZ = explore.position.z;
  for (let i = 0; i < 20; i++) {
    stepExploreMovement(
      net,
      explore,
      { throttle: true, brake: false, steerLeft: false, steerRight: false },
      0.05
    );
  }
  const movedDist = Math.hypot(explore.position.x - startWalkX, explore.position.z - startWalkZ);
  assert.ok(movedDist > 8, `Explore walk should move at least 8m (moved ${movedDist.toFixed(1)}m)`);
  assert.ok(explore.walkDistanceM > 8);
});

test('Hill climbs report positive gradientPct, high engineLoad, and Kasauli Heritage Ridge arrival', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  jumpPlayerToSegment(net, state, 'kasauli_old_mall', 0.95, 395);
  const input = {
    throttle: true,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };
  for (let i = 0; i < 120; i++) {
    stepPlayerVehicle(net, state, input, DEFAULT_CFG, 0.05);
  }
  assert.ok(state.gradientPct > 2.5, `Expected positive hill gradient, got ${state.gradientPct}%`);
  assert.ok(state.engineLoad > 0.25, `Expected climb engineLoad > 0.25, got ${state.engineLoad}`);
  assert.equal(state.destinationReached, 'kasauli_ridge');
});

test('stepPlayerVehicle resolves traffic and barrier collisions and supports selectable destinations', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  state.speedKmh = 90;

  const blocker = spawnTrafficVehicle(net, state, 99, 0.5, {
    aheadMeters: 1.5,
    oncoming: false,
  });
  blocker.s = state.s + 1.8;
  blocker.laneOffset = state.laneOffset;

  const res = stepPlayerVehicle(
    net,
    state,
    { throttle: true, brake: false, steerLeft: false, steerRight: false, handbrake: false },
    DEFAULT_CFG,
    0.05,
    { traffic: [blocker] }
  );
  assert.equal(res.collision?.collided, true);
  assert.equal(res.collision?.colliderKind, 'traffic');
  assert.ok(state.speedKmh < 85, 'Collision with vehicle ahead must scrub player speed');

  // Verify selectable destination triggers arrival at Dharampur on NH-5 without forcing Tata Myst
  const destState = createInitialPlayerState(net);
  jumpPlayerToSegment(net, destState, 'himalayan_expy_dharampur', 0.95, 375);
  let destArrived = false;
  for (let i = 0; i < 40; i++) {
    const destRes = stepPlayerVehicle(
      net,
      destState,
      { throttle: true, brake: false, steerLeft: false, steerRight: false, handbrake: false },
      { ...DEFAULT_CFG, destinationId: 'dharampur' },
      0.05
    );
    if (destRes.arrivedNow) destArrived = true;
  }
  assert.equal(destArrived || destState.arrivedAtDestination, true);
  assert.equal(destState.destinationReached, 'dharampur');
});

test('Rigid-body velocity speedometer never displays 0 km/h while moving and Autopilot Cruise supports manual override', () => {
  const net = new RouteNetwork();
  const state = createInitialPlayerState(net);
  assert.equal(computeVelocityDisplaySpeedKmh(state), 0);

  // Even creeping very slowly (> 0.15 km/h), speedometer reports >= 1 km/h from ||v|| * 3.6
  stepPlayerVehicle(
    net,
    state,
    { throttle: true, brake: false, steerLeft: false, steerRight: false, handbrake: false },
    DEFAULT_CFG,
    0.05
  );
  const vecSpeed = Math.hypot(state.velocityVec.x, state.velocityVec.y, state.velocityVec.z) * 3.6;
  assert.ok(vecSpeed > 0.2, `Velocity vector magnitude should be non-zero (${vecSpeed.toFixed(3)})`);
  assert.ok(
    computeVelocityDisplaySpeedKmh(state) >= 1,
    'Moving car must never display 0 km/h'
  );

  // Autopilot Cruise accelerates hands-free and keeps vehicle safely on road
  const autoState = createInitialPlayerState(net);
  for (let i = 0; i < 50; i++) {
    stepPlayerVehicle(
      net,
      autoState,
      { throttle: false, brake: false, steerLeft: false, steerRight: false, handbrake: false, autopilot: true },
      { ...DEFAULT_CFG, autopilot: true },
      0.05
    );
  }
  assert.ok(computeVelocityDisplaySpeedKmh(autoState) >= 25, 'Autopilot accelerates smoothly without manual input');

  // Manual braking overrides Autopilot immediately
  const preBrakeKmh = autoState.speedKmh;
  for (let i = 0; i < 12; i++) {
    stepPlayerVehicle(
      net,
      autoState,
      { throttle: false, brake: true, steerLeft: false, steerRight: false, handbrake: false, autopilot: true },
      { ...DEFAULT_CFG, autopilot: true },
      0.05
    );
  }
  assert.ok(autoState.speedKmh < preBrakeKmh - 5, 'Manual braking overrides Autopilot immediately');
});

test('AI traffic maintains safe bumper following gap behind a stopped player SUV without passing through', () => {
  const net = new RouteNetwork();
  const player = createInitialPlayerState(net);
  player.s = 120;
  player.laneOffset = -3.4;
  player.speedKmh = 0;

  const follower = spawnTrafficVehicle(net, player, 7, 1.0, {
    kind: 'sedan',
    aheadMeters: 0,
    oncoming: false,
  });
  follower.segmentId = player.segmentId;
  follower.s = 104; // 16m behind stopped player in same lane
  follower.laneOffset = -3.4;
  follower.direction = 1;

  for (let i = 0; i < 160; i++) {
    stepTrafficVehicles(net, [follower], DEFAULT_CFG, 0.05, player);
  }

  const gapCenter = player.s - follower.s;
  assert.ok(
    gapCenter >= 8.0 && gapCenter < 16.0,
    `Follower must brake and hold safe standoff gap (got ${gapCenter.toFixed(2)}m) instead of clipping through player`
  );
});

test('computeRampHandlingParams smooths high-speed ramp steering and boosts banked corner grip cleanly', () => {
  const straight = computeRampHandlingParams({
    isLoopRamp: false,
    curvatureKappa: 0,
    speedKmh: 58,
    grip: 1.0,
    bankAngleRad: 0,
  });
  const bankedLoop = computeRampHandlingParams({
    isLoopRamp: true,
    curvatureKappa: 0.018,
    speedKmh: 58,
    grip: 1.0,
    bankAngleRad: 0.06,
  });
  const overspeedLoop = computeRampHandlingParams({
    isLoopRamp: true,
    curvatureKappa: 0.025,
    speedKmh: 96,
    grip: 1.0,
    bankAngleRad: 0.04,
  });

  assert.equal(straight.isRampOrCurve, false);
  assert.equal(straight.tireSlipRatio, 0);
  assert.ok(bankedLoop.isRampOrCurve);
  assert.ok(bankedLoop.effectiveGrip > straight.effectiveGrip, 'Banked loop ramp should gain lateral grip support');
  assert.ok(bankedLoop.steerSensitivity < straight.steerSensitivity, 'Curved ramp softens steering twitchiness');
  assert.ok(overspeedLoop.steerSensitivity < bankedLoop.steerSensitivity, 'Higher ramp speed further damps steering sensitivity');
  assert.ok(overspeedLoop.tireSlipRatio > bankedLoop.tireSlipRatio, 'Overspeed loop cornering detects higher lateral slip');

  const net = new RouteNetwork();
  const rampState = createInitialPlayerState(net);
  jumpPlayerToSegment(net, rampState, 'kmp_ne5_cloverleaf_loop', 0.15, 76);
  rampState.speedKmh = 58;
  for (let i = 0; i < 50; i++) {
    stepPlayerVehicle(
      net,
      rampState,
      { throttle: true, brake: false, steerLeft: false, steerRight: false, handbrake: false },
      DEFAULT_CFG,
      0.05
    );
  }
  assert.ok(Math.abs(rampState.laneOffset) < 6.5, `Car should track compact cloverleaf loop smoothly (offset ${rampState.laneOffset.toFixed(2)}m)`);
});



