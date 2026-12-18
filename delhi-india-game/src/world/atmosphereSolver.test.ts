import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeExposureAdaptation,
  computeHeightFogProfile,
  computeMountainAscentWeather,
  computeSolarTrajectory,
  solveAtmosphereState,
} from './atmosphereSolver';
import { resolveGeofencedMicroClimate } from './weatherState';

test('solar trajectory tracks daylight arc and route azimuth shift cleanly', () => {
  const noon = computeSolarTrajectory(12.5, 0.0);
  const golden = computeSolarTrajectory(17.25, 0.5);
  const night = computeSolarTrajectory(22.0, 1.0);

  assert.ok(noon.elevDeg > 40, `expected high noon elevation, got ${noon.elevDeg}`);
  assert.equal(noon.isDaylight, true);
  assert.ok(golden.elevDeg > 2 && golden.elevDeg < 12, `expected low golden elevation, got ${golden.elevDeg}`);
  assert.ok(golden.solarWarmth > noon.solarWarmth, 'golden hour should be warmer than noon');
  assert.ok(night.elevDeg < 0, `expected sun below horizon at night, got ${night.elevDeg}`);
  assert.equal(night.isDaylight, false);

  const len = Math.hypot(golden.direction.x, golden.direction.y, golden.direction.z);
  assert.ok(Math.abs(len - 1) < 1e-5, 'sun direction must be unit length');

  const noonStart = computeSolarTrajectory(12.5, 0);
  const noonEnd = computeSolarTrajectory(12.5, 1);
  assert.notEqual(noonStart.azimDeg, noonEnd.azimDeg, 'route progress shifts solar azimuth');
});

test('exposure adaptation balances noon glare, overcast storms, dense white-out fog, and night', () => {
  const noonExp = computeExposureAdaptation({
    elevDeg: 48,
    baseExposure: 1.05,
    overcastFactor: 0.2,
    rainStrength: 0,
    mistStrength: 0.1,
    visibilityMeters: 3200,
  });
  const stormExp = computeExposureAdaptation({
    elevDeg: 25,
    baseExposure: 1.04,
    overcastFactor: 0.9,
    rainStrength: 0.9,
    mistStrength: 0.7,
    visibilityMeters: 180,
  });
  const whiteoutExp = computeExposureAdaptation({
    elevDeg: 30,
    baseExposure: 1.04,
    overcastFactor: 0.65,
    rainStrength: 0,
    mistStrength: 0.95,
    visibilityMeters: 45,
  });
  const nightExp = computeExposureAdaptation({
    elevDeg: -10,
    baseExposure: 0.94,
    overcastFactor: 0.2,
    rainStrength: 0,
    mistStrength: 0.2,
    visibilityMeters: 1800,
  });

  assert.ok(noonExp <= 1.03, `noon exposure should avoid highlight clipping: ${noonExp}`);
  assert.ok(stormExp > noonExp, `storm exposure (${stormExp}) should lift dark overcast vs noon (${noonExp})`);
  assert.ok(whiteoutExp < noonExp, `dense bright fog (${whiteoutExp}) should pull exposure down vs noon`);
  assert.ok(nightExp >= 1.05, `night exposure (${nightExp}) should boost highway sign visibility`);
});

test('height fog contracts from ~500m down to ~40m during Kasauli mountain ascent', () => {
  const plainsMountainWeather = computeMountainAscentWeather({
    elevationM: 225,
    weather: 'winter',
  });
  const kasauliMountainWeather = computeMountainAscentWeather({
    elevationM: 1540,
    weather: 'winter',
  });

  const plainsFog = computeHeightFogProfile({
    elevationM: 225,
    weather: 'winter',
    elevDeg: 24,
    baseFogHex: 0xc2d8eb,
    baseFogDensity: 0.00045,
    mountainWeather: plainsMountainWeather,
  });
  const kasauliFog = computeHeightFogProfile({
    elevationM: 1540,
    weather: 'winter',
    elevDeg: 24,
    baseFogHex: 0xc2d8eb,
    baseFogDensity: 0.00045,
    mountainWeather: kasauliMountainWeather,
  });

  assert.ok(plainsFog.visibilityMeters >= 450, `plains vis expected >=450m, got ${plainsFog.visibilityMeters}`);
  assert.ok(kasauliFog.visibilityMeters <= 80, `kasauli ridge vis expected <=80m, got ${kasauliFog.visibilityMeters}`);
  assert.ok(kasauliFog.distanceFogDensity > plainsFog.distanceFogDensity * 3);
  assert.ok(kasauliFog.heightFogDensity > plainsFog.heightFogDensity * 1.5);
  assert.ok(kasauliFog.horizonMistStrength > plainsFog.horizonMistStrength);
});

test('mountain ascent triggers heavy fog particles and torrential rain during monsoon climb', () => {
  const monsoonClimb = solveAtmosphereState({
    weather: 'monsoon',
    timeOfDayOrHours: 14.5,
    elevationM: 1380,
    routeProgress01: 0.88,
  });
  const plainsSummer = solveAtmosphereState({
    weather: 'summer',
    timeOfDayOrHours: 14.5,
    elevationM: 225,
    routeProgress01: 0.02,
  });

  assert.ok(monsoonClimb.mountainWeather.torrentialRainStrength >= 0.85);
  assert.ok(monsoonClimb.mountainWeather.fogParticleStrength >= 0.75);
  assert.ok(monsoonClimb.mountainWeather.asphaltWetness >= 0.85);
  assert.equal(monsoonClimb.headlightsOn, true);
  assert.ok(monsoonClimb.sky.cloudCoverage >= 0.85);
  assert.ok(monsoonClimb.dirIntensity < plainsSummer.dirIntensity * 0.65);

  // Also test geofenced auto micro-climate on Kasauli hills
  const kasauliMicro = resolveGeofencedMicroClimate({
    elevationM: 1480,
    segmentId: 'kasauli_old_mall',
    timeOfDayHours: 14.5,
  });
  const autoKasauli = solveAtmosphereState({
    weather: 'auto',
    timeOfDayOrHours: 14.5,
    elevationM: 1480,
    routeProgress01: 0.94,
    microClimate: kasauliMicro,
  });
  assert.ok(autoKasauli.heightFog.visibilityMeters <= 120);
  assert.ok(autoKasauli.mountainWeather.fogParticleStrength >= 0.7);
});
