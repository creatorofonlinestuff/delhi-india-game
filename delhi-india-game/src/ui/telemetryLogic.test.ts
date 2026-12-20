import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateFourWheelSlip,
  pushHistory,
  stepCoolantTempC,
  WHEEL_CORNERS,
} from './telemetryLogic';

const base = { massKg: 1680, mu: 0.92 };

test('four-wheel slip: straight cruise is near-zero and symmetric', () => {
  const wheels = estimateFourWheelSlip({ ...base, lateralG: 0, longitudinalG: 0 });
  assert.deepEqual(wheels.map((w) => w.corner), [...WHEEL_CORNERS]);
  for (const wheel of wheels) {
    assert.ok(Number.isFinite(wheel.loadN) && wheel.loadN > 0);
    assert.ok(wheel.utilization < 0.02, `${wheel.corner} util ${wheel.utilization}`);
    assert.equal(wheel.saturated, false);
  }
  const [fl, fr, rl, rr] = wheels;
  assert.ok(Math.abs(fl.loadN - fr.loadN) < 1e-6);
  assert.ok(Math.abs(rl.loadN - rr.loadN) < 1e-6);
});

test('four-wheel slip: hard braking loads and saturates the front axle first', () => {
  const wheels = estimateFourWheelSlip({ ...base, lateralG: 0, longitudinalG: -1.1 });
  const byCorner = Object.fromEntries(wheels.map((w) => [w.corner, w]));
  assert.ok(byCorner.FL.loadN > byCorner.RL.loadN, 'braking should transfer load forward');
  assert.ok(byCorner.FL.utilization > byCorner.RL.utilization);
  assert.ok(byCorner.FL.slipDeg >= byCorner.RL.slipDeg);
  assert.ok(byCorner.FL.saturated, 'emergency braking should saturate the front tyres');
});

test('four-wheel slip: a right-hand corner loads the left outer wheels', () => {
  const wheels = estimateFourWheelSlip({ ...base, lateralG: 0.62, longitudinalG: 0 });
  const byCorner = Object.fromEntries(wheels.map((w) => [w.corner, w]));
  assert.ok(byCorner.FL.loadN > byCorner.FR.loadN);
  assert.ok(byCorner.RL.loadN > byCorner.RR.loadN);
  assert.ok(byCorner.FR.utilization >= byCorner.FL.utilization, 'unloaded inner tyre should sit closer to its limit');
});

test('four-wheel slip: monsoon mu raises utilisation and slip angle', () => {
  const dry = estimateFourWheelSlip({ ...base, mu: 0.95, lateralG: 0.5, longitudinalG: -0.3 });
  const wet = estimateFourWheelSlip({ ...base, mu: 0.45, lateralG: 0.5, longitudinalG: -0.3 });
  for (let i = 0; i < dry.length; i++) {
    assert.ok(wet[i].utilization > dry[i].utilization, `${dry[i].corner} wet > dry`);
    assert.ok(wet[i].slipDeg >= dry[i].slipDeg);
  }
});

test('coolant: warms from ambient toward the thermostat band and stays bounded', () => {
  let temp = 32;
  for (let i = 0; i < 2400; i++) {
    temp = stepCoolantTempC({ prevC: temp, ambientC: 30, engineLoad01: 0.2, speedKmh: 40, dtS: 0.5 });
  }
  assert.ok(temp > 70 && temp < 128, `idle coolant ${temp}`);
  assert.ok(Number.isFinite(temp));
});

test('coolant: more load runs hotter, more speed cools, and it never exceeds the cap', () => {
  const warm = (load: number, speed: number) => {
    let temp = 85;
    for (let i = 0; i < 900; i++) {
      temp = stepCoolantTempC({ prevC: temp, ambientC: 28, engineLoad01: load, speedKmh: speed, dtS: 0.5 });
    }
    return temp;
  };
  assert.ok(warm(1, 25) > warm(0.1, 25));
  assert.ok(warm(0.8, 120) < warm(0.8, 10));
  const redline = stepCoolantTempC({ prevC: 300, ambientC: 40, engineLoad01: 1, speedKmh: 0, dtS: 0.5 });
  assert.ok(redline <= 128);
});

test('history ring keeps the newest samples in order and bounded', () => {
  let ring: number[] = [];
  for (let i = 0; i < 10; i++) ring = pushHistory(ring, i, 4);
  assert.deepEqual(ring, [6, 7, 8, 9]);
});
