import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createStateLandmarkObject,
  getCityLandmarkKinds,
  type StateLandmarkKind,
} from './stateLandmarks';

test('city landmark catalog gives each major North India route a distinct identity', () => {
  assert.ok(getCityLandmarkKinds({ id: 'jaipur', state: 'Rajasthan' }).includes('fort_ridge'));
  assert.ok(getCityLandmarkKinds({ id: 'amritsar', state: 'Punjab' }).includes('golden_temple_arch'));
  assert.ok(getCityLandmarkKinds({ id: 'manali', state: 'Himachal' }).includes('tunnel_portal'));
  assert.ok(getCityLandmarkKinds({ id: 'manali', state: 'Himachal' }).includes('beas_bridge'));
  assert.ok(getCityLandmarkKinds({ id: 'kasauli', state: 'Himachal' }).includes('tata_myst_enclave'));
  assert.ok(getCityLandmarkKinds({ id: 'leh', state: 'Ladakh' }).includes('stupa'));
  assert.ok(getCityLandmarkKinds({ id: 'agra', state: 'Uttar Pradesh' }).includes('taj_mahal'));
  assert.ok(getCityLandmarkKinds({ id: 'delhi', state: 'Delhi NCR' }).includes('qutub_minar'));
  assert.ok(getCityLandmarkKinds({ id: 'delhi', state: 'Delhi NCR' }).includes('lotus_temple'));
  assert.ok(getCityLandmarkKinds({ id: 'manali', state: 'Himachal' }).includes('hadimba_temple'));
  assert.ok(getCityLandmarkKinds({ id: 'nainital', state: 'Uttarakhand' }).includes('naina_lake'));
  assert.ok(getCityLandmarkKinds({ id: 'rishikesh', state: 'Uttarakhand' }).includes('lakshman_jhula'));
  assert.deepEqual(getCityLandmarkKinds({ id: 'varanasi', state: 'Uttar Pradesh' }), []);
});

test('every landmark builder creates finite, non-empty Three.js geometry', () => {
  const kinds: StateLandmarkKind[] = [
    'mustard_field',
    'lit_dhaba',
    'red_sandstone_arch',
    'wooden_hill_house',
    'bro_milestone',
    'snow_peak',
    'stupa',
    'golden_temple_arch',
    'fort_ridge',
    'tata_myst_enclave',
    'beas_bridge',
    'tunnel_portal',
    'india_gate',
    'golden_temple',
    'hawa_mahal',
    'shimla_church',
    'taj_mahal',
    'qutub_minar',
    'lotus_temple',
    'hadimba_temple',
    'naina_lake',
    'lakshman_jhula',
  ];
  for (const kind of kinds) {
    const obj = createStateLandmarkObject(kind, 1.25);
    assert.ok(obj.children.length > 0, `${kind} has no children`);
    let meshCount = 0;
    obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      meshCount++;
      const pos = child.geometry.getAttribute('position');
      assert.ok(pos && pos.count > 0, `${kind} mesh has no positions`);
      for (let i = 0; i < pos.count; i++) {
        assert.ok(Number.isFinite(pos.getX(i)));
        assert.ok(Number.isFinite(pos.getY(i)));
        assert.ok(Number.isFinite(pos.getZ(i)));
      }
    });
    assert.ok(meshCount > 0, `${kind} produced no meshes`);
  }
});
