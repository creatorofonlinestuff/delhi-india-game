import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  attachFoliageWindAttributes,
  attachWindSwayShader,
  bridsonPoissonDisk,
  buildInstanceBuffers,
  cantileverCurvature,
  cantileverDeflection,
  cantileverTipDeflection,
  createFoliageInstancedMesh,
  createTreeGeometry,
  createWindUniforms,
  FOLIAGE_SPECIES,
  gustSpeedMs,
  instanceSway,
  poissonDensity,
  scatterBiomeFoliage,
  swayAngleRad,
  truckWakeSpeedMs,
  windLoadNPerM,
  windPressurePa,
  type FoliageInstance,
} from './poissonFoliageInstancer';

function minPairDistance(points: Array<{ x: number; z: number }>): number {
  let min = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      min = Math.min(min, Math.hypot(points[i].x - points[j].x, points[i].z - points[j].z));
    }
  }
  return min;
}

describe('Poisson foliage instancing and wind sway', () => {
  it('respects the Poisson-disk radius deterministically', () => {
    const a = bridsonPoissonDisk({ widthM: 120, heightM: 90, minDistM: 8, seed: 12 });
    const b = bridsonPoissonDisk({ widthM: 120, heightM: 90, minDistM: 8, seed: 12 });
    assert.deepEqual(a, b);
    assert.ok(a.length > 15);
    assert.ok(minPairDistance(a) >= 8 - 1e-9, `min ${minPairDistance(a)}`);
    for (const p of a) assert.ok(p.x >= 0 && p.x < 120 && p.z >= 0 && p.z < 90);
    const smaller = bridsonPoissonDisk({ widthM: 120, heightM: 90, minDistM: 16, seed: 12 });
    assert.ok(smaller.length < a.length);
    assert.ok(Math.abs(poissonDensity(a, 120, 90) - a.length / 10800) < 1e-12);
  });

  it('caps the point count and handles a degenerate box', () => {
    const capped = bridsonPoissonDisk({ widthM: 60, heightM: 60, minDistM: 2, seed: 3, maxPoints: 17 });
    assert.equal(capped.length, 17);
    const tiny = bridsonPoissonDisk({ widthM: 0.5, heightM: 0.5, minDistM: 5, seed: 3 });
    assert.equal(tiny.length, 1);
  });

  it('defines distinct procedural species for every biome', () => {
    const ids = new Set<string>();
    for (const list of Object.values(FOLIAGE_SPECIES)) {
      assert.ok(list.length >= 2);
      for (const species of list) {
        assert.ok(!ids.has(species.id));
        ids.add(species.id);
        assert.ok(species.trunkHeightM > 0 && species.flexuralRigidityNm2 > 0 && species.dragAreaM2 > 0);
      }
    }
  });

  it('scatters only on plantable slopes', () => {
    const flat = scatterBiomeFoliage({
      biome: 'shivalik',
      widthM: 80,
      heightM: 80,
      minDistM: 9,
      seed: 5,
      heightAt: () => 1000,
    });
    assert.ok(flat.length > 5);
    for (const instance of flat) {
      assert.equal(instance.y, 1000);
      assert.ok(instance.scale >= 0.7 && instance.scale <= 1.3);
      assert.ok(instance.windPhase >= 0 && instance.windPhase <= Math.PI * 2);
    }
    const cliff = scatterBiomeFoliage({
      biome: 'shivalik',
      widthM: 80,
      heightM: 80,
      minDistM: 9,
      seed: 5,
      heightAt: (x) => x * 10,
      maxSlopeDeg: 20,
    });
    assert.equal(cliff.length, 0);
  });

  it('solves the Euler-Bernoulli cantilever in closed form', () => {
    const L = 10;
    const EI = 20_000;
    const q = 40;
    assert.equal(cantileverDeflection(0, L, EI, q), 0);
    const tip = cantileverDeflection(L, L, EI, q);
    assert.ok(Math.abs(tip - cantileverTipDeflection(L, EI, q)) < 1e-12);
    assert.ok(Math.abs(tip - (q * L ** 4) / (8 * EI)) < 1e-12);
    let previous = -1;
    for (let x = 0; x <= L; x += 0.5) {
      const d = cantileverDeflection(x, L, EI, q);
      assert.ok(d >= previous);
      previous = d;
    }
    assert.ok(cantileverCurvature(0, L, EI, q) > cantileverCurvature(L - 0.01, L, EI, q));
    assert.equal(cantileverDeflection(5, L, EI, 0), 0);
  });

  it('computes quadratic wind pressure and decaying truck wakes', () => {
    assert.equal(windPressurePa(0), 0);
    assert.ok(Math.abs(windPressurePa(20) - windPressurePa(10) * 4) < 1e-9);
    assert.ok(windLoadNPerM(20, 5, 10) > windLoadNPerM(10, 5, 10));
    assert.equal(truckWakeSpeedMs(0, 80), 0);
    const near = truckWakeSpeedMs(6, 80);
    const far = truckWakeSpeedMs(60, 80);
    assert.ok(near > far);
    assert.ok(far < near * 0.2);
    assert.equal(truckWakeSpeedMs(20, 0), 0);
  });

  it('generates bounded, deterministic gusts', () => {
    for (let t = 0; t < 60; t += 0.37) {
      const speed = gustSpeedMs(t, 8, 6, 0.21, 1.3);
      assert.ok(Number.isFinite(speed) && speed >= 0 && speed <= 14.1);
      assert.equal(speed, gustSpeedMs(t, 8, 6, 0.21, 1.3));
    }
  });

  it('builds translation · rotation · scale instance matrices', () => {
    const species = FOLIAGE_SPECIES.alpine[0];
    const instances: FoliageInstance[] = [
      { x: 10, y: 2000, z: -30, scale: 1.5, rotationY: Math.PI / 2, speciesIndex: 0, species, windPhase: 0.4, color: [0.2, 0.3, 0.1] },
      { x: -5, y: 2100, z: 8, scale: 0.8, rotationY: 0, speciesIndex: 0, species, windPhase: 1.9, color: [0.3, 0.4, 0.2] },
    ];
    const buffers = buildInstanceBuffers(instances);
    assert.equal(buffers.matrices.length, 32);
    const m = new THREE.Matrix4().fromArray(buffers.matrices, 0);
    const origin = new THREE.Vector3().applyMatrix4(m);
    assert.ok(Math.abs(origin.x - 10) < 1e-6 && Math.abs(origin.y - 2000) < 1e-6 && Math.abs(origin.z + 30) < 1e-6);
    const scale = new THREE.Vector3().setFromMatrixScale(m);
    assert.ok(Math.abs(scale.x - 1.5) < 1e-6 && Math.abs(scale.y - 1.5) < 1e-6);
    assert.ok(Math.abs(buffers.phases[0] - 0.4) < 1e-6);
    assert.ok(Math.abs(buffers.phases[1] - 1.9) < 1e-6);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(buffers.colors[c] - [0.2, 0.3, 0.1][c]) < 1e-6);
  });

  it('bends flexible trees more than stiff ones and more in strong wind', () => {
    const species = FOLIAGE_SPECIES.alpine[0];
    const instance: FoliageInstance = {
      x: 0, y: 0, z: 0, scale: 1, rotationY: 0, speciesIndex: 0, species, windPhase: 0.7, color: [0, 0, 0],
    };
    const calm = instanceSway(instance, { baseSpeedMs: 2, amplitudeMs: 1, directionRad: 0 }, 4);
    const gale = instanceSway(instance, { baseSpeedMs: 20, amplitudeMs: 8, directionRad: 0 }, 4);
    assert.ok(gale.tipDeflectionM > calm.tipDeflectionM);
    assert.ok(gale.angleRad > calm.angleRad);
    const stiffer = instanceSway({ ...instance, species: { ...species, flexuralRigidityNm2: species.flexuralRigidityNm2 * 10 } }, { baseSpeedMs: 20, amplitudeMs: 8, directionRad: 0 }, 4);
    assert.ok(stiffer.tipDeflectionM < gale.tipDeflectionM);
    const wake = instanceSway(instance, { baseSpeedMs: 2, amplitudeMs: 1, directionRad: 0, truckSpeedMs: 90, truckDistanceM: 5 }, 4);
    assert.ok(wake.tipDeflectionM > calm.tipDeflectionM);
    assert.ok(Math.abs(swayAngleRad(1, 10) - Math.atan(0.1)) < 1e-12);
  });

  it('patches the wind sway shader once', () => {
    const material = new THREE.MeshStandardMaterial();
    const uniforms = createWindUniforms();
    attachWindSwayShader(material, uniforms);
    assert.equal(material.userData.foliageWindPatched, true);
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '' };
    material.onBeforeCompile(shader as never, {} as never);
    assert.ok(shader.vertexShader.includes('swayFoliage'));
    assert.ok(shader.vertexShader.includes('aWindPhase'));
    assert.equal(shader.uniforms.uWindTime, uniforms.uWindTime);
    const patched = material.onBeforeCompile;
    attachWindSwayShader(material, uniforms);
    assert.equal(material.onBeforeCompile, patched);
    material.dispose();
  });

  it('builds a procedural tree geometry and an instanced mesh', () => {
    const species = FOLIAGE_SPECIES.shivalik[0];
    const geometry = createTreeGeometry(species, 5);
    const positions = geometry.getAttribute('position');
    assert.ok(positions.count > 30);
    assert.equal(geometry.getAttribute('normal').count, positions.count);
    for (const v of positions.array) assert.ok(Number.isFinite(v));
    geometry.dispose();

    const instances = scatterBiomeFoliage({
      biome: 'shivalik',
      widthM: 40,
      heightM: 40,
      minDistM: 12,
      seed: 2,
      heightAt: (x, z) => 800 + x * 0.1 + z * 0.05,
    });
    const bundle = createFoliageInstancedMesh(instances.slice(0, 5), { castShadow: false });
    assert.equal(bundle.mesh.count, 5);
    assert.equal(bundle.mesh.castShadow, false);
    assert.ok(bundle.mesh.geometry.getAttribute('aWindPhase'));
    assert.ok(bundle.material.userData.foliageWindPatched);
    assert.equal(bundle.mesh.instanceMatrix.array.length, 5 * 16);
    assert.ok(bundle.uniforms.uWindTime.value === 0);
    bundle.mesh.geometry.dispose();
    bundle.material.dispose();
    bundle.mesh.dispose();
  });

  it('attaches the wind phase attribute to geometry', () => {
    const geometry = new THREE.BufferGeometry();
    const phases = new Float32Array([0.1, 0.2, 0.3]);
    attachFoliageWindAttributes(geometry, phases);
    const attribute = geometry.getAttribute('aWindPhase');
    assert.ok(attribute instanceof THREE.InstancedBufferAttribute);
    assert.equal(attribute.count, 3);
    geometry.dispose();
  });
});
