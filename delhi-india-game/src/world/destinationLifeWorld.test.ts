import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  animateFootAvatar,
  createDestinationHub,
  createFootAvatar,
  positionTrekMarkersOnTerrain,
  updateDestinationHub,
} from './destinationLifeWorld';
import {
  DESTINATION_LODGES,
  resolveDestinationLodge,
} from '../sim/destinationLife';

const kasauli = resolveDestinationLodge('kasauli_pinecrest');

test('every destination lodge builds a complete hub with a marker per trek waypoint', () => {
  for (const lodge of DESTINATION_LODGES) {
    const hub = createDestinationHub(lodge);
    assert.equal(hub.group.name, `destination_hub_${lodge.id}`);
    assert.ok(hub.group.children.length > 40, `${lodge.id} primitive count`);
    assert.deepEqual(
      hub.waypointMarkers.map((m) => m.id),
      lodge.trail.waypoints.map((w) => w.id)
    );
    assert.ok(hub.reception && hub.cafe && hub.bonfire && hub.trailhead && hub.balcony);
    assert.ok(hub.glowParts.length >= 15);
    assert.equal(hub.walkers.length, 5);
  }
});

test('night glow raises emissive intensity on hub lights', () => {
  const hub = createDestinationHub(kasauli);
  const part = hub.glowParts[0];
  const mat = part.material as THREE.MeshStandardMaterial;
  updateDestinationHub(hub, 0.016, 0, 0);
  const day = mat.emissiveIntensity;
  updateDestinationHub(hub, 0.016, 1, 2);
  const night = mat.emissiveIntensity;
  assert.ok(night > day);
  assert.ok(Number.isFinite(mat.emissiveIntensity));
});

test('promenade walkers stroll along Mall Road over time', () => {
  const hub = createDestinationHub(kasauli);
  updateDestinationHub(hub, 0.016, 0.5, 0);
  const startX = hub.walkers[0].position.x;
  updateDestinationHub(hub, 0.016, 0.5, 6);
  assert.notEqual(hub.walkers[0].position.x, startX);
  assert.ok(hub.walkers[0].position.x >= -20 && hub.walkers[0].position.x <= 20);
});

test('trek markers snap onto supplied terrain heights and return the summit', () => {
  const hub = createDestinationHub(kasauli);
  hub.group.position.set(100, 5, -200);
  const summit = positionTrekMarkersOnTerrain(hub, () => 42);
  assert.equal(summit.y, 42);
  assert.ok(summit.x > 100, 'summit offset should carry through the hub transform');
  const post = hub.group.children.find(
    (c) => c instanceof THREE.Group && c.userData.markerIndex !== undefined
  ) as THREE.Group | undefined;
  assert.ok(post);
  assert.ok(Math.abs(post.position.y - 42.1) < 1e-6);
});

test('foot avatar exposes rig parts and the walk cycle animates limbs', () => {
  const avatar = createFootAvatar();
  assert.ok(avatar.group.getObjectByName('foot_avatar'));
  animateFootAvatar(avatar, 0, 1);
  const rest = avatar.leftLeg.rotation.x;
  animateFootAvatar(avatar, Math.PI / 2, 1);
  assert.notEqual(avatar.leftLeg.rotation.x, rest);
  assert.ok(avatar.leftArm.rotation.x !== 0);
  animateFootAvatar(avatar, 0, 0);
  assert.equal(avatar.leftLeg.rotation.x, 0);
});
