import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ridgedMultifractal1D,
  ridgedMultifractal2D,
  valueNoise1D,
  valueNoise2D,
} from './ridgeNoise';

test('value noise is deterministic and bounded in [0, 1]', () => {
  for (let i = 0; i < 200; i++) {
    const t = i * 0.37;
    const n = valueNoise1D(t, 7);
    assert.equal(n, valueNoise1D(t, 7));
    assert.ok(n >= 0 && n <= 1);
    const n2 = valueNoise2D(t, -t * 0.61, 11);
    assert.equal(n2, valueNoise2D(t, -t * 0.61, 11));
    assert.ok(n2 >= 0 && n2 <= 1);
  }
});

test('ridged multifractal is bounded, continuous, and has sharp crests', () => {
  let prev = ridgedMultifractal1D(0, 5, 3);
  let maxJump = 0;
  let max = 0;
  let min = 1;
  for (let i = 1; i <= 2000; i++) {
    const v = ridgedMultifractal1D(i * 0.01, 5, 3);
    maxJump = Math.max(maxJump, Math.abs(v - prev));
    prev = v;
    max = Math.max(max, v);
    min = Math.min(min, v);
  }
  assert.ok(maxJump < 0.2, `1D ridge must be continuous (max step ${maxJump})`);
  assert.ok(max > 0.4, `Expected sharp crests (max ${max})`);
  assert.ok(min < 0.35, `Expected eroded valleys (min ${min})`);
  assert.ok(ridgedMultifractal1D(3.21, 5, 3) === ridgedMultifractal1D(3.21, 5, 3));

  let prev2 = ridgedMultifractal2D(0, 0, 4, 9);
  let maxJump2 = 0;
  for (let i = 1; i <= 1200; i++) {
    const v = ridgedMultifractal2D(i * 0.01, i * 0.013, 4, 9);
    maxJump2 = Math.max(maxJump2, Math.abs(v - prev2));
    prev2 = v;
    assert.ok(v >= 0 && v <= 1);
  }
  assert.ok(maxJump2 < 0.25, `2D ridge must be continuous (max step ${maxJump2})`);
});

test('more ridge octaves add high-frequency detail without leaving [0, 1]', () => {
  const extrema = (octaves: number) => {
    let count = 0;
    let prev = ridgedMultifractal1D(0, octaves, 5);
    let prevDelta = 0;
    for (let i = 1; i <= 1200; i++) {
      const v = ridgedMultifractal1D(i * 0.01, octaves, 5);
      const delta = v - prev;
      if (delta !== 0 && prevDelta !== 0 && Math.sign(delta) !== Math.sign(prevDelta)) count++;
      if (delta !== 0) prevDelta = delta;
      prev = v;
      assert.ok(v >= 0 && v <= 1);
    }
    return count;
  };
  assert.ok(extrema(6) > extrema(2), `Expected more crests with more octaves (${extrema(6)} vs ${extrema(2)})`);
});
