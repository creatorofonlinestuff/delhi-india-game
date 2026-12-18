import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FUEL_TANK_CAPACITY_LITERS,
  computeDetailedRouteStats,
  computeInstantFuelEfficiencyKmPerL,
} from './routeStatsLogic';

test('computeInstantFuelEfficiencyKmPerL penalizes steep climb and monsoon rain realistically', () => {
  const optimalPlains = computeInstantFuelEfficiencyKmPerL({
    speedKmh: 78,
    gradientPct: 0,
    altitudeM: 225,
    weatherMode: 'summer',
  });
  const steepHillMonsoon = computeInstantFuelEfficiencyKmPerL({
    speedKmh: 52,
    gradientPct: 6.4,
    altitudeM: 1280,
    weatherMode: 'monsoon',
  });
  assert.ok(optimalPlains >= 17.5);
  assert.ok(steepHillMonsoon < optimalPlains - 5);
  assert.ok(steepHillMonsoon >= 5.2);
});

test('computeDetailedRouteStats calculates average speed, total elevation climbed, fuel efficiency, and range accurately', () => {
  const stats = computeDetailedRouteStats({
    odometerKm: 365.4,
    aerialKm: 251.2,
    elapsedSeconds: 185,
    movingSeconds: 176,
    speedKmh: 62,
    topSpeedKmh: 124,
    currentElevationM: 940,
    peakElevationM: 955,
    totalElevationClimbedM: 765,
    totalElevationDescendedM: 50,
    gradientPct: 5.8,
    fuelUsedLiters: 24.2,
    instantFuelEffKmPerL: 10.6,
    weatherMode: 'auto',
    destinationId: 'tata_myst',
    tripDirection: 1,
  });

  assert.equal(stats.drivenDistanceKm, 365.4);
  assert.equal(stats.totalElevationClimbedM, 765);
  assert.equal(stats.totalElevationDescendedM, 50);
  assert.equal(stats.peakElevationM, 955);
  assert.equal(stats.tripAvgFuelEffKmPerL, Number((365.4 / 24.2).toFixed(1)));
  assert.equal(stats.fuelRemainingLiters, Number((FUEL_TANK_CAPACITY_LITERS - 24.2).toFixed(1)));
  assert.ok(stats.overallAvgSpeedKmh > 0 && stats.movingAvgSpeedKmh >= stats.overallAvgSpeedKmh);
  assert.equal(stats.economyRating, 'Hill Climb');
  assert.equal(stats.actBreakdown[0].status, 'Completed');
  assert.equal(stats.actBreakdown[3].status, 'Active');
});
