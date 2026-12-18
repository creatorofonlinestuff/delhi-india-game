import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCheckpointProgress,
  computeTripSummary,
  evaluateActiveHazard,
  formatCockpitTripComputer,
  getDockWeatherLabel,
  getNextDockWeatherState,
  ROUTE_LEG_SUMMARIES,
  shouldRefreshTripComputer,
  TOTAL_CORRIDOR_DISTANCE_KM,
  TRIP_COMPUTER_REFRESH_MS,
} from './hudLogic';

test('Dock weather toggle cycles Clear -> Rain -> Fog -> Clear cleanly', () => {
  assert.equal(getDockWeatherLabel('summer'), 'Clear');

  const step1 = getNextDockWeatherState('summer');
  assert.equal(step1.weather, 'monsoon');
  assert.equal(step1.label, 'Rain');

  const step2 = getNextDockWeatherState(step1.weather);
  assert.equal(step2.weather, 'winter');
  assert.equal(step2.label, 'Fog');

  const step3 = getNextDockWeatherState(step2.weather);
  assert.equal(step3.weather, 'summer');
  assert.equal(step3.label, 'Clear');
});

test('Trip Summary totals 400 km across all 5 legs and computes travel time estimates', () => {
  const legsSum = ROUTE_LEG_SUMMARIES.reduce((sum, leg) => sum + leg.km, 0);
  assert.equal(legsSum, TOTAL_CORRIDOR_DISTANCE_KM);
  assert.equal(TOTAL_CORRIDOR_DISTANCE_KM, 400);

  const startSummary = computeTripSummary({
    odometerKm: 0,
    elapsedSeconds: 0,
    tripDirection: 1,
  });
  assert.equal(startSummary.totalDistanceKm, 400);
  assert.equal(startSummary.remainingKm, 400);
  assert.equal(startSummary.estimatedCompressedLabel, '6m 30s');
  assert.equal(startSummary.estimatedRealHighwayLabel, '7 hr 15 min');

  const midwaySummary = computeTripSummary({
    odometerKm: 200,
    elapsedSeconds: 195,
    tripDirection: 1,
  });
  assert.equal(midwaySummary.progressPct, 50);
  assert.equal(midwaySummary.remainingKm, 200);
  assert.equal(midwaySummary.remainingEtaLabel, '3m 15s');
});

test('Hazard evaluation surfaces roadwork, cattle crossing, and slow-moving vehicles ahead', () => {
  const roadworkHazard = evaluateActiveHazard(
    { segmentId: 'uer_ii', s: 440, tripDirection: 1, speedKmh: 85 },
    1000,
    []
  );
  assert.ok(roadworkHazard);
  assert.equal(roadworkHazard?.kind, 'roadwork');
  assert.equal(roadworkHazard?.badge, 'ROAD WORK');

  const cattleHazard = evaluateActiveHazard(
    { segmentId: 'gt_road_north', s: 370, tripDirection: 1, speedKmh: 80 },
    1000,
    []
  );
  assert.ok(cattleHazard);
  assert.equal(cattleHazard?.kind, 'cattle');

  const slowTruckHazard = evaluateActiveHazard(
    { segmentId: 'kumarhatti_nahan_joharji', s: 120, tripDirection: 1, speedKmh: 55 },
    900,
    [
      {
        id: 7,
        segmentId: 'kumarhatti_nahan_joharji',
        s: 162,
        direction: 1,
        targetSpeedKmh: 28,
        kind: 'truck',
      },
    ]
  );
  assert.ok(slowTruckHazard);
  assert.equal(slowTruckHazard?.kind, 'slow_vehicle');
  assert.equal(slowTruckHazard?.severity, 'alert');
});

test('Corridor checkpoint progress tracks Gurugram start through Chandigarh to Tata Myst', () => {
  const start = computeCheckpointProgress('spr_gurugram', 0.1, 1);
  assert.equal(start.activeIndex, 0);
  assert.equal(start.currentLabel, 'Tata Primanti');

  const chd = computeCheckpointProgress('chandigarh_jan_marg', 0.5, 1);
  assert.equal(chd.currentLabel, 'Chandigarh 17');

  const myst = computeCheckpointProgress('joharji_tata_myst', 0.95, 1);
  assert.equal(myst.currentLabel, 'Tata Myst');
  assert.equal(myst.pct, 100);
});

test('Cockpit trip computer formats fuel efficiency, average speed, and distance to Kasauli on a 5-second cadence', () => {
  assert.equal(TRIP_COMPUTER_REFRESH_MS, 5000);
  assert.equal(shouldRefreshTripComputer(-1, 0), true);
  assert.equal(shouldRefreshTripComputer(1000, 4500), false);
  assert.equal(shouldRefreshTripComputer(1000, 6000), true);

  const plainsCruise = formatCockpitTripComputer({
    odometerKm: 120,
    elapsedSeconds: 3600,
    speedKmh: 82,
    tripDirection: 1,
    altitudeM: 230,
    weatherMode: 'summer',
    timeOfDayHours: 17.5,
  });
  assert.equal(plainsCruise.avgSpeedKmh, 120);
  assert.equal(plainsCruise.avgSpeedLabel, '120 km/h');
  assert.equal(plainsCruise.remainingToKasauliKm, 280);
  assert.equal(plainsCruise.remainingDistLabel, '280.0 km');
  assert.equal(plainsCruise.destinationName, 'Kasauli');
  assert.equal(plainsCruise.clockAmPmLabel, '5:30 PM');
  assert.ok(plainsCruise.fuelEfficiencyKmPerL > 15 && plainsCruise.fuelEfficiencyKmPerL < 22);

  const hillRain = formatCockpitTripComputer({
    odometerKm: 360,
    elapsedSeconds: 18000,
    speedKmh: 42,
    tripDirection: 1,
    altitudeM: 1450,
    weatherMode: 'monsoon',
    timeOfDayHours: 23.0,
  });
  assert.equal(hillRain.remainingDistLabel, '40.0 km');
  assert.equal(hillRain.gripPctLabel, '82% Wet');
  assert.equal(hillRain.clockAmPmLabel, '11:00 PM');
  assert.ok(hillRain.fuelEfficiencyKmPerL < plainsCruise.fuelEfficiencyKmPerL);
});

test('formatLiveWeatherIndicator updates by route terrain zone and activates mist opacity in Kasauli', async () => {
  const { formatLiveWeatherIndicator } = await import('./hudLogic');

  const haryana = formatLiveWeatherIndicator({
    weatherMode: 'auto',
    elevationM: 230,
    biomeZone: 'haryana_plains',
    outsideTempC: 34,
    visibilityMeters: 2800,
  });
  assert.equal(haryana.zoneTag, 'HARYANA SUN');
  assert.equal(haryana.toneClass, 'is-sun');
  assert.equal(haryana.mistOverlayOpacity, 0);

  const chd = formatLiveWeatherIndicator({
    weatherMode: 'auto',
    elevationM: 340,
    biomeZone: 'chandigarh_foothills',
    outsideTempC: 25,
    visibilityMeters: 980,
    isRaining: true,
  });
  assert.equal(chd.zoneTag, 'FOOTHILL SHOWER');
  assert.equal(chd.toneClass, 'is-rain');

  const kasauli = formatLiveWeatherIndicator({
    weatherMode: 'auto',
    elevationM: 1450,
    biomeZone: 'kasauli_hills',
    outsideTempC: 11,
    visibilityMeters: 85,
    mistBandStrength: 0.92,
  });
  assert.equal(kasauli.zoneTag, 'BLIND FOG');
  assert.equal(kasauli.toneClass, 'is-mist');
  assert.ok(kasauli.mistOverlayOpacity >= 0.3);
});

test('getNextHudViewMode cycles driving -> planning -> photo and formatBottomStatusBar summarizes multi-destination climbs', async () => {
  const { getNextHudViewMode, formatBottomStatusBar } = await import('./hudLogic');

  assert.equal(getNextHudViewMode('driving'), 'planning');
  assert.equal(getNextHudViewMode('planning'), 'photo');
  assert.equal(getNextHudViewMode('photo'), 'driving');

  const bar = formatBottomStatusBar({
    speedKmh: 48,
    gradientPct: 7.2,
    recommendedCurveSpeedKmh: 38,
    dewIntensity: 0.42,
    destinations: [
      { label: 'Kumarhatti', roadKmRemaining: 8.5, aerialKmRemaining: 5.2, climbRemainingM: 210, etaMin: 12 },
      { label: 'Kasauli Ridge', roadKmRemaining: 24.5, aerialKmRemaining: 14.0, climbRemainingM: 710, etaMin: 34 },
      { label: 'Narkanda NH-5', roadKmRemaining: 73.5, aerialKmRemaining: 52.1, climbRemainingM: 1590, etaMin: 88 },
    ],
    mode: 'driving',
    aerialKmFromStart: 245.3,
    roadKmFromStart: 373.0,
  });

  assert.equal(bar.gradeTone, 'steep');
  assert.ok(bar.telemetryText.includes('48 km/h'));
  assert.ok(bar.telemetryText.includes('+7.2% ↗'));
  assert.ok(bar.telemetryText.includes('Bend ≤38 km/h'));
  assert.ok(bar.telemetryText.includes('Dew 42%'));
  assert.ok(bar.aheadText.includes('Kumarhatti 8.5 km (+210m)'));
  assert.ok(bar.aheadText.includes('Kasauli Ridge 24.5 km (+710m)'));
  assert.ok(!bar.aheadText.includes('Narkanda NH-5'));

  const planningBar = formatBottomStatusBar({
    speedKmh: 48,
    gradientPct: 7.2,
    recommendedCurveSpeedKmh: 38,
    dewIntensity: 0.42,
    destinations: [
      { label: 'Kumarhatti', roadKmRemaining: 8.5, aerialKmRemaining: 5.2, climbRemainingM: 210, etaMin: 12 },
      { label: 'Kasauli Ridge', roadKmRemaining: 24.5, aerialKmRemaining: 14.0, climbRemainingM: 710, etaMin: 34 },
      { label: 'Narkanda NH-5', roadKmRemaining: 73.5, aerialKmRemaining: 52.1, climbRemainingM: 1590, etaMin: 88 },
    ],
    mode: 'planning',
    aerialKmFromStart: 245.3,
    roadKmFromStart: 373.0,
  });
  assert.ok(planningBar.telemetryText.includes('Road 373.0 vs Air 245.3 km'));
  assert.ok(planningBar.aheadText.includes('Narkanda NH-5'));
});

test('computeCockpitGearPillState returns dynamic intensity tiers from speed and incline', async () => {
  const { computeCockpitGearPillState } = await import('./hudLogic');

  const park = computeCockpitGearPillState(0, 0, 0.05);
  assert.equal(park.gearText, 'P');
  assert.equal(park.tier, 'park');
  assert.equal(park.cssClass, 'intensity-park');

  const rev = computeCockpitGearPillState(-10, 0, 0.2);
  assert.equal(rev.gearText, 'R');
  assert.equal(rev.tier, 'reverse');

  const cruise = computeCockpitGearPillState(78, 0.4, 0.35);
  assert.equal(cruise.gearText, 'D');
  assert.equal(cruise.tier, 'cruise');

  const express = computeCockpitGearPillState(118, 0.2, 0.6);
  assert.equal(express.gearText, 'S');
  assert.equal(express.tier, 'spirited');
  assert.equal(express.intensityLabel, 'EXPRESS');

  const climb = computeCockpitGearPillState(56, 3.2, 0.72);
  assert.equal(climb.gearText, 'D+');
  assert.equal(climb.tier, 'climb');

  const steepClimb = computeCockpitGearPillState(42, 6.8, 0.92);
  assert.equal(steepClimb.gearText, 'L');
  assert.equal(steepClimb.tier, 'steep_climb');
  assert.equal(steepClimb.intensityLabel, 'STEEP CLIMB');

  const descent = computeCockpitGearPillState(48, -4.5, 0.1);
  assert.equal(descent.gearText, 'B');
  assert.equal(descent.tier, 'descent');
});

test('Trip computer tracks remaining distance percentage to Tata Myst Kasauli', () => {
  const start = formatCockpitTripComputer({
    odometerKm: 0,
    elapsedSeconds: 0,
    speedKmh: 0,
    tripDirection: 1,
  });
  assert.equal(start.remainingToTataMystKm, 400);
  assert.equal(start.remainingToTataMystPct, 100);
  assert.equal(start.remainingToTataMystLabel, '100% left');

  const mid = formatCockpitTripComputer({
    odometerKm: 300,
    elapsedSeconds: 9000,
    speedKmh: 85,
    tripDirection: 1,
  });
  assert.equal(mid.remainingToTataMystKm, 100);
  assert.equal(mid.remainingToTataMystPct, 25);
  assert.equal(mid.remainingToTataMystLabel, '25% left');

  const arrived = formatCockpitTripComputer({
    odometerKm: 418,
    elapsedSeconds: 16000,
    speedKmh: 40,
    tripDirection: 1,
  });
  assert.equal(arrived.remainingToTataMystKm, 0);
  assert.equal(arrived.remainingToTataMystPct, 0);
});

test('Speedometer spring needle damps smoothly, context nav hides on straight highways, and trip computer adapts to selectable destination', async () => {
  const {
    createSpeedoSpringState,
    shouldShowContextNavWidgets,
    stepSpeedometerNeedleSpring,
  } = await import('./hudLogic');

  const spring = createSpeedoSpringState(0);
  const startDeg = spring.angleDeg;
  for (let i = 0; i < 25; i++) {
    stepSpeedometerNeedleSpring(spring, 80, 0.04);
  }
  assert.ok(spring.angleDeg > startDeg + 115, `Needle should sweep near 0° for 80 km/h, got ${spring.angleDeg.toFixed(1)}`);

  assert.equal(
    shouldShowContextNavWidgets({
      hudMode: 'driving',
      hasTurnAlert: false,
      nearJunctionOrRoundabout: false,
      nearSpeedCamera: false,
    }),
    false,
    'Straight highway driving should hide minimap & turn banner'
  );
  assert.equal(
    shouldShowContextNavWidgets({
      hudMode: 'driving',
      hasTurnAlert: true,
      nearJunctionOrRoundabout: false,
    }),
    true,
    'Junction / camera alert should reveal context nav in driving mode'
  );
  assert.equal(
    shouldShowContextNavWidgets({
      hudMode: 'photo',
      hasTurnAlert: true,
      nearJunctionOrRoundabout: true,
    }),
    false,
    'Photo mode hides all HUD widgets'
  );

  const nh5Trip = formatCockpitTripComputer({
    odometerKm: 265,
    elapsedSeconds: 8200,
    speedKmh: 95,
    tripDirection: 1,
    destinationId: 'nh5_narkanda',
  });
  assert.equal(nh5Trip.destinationName, 'Narkanda NH-5');
  assert.equal(nh5Trip.remainingToTataMystKm, 200);
});

test('Enhanced speedometer spring reacts to throttle lead, hard braking damping, and high-load micro-flutter', async () => {
  const {
    computeSpeedometerNeedleDeg,
    createSpeedoSpringState,
    stepSpeedometerNeedleSpring,
  } = await import('./hudLogic');

  const throttleSpring = createSpeedoSpringState(40);
  const neutralSpring = createSpeedoSpringState(40);
  for (let i = 0; i < 6; i++) {
    stepSpeedometerNeedleSpring(throttleSpring, 68, 0.025, {
      accelMps2: 3.1,
      throttle: true,
      engineLoad: 0.85,
      timeSec: i * 0.025,
    });
    stepSpeedometerNeedleSpring(neutralSpring, 68, 0.025);
  }
  assert.ok(
    throttleSpring.angleDeg > neutralSpring.angleDeg,
    'Throttle torque lead should advance needle slightly faster than neutral cruise'
  );

  // High-speed micro-flutter stays tightly bounded around target angle
  const highSpring = createSpeedoSpringState(128);
  const baseDeg = computeSpeedometerNeedleDeg(128);
  let maxDelta = 0;
  for (let i = 0; i < 20; i++) {
    const deg = stepSpeedometerNeedleSpring(highSpring, 128, 0.02, {
      accelMps2: 0,
      throttle: true,
      engineLoad: 0.9,
      timeSec: i * 0.02,
    });
    maxDelta = Math.max(maxDelta, Math.abs(deg - baseDeg));
  }
  assert.ok(maxDelta > 0.02 && maxDelta <= 1.2, `High-speed micro-flutter (${maxDelta.toFixed(2)}°) must stay subtle and bounded`);
});

test('evaluateGearShiftTransition detects drive mode changes and directional upshift/downshift', async () => {
  const {
    computeCockpitGearPillState,
    evaluateGearShiftTransition,
  } = await import('./hudLogic');

  const park = computeCockpitGearPillState(0, 0, 0.05);
  const city = computeCockpitGearPillState(28, 0.2, 0.35);
  const express = computeCockpitGearPillState(112, 0.4, 0.65);

  assert.equal(evaluateGearShiftTransition(null, park).changed, false);
  assert.equal(evaluateGearShiftTransition(park, park).changed, false);

  const parkToCity = evaluateGearShiftTransition(park, city);
  assert.equal(parkToCity.changed, true);
  assert.equal(parkToCity.direction, 'mode');

  const cityToExpress = evaluateGearShiftTransition(city, express);
  assert.equal(cityToExpress.changed, true);
  assert.equal(cityToExpress.direction, 'up');

  const expressToCity = evaluateGearShiftTransition(express, city);
  assert.equal(expressToCity.changed, true);
  assert.equal(expressToCity.direction, 'down');
});

test('computeSpeedCameraRadarState flags overspeed delta and evaluateAtmosphereMilestone triggers escape progression', async () => {
  const {
    computeSpeedCameraRadarState,
    evaluateAtmosphereMilestone,
  } = await import('./hudLogic');

  const inactive = computeSpeedCameraRadarState(null, 88);
  assert.equal(inactive.active, false);

  const radar = computeSpeedCameraRadarState(
    {
      kind: 'speed_camera',
      distanceM: 128,
      speedLimitKmh: 60,
      overspeeding: true,
      cameraZoneName: 'NH-5 Jabli–Timber Trail Cam',
    },
    92
  );
  assert.equal(radar.active, true);
  assert.equal(radar.overspeeding, true);
  assert.equal(radar.deltaKmh, 32);
  assert.ok(radar.headline.includes('SPEED CAMERA'));

  assert.equal(evaluateAtmosphereMilestone('spr_gurugram', 225, 1.2), null);
  assert.equal(evaluateAtmosphereMilestone('nh9_to_kmp', 235, 85)?.id, 'kmp_escape');
  assert.equal(evaluateAtmosphereMilestone('himalayan_expy_dharampur', 720, 360)?.id, 'foothills_cooling');
  assert.equal(evaluateAtmosphereMilestone('joharji_tata_myst', 1420, 392)?.id, 'kasauli_lights');
});

test('computeBrakeThermalHudState transitions smoothly from cool to >400C pulsing critical overheat fade warning', async () => {
  const { computeBrakeThermalHudState } = await import('./hudLogic');

  const cool = computeBrakeThermalHudState(42, 42);
  assert.equal(cool.tier, 'cool');
  assert.equal(cool.isCriticalOverheat, false);
  assert.equal(cool.fadePct, 0);
  assert.equal(cool.trend, 'steady');

  const hot = computeBrakeThermalHudState(375, 360);
  assert.equal(hot.tier, 'hot');
  assert.equal(hot.isCriticalOverheat, false);
  assert.ok(hot.fadePct >= 1 && hot.fadePct <= 8);
  assert.equal(hot.trend, 'heating');

  const critical = computeBrakeThermalHudState(465, 480);
  assert.equal(critical.tier, 'critical');
  assert.equal(critical.isCriticalOverheat, true);
  assert.ok(critical.fadePct >= 12);
  assert.equal(critical.trend, 'cooling');
  assert.ok(critical.fadeWarningLabel.includes('OVERHEAT'));
  assert.ok(critical.arcDashOffset < hot.arcDashOffset);
});


