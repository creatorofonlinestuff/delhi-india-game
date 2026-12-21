import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  RoadBeliefFilter,
  roadObservationLikelihood,
  runDhabaScoutingStop,
  type RoadObservation,
} from './pomdpFilter';

const OBSERVATION: RoadObservation = {
  vibration: 0.72,
  fuelGaugeL: 26,
  chatter: 0.42,
  visibilityM: 520,
  debris: 0.3,
};

describe('POMDP sequential Monte Carlo filter', () => {
  it('starts with 128 uniform particles and full effective sample size', () => {
    const filter = new RoadBeliefFilter({ seed: 42 });
    assert.equal(filter.particleCount, 128);
    assert.ok(Math.abs(filter.ess - 128) < 1e-9);
    const summary = filter.summary();
    assert.equal(summary.particleCount, 128);
    assert.ok(summary.uniqueStates > 100);
  });

  it('keeps the belief normalised through predict/update cycles', () => {
    const filter = new RoadBeliefFilter({ seed: 7 });
    for (let i = 0; i < 30; i++) {
      const action = i % 5 === 0 ? 'ask_truckers' : i % 3 === 0 ? 'inspect_tires' : 'drive';
      filter.step(action);
      const summary = filter.summary();
      assert.ok(Number.isFinite(summary.ess) && summary.ess >= 1 && summary.ess <= 128.0001);
      for (const stat of [summary.tireWear, summary.pumpFuelL, summary.landslideRisk, summary.fogDensity]) {
        assert.ok(Number.isFinite(stat.mean));
        assert.ok(Number.isFinite(stat.std));
        assert.ok(stat.ci95[0] <= stat.ci95[1]);
      }
    }
  });

  it('concentrates on the hidden tyre wear when observations are sharp', () => {
    const filter = new RoadBeliefFilter({ seed: 3 });
    for (let i = 0; i < 10; i++) {
      filter.update(OBSERVATION, 'inspect_tires');
    }
    const summary = filter.summary();
    assert.ok(
      Math.abs(summary.tireWear.mean - OBSERVATION.vibration) < 0.12,
      `mean ${summary.tireWear.mean}`
    );
    assert.ok(summary.tireWear.std < 0.15, `std ${summary.tireWear.std}`);
    assert.ok(summary.entropyBits.tireWear < 2);
  });

  it('never produces NaNs for an impossible observation', () => {
    const filter = new RoadBeliefFilter({ seed: 9 });
    filter.update(
      { vibration: 99, fuelGaugeL: -50, chatter: 99, visibilityM: 0, debris: 99 },
      'drive'
    );
    const summary = filter.summary();
    for (const stat of [summary.tireWear, summary.pumpFuelL, summary.landslideRisk, summary.fogDensity]) {
      assert.ok(Number.isFinite(stat.mean));
      assert.ok(Number.isFinite(stat.std));
    }
    assert.ok(summary.ess >= 1);
  });

  it('resamples back to a healthy ESS when a sharp update collapses weights', () => {
    const filter = new RoadBeliefFilter({ seed: 11 });
    filter.update(OBSERVATION, 'inspect_tires');
    filter.update(OBSERVATION, 'inspect_tires');
    assert.ok(filter.ess > 60, `ess ${filter.ess}`);
  });

  it('ranks trucker scouting above driving for landslide risk', () => {
    const filter = new RoadBeliefFilter({ seed: 5, rainIntensity: 0.7 });
    const ranking = filter.rankScoutingActions(['drive', 'ask_truckers'], 'landslideRisk');
    assert.equal(ranking[0].action, 'ask_truckers');
    assert.ok(ranking[0].expectedGainBits >= ranking[1].expectedGainBits);
  });

  it('ranks a dhaba stop above driving for remote fuel stock', () => {
    const filter = new RoadBeliefFilter({ seed: 13 });
    const ranking = filter.rankScoutingActions(['drive', 'visit_dhaba'], 'pumpFuelL');
    assert.equal(ranking[0].action, 'visit_dhaba');
  });

  it('does not disturb the belief stream when ranking actions', () => {
    const a = new RoadBeliefFilter({ seed: 99 });
    const b = new RoadBeliefFilter({ seed: 99 });
    for (let i = 0; i < 5; i++) {
      a.step('drive');
      b.step('drive');
    }
    a.rankScoutingActions(['ask_truckers', 'inspect_tires'], 'tireWear');
    const nextA = a.step('inspect_tires', OBSERVATION);
    const nextB = b.step('inspect_tires', OBSERVATION);
    assert.deepEqual(nextA, nextB);
    assert.deepEqual(a.summary(), b.summary());
  });

  it('packages the 128-particle belief under 2 KB and restores it', () => {
    const filter = new RoadBeliefFilter({ seed: 21, altitudeM: 2200, rainIntensity: 0.55 });
    for (let i = 0; i < 8; i++) filter.step(i % 2 ? 'ask_truckers' : 'drive');
    const packet = filter.toPacket();
    assert.ok(packet.length < 2048, `${packet.length} chars`);
    const restored = RoadBeliefFilter.fromPacket(packet, { seed: 21 });
    assert.equal(restored.particleCount, 128);
    const before = filter.summary();
    const after = restored.summary();
    assert.ok(Math.abs(before.tireWear.mean - after.tireWear.mean) < 0.01);
    assert.ok(Math.abs(before.pumpFuelL.mean - after.pumpFuelL.mean) < 0.6);
    assert.ok(Math.abs(before.landslideRisk.mean - after.landslideRisk.mean) < 0.01);
    assert.ok(Math.abs(before.fogDensity.mean - after.fogDensity.mean) < 0.01);
    assert.ok(Math.abs(before.ess - after.ess) < 3);
  });

  it('rejects corrupted belief packets', () => {
    const filter = new RoadBeliefFilter({ seed: 2 });
    const packet = filter.toPacket();
    const bytes = Uint8Array.from(atob(packet), (c) => c.charCodeAt(0));
    bytes[0] ^= 0xff;
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    assert.throws(() => RoadBeliefFilter.fromPacket(btoa(binary)), /magic/);
  });

  it('runs a deterministic dhaba scouting stop', () => {
    const a = new RoadBeliefFilter({ seed: 77 });
    const b = new RoadBeliefFilter({ seed: 77 });
    const reportA = runDhabaScoutingStop(a);
    const reportB = runDhabaScoutingStop(b);
    assert.equal(reportA.action, reportB.action);
    assert.deepEqual(reportA.observation, reportB.observation);
    assert.deepEqual(reportA.summary, reportB.summary);
    assert.ok(['ask_truckers', 'inspect_tires', 'visit_dhaba'].includes(reportA.bestNextAction));
  });

  it('likelihood is finite and positive for every action', () => {
    const state = { tireWear: 0.4, pumpFuelL: 22, landslideRisk: 0.5, fogDensity: 0.3 };
    for (const action of ['drive', 'ask_truckers', 'visit_dhaba', 'inspect_tires', 'refuel'] as const) {
      const p = roadObservationLikelihood(OBSERVATION, state, action);
      assert.ok(Number.isFinite(p) && p > 0, `${action}: ${p}`);
    }
  });
});
