import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALIBRATED_NH5_WAYPOINTS,
  computeShivalikElevationCalibration,
  computeSkyDomeTheme,
  createDefaultLiveWeather,
  createDefaultShivalikTopo,
  mapLiveWeatherToVisualProfile,
  resolveGeofencedMicroClimate,
  smoothMicroClimate,
} from './weatherState';

test('smoothMicroClimate eases geofence crossings instead of flipping in seconds', () => {
  const rainyHills = resolveGeofencedMicroClimate({
    elevationM: 1900,
    segmentId: 'himalayan_expy_dharampur',
    timeOfDayHours: 15,
    season: 'monsoon',
  });
  const dryPlains = resolveGeofencedMicroClimate({
    elevationM: 220,
    segmentId: 'spr_gurugram',
    timeOfDayHours: 15,
    season: 'spring_premonsoon',
  });

  assert.deepEqual(smoothMicroClimate(null, rainyHills, 5), rainyHills);
  assert.deepEqual(smoothMicroClimate(rainyHills, dryPlains, 0), dryPlains);

  const eased = smoothMicroClimate(rainyHills, dryPlains, 3);
  const lo = Math.min(rainyHills.rainIntensity, dryPlains.rainIntensity);
  const hi = Math.max(rainyHills.rainIntensity, dryPlains.rainIntensity);
  assert.ok(eased.rainIntensity >= lo - 1e-9 && eased.rainIntensity <= hi + 1e-9);
  assert.ok(
    Math.abs(eased.rainIntensity - dryPlains.rainIntensity) <
      Math.abs(rainyHills.rainIntensity - dryPlains.rainIntensity) + 1e-9
  );

  const settled = smoothMicroClimate(rainyHills, dryPlains, 180);
  assert.ok(Math.abs(settled.rainIntensity - dryPlains.rainIntensity) < 1e-3);
  assert.ok(Math.abs(settled.visibilityMeters - dryPlains.visibilityMeters) < 1);

  // A short dry excursion never instantly kills an active rain state.
  const damp = { ...rainyHills, isRaining: true, rainIntensity: 0.6 };
  const blip = smoothMicroClimate(damp, { ...dryPlains, isRaining: false, rainIntensity: 0 }, 0.5);
  assert.equal(blip.isRaining, true);
  assert.ok(blip.rainIntensity > 0.3);
});

test('mapLiveWeatherToVisualProfile switches between monsoon rain, winter mist, and clear sun', () => {
  const rainy = {
    ...createDefaultLiveWeather(),
    rainMm: 3.6,
    cloudCoverPct: 92,
    humidityPct: 94,
    visibilityM: 2200,
    tempC: 16,
  };
  const rainProfile = mapLiveWeatherToVisualProfile(rainy, 0.8);
  assert.equal(rainProfile.physicsWeather, 'monsoon');
  assert.equal(rainProfile.isRaining, true);
  assert.ok(rainProfile.rainIntensity > 0.6);
  assert.ok(rainProfile.asphaltWetness > 0.7);
  assert.equal(rainProfile.outsideTempC, 16);

  const misty = {
    ...createDefaultLiveWeather(),
    rainMm: 0,
    cloudCoverPct: 70,
    humidityPct: 91,
    visibilityM: 1400,
    tempC: 11,
  };
  const mistProfile = mapLiveWeatherToVisualProfile(misty, 0.9);
  assert.equal(mistProfile.physicsWeather, 'winter');
  assert.equal(mistProfile.isRaining, false);
  assert.ok(mistProfile.mistBandStrength > 0.62);

  const sunny = {
    ...createDefaultLiveWeather(),
    rainMm: 0,
    cloudCoverPct: 14,
    humidityPct: 45,
    visibilityM: 14000,
    tempC: 24,
  };
  const sunProfile = mapLiveWeatherToVisualProfile(sunny, 0.3);
  assert.equal(sunProfile.physicsWeather, 'summer');
  assert.ok(sunProfile.sunIntensityScale >= 0.95);
});

test('resolveGeofencedMicroClimate shifts from sunny Haryana shimmer to Chandigarh rain and 500m->40m Kasauli fog', () => {
  const haryana = resolveGeofencedMicroClimate({
    lat: 29.4,
    lon: 76.8,
    elevationM: 235,
    segmentId: 'delhi_katra_trans_haryana',
    worldZ: -8500,
    timeOfDayHours: 14,
  });
  assert.equal(haryana.biomeZone, 'haryana_plains');
  assert.equal(haryana.isRaining, false);
  assert.ok(haryana.heatShimmerStrength > 0.2);
  assert.ok(haryana.visibilityMeters >= 2000);

  const chandigarh = resolveGeofencedMicroClimate({
    lat: 30.74,
    lon: 76.78,
    elevationM: 334,
    segmentId: 'chandigarh_jan_marg',
    worldZ: -16300,
    timeOfDayHours: 14,
  });
  assert.equal(chandigarh.biomeZone, 'chandigarh_foothills');
  assert.equal(chandigarh.isRaining, true);
  assert.ok(chandigarh.asphaltWetness >= 0.6);
  assert.ok(chandigarh.tireSprayStrength >= 0.5);
  assert.ok(chandigarh.gripMultiplier < 0.9);

  const kasauliEntry = resolveGeofencedMicroClimate({
    lat: 30.86,
    lon: 76.99,
    elevationM: 800,
    segmentId: 'himalayan_expy_dharampur',
    worldZ: -18600,
    timeOfDayHours: 14,
  });
  assert.equal(kasauliEntry.biomeZone, 'kasauli_hills');
  assert.equal(kasauliEntry.visibilityMeters, 500);

  const kasauliPeak = resolveGeofencedMicroClimate({
    lat: 30.844,
    lon: 77.044,
    elevationM: 1540,
    segmentId: 'joharji_tata_myst',
    worldZ: -20600,
    timeOfDayHours: 14,
  });
  assert.equal(kasauliPeak.biomeZone, 'kasauli_hills');
  assert.equal(kasauliPeak.visibilityMeters, 40);
  assert.ok(kasauliPeak.fogDensityBoost > kasauliEntry.fogDensityBoost);
});

test('computeSkyDomeTheme reflects night stars vs golden sunset vs Shivalik live cloud deck', () => {
  const nightClear = computeSkyDomeTheme('summer', 'night', 0.5);
  assert.ok(nightClear.starVisibility > 0.8);
  assert.equal(nightClear.zenithHex, '#030816');

  const sunset = computeSkyDomeTheme('golden', 'sunset', 0.2);
  assert.ok(sunset.sunGlowStrength > 0.6);
  assert.equal(sunset.horizonHex, '#f59e66');

  const liveOvercast = computeSkyDomeTheme('live', 'day', 0.85, {
    ...createDefaultLiveWeather(),
    cloudCoverPct: 86,
    rainMm: 1.4,
    visibilityM: 2800,
  });
  assert.ok(liveOvercast.cloudCoverage >= 0.85);
  assert.ok(liveOvercast.mistDensity > 0.6);
});

test('computeShivalikElevationCalibration computes relief scale and NH-5 mountain grade', () => {
  const defaultTopo = createDefaultShivalikTopo();
  assert.equal(defaultTopo.minElevM, 326);
  assert.equal(defaultTopo.maxElevM, 1560);
  assert.ok(Math.abs(defaultTopo.reliefScale - 1.0) < 0.02);
  assert.ok(defaultTopo.maxGradePct >= 2.5);

  const steeper = computeShivalikElevationCalibration(
    CALIBRATED_NH5_WAYPOINTS.map((w, idx) =>
      idx >= 5 ? { ...w, elevationM: w.elevationM + 260 } : { ...w }
    ),
    'google-elevation'
  );
  assert.equal(steeper.source, 'google-elevation');
  assert.ok(steeper.reliefScale > 1.15);
  assert.equal(steeper.staticTerrainUrl, '/api/maps/static-nh5?maptype=terrain');
});

test('decodeGooglePolyline accurately decodes standard Google Encoded Polyline coordinates', async () => {
  const { decodeGooglePolyline } = await import('./weatherState');
  const pts = decodeGooglePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.equal(pts.length, 3);
  assert.ok(Math.abs(pts[0].lat - 38.5) < 0.001);
  assert.ok(Math.abs(pts[0].lng - -120.2) < 0.001);
  assert.ok(Math.abs(pts[2].lat - 43.252) < 0.001);
  assert.ok(Math.abs(pts[2].lng - -126.453) < 0.001);
  assert.deepEqual(decodeGooglePolyline(''), []);
});

test('Seasonal microclimate respects December winter default, lapse-rate cooling, and distant ridge palette', async () => {
  const {
    computeDistantRidgeAtmosphere,
    getCurrentRealSeason,
    resolveGeofencedMicroClimate,
  } = await import('./weatherState');

  assert.equal(getCurrentRealSeason(new Date('2026-12-09T10:00:00Z')), 'winter');
  assert.equal(getCurrentRealSeason(new Date('2026-07-15T10:00:00Z')), 'monsoon');

  const decPlains = resolveGeofencedMicroClimate({
    elevationM: 230,
    segmentId: 'delhi_katra_trans_haryana',
    timeOfDayHours: 14,
    season: 'winter',
    weatherSeed: 42,
  });
  const decHills = resolveGeofencedMicroClimate({
    elevationM: 1560,
    segmentId: 'kasauli_old_mall',
    timeOfDayHours: 14,
    season: 'winter',
    weatherSeed: 42,
  });
  assert.equal(decPlains.seasonResolved, 'winter');
  assert.ok(decHills.outsideTempC < decPlains.outsideTempC - 6, 'Lapse rate must cool Kasauli hills');

  const dawnRidge = computeDistantRidgeAtmosphere(decHills, 6.5);
  const noonRidge = computeDistantRidgeAtmosphere(decHills, 12.0);
  const nightRidge = computeDistantRidgeAtmosphere(decHills, 21.0);
  assert.notEqual(dawnRidge.farRidgeHex, noonRidge.farRidgeHex);
  assert.ok(nightRidge.ridgeLightScale < noonRidge.ridgeLightScale);
});

