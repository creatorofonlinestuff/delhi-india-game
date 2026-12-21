import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  brakeFadeRisk,
  DEFAULT_HJB_VEHICLE,
  evaluateHjbControl,
  rolloutFixedSpeed,
  solveHjbControl,
  stepHjbTransition,
} from './hjbControl';

/** A Himalayan-style profile: Shivalik climb, Kasauli descent, alpine roller. */
function hillyGrades(steps: number): number[] {
  const grades: number[] = [];
  for (let i = 0; i < steps; i++) {
    const u = i / steps;
    grades.push(
      3.5 * Math.sin(u * Math.PI * 6) +
        2.2 * Math.sin(u * Math.PI * 17 + 0.7) +
        (u > 0.35 && u < 0.55 ? -6.5 : 0)
    );
  }
  return grades;
}

const BASE_OPTIONS = {
  gradeProfilePct: hillyGrades(80),
  distanceStepM: 45,
  energyLevels: 10,
  brakeTempLevels: 8,
  speedChoicesKmh: [42, 55, 68, 81, 92],
  maxBrakeTempC: 620,
  ambientTempC: 18,
  startEnergy: 0.84,
  startBrakeTempC: 24,
};

describe('HJB optimal control', () => {
  it('integrates one distance step with physical energy and thermal bookkeeping', () => {
    const tr = stepHjbTransition({ energyFraction: 0.8, brakeTempC: 40 }, 70, 4, 50);
    assert.ok(tr.dtS > 2 && tr.dtS < 4);
    assert.ok(tr.tractiveForceN > 0);
    assert.ok(tr.next.energyFraction < 0.8);
    assert.ok(tr.brakePowerW >= 0);
    // On a climb there is no friction-brake work, so convection cools the rotor.
    assert.ok(tr.next.brakeTempC < 40);
  });

  it('regenerates and heats the rotor on a sustained descent', () => {
    const start = { energyFraction: 0.5, brakeTempC: 80 };
    const tr = stepHjbTransition(start, 70, -7, 80, 18);
    assert.ok(tr.tractiveForceN < 0);
    assert.ok(tr.next.energyFraction > start.energyFraction);
    assert.ok(tr.next.brakeTempC > start.brakeTempC, 'brakes must absorb downhill excess power');
    // Repeated descent converges to a thermal equilibrium rather than diverging.
    let state = start;
    for (let i = 0; i < 400; i++) state = stepHjbTransition(state, 70, -7, 80, 18).next;
    assert.ok(state.brakeTempC < 800);
    assert.ok(Math.abs(state.brakeTempC - 260) < 40, `equilibrium ${state.brakeTempC}`);
  });

  it('solves a policy with one control per (step, energy, brake) cell', () => {
    const policy = solveHjbControl(BASE_OPTIONS);
    const cells =
      policy.grid.distanceSteps *
      policy.grid.energyLevels *
      policy.grid.brakeTempLevels;
    assert.equal(policy.controlTable.length, cells);
    assert.equal(policy.valueTable.length, cells + policy.grid.energyLevels * policy.grid.brakeTempLevels);
    assert.equal(policy.speedTraceKmh.length, BASE_OPTIONS.gradeProfilePct.length);
    assert.equal(policy.speedRibbonKmh.length, BASE_OPTIONS.gradeProfilePct.length);
    assert.equal(policy.brakeThermalEnvelopeC.length, BASE_OPTIONS.gradeProfilePct.length);
  });

  it('beats every fixed-speed cruise on the same corridor', () => {
    const policy = solveHjbControl(BASE_OPTIONS);
    const fixed = BASE_OPTIONS.speedChoicesKmh.map((v) => rolloutFixedSpeed(BASE_OPTIONS, v).cost);
    const bestFixed = Math.min(...fixed);
    assert.ok(
      policy.rolloutCost <= bestFixed * 1.02,
      `policy ${policy.rolloutCost} should not trail best fixed ${bestFixed}`
    );
  });

  it('keeps energy and brake temperature inside the physical box', () => {
    const policy = solveHjbControl(BASE_OPTIONS);
    for (const e of policy.energyTrace) assert.ok(e >= 0 && e <= 1);
    for (const t of policy.brakeTempTrace) {
      assert.ok(t >= BASE_OPTIONS.ambientTempC && t <= BASE_OPTIONS.maxBrakeTempC + 1);
    }
    assert.ok(policy.minEnergy >= 0);
    assert.ok(policy.maxBrakeTempC <= BASE_OPTIONS.maxBrakeTempC + 1);
    assert.ok(Number.isFinite(policy.valueAtStart));
    assert.ok(Number.isFinite(policy.rolloutCost));
  });

  it('subdivides the road step when the CFL monitor would jump a state cell', () => {
    const coarse = solveHjbControl({
      ...BASE_OPTIONS,
      distanceStepM: 420,
      speedChoicesKmh: [30, 120],
      cflMax: 0.35,
    });
    assert.ok(coarse.cfl.maxSubsteps > 1, `expected subdivision, got ${coarse.cfl.maxSubsteps}`);
    assert.ok(coarse.cfl.totalSubsteps > coarse.grid.distanceSteps);
    assert.equal(coarse.cfl.stable, true);
    assert.ok(Number.isFinite(coarse.rolloutCost));
  });

  it('is deterministic', () => {
    const a = solveHjbControl(BASE_OPTIONS);
    const b = solveHjbControl(BASE_OPTIONS);
    assert.deepEqual(a.speedTraceKmh, b.speedTraceKmh);
    assert.deepEqual(a.brakeThermalEnvelopeC, b.brakeThermalEnvelopeC);
    assert.equal(a.rolloutCost, b.rolloutCost);
  });

  it('evaluates the policy table at arbitrary state points', () => {
    const policy = solveHjbControl(BASE_OPTIONS);
    const evalPoint = evaluateHjbControl(policy, 12, 0.55, 240);
    assert.ok(BASE_OPTIONS.speedChoicesKmh.includes(evalPoint.speedKmh));
    assert.ok(Number.isFinite(evalPoint.value));
    const clamped = evaluateHjbControl(policy, 9999, 4, -50);
    assert.ok(BASE_OPTIONS.speedChoicesKmh.includes(clamped.speedKmh));
  });

  it('returns a well-formed empty policy for an empty corridor', () => {
    const policy = solveHjbControl({ gradeProfilePct: [] });
    assert.equal(policy.grid.distanceSteps, 0);
    assert.equal(policy.controlTable.length, 0);
    assert.equal(policy.cfl.stable, true);
  });

  it('reports brake fade risk between 0 and 1', () => {
    assert.equal(brakeFadeRisk(22), 0);
    assert.equal(brakeFadeRisk(700), 1);
    assert.ok(brakeFadeRisk(420) > 0.3 && brakeFadeRisk(420) < 0.8);
    assert.ok(DEFAULT_HJB_VEHICLE.batteryJoules > 0);
  });
});
