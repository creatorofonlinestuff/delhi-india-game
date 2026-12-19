import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanDriverMultiplier,
  computeCameraGovernor,
  createDriverScore,
  evaluateSpeedCameraPass,
  STARTING_WALLET_INR,
} from './driverScore';

test('overspeeding through a camera issues a graded e-challan and resets the streak', () => {
  let state = createDriverScore();
  const clean = evaluateSpeedCameraPass(state, 'cam_a', 55, 62);
  state = clean.state;
  assert.equal(clean.event, 'bonus');
  assert.equal(state.cleanStreak, 1);
  assert.equal(state.walletInr, STARTING_WALLET_INR);

  const fine = evaluateSpeedCameraPass(state, 'cam_b', 95, 62);
  assert.equal(fine.event, 'fine');
  assert.ok(fine.amount >= 200);
  assert.equal(fine.state.cleanStreak, 0);
  assert.equal(fine.state.walletInr, Math.max(0, STARTING_WALLET_INR - fine.amount));
  assert.equal(fine.state.totalFines, fine.amount);
});

test('the same camera never fines twice in one trip', () => {
  let state = createDriverScore();
  const first = evaluateSpeedCameraPass(state, 'cam_once', 120, 62);
  state = first.state;
  assert.equal(first.event, 'fine');
  const walletAfterFirst = state.walletInr;
  const second = evaluateSpeedCameraPass(state, 'cam_once', 130, 62);
  assert.equal(second.event, 'none');
  assert.equal(second.state.walletInr, walletAfterFirst);
});

test('clean passes compound the multiplier up to a cap', () => {
  let state = createDriverScore();
  const awarded: number[] = [];
  for (let i = 0; i < 10; i++) {
    const out = evaluateSpeedCameraPass(state, `cam_${i}`, 50, 62);
    state = out.state;
    awarded.push(out.amount);
  }
  assert.equal(state.cleanStreak, 10);
  assert.equal(cleanDriverMultiplier(10), 4);
  assert.equal(cleanDriverMultiplier(0), 1);
  assert.ok(awarded[0] < awarded[awarded.length - 1]);
  assert.equal(state.totalBonusXp, state.xp);
});

test('wallet never goes negative and passing just under the tolerance is a bonus', () => {
  let state = { ...createDriverScore(), walletInr: 150, lastCameraId: null as string | null };
  const atTolerance = evaluateSpeedCameraPass(state, 'cam_edge', 67, 62);
  assert.equal(atTolerance.event, 'bonus');
  state = atTolerance.state;
  const over = evaluateSpeedCameraPass(state, 'cam_big', 180, 62);
  assert.equal(over.event, 'fine');
  assert.equal(over.state.walletInr, 0);
});

test('camera governor auto-brakes and quantifies the fine only when over the limit', () => {
  const far = computeCameraGovernor({ distanceM: 300, speedKmh: 100, limitKmh: 62, enabled: true });
  assert.equal(far.active, false);
  assert.equal(far.brake, false);

  const under = computeCameraGovernor({ distanceM: 150, speedKmh: 55, limitKmh: 62, enabled: true });
  assert.equal(under.active, true);
  assert.equal(under.brake, false);
  assert.equal(under.projectedFineInr, 0);

  const over = computeCameraGovernor({ distanceM: 120, speedKmh: 92, limitKmh: 62, enabled: true });
  assert.equal(over.active, true);
  assert.equal(over.brake, true);
  assert.equal(over.projectedFineInr, 600);
  assert.match(over.warning, /e-challan/);
  assert.match(over.warning, /120 m/);

  const disabled = computeCameraGovernor({ distanceM: 60, speedKmh: 120, limitKmh: 62, enabled: false });
  assert.equal(disabled.active, false);
  assert.equal(disabled.brake, false);
});

test('camera governor brakes earlier for a bigger overspeed at the same distance', () => {
  const mild = computeCameraGovernor({ distanceM: 205, speedKmh: 70, limitKmh: 62, enabled: true });
  const severe = computeCameraGovernor({ distanceM: 205, speedKmh: 110, limitKmh: 62, enabled: true });
  assert.equal(mild.brake, false);
  assert.equal(severe.brake, true);
  assert.ok(severe.projectedFineInr > 0);
});
