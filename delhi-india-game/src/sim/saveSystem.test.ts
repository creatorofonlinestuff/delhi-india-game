import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWorldChunk,
  formatMinecraftWorldTag,
  parseJourneySave,
  serializeJourneySave,
  type JourneySaveState,
} from './saveSystem';

test('computeWorldChunk maps negative-Z northern corridor into stable 250m chunks', () => {
  const startChunk = computeWorldChunk(0, 0);
  assert.deepEqual(startChunk, { chunkX: 0, chunkZ: 0 });

  const chdChunk = computeWorldChunk(-840, -16690);
  assert.deepEqual(chdChunk, { chunkX: -4, chunkZ: -67 });
});

test('JourneySaveState round-trips through serialize/parse with coordinates, discovered waypoints, and journal', () => {
  const sample: JourneySaveState = {
    version: 1,
    savedAtIso: '2026-12-07T09:00:00.000Z',
    segmentId: 'chandigarh_jan_marg',
    s: 420.5,
    tripDirection: 1,
    lateralOffset: 3.4,
    speedKmh: 58,
    fuelPct: 68.4,
    evBatteryPct: 61.2,
    odometerKm: 338.5,
    aerialKm: 256.2,
    timeOfDayHours: 17.7,
    weatherMode: 'auto',
    hillVisibility: 'far',
    coords: {
      lat: 30.7398,
      lon: 76.7827,
      elevationM: 334,
      worldX: -840,
      worldY: 12.8,
      worldZ: -16690,
      chunkX: -4,
      chunkZ: -67,
    },
    discoveredWaypoints: ['gurugram_start', 'kmp_expressway', 'chandigarh_grid'],
    savedMarkers: [
      {
        id: 'pin_1',
        label: 'Sector 17 Piazza',
        segmentId: 'chandigarh_jan_marg',
        km: 339,
        lat: 30.7398,
        lon: 76.7827,
        elevationM: 334,
        createdIso: '2026-12-07T09:00:00.000Z',
      },
    ],
    journalEntries: [
      {
        id: 'j_1',
        title: 'Chandigarh Grid Arrival',
        note: 'Red-brick sectors and flowering Amaltas with Shivaliks visible north.',
        km: 338.5,
        lat: 30.7398,
        lon: 76.7827,
        elevationM: 334,
        weatherLabel: 'FOOTHILL SHOWER',
        createdIso: '2026-12-07T09:00:00.000Z',
      },
    ],
  };

  const json = serializeJourneySave({
    ...sample,
    season: 'winter',
    weatherSeed: 777,
    destinationId: 'nh5_narkanda',
  });
  const parsed = parseJourneySave(json);
  assert.ok(parsed);
  assert.equal(parsed.segmentId, 'chandigarh_jan_marg');
  assert.equal(parsed.coords.chunkZ, -67);
  assert.equal(parsed.discoveredWaypoints.length, 3);
  assert.equal(parsed.savedMarkers[0].label, 'Sector 17 Piazza');
  assert.equal(parsed.season, 'winter');
  assert.equal(parsed.weatherSeed, 777);
  assert.equal(parsed.destinationId, 'nh5_narkanda');
  assert.match(formatMinecraftWorldTag(parsed.coords), /Chunk \(-4, -67\)/);
});

