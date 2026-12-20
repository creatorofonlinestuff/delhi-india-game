import test from 'node:test';
import assert from 'node:assert/strict';
import { x448 } from '@noble/curves/ed448.js';
import {
  bytesToHex,
  commitReplayDigest,
  deriveX448EnvelopeKey,
  hexToBytes,
  openTelemetryEnvelope,
  scalarFromDigest,
  sealTelemetryEnvelope,
  verifyReplayCommitment,
} from './telemetryCommitments';
import { telemetryStateChain, type TelemetryFrame } from './telemetryProof';

const frames: TelemetryFrame[] = [
  {
    timeS: 0,
    position: [0, 225, 0],
    velocity: [0, 0, -22],
    slipAngleRad: 0.01,
    brakeTempC: 40,
  },
  {
    timeS: 1,
    position: [1.2, 225.4, -22],
    velocity: [0.4, 0.1, -22.6],
    slipAngleRad: 0.03,
    brakeTempC: 88,
  },
];

test('Pedersen replay commitment binds the full telemetry chain and verifies', () => {
  const chain = telemetryStateChain(frames);
  const commitment = commitReplayDigest(chain, 'a1b2c3d4');
  assert.equal(commitment.commitmentHex.length, 64);
  assert.equal(verifyReplayCommitment(commitment), true);
  assert.equal(scalarFromDigest(chain), BigInt(`0x${commitment.valueHex}`));
});

test('Pedersen commitment rejects a tampered digest, blinding or encoding', () => {
  const chain = telemetryStateChain(frames);
  const commitment = commitReplayDigest(chain, '00ff00ff');
  assert.equal(verifyReplayCommitment({ ...commitment, valueHex: 'deadbeef' }), false);
  assert.equal(verifyReplayCommitment({ ...commitment, blindingHex: '1234' }), false);
  assert.equal(verifyReplayCommitment({ ...commitment, commitmentHex: 'zz' }), false);
});

test('Pedersen commitment is hiding: same replay, different blinding, different commitment', () => {
  const chain = telemetryStateChain(frames);
  const a = commitReplayDigest(chain, '01');
  const b = commitReplayDigest(chain, '02');
  assert.notEqual(a.commitmentHex, b.commitmentHex);
  assert.equal(a.valueHex, b.valueHex);
  assert.equal(verifyReplayCommitment(a) && verifyReplayCommitment(b), true);
});

test('X448 peers derive the same envelope key and round-trip a sealed payload', () => {
  const alice = x448.keygen();
  const bob = x448.keygen();
  const aliceKey = deriveX448EnvelopeKey(alice.secretKey, bob.publicKey);
  const bobKey = deriveX448EnvelopeKey(bob.secretKey, alice.publicKey);
  assert.equal(bytesToHex(aliceKey), bytesToHex(bobKey));

  const payload = new TextEncoder().encode('telemetry replay: ' + telemetryStateChain(frames));
  const nonce = hexToBytes('000102030405060708090a0b');
  const sealed = sealTelemetryEnvelope(aliceKey, payload, nonce, new TextEncoder().encode('nh5'));
  const opened = openTelemetryEnvelope(bobKey, sealed, new TextEncoder().encode('nh5'));
  assert.equal(new TextDecoder().decode(opened), new TextDecoder().decode(payload));
});

test('X448 envelope rejects the wrong key, tampered ciphertext and mismatched AAD', () => {
  const alice = x448.keygen();
  const bob = x448.keygen();
  const mallory = x448.keygen();
  const key = deriveX448EnvelopeKey(alice.secretKey, bob.publicKey);
  const wrongKey = deriveX448EnvelopeKey(mallory.secretKey, bob.publicKey);
  const aad = new TextEncoder().encode('nh5');
  const sealed = sealTelemetryEnvelope(key, new TextEncoder().encode('brake temp 412C'), undefined, aad);

  assert.throws(() => openTelemetryEnvelope(wrongKey, sealed, aad));
  assert.throws(() =>
    openTelemetryEnvelope(
      key,
      { ...sealed, ciphertextHex: sealed.ciphertextHex.slice(0, -2) + 'ff' },
      aad
    )
  );
  assert.throws(() => openTelemetryEnvelope(key, sealed, new TextEncoder().encode('nh44')));
});
