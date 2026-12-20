import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashToPrimeChallenge,
  modPow,
  sha256Hex,
  telemetryChainCheckpoints,
  telemetryStateChain,
  vdfEval,
  vdfVerify,
  type TelemetryFrame,
} from './telemetryProof';

test('SHA-256 matches FIPS 180-4 known-answer vectors', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(
    sha256Hex('The quick brown fox jumps over the lazy dog'),
    'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592'
  );
});

test('modPow agrees with naive repeated multiplication and Fermat little theorem', () => {
  const p = 1000003n;
  assert.equal(modPow(2n, 10n, 1000n), 24n);
  let naive = 1n;
  for (let i = 0; i < 37; i++) naive = (naive * 5n) % p;
  assert.equal(modPow(5n, 37n, p), naive);
  assert.equal(modPow(7n, p - 1n, p), 1n);
});

test('Wesolowski VDF: honest proof verifies, tampered proof and output are rejected', () => {
  const n = 1000003n * 1000033n;
  const x = 7n;
  const t = 100;
  const proof = vdfEval(x, t, n);
  assert.equal(proof.y, modPow(x, 1n << BigInt(t), n));
  assert.ok(vdfVerify(x, proof));

  assert.ok(!vdfVerify(x, { ...proof, y: proof.y + 1n }));
  assert.ok(!vdfVerify(x, { ...proof, proof: proof.proof + 1n }));
  assert.ok(!vdfVerify(x + 1n, proof));
  assert.ok(!vdfVerify(x, { ...proof, t: t + 1 }));
});

test('challenge prime is deterministic, prime-sized and sensitive to every input', () => {
  const n = 1000003n * 1000033n;
  const l = hashToPrimeChallenge(n, 7n, 12345n, 100);
  assert.equal(l, hashToPrimeChallenge(n, 7n, 12345n, 100));
  assert.ok(l >= 1n << 63n && l < 1n << 64n);
  assert.notEqual(l, hashToPrimeChallenge(n, 7n, 12346n, 100));
  assert.notEqual(l, hashToPrimeChallenge(n, 8n, 12345n, 100));
  assert.notEqual(l, hashToPrimeChallenge(n, 7n, 12345n, 101));
});

const frame = (timeS: number, x: number): TelemetryFrame => ({
  timeS,
  position: [x, 0, -x],
  velocity: [12, 0, -12],
  slipAngleRad: 0.01,
  brakeTempC: 180,
});

test('telemetry state chain is deterministic, order-sensitive and tamper-evident', () => {
  const a = frame(0, 0);
  const b = frame(0.25, 3);
  const c = frame(0.5, 6);
  const chain = telemetryStateChain([a, b, c]);
  assert.equal(chain, telemetryStateChain([a, b, c]));
  assert.notEqual(chain, telemetryStateChain([b, a, c]));
  assert.notEqual(chain, telemetryStateChain([a, b]));
  assert.notEqual(chain, telemetryStateChain([a, { ...b, brakeTempC: 181 }, c]));
  assert.equal(chain.length, 64);
});

test('chain checkpoints commit to a prefix and match the final chain digest', () => {
  const frames = [frame(0, 0), frame(0.25, 3), frame(0.5, 6), frame(0.75, 9)];
  const checkpoints = telemetryChainCheckpoints(frames, 2);
  assert.deepEqual(checkpoints.map((c) => c.index), [0, 2, 4]);
  assert.equal(checkpoints[checkpoints.length - 1].digest, telemetryStateChain(frames));
  assert.notEqual(checkpoints[1].digest, checkpoints[2].digest);
});
