import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAmbientBiome,
  computeAmbientAudioLevels,
} from './ambientAudioLogic';

test('classifyAmbientBiome identifies hill, urban, and highway zones', () => {
  assert.equal(classifyAmbientBiome('hill_myst', 'joharji_tata_myst', 1420), 'hill');
  assert.equal(classifyAmbientBiome('expressway', 'pinjore_nh5', 620), 'hill');
  assert.equal(classifyAmbientBiome('urban', 'spr_gurugram', 220), 'urban');
  assert.equal(classifyAmbientBiome('expressway', 'chandigarh_madhya_marg', 340), 'urban');
  assert.equal(classifyAmbientBiome('expressway', 'delhi_katra_trans_haryana', 240), 'highway');
});

test('computeAmbientAudioLevels silences all buses when disabled, muted, or inactive', () => {
  const disabled = computeAmbientAudioLevels({
    enabled: false,
    muted: false,
    active: true,
    roadClass: 'hill_myst',
    segmentId: 'joharji_tata_myst',
    speedKmh: 85,
    weatherMode: 'monsoon',
    elevationM: 1500,
    timeSec: 12,
  });
  assert.equal(disabled.windGain, 0);
  assert.equal(disabled.hillRainGain, 0);
  assert.equal(disabled.urbanTrafficGain, 0);

  const muted = computeAmbientAudioLevels({
    enabled: true,
    muted: true,
    active: true,
    roadClass: 'urban',
    segmentId: 'spr_gurugram',
    speedKmh: 50,
    weatherMode: 'summer',
    elevationM: 220,
    timeSec: 4,
  });
  assert.equal(muted.windGain, 0);
  assert.equal(muted.urbanTrafficGain, 0);
});

test('computeAmbientAudioLevels increases motorway wind with speed and isolates hill rain / urban traffic', () => {
  const slowHwy = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'expressway',
    segmentId: 'kmp_expressway',
    speedKmh: 20,
    weatherMode: 'summer',
    elevationM: 230,
    timeSec: 1.5,
  });
  const fastHwy = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'expressway',
    segmentId: 'kmp_expressway',
    speedKmh: 115,
    weatherMode: 'summer',
    elevationM: 230,
    timeSec: 1.5,
  });
  assert.ok(fastHwy.windGain > slowHwy.windGain);
  assert.ok(fastHwy.windFilterHz > slowHwy.windFilterHz);
  assert.equal(fastHwy.hillRainGain, 0);
  assert.equal(fastHwy.urbanTrafficGain, 0);

  const hillClear = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'hill_nahan',
    segmentId: 'kumarhatti_nahan_joharji',
    speedKmh: 45,
    weatherMode: 'summer',
    elevationM: 980,
    timeSec: 2,
  });
  assert.equal(hillClear.biomeMode, 'hill');
  assert.ok(hillClear.hillRainGain > 0.05);
  assert.ok(Math.abs(hillClear.hillRainPan) <= 1);

  const urbanSector = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'urban',
    segmentId: 'zirakpur_chd_border',
    speedKmh: 40,
    weatherMode: 'summer',
    elevationM: 310,
    timeSec: 3,
  });
  assert.equal(urbanSector.biomeMode, 'urban');
  assert.ok(urbanSector.urbanTrafficGain >= 0.1);
  assert.ok(Math.abs(urbanSector.urbanTrafficPan) <= 1);
});

test('computeAmbientAudioLevels crossfades Chandigarh cicadas/birds, rain wipers, and Kasauli mountain wind echoes', () => {
  const chdShower = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'urban',
    segmentId: 'chandigarh_jan_marg',
    speedKmh: 48,
    weatherMode: 'auto',
    elevationM: 334,
    timeSec: 5,
    rainIntensityOverride: 0.62,
  });
  assert.ok(chdShower.cicadaBirdsGain > 0.02);
  assert.ok(chdShower.wiperCadenceSec > 0);
  assert.equal(chdShower.mountainWindEchoGain, 0);

  const kasauliRidge = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'hill_myst',
    segmentId: 'joharji_tata_myst',
    speedKmh: 38,
    weatherMode: 'auto',
    elevationM: 1450,
    timeSec: 6,
  });
  assert.ok(kasauliRidge.mountainWindEchoGain > 0.1);
  assert.equal(kasauliRidge.wiperCadenceSec, 0);
});

test('computeAmbientAudioLevels deepens wind filter and boosts resonance inside highway tunnels', () => {
  const outside = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'expressway',
    segmentId: 'pinjore_nh5',
    speedKmh: 80,
    weatherMode: 'monsoon',
    elevationM: 520,
    timeSec: 4,
    inTunnel: false,
  });
  const tunnel = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'expressway',
    segmentId: 'pinjore_nh5',
    speedKmh: 80,
    weatherMode: 'monsoon',
    elevationM: 520,
    timeSec: 4,
    inTunnel: true,
  });
  assert.ok(tunnel.windFilterHz < outside.windFilterHz, 'Tunnel acoustics lower wind resonant bandpass');
  assert.ok(tunnel.windGain > outside.windGain, 'Tunnel increases enclosed road/wind rumble');
  assert.ok(tunnel.mountainWindEchoGain > outside.mountainWindEchoGain, 'Tunnel boosts low echo bus');
  assert.ok(tunnel.hillRainGain < outside.hillRainGain, 'Tunnel shields external hill rain');
});

test('computeAmbientAudioLevels muffles exterior wind when windows are UP and opens mountain breeze when DOWN', () => {
  const closedCabin = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'hill_myst',
    segmentId: 'joharji_tata_myst',
    speedKmh: 72,
    weatherMode: 'monsoon',
    elevationM: 1280,
    timeSec: 3,
    windowsDown: false,
  });
  const openWindows = computeAmbientAudioLevels({
    enabled: true,
    muted: false,
    active: true,
    roadClass: 'hill_myst',
    segmentId: 'joharji_tata_myst',
    speedKmh: 72,
    weatherMode: 'monsoon',
    elevationM: 1280,
    timeSec: 3,
    windowsDown: true,
  });

  assert.ok(openWindows.windGain > closedCabin.windGain * 1.8);
  assert.ok(openWindows.windFilterHz > closedCabin.windFilterHz);
  assert.ok(openWindows.hillRainGain > closedCabin.hillRainGain);
});

