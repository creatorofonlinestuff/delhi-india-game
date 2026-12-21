import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  attachMonsoonAsphaltShader,
  createMonsoonAsphaltUniforms,
  DEFAULT_RIPPLE,
  evaluateWetAsphalt,
  fresnelSchlick,
  ggxDistribution,
  ggxGeometry,
  MONSOON_ASPHALT_FRAGMENT_SHADER,
  puddleFraction,
  rippleAmplitudeForRain,
  rippleGradient,
  rippleHeight,
  rippleNormal,
  updateMonsoonAsphaltUniforms,
  waterFilmThicknessMm,
  wetAlbedo,
  wetRoughness,
} from './monsoonAsphaltShader';

describe('monsoon wet asphalt BRDF and puddle ripples', () => {
  it('peaks the GGX lobe at normal incidence and widens with roughness', () => {
    assert.ok(ggxDistribution(1, 0.2) > ggxDistribution(1, 0.6));
    assert.ok(ggxDistribution(0.5, 0.3) < ggxDistribution(1, 0.3));
    assert.ok(Math.abs(ggxDistribution(1, 0.4) - 1 / (Math.PI * 0.4 ** 4)) < 1e-6);
    for (let ndoth = 0; ndoth <= 1; ndoth += 0.1) {
      assert.ok(ggxDistribution(ndoth, 0.35) >= 0);
    }
    assert.ok(ggxGeometry(1, 1, 0.4) > ggxGeometry(0.2, 0.2, 0.4));
  });

  it('has the Schlick Fresnel limits', () => {
    assert.equal(fresnelSchlick(1), 0.04);
    assert.ok(Math.abs(fresnelSchlick(0) - 1) < 1e-12);
    let previous = 0;
    for (let c = 1; c >= 0; c -= 0.05) {
      const f = fresnelSchlick(c);
      assert.ok(f >= previous);
      previous = f;
    }
  });

  it('decays ripple rings in space and time', () => {
    assert.ok(Math.abs(rippleHeight(0, 0)) < 1e-12);
    const early = Math.abs(rippleHeight(2, 0.1));
    const late = Math.abs(rippleHeight(2, 1.5));
    const far = Math.abs(rippleHeight(12, 0.1));
    assert.ok(late < early);
    assert.ok(far < early);
    for (let r = 0; r < 20; r += 0.25) {
      assert.ok(Number.isFinite(rippleHeight(r, 0.3)));
    }
  });

  it('matches the analytic ripple gradient to finite differences', () => {
    const r = 3.7;
    const t = 0.8;
    const h = 1e-5;
    const gradient = rippleGradient(r, t);
    const fdR = (rippleHeight(r + h, t) - rippleHeight(r - h, t)) / (2 * h);
    const fdT = (rippleHeight(r, t + h) - rippleHeight(r, t - h)) / (2 * h);
    assert.ok(Math.abs(gradient.dhdr - fdR) < 1e-6);
    assert.ok(Math.abs(gradient.dhdt - fdT) < 1e-6);
  });

  it('perturbs the normal to unit length', () => {
    const n = rippleNormal({ x: 0, y: 1, z: 0 }, { x: 1, z: 0 }, 0.4);
    assert.ok(Math.abs(Math.hypot(n.x, n.y, n.z) - 1) < 1e-12);
    assert.ok(n.x < 0);
  });

  it('retains more water with rain and porosity, less on steep grades', () => {
    assert.ok(waterFilmThicknessMm(20, 0.2, 2) > waterFilmThicknessMm(5, 0.2, 2));
    assert.ok(waterFilmThicknessMm(20, 0.5, 2) > waterFilmThicknessMm(20, 0.1, 2));
    assert.ok(waterFilmThicknessMm(20, 0.3, 20) < waterFilmThicknessMm(20, 0.3, 2));
    assert.ok(puddleFraction(2, 0.4, 1) > puddleFraction(0.2, 0.4, 1));
    assert.ok(puddleFraction(0.3, 0.4, 30) < puddleFraction(0.3, 0.4, 1));
  });

  it('darkens and smooths the surface as the film grows', () => {
    assert.ok(wetAlbedo(0.18, 2, 0.6) < wetAlbedo(0.18, 0.1, 0));
    assert.ok(wetRoughness(0.6, 2, 0.8) < wetRoughness(0.6, 0.1, 0));
    assert.ok(wetRoughness(0.6, 1, 0.2) >= 0.02);
  });

  it('evaluates a finite, non-negative wet BRDF', () => {
    const result = evaluateWetAsphalt({
      rainMmH: 18,
      porosity: 0.25,
      slopeDeg: 3,
      microReliefMm: 0.5,
      roughnessDry: 0.55,
      albedoDry: 0.17,
      ndotv: 0.7,
      ndotl: 0.8,
      ndoth: 0.95,
      rippleRadiusM: 2.5,
      timeS: 0.4,
    });
    for (const value of Object.values(result)) assert.ok(Number.isFinite(value));
    assert.ok(result.specularGgx >= 0);
    assert.ok(result.diffuse >= 0);
    assert.ok(result.filmMm > 0);
    assert.ok(result.puddleFraction >= 0 && result.puddleFraction <= 1);
    assert.ok(Math.abs(result.rippleHeightM - rippleHeight(2.5, 0.4, DEFAULT_RIPPLE)) < 1e-15);
  });

  it('ships a complete GLSL fragment shader with no placeholders', () => {
    for (const token of ['ggx', 'fresnel', 'rippleHeight', 'puddleMask', 'gl_FragColor', 'uWetTime']) {
      assert.ok(MONSOON_ASPHALT_FRAGMENT_SHADER.includes(token), `missing ${token}`);
    }
    assert.ok(!/\bTODO\b|placeholder|mock/i.test(MONSOON_ASPHALT_FRAGMENT_SHADER));
  });

  it('patches a standard material once and injects the wet shader', () => {
    const material = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const uniforms = createMonsoonAsphaltUniforms();
    attachMonsoonAsphaltShader(material, uniforms);
    assert.equal(material.userData.monsoonAsphaltPatched, true);
    assert.equal(material.customProgramCacheKey(), 'monsoon-wet-asphalt-v1');
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\n#include <begin_vertex>',
      fragmentShader:
        '#include <common>\n#include <color_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>',
    };
    material.onBeforeCompile(shader as never, {} as never);
    assert.ok(shader.vertexShader.includes('vWetWorldPos'));
    assert.ok(shader.fragmentShader.includes('puddleMask'));
    assert.ok(shader.fragmentShader.includes('perturbWetNormal'));
    assert.ok(shader.fragmentShader.includes('wetAsphaltSpecular'));
    assert.equal(shader.uniforms.uWetTime, uniforms.uWetTime);
    // Idempotent: a second attach does not double-wrap onBeforeCompile.
    const patched = material.onBeforeCompile;
    attachMonsoonAsphaltShader(material, uniforms);
    assert.equal(material.onBeforeCompile, patched);
    material.dispose();
  });

  it('updates uniforms from the monsoon state', () => {
    const uniforms = createMonsoonAsphaltUniforms();
    updateMonsoonAsphaltUniforms(uniforms, {
      timeS: 12.5,
      rainMmH: 30,
      puddleDepth: 0.8,
      sunDirection: { x: 0, y: 1, z: 0 },
      skyColor: 0x112233,
      fogDensity: 0.002,
    });
    assert.equal(uniforms.uWetTime.value, 12.5);
    assert.ok(Math.abs(uniforms.uRainIntensity.value - 0.75) < 1e-12);
    assert.equal(uniforms.uPuddleDepth.value, 0.8);
    assert.equal(uniforms.uSunDirection.value.y, 1);
    assert.equal(uniforms.uFogDensity.value, 0.002);
    assert.ok(rippleAmplitudeForRain(30) > rippleAmplitudeForRain(1));
  });
});
