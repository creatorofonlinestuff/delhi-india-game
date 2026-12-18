import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPersonalizedRecommendation,
  catmullRom2D,
  compute3dSurfaceDistanceM,
  computeBicycleSteerAngleRad,
  computeBrakeFadeFactor,
  computeLongitudinalDynamicsStep,
  computeSafeCurveSpeedKmh,
  computeSignedCurvature2D,
  computeSplineMaxDeviationM,
  createInitialBayesianPreferences,
  EkfLocalizer,
  fbmNoise2D,
  findAStarRoute,
  getBayesianMean,
  haversineKm,
  interpolateDemElevationM,
  updateBayesianPreference,
  vincentyKm,
} from './mathModels';

test('Haversine and Vincenty compute Gurugram-to-Kasauli geodesic (~270 km) accurately within WGS-84 bounds', () => {
  const hav = haversineKm(28.4065, 77.0319, 30.901, 76.96);
  const vin = vincentyKm(28.4065, 77.0319, 30.901, 76.96);
  assert.ok(hav > 270 && hav < 285, `Expected ~277 km Haversine, got ${hav}`);
  assert.ok(vin > 270 && vin < 285, `Expected ~276 km Vincenty, got ${vin}`);
  assert.ok(Math.abs(hav - vin) < 2.0, 'Spherical vs ellipsoid difference < 2 km');
  assert.equal(vincentyKm(30.9, 77.0, 30.9, 77.0), 0);
});

test('3D surface distance exceeds horizontal distance on steep mountain climb', () => {
  const res = compute3dSurfaceDistanceM(
    { lat: 30.892, lon: 76.994, elevationM: 1240 },
    { lat: 30.896, lon: 76.988, elevationM: 1330 },
    true
  );
  assert.ok(res.surfaceM > res.horizontalM);
  assert.ok(res.gradientPct > 5);
});

test('Catmull-Rom curvature detects sharp hairpin vs gentle bend and stays within deviation tolerance', () => {
  const p0 = { x: 0, z: 0 };
  const p1 = { x: 10, z: -20 };
  const p2 = { x: 5, z: -40 };
  const p3 = { x: -20, z: -35 };
  const mid = catmullRom2D(p0, p1, p2, p3, 0.5);
  assert.ok(Number.isFinite(mid.x) && Number.isFinite(mid.z));

  const hairpinK = computeSignedCurvature2D({ x: 0, z: 0 }, { x: 18, z: -18 }, { x: 0, z: -36 });
  const straightK = computeSignedCurvature2D({ x: 0, z: 0 }, { x: 0, z: -25 }, { x: 0, z: -50 });
  assert.ok(Math.abs(hairpinK) > 0.02);
  assert.equal(straightK, 0);

  const dev = computeSplineMaxDeviationM([p0, p1, p2, p3], [p1, mid, p2]);
  assert.ok(dev < 15);
});

test('Layered FBM Perlin noise and hybrid DEM interpolation preserve anchor elevations smoothly', () => {
  const n1 = fbmNoise2D(1.4, -2.3, 4);
  const n2 = fbmNoise2D(1.4, -2.3, 4);
  assert.equal(n1, n2);
  assert.ok(n1 >= -1 && n1 <= 1);

  const anchors = [
    { km: 0, elevationM: 225 },
    { km: 335, elevationM: 325 },
    { km: 373, elevationM: 1180 },
    { km: 400, elevationM: 1800 },
  ];
  assert.equal(interpolateDemElevationM(anchors, 335, 12), 325);
  const midClimb = interpolateDemElevationM(anchors, 385, 8);
  assert.ok(midClimb > 1200 && midClimb < 1800);
});

test('Longitudinal dynamics reduces acceleration uphill and builds brake temperature on steep descent', () => {
  const flatClimb = computeLongitudinalDynamicsStep({
    speedMs: 18,
    throttle: 0.9,
    brake: 0,
    handbrake: false,
    gradeRadians: 0,
    surfaceGrip: 1.0,
    brakeTempC: 45,
    dt: 0.05,
  });
  const steepClimb = computeLongitudinalDynamicsStep({
    speedMs: 18,
    throttle: 0.9,
    brake: 0,
    handbrake: false,
    gradeRadians: Math.atan(0.09),
    surfaceGrip: 1.0,
    brakeTempC: 45,
    dt: 0.05,
  });
  assert.ok(steepClimb.accelMs2 < flatClimb.accelMs2);
  assert.ok(steepClimb.engineLoad > flatClimb.engineLoad);

  const hotBraking = computeLongitudinalDynamicsStep({
    speedMs: 22,
    throttle: 0,
    brake: 0.8,
    handbrake: false,
    gradeRadians: -Math.atan(0.08),
    surfaceGrip: 0.9,
    brakeTempC: 80,
    dt: 0.05,
  });
  assert.ok(hotBraking.brakeTempC > 80);
});

test('Bicycle-model steering scales with curvature and advises slower hairpin speed on wet hill', () => {
  const steer = computeBicycleSteerAngleRad(0.035, 10, 2.75);
  assert.ok(steer > 0.08);
  const drySafe = computeSafeCurveSpeedKmh(0.032, 1.0);
  const wetSafe = computeSafeCurveSpeedKmh(0.032, 0.78);
  assert.ok(wetSafe < drySafe && wetSafe <= 45);
});

test('EKF localizer fuses noisy GPS measurement smoothly without jumping abruptly', () => {
  const ekf = new EkfLocalizer(0, 0, 0, 0);
  ekf.predict(0.05, 0, -2, 0);
  const res = ekf.updateFromSplineAndGps(4.0, 0.5, -10, 0, 0, -20, 0.1, 0.4);
  assert.ok(res.x > 0 && res.x < 4.0);
  assert.ok(res.z < 0 && res.z > -10);
});

test('A* route search differentiates fastest expressway vs scenic NH-5 path and respects closures', () => {
  const nodes = new Map([
    ['gurugram', { id: 'gurugram', lat: 28.41, lon: 77.03 }],
    ['kmp', { id: 'kmp', lat: 28.76, lon: 76.78 }],
    ['chandigarh', { id: 'chandigarh', lat: 30.74, lon: 76.78 }],
    ['dharampur', { id: 'dharampur', lat: 30.90, lon: 77.01 }],
    ['kasauli', { id: 'kasauli', lat: 30.90, lon: 76.96 }],
  ]);
  const edges = [
    { from: 'gurugram', to: 'kmp', distanceKm: 65, timeMin: 55, elevationGainM: 10, scenicScore: 52, riskScore: 2, energyCost: 6 },
    { from: 'kmp', to: 'dharampur', distanceKm: 245, timeMin: 185, elevationGainM: 1200, scenicScore: 68, riskScore: 3, energyCost: 22 },
    { from: 'kmp', to: 'chandigarh', distanceKm: 235, timeMin: 205, elevationGainM: 120, scenicScore: 90, riskScore: 2, energyCost: 20 },
    { from: 'chandigarh', to: 'dharampur', distanceKm: 42, timeMin: 60, elevationGainM: 1120, scenicScore: 94, riskScore: 4, energyCost: 11 },
    { from: 'dharampur', to: 'kasauli', distanceKm: 16, timeMin: 35, elevationGainM: 380, scenicScore: 97, riskScore: 6, energyCost: 5 },
  ];

  const fast = findAStarRoute('gurugram', 'kasauli', nodes, edges, 'fastest');
  const scenic = findAStarRoute('gurugram', 'kasauli', nodes, edges, 'scenic');
  assert.ok(fast && scenic);
  assert.deepEqual(fast.path, ['gurugram', 'kmp', 'dharampur', 'kasauli']);
  assert.deepEqual(scenic.path, ['gurugram', 'kmp', 'chandigarh', 'dharampur', 'kasauli']);
});

test('Bayesian preference tracker updates belief and personalizes route recommendation', () => {
  let prefs = createInitialBayesianPreferences();
  prefs = updateBayesianPreference(prefs, 'scenic', true, 1.5);
  prefs = updateBayesianPreference(prefs, 'discovery', true, 1.5);
  assert.ok(getBayesianMean(prefs.scenic) > 0.65);
  const rec = buildPersonalizedRecommendation(prefs);
  assert.equal(rec.recommendedPriority, 'scenic');
  assert.ok(rec.confidencePct >= 65);
});

test('Brake thermal conductivity heats rotors past 400C under sustained descent braking and cools via airflow without permanent fade', () => {
  assert.equal(computeBrakeFadeFactor(120), 1.0);
  assert.equal(computeBrakeFadeFactor(360), 1.0);
  const warnFade = computeBrakeFadeFactor(380);
  assert.ok(warnFade < 1.0 && warnFade > 0.94, `Expected mild warning fade at 380C, got ${warnFade}`);
  const overheatFade = computeBrakeFadeFactor(500);
  assert.ok(overheatFade < 0.86 && overheatFade >= 0.48, `Expected progressive fade at 500C, got ${overheatFade}`);
  assert.equal(computeBrakeFadeFactor(720), 0.48);

  let brakeTempC = 65;
  for (let i = 0; i < 240; i++) {
    const step = computeLongitudinalDynamicsStep({
      speedMs: 24,
      throttle: 0,
      brake: 0.92,
      handbrake: false,
      gradeRadians: -Math.atan(0.085),
      surfaceGrip: 0.95,
      brakeTempC,
      dt: 0.05,
    });
    brakeTempC = step.brakeTempC;
  }
  assert.ok(brakeTempC > 400 && brakeTempC <= 720, `Sustained descent braking should heat rotor >400C (got ${brakeTempC.toFixed(1)}C)`);

  const peakTempC = brakeTempC;
  for (let i = 0; i < 300; i++) {
    const coolStep = computeLongitudinalDynamicsStep({
      speedMs: 22,
      throttle: 0.4,
      brake: 0,
      handbrake: false,
      gradeRadians: 0,
      surfaceGrip: 1.0,
      brakeTempC,
      dt: 0.05,
    });
    brakeTempC = coolStep.brakeTempC;
  }
  assert.ok(brakeTempC < peakTempC - 80 && brakeTempC < 360, `Airflow cooling should recover rotor below 360C (got ${brakeTempC.toFixed(1)}C)`);
  assert.equal(computeBrakeFadeFactor(brakeTempC), 1.0);
});

