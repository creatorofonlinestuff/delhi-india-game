import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { RouteNetwork } from '../world/routeGraph';
import {
  buildStaticCollidersFromNetwork,
  MIN_OVERPASS_CLEARANCE_M,
  PLAYER_SUV_BOUNDS,
  resolvePlayerCollisions,
  validateFlyoverClearances,
} from './collisionSystem';
import { createInitialPlayerState, spawnTrafficVehicle } from './vehiclePhysics';

test('Every flyover crossing in RouteNetwork exceeds SUV height + safety clearance', () => {
  const net = new RouteNetwork();
  const violations = validateFlyoverClearances(net);
  assert.equal(
    violations.length,
    0,
    `Expected zero flyover clearance violations (SUV height ${PLAYER_SUV_BOUNDS.heightM}m, min ${MIN_OVERPASS_CLEARANCE_M}m)`
  );
});

test('Static collider builder extracts piers and toll islands aligned to road network', () => {
  const net = new RouteNetwork();
  const colliders = buildStaticCollidersFromNetwork(net);
  assert.ok(colliders.some((c) => c.kind === 'pier'), 'Includes bridge pier colliders');
  assert.ok(colliders.some((c) => c.kind === 'toll_island'), 'Includes FASTag toll island colliders');
});

test('resolvePlayerCollisions prevents passing through traffic vehicles and guardrails', () => {
  const net = new RouteNetwork();
  const player = createInitialPlayerState(net);
  const seg = net.getSegment('spr_gurugram');
  const sample = net.sampleAtS('spr_gurugram', player.s);

  const carAhead = spawnTrafficVehicle(net, player, 1, 1.0, {
    kind: 'truck',
    aheadMeters: 0,
    oncoming: false,
  });
  carAhead.segmentId = 'spr_gurugram';
  carAhead.s = player.s + 1.5;
  carAhead.laneOffset = -3.2;

  const res = resolvePlayerCollisions({
    segmentId: player.segmentId,
    s: player.s,
    laneOffset: -3.2,
    tripDirection: 1,
    speedKmh: 72,
    worldPosition: sample.position.clone().addScaledVector(sample.right, -3.2),
    worldLength: seg.worldLength,
    roadWidth: seg.width,
    hasMedian: seg.hasMedian,
    rightVec: sample.right,
    tangentVec: sample.tangent,
    staticColliders: [],
    traffic: [carAhead],
  });

  assert.equal(res.collided, true);
  assert.equal(res.colliderKind, 'traffic');
  assert.ok(res.speedAfterKmh < 72, 'Impact reduces speed instead of passing cleanly through');
});

test('Hill retaining walls and Tata Myst gated perimeter boundary walls block penetration while entrance gate stays drivable', () => {
  const net = new RouteNetwork();
  const colliders = buildStaticCollidersFromNetwork(net);
  assert.ok(colliders.some((c) => c.kind === 'retaining_wall' && c.segmentId === 'kumarhatti_nahan_joharji'));
  assert.ok(colliders.some((c) => c.id === 'tata_myst:wall_front_left'));
  assert.ok(colliders.some((c) => c.id === 'tata_myst:wall_west'));
  assert.ok(colliders.some((c) => c.id === 'tata_myst:villa_1'));

  const seg = net.getSegment('joharji_tata_myst');
  const endSample = seg.samples[seg.samples.length - 1];
  const fwdLen = Math.hypot(endSample.tangent.x, endSample.tangent.z) || 1;
  const fwdX = endSample.tangent.x / fwdLen;
  const fwdZ = endSample.tangent.z / fwdLen;
  const rightX = -fwdZ;
  const rightZ = fwdX;

  // Test open central gate drive (lx = 0, lz = -18.5) passes cleanly
  const gateOpenPos = new THREE.Vector3(
    endSample.position.x + fwdX * 18.5,
    endSample.position.y,
    endSample.position.z + fwdZ * 18.5
  );
  const openRes = resolvePlayerCollisions({
    segmentId: seg.id,
    s: seg.worldLength - 5,
    laneOffset: 0,
    tripDirection: 1,
    speedKmh: 28,
    worldPosition: gateOpenPos,
    worldLength: seg.worldLength,
    roadWidth: seg.width,
    hasMedian: false,
    rightVec: endSample.right,
    tangentVec: endSample.tangent,
    staticColliders: colliders,
    traffic: [],
  });
  assert.equal(openRes.collided, false, 'Central gated entrance aisle must remain open for driving');

  // Test hitting Tata Myst left perimeter stone wall (lx = -22, lz = -18.5) triggers retaining_wall collision
  const wallHitPos = new THREE.Vector3(
    endSample.position.x + rightX * -22 + fwdX * 18.5,
    endSample.position.y,
    endSample.position.z + rightZ * -22 + fwdZ * 18.5
  );
  const wallRes = resolvePlayerCollisions({
    segmentId: seg.id,
    s: seg.worldLength - 5,
    laneOffset: -2.0,
    tripDirection: 1,
    speedKmh: 44,
    worldPosition: wallHitPos,
    worldLength: seg.worldLength,
    roadWidth: seg.width,
    hasMedian: false,
    rightVec: endSample.right,
    tangentVec: endSample.tangent,
    staticColliders: colliders,
    traffic: [],
  });
  assert.equal(wallRes.collided, true);
  assert.equal(wallRes.colliderKind, 'retaining_wall');
  assert.ok(wallRes.speedAfterKmh < 44);
});

