import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { applyBishopRoadFrames, segmentCorridorClearance, type SampledPoint } from './routeGraph';
import { panEdgeWorldPoints, panPathWorldPolyline } from './panNorthIndiaRoute';

function samplesAlongZ(lengthM = 120, stepM = 10): SampledPoint[] {
  const samples: SampledPoint[] = [];
  for (let i = 0; i <= lengthM / stepM; i++) {
    const position = new THREE.Vector3(0, 0, -i * stepM);
    samples.push({
      position,
      tangent: new THREE.Vector3(0, 0, -1),
      right: new THREE.Vector3(1, 0, 0),
      s: i * stepM,
      t: i / (lengthM / stepM),
      kappa: 0,
    });
  }
  return samples;
}

describe('live world builder uses Bishop RMF', () => {
  it('keeps the cross-section orthonormal and perpendicular to the tangent', () => {
    const samples = samplesAlongZ();
    applyBishopRoadFrames(samples, 80);
    for (const sample of samples) {
      assert.ok(Math.abs(sample.right.length() - 1) < 1e-9, 'right is unit length');
      assert.ok(Math.abs(sample.right.dot(sample.tangent)) < 1e-9, 'right ⟂ tangent');
    }
  });

  it('has no 180° twist flip across an inflection-heavy S-bend', () => {
    const samples: SampledPoint[] = [];
    for (let i = 0; i < 80; i++) {
      const position = new THREE.Vector3(30 * Math.sin(i / 9), 0, -i * 6);
      samples.push({
        position,
        tangent: new THREE.Vector3(0, 0, -1),
        right: new THREE.Vector3(1, 0, 0),
        s: i * 6,
        t: i / 79,
        kappa: 0.06 * Math.cos(i / 9), // sign changes at every inflection
      });
    }
    applyBishopRoadFrames(samples, 70);
    for (let i = 1; i < samples.length; i++) {
      assert.ok(
        samples[i - 1].right.dot(samples[i].right) > 0.9,
        `no flip at sample ${i}: ${samples[i - 1].right.dot(samples[i].right)}`
      );
    }
  });

  it('reports signed corridor clearance: positive on the road, negative in rock', () => {
    const samples = samplesAlongZ(200);
    assert.ok(segmentCorridorClearance(samples, 0, -100) > 5);
    assert.ok(segmentCorridorClearance(samples, 30, -100) < 0);
    assert.ok(Math.abs(segmentCorridorClearance(samples, 7, -100)) < 0.5);
  });
});

describe('canonical city stitching', () => {
  const chains: Array<[string, string, string]> = [
    ['gurugram', 'jaipur', 'udaipur'],
    ['delhi', 'rishikesh', 'nainital'],
    ['shimla', 'manali', 'leh'],
  ];

  it('shares the exact junction vertex between adjacent canonical edges', () => {
    for (const [a, b, c] of chains) {
      const first = panEdgeWorldPoints(a, b);
      const second = panEdgeWorldPoints(b, c);
      const end = first[first.length - 1];
      const start = second[0];
      assert.ok(Math.abs(end[0] - start[0]) < 1e-6, `${a}->${b}->${c} x`);
      assert.ok(Math.abs(end[1] - start[1]) < 1e-6, `${a}->${b}->${c} y`);
      assert.ok(Math.abs(end[2] - start[2]) < 1e-6, `${a}->${b}->${c} z`);
    }
  });

  it('is orientation-consistent: b->a is the exact reverse of a->b', () => {
    for (const [a, b] of [['gurugram', 'jaipur'], ['manali', 'leh']] as const) {
      const forward = panEdgeWorldPoints(a, b);
      const backward = panEdgeWorldPoints(b, a);
      assert.equal(forward.length, backward.length);
      for (let i = 0; i < forward.length; i++) {
        assert.ok(Math.abs(forward[i][0] - backward[backward.length - 1 - i][0]) < 1e-6);
        assert.ok(Math.abs(forward[i][2] - backward[backward.length - 1 - i][2]) < 1e-6);
      }
    }
  });

  it('emits no duplicated consecutive vertex when paths are stitched', () => {
    const path = panPathWorldPolyline(['delhi', 'rishikesh', 'nainital']);
    for (let i = 1; i < path.length; i++) {
      const duplicated = path[i][0] === path[i - 1][0] && path[i][2] === path[i - 1][2];
      assert.equal(duplicated, false, `duplicate vertex at ${i}`);
    }
  });
});
