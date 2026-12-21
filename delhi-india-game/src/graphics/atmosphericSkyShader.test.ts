import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  ATMOSPHERE_PRESETS,
  acesToneMap,
  computeSkyRadiance,
  createAtmosphericSkyDome,
  createAtmosphericSkyUniforms,
  describeAtmosphere,
  hazeMultiplier,
  henyeyGreensteinPhase,
  linearToSrgb,
  rayleighPhase,
  raySphereIntersection,
  resolveAtmospherePreset,
  SKY_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
  skyRadianceToSrgb,
  sunDirection,
  updateAtmosphereUniforms,
  v3,
} from './atmosphericSkyShader';

const ZENITH = v3(0, 1, 0);

function finitePositive(c: { x: number; y: number; z: number }) {
  for (const v of [c.x, c.y, c.z]) assert.ok(Number.isFinite(v) && v >= 0);
}

describe('atmospheric Rayleigh/Mie sky', () => {
  it('has normalised, anisotropic phase functions', () => {
    assert.ok(Math.abs(henyeyGreensteinPhase(0, 0) - 1 / (4 * Math.PI)) < 1e-12);
    assert.ok(henyeyGreensteinPhase(1, 0.8) > henyeyGreensteinPhase(-1, 0.8));
    assert.ok(rayleighPhase(1) > rayleighPhase(0));
    assert.ok(Math.abs(rayleighPhase(0) - 3 / (16 * Math.PI)) < 1e-12);
  });

  it('intersects the planet and atmosphere spheres correctly', () => {
    const origin = 6_371_000 + 1000;
    assert.ok(Number.isFinite(raySphereIntersection(origin, v3(0, -1, 0), 6_371_000)));
    assert.equal(raySphereIntersection(origin, ZENITH, 6_371_000), Number.POSITIVE_INFINITY);
    assert.ok(Number.isFinite(raySphereIntersection(origin, ZENITH, 6_451_000)));
  });

  it('produces a blue-dominant clear zenith', () => {
    const sun = sunDirection(52, 200);
    const radiance = computeSkyRadiance({ viewDir: ZENITH, sunDir: sun, altitudeM: 2500, params: ATMOSPHERE_PRESETS.ladakhCobalt });
    finitePositive(radiance);
    assert.ok(radiance.z > radiance.y, `blue ${radiance.z} vs green ${radiance.y}`);
    assert.ok(radiance.y > radiance.x, `green ${radiance.y} vs red ${radiance.x}`);
  });

  it('turns the horizon toward the sun warm at alpenglow', () => {
    const preset = ATMOSPHERE_PRESETS.himalayanAlpenglow;
    const sun = sunDirection(preset.sunElevationDeg, 180);
    const towardSun = v3(sun.x, 0.025, sun.z);
    const radiance = computeSkyRadiance({ viewDir: towardSun, sunDir: sun, altitudeM: 1800, params: preset });
    finitePositive(radiance);
    assert.ok(radiance.x > radiance.z, `red ${radiance.x} vs blue ${radiance.z}`);
  });

  it('darkens the sky when the sun is below the horizon', () => {
    const day = computeSkyRadiance({ viewDir: ZENITH, sunDir: sunDirection(50, 180), altitudeM: 2200, params: ATMOSPHERE_PRESETS.ladakhCobalt });
    const night = computeSkyRadiance({ viewDir: ZENITH, sunDir: sunDirection(-14, 180), altitudeM: 2200, params: ATMOSPHERE_PRESETS.monsoonNight });
    const daySum = day.x + day.y + day.z;
    const nightSum = night.x + night.y + night.z;
    assert.ok(nightSum < daySum * 0.2, `night ${nightSum} vs day ${daySum}`);
  });

  it('thins with altitude and thickens with fog', () => {
    assert.ok(hazeMultiplier(3500) < hazeMultiplier(500));
    assert.ok(hazeMultiplier(0) === 1);
    assert.ok(ATMOSPHERE_PRESETS.winterFog.fogDensity > ATMOSPHERE_PRESETS.ladakhCobalt.fogDensity);
    assert.ok(ATMOSPHERE_PRESETS.monsoonStorm.cloudCover > ATMOSPHERE_PRESETS.ladakhCobalt.cloudCover);
  });

  it('stays finite for every preset and a hemisphere of directions', () => {
    for (const preset of Object.values(ATMOSPHERE_PRESETS)) {
      const sun = sunDirection(preset.sunElevationDeg, 160);
      for (let i = 0; i < 8; i++) {
        const theta = (i / 8) * Math.PI;
        const direction = v3(Math.sin(theta) * 0.8, Math.cos(theta), Math.sin(theta) * 0.6);
        const radiance = computeSkyRadiance({ viewDir: direction, sunDir: sun, altitudeM: 1200, params: preset, steps: 10, sunSteps: 4 });
        finitePositive(radiance);
        const srgb = skyRadianceToSrgb(radiance);
        for (const c of [srgb.x, srgb.y, srgb.z]) assert.ok(c >= 0 && c <= 1);
      }
    }
  });

  it('tone-maps monotonically into [0,1]', () => {
    let previous = -1;
    for (let x = 0; x <= 8; x += 0.25) {
      const mapped = acesToneMap(v3(x, x, x)).x;
      assert.ok(mapped >= previous);
      assert.ok(mapped >= 0 && mapped <= 1);
      previous = mapped;
    }
    for (let x = 0; x <= 1; x += 0.05) {
      const s = linearToSrgb(x);
      assert.ok(s >= 0 && s <= 1);
    }
  });

  it('ships a complete GLSL dome with no placeholders', () => {
    assert.ok(SKY_VERTEX_SHADER.includes('gl_Position'));
    for (const token of ['rayleighPhase', 'hgPhase', 'raySphere', 'transmittance', 'fbm', 'gl_FragColor', 'uSunDir', 'uMieBeta']) {
      assert.ok(SKY_FRAGMENT_SHADER.includes(token), `missing ${token}`);
    }
    assert.ok(!/\bTODO\b|placeholder|mock/i.test(SKY_FRAGMENT_SHADER));
    assert.ok(!/\bTODO\b|placeholder|mock/i.test(SKY_VERTEX_SHADER));
  });

  it('creates a Three.js sky dome with live uniforms', () => {
    const dome = createAtmosphericSkyDome(ATMOSPHERE_PRESETS.monsoonStorm, 3000);
    assert.ok(dome instanceof THREE.Mesh);
    const material = dome.material as THREE.ShaderMaterial;
    assert.ok(material instanceof THREE.ShaderMaterial);
    assert.equal(material.side, THREE.BackSide);
    assert.equal(material.depthWrite, false);
    const preset = ATMOSPHERE_PRESETS.monsoonStorm;
    const uniforms = createAtmosphericSkyUniforms(preset);
    assert.equal(uniforms.uMieBeta.value, preset.mieBeta);
    updateAtmosphereUniforms(material, { altitudeM: 3200, sunDirection: v3(0, 1, 0), cloudTimeS: 12 });
    const live = material.uniforms as unknown as ReturnType<typeof createAtmosphericSkyUniforms>;
    assert.equal(live.uAltitudeM.value, 3200);
    assert.equal(live.uSunDir.value.y, 1);
    assert.equal(live.uCloudTime.value, 12);
    dome.geometry.dispose();
    material.dispose();
  });

  it('resolves presets and describes them for the HUD', () => {
    assert.equal(resolveAtmospherePreset('winterFog').id, 'winterFog');
    assert.equal(resolveAtmospherePreset('nope').id, 'himalayanAlpenglow');
    const text = describeAtmosphere(ATMOSPHERE_PRESETS.ladakhCobalt, 3500);
    assert.ok(text.includes('Ladakh Cobalt'));
    assert.ok(text.includes('haze'));
  });
});
