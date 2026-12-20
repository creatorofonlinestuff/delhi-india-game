import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteNetwork } from '../world/routeGraph';
import {
  buildCorridorElevationSamples,
  buildElevationCorridorMetrics,
  computeGradePctBetween,
  findElevationKmAtPosition,
  getSteepSwitchbackZones,
} from './elevationProfile';

test('buildCorridorElevationSamples increases monotonically from Gurugram plains to Kasauli and Narkanda', () => {
  const network = new RouteNetwork();
  const samples = buildCorridorElevationSamples(network, 8);
  assert.ok(samples.length > 60, 'Expected rich corridor elevation samples');
  assert.equal(samples[0].km, 0);
  assert.ok(samples[0].elevationM >= 220 && samples[0].elevationM <= 235);

  for (let i = 1; i < samples.length; i++) {
    assert.ok(
      samples[i].km >= samples[i - 1].km,
      `Sample km must be non-decreasing (${samples[i - 1].km} -> ${samples[i].km})`
    );
  }

  const tataMystSample = samples.find((s) => Math.abs(s.km - 400) < 1.2);
  assert.ok(tataMystSample, 'Expected sample near Tata Myst 400 km mark');
  assert.ok(tataMystSample.elevationM >= 1500);

  const narkandaSample = samples.reduce((best, s) =>
    Math.abs(s.km - 465) < Math.abs(best.km - 465) ? s : best
  );
  assert.ok(Math.abs(narkandaSample.km - 465) < 3, `Expected Narkanda ridge at ~465 km, got ${narkandaSample.km}`);
  assert.ok(narkandaSample.elevationM >= 2600);

  const last = samples[samples.length - 1];
  assert.ok(last.km >= 464, `Expected Narkanda/Rampur extension past 464 km, got ${last.km}`);
  assert.ok(last.km > narkandaSample.km + 20, 'NH-5 continues beyond Narkanda toward Rampur Bushahr');
  assert.ok(last.elevationM < narkandaSample.elevationM, 'Sutlej valley descends from Narkanda to Rampur');
});

test('getSteepSwitchbackZones highlights Dharampur incline and Kumarhatti to Kasauli switchbacks', () => {
  const zones = getSteepSwitchbackZones();
  const dharampur = zones.find((z) => z.id === 'parwanoo_kumarhatti');
  assert.ok(dharampur);
  assert.match(dharampur.label, /Dharampur/i);
  assert.equal(dharampur.startKm, 359);
  assert.equal(dharampur.endKm, 381.5);
  assert.ok(dharampur.maxGradePct >= 6.0);

  const switchback = zones.find((z) => z.id === 'kumarhatti_tata_myst');
  assert.ok(switchback);
  assert.equal(switchback.startKm, 381.5);
  assert.equal(switchback.endKm, 400);
  assert.ok(switchback.maxGradePct >= 6.0);
});

test('computeGradePctBetween returns accurate slope percentage and zero-safe delta', () => {
  assert.equal(
    computeGradePctBetween({ km: 10, elevationM: 300 }, { km: 10, elevationM: 320 }),
    0
  );
  assert.equal(
    computeGradePctBetween({ km: 381.5, elevationM: 1240 }, { km: 393.5, elevationM: 1410 }),
    1.42
  );
});

test('findElevationKmAtPosition maps main corridor and side branches cleanly', () => {
  const network = new RouteNetwork();
  const samples = buildCorridorElevationSamples(network, 8);

  const kmStart = findElevationKmAtPosition(
    samples,
    { lat: 28.4065, lon: 77.0319, elevationM: 225 },
    'spr_gurugram',
    0
  );
  assert.equal(kmStart, 0);

  const kmMyst = findElevationKmAtPosition(
    samples,
    { lat: 30.8443, lon: 77.0444, elevationM: 1560 },
    'joharji_tata_myst',
    1
  );
  assert.equal(kmMyst, 400);

  const kmBranch = findElevationKmAtPosition(
    samples,
    { lat: 30.741, lon: 76.779, elevationM: 342 },
    'chandigarh_jan_marg',
    0.5
  );
  assert.ok(kmBranch >= 280 && kmBranch <= 360);
});

test('buildElevationCorridorMetrics computes Vincenty direct km, winding detour %, and A* route priorities', () => {
  const network = new RouteNetwork();
  const fastest = buildElevationCorridorMetrics(network, 'fastest');
  const scenic = buildElevationCorridorMetrics(network, 'scenic');

  assert.ok(fastest.aStar && fastest.aStar.path.length >= 4);
  assert.ok(scenic.aStar && scenic.aStar.path.length >= 4);
  assert.ok(fastest.vincentyDirectKm > 250 && fastest.vincentyDirectKm < 290);
  assert.ok(fastest.roadDistanceKm > fastest.vincentyDirectKm);
  assert.ok(fastest.windingDetourPct >= 20);
  assert.equal(fastest.kasauliRidgeElevationM, 1820);
  assert.equal(fastest.narkandaElevationM, 2700);
});

