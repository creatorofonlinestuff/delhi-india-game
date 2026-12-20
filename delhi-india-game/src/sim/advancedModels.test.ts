import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aeroDragForceN,
  airDensityKgM3,
  brakeTemperatureC,
  clothoidCurvature,
  clothoidHeading,
  clothoidPosition,
  greenshieldsFlow,
  greenshieldsWaveSpeed,
  headlightEffectiveRangeM,
  headlightIlluminanceLux,
  hornSplAtDistance,
  hydroplaningSpeedKmh,
  idmAcceleration,
  idmDesiredGap,
  mobilLaneChangeUtility,
  mobilSafe,
  ouStationaryVariance,
  ouStep,
  pacejkaForce,
  pacejkaWithLoad,
  shockwaveSpeedKmh,
  stoppingSightDistanceM,
  surfaceFrictionCoefficient,
  waterFilmDepthMm,
  type IdmParams,
} from './advancedModels';

const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

test('clothoid: linear curvature, exact heading integral, straight and circular limits', () => {
  assert.equal(clothoidCurvature(0.01, 0.02, 0), 0.01);
  assert.ok(close(clothoidCurvature(0.01, 0.02, 10), 0.21, 1e-12));
  const k0 = 0.02;
  const sigma = 0.01;
  const s = 25;
  const h = clothoidHeading(k0, sigma, s, 0.3);
  assert.ok(close(h, 0.3 + k0 * s + 0.5 * sigma * s * s, 1e-12));

  const straight = clothoidPosition(0, 0, 10);
  assert.ok(close(straight.x, 10, 1e-9));
  assert.ok(close(straight.z, 0, 1e-9));

  const kappa = Math.PI / 2;
  const radius = 1 / kappa;
  const arc = clothoidPosition(kappa, 0, 1, 0, 256);
  assert.ok(close(arc.x, radius, 5e-3), `quarter-circle x ${arc.x} ~ ${radius}`);
  assert.ok(close(arc.z, radius, 5e-3), `quarter-circle z ${arc.z} ~ ${radius}`);
});

test('Pacejka magic formula: odd symmetry, force bound, peak near tan(pi/2C), load and surface limits', () => {
  const coeffs = { B: 9.5, C: 1.35, D: 4200, E: 0.92 };
  assert.equal(pacejkaForce(coeffs, 0), 0);
  for (const slip of [0.02, 0.08, 0.2, 0.5]) {
    const f = pacejkaForce(coeffs, slip);
    assert.ok(Math.abs(pacejkaForce(coeffs, -slip) + f) < 1e-9);
    assert.ok(Math.abs(f) <= coeffs.D + 1e-9);
  }
  let peak = 0;
  for (let slip = 0; slip <= 1; slip += 0.001) peak = Math.max(peak, pacejkaForce(coeffs, slip));
  assert.ok(peak > coeffs.D * 0.94 && peak <= coeffs.D);

  assert.ok(surfaceFrictionCoefficient(0.9, 'wet_asphalt') < surfaceFrictionCoefficient(0.9, 'asphalt'));
  assert.ok(surfaceFrictionCoefficient(0.9, 'gravel') < surfaceFrictionCoefficient(0.9, 'asphalt'));
  assert.ok(surfaceFrictionCoefficient(0.9, 'asphalt', 3) < surfaceFrictionCoefficient(0.9, 'asphalt', 0));
  const loaded = pacejkaWithLoad(coeffs, 0.1, 300, 0.8);
  assert.ok(Math.abs(loaded) <= 300 * 0.8 + 1e-9);
});

test('IDM: free-road acceleration, equilibrium gap, and gap monotonicity', () => {
  const p: IdmParams = {
    desiredSpeedMs: 30,
    maxAccel: 2,
    comfortableBrake: 3,
    timeHeadway: 1.4,
    minGapM: 2,
  };
  assert.ok(close(idmAcceleration(0, 1e6, 0, p), p.maxAccel, 1e-6));
  const freeAtCruise = idmAcceleration(p.desiredSpeedMs, 1e6, 0, p);
  assert.ok(close(freeAtCruise, 0, 1e-6));

  const gap = idmDesiredGap(p.desiredSpeedMs, p.desiredSpeedMs, p);
  // At v = v0 and s = s* the free term vanishes and the interaction term is 1.
  assert.ok(close(idmAcceleration(p.desiredSpeedMs, gap, p.desiredSpeedMs, p), -p.maxAccel, 1e-9));

  const tight = idmAcceleration(20, 10, 20, p);
  const loose = idmAcceleration(20, 80, 20, p);
  assert.ok(tight < loose);
  assert.ok(idmDesiredGap(20, 20, p) >= p.minGapM);
});

test('MOBIL: lane-change utility and safety criterion', () => {
  const base = {
    ownAccelBefore: 0,
    ownAccelAfter: 1.2,
    leaderAccelBefore: 0,
    leaderAccelAfter: 0.3,
    followerAccelBefore: 0,
    followerAccelAfter: 0.2,
  };
  assert.ok(mobilLaneChangeUtility(base) > 0);
  const polite = mobilLaneChangeUtility({ ...base, politeness: 1 });
  assert.ok(polite < mobilLaneChangeUtility(base));
  assert.ok(mobilSafe(-1.5));
  assert.ok(!mobilSafe(-4));
});

test('LWR/Greenshields: fundamental diagram and shockwave geometry', () => {
  const vf = 100;
  const jam = 200;
  assert.equal(greenshieldsFlow(0, vf, jam), 0);
  assert.equal(greenshieldsFlow(jam, vf, jam), 0);
  assert.ok(close(greenshieldsFlow(jam / 2, vf, jam), (vf * jam) / 4, 1e-9));

  assert.ok(close(greenshieldsWaveSpeed(0, vf, jam), vf, 1e-9));
  assert.ok(close(greenshieldsWaveSpeed(jam / 2, vf, jam), 0, 1e-9));
  assert.ok(close(greenshieldsWaveSpeed(jam, vf, jam), -vf, 1e-9));

  const qFree = greenshieldsFlow(20, vf, jam);
  const qJam = greenshieldsFlow(180, vf, jam);
  const shock = shockwaveSpeedKmh(qFree, qJam, 20, 180);
  assert.ok(shock < 0, `jam shock must propagate backward, got ${shock}`);
  assert.equal(shockwaveSpeedKmh(5, 9, 10, 10), 0);
});

test('hydroplaning threshold and monsoon water film drainage', () => {
  const at220 = hydroplaningSpeedKmh(220);
  assert.ok(at220 > 55 && at220 < 60, `220 kPa -> ${at220} km/h`);
  assert.ok(hydroplaningSpeedKmh(260) > at220);

  assert.equal(waterFilmDepthMm(50, 0, 2), 0);
  const steady = waterFilmDepthMm(50, 1e6, 2);
  assert.ok(steady > 0);
  assert.ok(waterFilmDepthMm(50, 1e6, 8) < steady);
  assert.ok(waterFilmDepthMm(100, 1e6, 2) > steady);
  assert.ok(waterFilmDepthMm(50, 30, 2) < steady);
});

test('horn SPL: inverse-square spreading and atmospheric absorption', () => {
  const at1 = hornSplAtDistance(110, 1, 0);
  const at2 = hornSplAtDistance(110, 2, 0);
  const at10 = hornSplAtDistance(110, 10, 0);
  assert.ok(close(at1 - at2, 20 * Math.log10(2), 1e-9));
  assert.ok(close(at1 - at10, 20, 1e-9));
  assert.ok(hornSplAtDistance(110, 100, 0.01) < hornSplAtDistance(110, 100, 0));
  assert.ok(hornSplAtDistance(110, 500, 0.004) < hornSplAtDistance(110, 100, 0.004));
});

test('headlight illuminance: inverse-square falloff and fog-limited effective range', () => {
  const i1 = headlightIlluminanceLux(30000, 10);
  const i2 = headlightIlluminanceLux(30000, 20);
  assert.ok(close(i2, i1 / 4, 1e-12));

  const clear = headlightEffectiveRangeM(30000, 1, 0);
  const foggy = headlightEffectiveRangeM(30000, 1, 0.02);
  const brighter = headlightEffectiveRangeM(60000, 1, 0);
  assert.ok(clear > foggy, `fog must shorten the beam: ${clear} vs ${foggy}`);
  assert.ok(brighter > clear, `brighter lamp must reach farther: ${brighter} vs ${clear}`);
  assert.ok(close(headlightIlluminanceLux(30000, clear, 0), 1, 1e-6));
});

test('altitude air density and aero drag with headwind and tunnel piston effect', () => {
  assert.ok(close(airDensityKgM3(0), 1.225, 1e-12));
  assert.ok(close(airDensityKgM3(1800), 1.225 * Math.exp(-1800 / 8500), 1e-12));
  assert.ok(airDensityKgM3(3000) < airDensityKgM3(1800));

  const base = { speedMs: 25, dragCoefficient: 0.32, frontalAreaM2: 2.4 };
  const f1 = aeroDragForceN(base);
  const f2 = aeroDragForceN({ ...base, speedMs: 50 });
  assert.ok(close(f2, f1 * 4, 1e-9));
  assert.ok(aeroDragForceN({ ...base, headwindMs: 10 }) > f1);
  assert.ok(aeroDragForceN({ ...base, tunnelBlockage: 0.5 }) > f1);
  assert.ok(aeroDragForceN({ ...base, altitudeM: 1800 }) < f1);
});

test('brake thermal lumped capacitance: analytic exponential relaxation', () => {
  const ambient = 25;
  const initial = 400;
  const heat = 60000;
  const mass = 12;
  const cp = 500;
  const hA = 300;
  const steady = ambient + heat / hA;
  const tau = (mass * cp) / hA;
  assert.ok(close(brakeTemperatureC(0, ambient, initial, heat, mass, cp, hA), initial, 1e-9));
  assert.ok(close(brakeTemperatureC(tau, ambient, initial, heat, mass, cp, hA), steady + (initial - steady) / Math.E, 1e-9));
  assert.ok(brakeTemperatureC(1e6, ambient, initial, heat, mass, cp, hA) < steady + 1e-3);
  assert.ok(brakeTemperatureC(10, ambient, initial, 0, mass, cp, hA) < initial);
});

test('Ornstein-Uhlenbeck lane drift: stationary variance and mean reversion', () => {
  assert.equal(ouStationaryVariance(0, 0.1), Infinity);
  assert.ok(close(ouStationaryVariance(2, 0.4), (0.4 * 0.4) / 4, 1e-12));
  const x = 1.5;
  assert.ok(close(ouStep(x, 0.5, 0, 0.2, 1, 0), x - 0.75, 1e-12));
  assert.equal(ouStep(x, 0.5, 0, 0.2, 0, 3.2), x);
  const pulled = ouStep(10, 1, 0, 0, 0.5, 0);
  assert.ok(pulled < 10 && pulled > 0);
});

test('stopping sight distance: reaction plus braking, grade and speed monotonicity', () => {
  assert.equal(stoppingSightDistanceM(0, 1.5, 0.6), 0);
  const flat = stoppingSightDistanceM(60, 1.5, 0.6, 0);
  const downhill = stoppingSightDistanceM(60, 1.5, 0.6, -5);
  const uphill = stoppingSightDistanceM(60, 1.5, 0.6, 5);
  assert.ok(downhill > flat && flat > uphill);
  assert.ok(stoppingSightDistanceM(80, 1.5, 0.6, 0) > flat);
  const v = 60 / 3.6;
  assert.ok(close(flat - stoppingSightDistanceM(60, 0, 0.6, 0), v * 1.5, 1e-9));
});
