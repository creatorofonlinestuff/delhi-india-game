import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendGhostFrame,
  buildReferenceGhostTrace,
  compareGhostTelemetry,
  createEmptyGhostTrace,
  createGhostCommitment,
  digestGhostTrace,
  getGhostSector,
  GHOST_SECTORS,
  resolveGhostSectorForSegment,
  sampleGhostTrace,
  serializeGhostTrace,
  verifyGhostTrace,
  type GhostFrame,
  type GhostTrace,
} from './ghostTrial';

const BLINDING = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function frame(overrides: Partial<GhostFrame> = {}): GhostFrame {
  return {
    tS: 1,
    distanceM: 10,
    speedKmh: 50,
    brake: 0,
    lateralG: 0.1,
    tireSlip: 0.05,
    ...overrides,
  };
}

function syntheticTrace(scale = 1): GhostTrace {
  let trace = createEmptyGhostTrace('parwanoo_dharampur_climb');
  for (let i = 0; i < 40; i++) {
    trace = appendGhostFrame(
      trace,
      frame({
        tS: i,
        distanceM: i * 25,
        speedKmh: (45 + Math.sin(i / 4) * 12) * scale,
        brake: i > 20 && i < 26 ? 0.6 : 0.05,
        lateralG: Math.sin(i / 3) * 0.35,
        tireSlip: 0.1 + Math.abs(Math.sin(i / 5)) * 0.2,
      })
    );
  }
  return trace;
}

test('ghost sector catalog exposes the Parwanoo climb, Shimla summit and Solan descent', () => {
  assert.equal(GHOST_SECTORS.length, 3);
  const ids = GHOST_SECTORS.map((s) => s.id);
  assert.ok(ids.includes('parwanoo_dharampur_climb'));
  assert.ok(ids.includes('shimla_narkanda_summit'));
  assert.ok(ids.includes('solan_barog_descent'));
  for (const s of GHOST_SECTORS) assert.ok(s.lengthM > 1000);
  assert.equal(getGhostSector('shimla_narkanda_summit').lengthM, 5200);
});

test('active segment resolves to the matching benchmark sector', () => {
  assert.equal(resolveGhostSectorForSegment('nh5_narkanda'), 'shimla_narkanda_summit');
  assert.equal(resolveGhostSectorForSegment('nh5_rampur_bushahr'), 'solan_barog_descent');
  assert.equal(resolveGhostSectorForSegment('himalayan_expy_dharampur'), 'parwanoo_dharampur_climb');
  assert.equal(resolveGhostSectorForSegment('kasauli_old_mall'), 'parwanoo_dharampur_climb');
});

test('appendGhostFrame rejects non-monotonic samples and caps the trace', () => {
  let trace = createEmptyGhostTrace('solan_barog_descent');
  trace = appendGhostFrame(trace, frame({ distanceM: 20, tS: 2 }));
  trace = appendGhostFrame(trace, frame({ distanceM: 10, tS: 3 }));
  trace = appendGhostFrame(trace, frame({ distanceM: 30, tS: 1 }));
  assert.equal(trace.frames.length, 1);

  let capped = createEmptyGhostTrace('solan_barog_descent');
  for (let i = 0; i < 12; i++) {
    capped = appendGhostFrame(capped, frame({ distanceM: i * 10, tS: i }), 5);
  }
  assert.equal(capped.frames.length, 5);
  assert.equal(capped.frames[4].distanceM, 110);
});

test('canonical serialization and SHA-256 digest are stable and tamper-evident', () => {
  const trace = syntheticTrace();
  const same = syntheticTrace();
  assert.equal(serializeGhostTrace(trace), serializeGhostTrace(same));
  assert.equal(digestGhostTrace(trace), digestGhostTrace(same));

  const tampered = appendGhostFrame(trace, frame({ distanceM: 5000, tS: 99, speedKmh: 99 }));
  assert.notEqual(digestGhostTrace(tampered), digestGhostTrace(trace));
  assert.match(digestGhostTrace(trace), /^[0-9a-f]{64}$/);
});

test('Ristretto255 ghost commitment verifies the untampered trace and rejects replay edits', () => {
  const trace = syntheticTrace();
  const record = createGhostCommitment(trace, BLINDING);
  assert.equal(record.sectorId, trace.sectorId);
  assert.equal(record.frameCount, trace.frames.length);
  assert.ok(verifyGhostTrace(trace, record), 'honest trace must verify');

  const tampered = appendGhostFrame(trace, frame({ distanceM: 5000, tS: 99 }));
  assert.equal(verifyGhostTrace(tampered, record), false);

  const wrongSector = { ...record, sectorId: 'shimla_narkanda_summit' as const };
  assert.equal(verifyGhostTrace(trace, wrongSector), false);

  const badOpening = { ...record, blindingHex: 'deadbeef' };
  assert.equal(verifyGhostTrace(trace, badOpening), false);
});

test('sampleGhostTrace interpolates between frames and clamps at the ends', () => {
  let trace = createEmptyGhostTrace('solan_barog_descent');
  trace = appendGhostFrame(trace, frame({ distanceM: 0, speedKmh: 40 }));
  trace = appendGhostFrame(trace, frame({ distanceM: 100, speedKmh: 60 }));
  const mid = sampleGhostTrace(trace, 50);
  assert.ok(mid);
  assert.ok(Math.abs(mid.speedKmh - 50) < 0.01);
  assert.equal(sampleGhostTrace(trace, -10)?.speedKmh, 40);
  assert.equal(sampleGhostTrace(trace, 900)?.speedKmh, 60);
  assert.equal(sampleGhostTrace(createEmptyGhostTrace('solan_barog_descent'), 10), null);
});

test('reference ghost lap is deterministic, monotonic and commitment-verifiable', () => {
  const sector = getGhostSector('parwanoo_dharampur_climb');
  const a = buildReferenceGhostTrace(sector);
  const b = buildReferenceGhostTrace(sector);
  assert.equal(digestGhostTrace(a), digestGhostTrace(b));
  assert.ok(a.frames.length > 100);
  for (let i = 1; i < a.frames.length; i++) {
    assert.ok(a.frames[i].distanceM > a.frames[i - 1].distanceM);
    assert.ok(a.frames[i].tS >= a.frames[i - 1].tS);
    assert.ok(a.frames[i].speedKmh >= 26 && a.frames[i].speedKmh <= 92);
  }
  assert.ok(verifyGhostTrace(a, createGhostCommitment(a, BLINDING)));
});

test('identical player and ghost traces compare even with zero deltas', () => {
  const ghost = syntheticTrace();
  const cmp = compareGhostTelemetry(ghost.frames, ghost);
  assert.equal(cmp.verdict, 'even');
  assert.equal(cmp.averageSpeedDeltaKmh, 0);
  assert.equal(cmp.brakingPointDeltaM, 0);
  assert.equal(cmp.tireSlipDelta, 0);
  assert.ok(cmp.samples.length > 10);
});

test('a faster player is ahead and a slower player is behind', () => {
  const ghost = syntheticTrace(1);
  const faster = compareGhostTelemetry(syntheticTrace(1.12).frames, ghost);
  const slower = compareGhostTelemetry(syntheticTrace(0.9).frames, ghost);
  assert.equal(faster.verdict, 'ahead');
  assert.equal(slower.verdict, 'behind');
  assert.ok(faster.averageSpeedDeltaKmh > 0);
  assert.ok(slower.averageSpeedDeltaKmh < 0);
});

test('braking point delta is positive when the player brakes later than the ghost', () => {
  let late = createEmptyGhostTrace('shimla_narkanda_summit');
  let early = createEmptyGhostTrace('shimla_narkanda_summit');
  for (let i = 0; i < 30; i++) {
    early = appendGhostFrame(early, frame({ distanceM: i * 20, tS: i, brake: i >= 7 ? 0.7 : 0 }));
    late = appendGhostFrame(late, frame({ distanceM: i * 20, tS: i, brake: i >= 15 ? 0.7 : 0 }));
  }
  const ghost = early;
  const cmp = compareGhostTelemetry(late.frames, ghost);
  assert.ok(cmp.brakingPointDeltaM !== null);
  assert.ok((cmp.brakingPointDeltaM ?? 0) > 0);
});

test('comparator reports tire-slip delta from the aligned samples', () => {
  const ghost = syntheticTrace();
  const slippery = {
    ...ghost,
    frames: ghost.frames.map((f) => ({ ...f, tireSlip: Math.min(1, f.tireSlip + 0.2) })),
  };
  const cmp = compareGhostTelemetry(slippery.frames, ghost);
  assert.ok(cmp.tireSlipDelta > 0.1);
  assert.ok(cmp.samples.every((s) => s.tireSlipDelta > 0.1));
});
