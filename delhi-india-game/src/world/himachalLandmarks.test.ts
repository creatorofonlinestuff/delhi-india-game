import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  applyHimachalLandmarkGlow,
  createHimachalLandmark,
  getHimachalLandmarkSpec,
  HIMACHAL_LANDMARK_CATALOG,
  type HimachalLandmarkKind,
} from './himachalLandmarks';

const KINDS: HimachalLandmarkKind[] = HIMACHAL_LANDMARK_CATALOG.map((s) => s.kind);

test('catalog lists all seven NH-5 / Kasauli landmarks with unique feature ids', () => {
  assert.equal(HIMACHAL_LANDMARK_CATALOG.length, 7);
  assert.equal(new Set(KINDS).size, 7);
  assert.equal(new Set(HIMACHAL_LANDMARK_CATALOG.map((s) => s.featureId)).size, 7);
  for (let i = 1; i < HIMACHAL_LANDMARK_CATALOG.length; i++) {
    assert.ok(
      HIMACHAL_LANDMARK_CATALOG[i].kmMarker > HIMACHAL_LANDMARK_CATALOG[i - 1].kmMarker,
      'km markers should progress along the route'
    );
  }
  assert.equal(getHimachalLandmarkSpec('rampur_sutlej_gorge').kmMarker, 458);
});

test('every landmark builds a named primitive group with glow parts', () => {
  for (const kind of KINDS) {
    const handle = createHimachalLandmark(kind);
    assert.equal(handle.group.name, `himachal_landmark_${kind}`);
    assert.ok(handle.group.children.length >= 8, `${kind} children`);
    assert.ok(handle.glowParts.length >= 1, `${kind} glow parts`);
    for (const part of handle.glowParts) {
      assert.ok(part.material instanceof THREE.MeshStandardMaterial);
      assert.ok(typeof part.userData.glowKind === 'string');
    }
  }
});

test('Parwanoo ropeway exposes three animated cable-car cabins', () => {
  const handle = createHimachalLandmark('parwanoo_timber_trail');
  assert.equal(handle.animatedCabins.length, 3);
  for (const cabin of handle.animatedCabins) {
    assert.ok(cabin instanceof THREE.Group);
    assert.ok(cabin.position.y > 15);
  }
});

test('Rampur gorge carries a named Sutlej river mesh', () => {
  const handle = createHimachalLandmark('rampur_sutlej_gorge');
  assert.ok(handle.group.getObjectByName('sutlej_river'));
});

test('night glow raises emissive intensity and clamps at both ends', () => {
  const handle = createHimachalLandmark('parwanoo_timber_trail');
  const part = handle.glowParts[0];
  const mat = part.material as THREE.MeshStandardMaterial;

  applyHimachalLandmarkGlow(handle, {
    cableCarCabins: 0,
    dhabaStringLights: 0,
    chevronMarkers: 0,
  });
  const day = mat.emissiveIntensity;
  applyHimachalLandmarkGlow(handle, {
    cableCarCabins: 1,
    dhabaStringLights: 1,
    chevronMarkers: 1,
  });
  const night = mat.emissiveIntensity;
  assert.ok(night > day);
  assert.ok(day >= 0.08);

  applyHimachalLandmarkGlow(handle, {
    cableCarCabins: -5,
    dhabaStringLights: 9,
    chevronMarkers: Number.NaN,
  });
  assert.ok(Number.isFinite(mat.emissiveIntensity));
  assert.ok(mat.emissiveIntensity <= 1.43 + 1e-9);
});

test('landmark construction is deterministic in structure', () => {
  for (const kind of KINDS) {
    const a = createHimachalLandmark(kind);
    const b = createHimachalLandmark(kind);
    assert.equal(a.group.children.length, b.group.children.length);
    assert.equal(a.glowParts.length, b.glowParts.length);
  }
});
