import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWindowAcoustics,
  generatePunjabiGrooveStep,
  STEREO_STEP_SEC,
} from './carStereo';

test('computeWindowAcoustics shifts cabin bass resonance and exterior wind clarity on window toggle', () => {
  const closedCabin = computeWindowAcoustics({
    windowsDown: false,
    elevationM: 1200,
    speedKmh: 85,
  });
  const openHills = computeWindowAcoustics({
    windowsDown: true,
    elevationM: 1200,
    speedKmh: 85,
  });

  assert.ok(closedCabin.cabinSubGainDb > openHills.cabinSubGainDb, 'Windows up boosts cabin subwoofer resonance');
  assert.ok(closedCabin.exteriorWindMultiplier < openHills.exteriorWindMultiplier, 'Windows down amplifies outdoor wind');
  assert.ok(closedCabin.exteriorFilterHzCap < openHills.exteriorFilterHzCap, 'Windows up muffles high-frequency exterior wind');
  assert.ok(openHills.canyonEchoWet > closedCabin.canyonEchoWet, 'Windows down in hills adds canyon echo');
});

test('generatePunjabiGrooveStep builds rhythmic 808, dholki, and tumbi pattern at ~98 BPM', () => {
  assert.ok(STEREO_STEP_SEC > 0.14 && STEREO_STEP_SEC < 0.17);
  const steps = Array.from({ length: 16 }, (_, i) => generatePunjabiGrooveStep(i));
  assert.equal(steps[0].kick808, true);
  assert.ok(steps[0].subFreqHz && steps[0].subFreqHz < 65);
  assert.ok(steps[0].tumbiFreqHz && steps[0].tumbiFreqHz > 250);
  assert.equal(steps.filter((s) => s.dholSlap).length, 3);
  assert.ok(steps.filter((s) => s.tumbiFreqHz !== null).length >= 10);
});
