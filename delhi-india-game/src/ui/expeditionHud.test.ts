import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  adjustWeights,
  buildExpeditionScenario,
  compassSvg,
  DEFAULT_WEIGHTS,
  densitySparklineSvg,
  formatDurationMin,
  formatInr,
  formatSignedPct,
  gradeProfileFromElevations,
  headingDegFromDirection,
  hudCorridorDensity,
  meterHtml,
  rankRoutesByWeights,
  selectAtmospherePreset,
} from './expeditionHud';

const ELEVATIONS = Array.from({ length: 260 }, (_, i) => 420 + 980 * (i / 260) + 110 * Math.sin((i / 260) * Math.PI * 7));

describe('Expedition Command HUD helpers', () => {
  it('builds every engine panel into one scenario', () => {
    const scenario = buildExpeditionScenario({
      seed: 2026,
      altitudeM: 1800,
      weatherMode: 'rain',
      timeOfDayHours: 18,
      elevationSamplesM: ELEVATIONS,
      spacingM: 110,
    });
    assert.ok(scenario.routes.length >= 1);
    for (const route of scenario.routes) {
      assert.ok(route.packetBytes > 0 && route.packetBytes < 2560);
      assert.ok(route.nodeCount >= 2);
      assert.ok(route.timeMin > 0);
      assert.ok(Number.isFinite(route.costInr));
    }
    const labels = scenario.routes.map((r) => r.label).join(' ');
    for (const label of ['Fastest', 'Cheapest', 'Safest']) assert.ok(labels.includes(label), label);
    assert.ok(scenario.routes.some((r) => r.id === scenario.selectedRouteId));
    assert.equal(scenario.hjb.controlTable.length > 0, true);
    assert.ok(scenario.hjbRecommendedSpeedKmh > 0);
    assert.ok(scenario.hjbThermalEnvelopeC[1] > scenario.hjbThermalEnvelopeC[0]);
    assert.ok(scenario.traffic.rho.length > 50);
    assert.ok(scenario.traffic.thetaMain > 0 && scenario.traffic.thetaMain < 1);
    assert.equal(scenario.belief.particleCount, 128);
    assert.ok(scenario.belief.ess >= 1);
    assert.ok(scenario.summitStages.length >= 1);
    assert.equal(scenario.atmosphere.preset.id, 'monsoonStorm');
    assert.ok(scenario.atmosphere.description.includes('Monsoon'));
    assert.ok(scenario.routeGraphStats.nodes > 30);
    assert.ok(scenario.routeGraphStats.shortcutLabels > 0);
    for (const value of Object.values(scenario.timingsMs)) {
      assert.ok(Number.isFinite(value) && value >= 0);
    }
  });

  it('ranks routes by the weighted Pareto score', () => {
    const scenario = buildExpeditionScenario({ seed: 7, elevationSamplesM: ELEVATIONS });
    const timeFirst = rankRoutesByWeights(scenario.routes, { time: 1, cost: 0, hazard: 0 });
    assert.equal(timeFirst[0].timeMin, Math.min(...scenario.routes.map((r) => r.timeMin)));
    const hazardFirst = rankRoutesByWeights(scenario.routes, { time: 0, cost: 0, hazard: 1 });
    assert.equal(hazardFirst[0].hazard, Math.min(...scenario.routes.map((r) => r.hazard)));
    assert.deepEqual(rankRoutesByWeights(scenario.routes, DEFAULT_WEIGHTS), rankRoutesByWeights(scenario.routes, DEFAULT_WEIGHTS));
    assert.deepEqual(rankRoutesByWeights([], DEFAULT_WEIGHTS), []);
  });

  it('clamps weight adjustments', () => {
    assert.deepEqual(adjustWeights(DEFAULT_WEIGHTS, 'time', 2), { ...DEFAULT_WEIGHTS, time: 1 });
    assert.deepEqual(adjustWeights(DEFAULT_WEIGHTS, 'hazard', -3), { ...DEFAULT_WEIGHTS, hazard: 0 });
    const unchanged = adjustWeights(DEFAULT_WEIGHTS, 'cost', 0.42);
    assert.equal(unchanged.cost, 0.42);
    assert.equal(unchanged.time, DEFAULT_WEIGHTS.time);
  });

  it('formats expedition metrics', () => {
    assert.equal(formatDurationMin(134), '2h 14m');
    assert.equal(formatDurationMin(42), '42m');
    assert.equal(formatDurationMin(-5), '0m');
    assert.equal(formatInr(1284.4), '₹1,284');
    assert.equal(formatSignedPct(4.25), '+4.3%');
    assert.equal(formatSignedPct(-1.5), '-1.5%');
  });

  it('derives grade profiles from elevation samples', () => {
    const climb = Array.from({ length: 101 }, (_, i) => i * 10);
    const grades = gradeProfileFromElevations(climb, 100, 30);
    assert.ok(grades.length > 0);
    for (const grade of grades) assert.ok(Math.abs(grade - 10) < 0.5, `grade ${grade}`);
    const flat = gradeProfileFromElevations(new Array(50).fill(500), 100);
    for (const grade of flat) assert.ok(Math.abs(grade) < 1e-9);
    const fallback = gradeProfileFromElevations([100], 100);
    assert.ok(fallback.length > 0 && fallback.some((g) => g !== 0));
  });

  it('converts velocity components to compass heading', () => {
    assert.ok(Math.abs(headingDegFromDirection(0, -1) - 0) < 1e-9);
    assert.ok(Math.abs(headingDegFromDirection(1, 0) - 90) < 1e-9);
    assert.ok(Math.abs(headingDegFromDirection(0, 1) - 180) < 1e-9);
    assert.ok(Math.abs(headingDegFromDirection(-1, 0) - 270) < 1e-9);
  });

  it('picks atmosphere presets from weather, hour and altitude', () => {
    assert.equal(selectAtmospherePreset({ weatherMode: 'heavy rain' }).id, 'monsoonStorm');
    assert.equal(selectAtmospherePreset({ timeOfDayHours: 23 }).id, 'monsoonNight');
    assert.equal(selectAtmospherePreset({ weatherMode: 'fog', timeOfDayHours: 10 }).id, 'winterFog');
    assert.equal(selectAtmospherePreset({ altitudeM: 3500, timeOfDayHours: 11 }).id, 'ladakhCobalt');
    assert.equal(selectAtmospherePreset({ altitudeM: 500, timeOfDayHours: 17.5 }).id, 'himalayanAlpenglow');
  });

  it('renders sparkline, compass and meter markup without NaNs', () => {
    const density = hudCorridorDensity(140);
    assert.equal(density.length, 140);
    for (const r of density) assert.ok(Number.isFinite(r) && r >= 0);
    const spark = densitySparklineSvg(density, 165);
    assert.ok(spark.includes('<polyline'));
    assert.ok(!spark.includes('NaN'));
    assert.equal(densitySparklineSvg(new Float64Array(0)), '<svg class="x-spark" viewBox="0 0 320 52" aria-hidden="true"></svg>');
    const compass = compassSvg(412);
    assert.ok(compass.includes('rotate(52 '));
    assert.ok(compass.includes('52°'));
    const meter = meterHtml('Rotor', 520, 600, ' °C', 0.7);
    assert.ok(meter.includes('is-warn'));
    assert.ok(meter.includes('86.7%'));
    const ok = meterHtml('Speed', 30, 120, ' km/h');
    assert.ok(ok.includes('is-ok'));
  });
});
