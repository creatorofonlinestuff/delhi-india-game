import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeChandigarhToKmpVista,
  EXPERIMENT_SCENARIOS,
  ROUTE_COMPARISON_OPTIONS,
  simulateEvCorridorJourney,
} from './experimentLab';

test('EV journey simulation accounts for Dharampur + Kasauli elevation energy climb', () => {
  const fullTrip = simulateEvCorridorJourney(0, 225, 400, 1560, 60, 92);
  assert.equal(fullTrip.canReachWithoutStop, false);
  assert.ok(fullTrip.gradeEnergyPenaltyPct >= 10);
  assert.ok(fullTrip.recommendedStops.length >= 1);

  const fromChandigarh = simulateEvCorridorJourney(334, 322, 400, 1560, 60, 85);
  assert.equal(fromChandigarh.canReachWithoutStop, true);
  assert.ok(fromChandigarh.remainingBatteryPct >= 40);
});

test('Chandigarh to KMP horizon vista computes ~4.5 km Earth curvature drop over 240 km', () => {
  const vista = computeChandigarhToKmpVista();
  assert.equal(vista.distanceKm, 240);
  assert.ok(vista.earthCurvatureDropM >= 4400 && vista.earthCurvatureDropM <= 4700);
  assert.ok(EXPERIMENT_SCENARIOS.length >= 5);
  assert.ok(ROUTE_COMPARISON_OPTIONS.length >= 3);
});
