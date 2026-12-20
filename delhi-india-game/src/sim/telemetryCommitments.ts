/**
 * Cryptographic commitments for the verifiable telemetry chain.
 *
 * - Pedersen replay commitments over the prime-order Ristretto255 group:
 *   C = v·G + r·H. The value is the sequential telemetry chain digest reduced
 *   into the scalar field, so a commitment binds one complete replay.
 * - X448 (Curve448) key agreement with HKDF-SHA256 to derive an envelope key,
 *   sealed with ChaCha20-Poly1305 authenticated encryption.
 *
 * AEGIS-128L and FrodoKEM-976 are intentionally NOT hand-rolled here: there is
 * no audited JavaScript implementation of either in this dependency set, and a
 * bespoke post-quantum KEM would be security theatre. See AGENTS notes.
 */
import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';
import { x448 } from '@noble/curves/ed448.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

const ORDER = ristretto255.Point.Fn.ORDER;
const G = ristretto255.Point.BASE;
const H = ristretto255_hasher.hashToCurve(
  new TextEncoder().encode('indian-road-trip:telemetry:pedersen:H:v1')
);

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, '');
  if (clean.length % 2 !== 0) throw new Error('hex string must have an even length');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

/** Reduce a digest hex string into the Ristretto255 scalar field. */
export function scalarFromDigest(hex: string): bigint {
  const clean = hex.replace(/^0x/, '');
  return BigInt(`0x${clean || '0'}`) % ORDER;
}

export interface ReplayCommitment {
  valueHex: string;
  blindingHex: string;
  commitmentHex: string;
}

/** Commit to a telemetry chain digest with a random (or supplied) blinding. */
export function commitReplayDigest(chainDigestHex: string, blindingHex?: string): ReplayCommitment {
  const value = scalarFromDigest(chainDigestHex);
  let blinding = blindingHex ? scalarFromDigest(blindingHex) : scalarFromDigest(bytesToHex(randomBytes(32)));
  if (blinding === 0n) blinding = 1n;
  const commitment = G.multiply(value).add(H.multiply(blinding));
  return {
    valueHex: value.toString(16),
    blindingHex: blinding.toString(16),
    commitmentHex: bytesToHex(commitment.toBytes()),
  };
}

/** Recompute C = v·G + r·H from the opening and compare it to the commitment. */
export function verifyReplayCommitment(commitment: ReplayCommitment): boolean {
  try {
    const value = BigInt(`0x${commitment.valueHex}`) % ORDER;
    const blinding = BigInt(`0x${commitment.blindingHex}`) % ORDER;
    const expected = G.multiply(value).add(H.multiply(blinding));
    return expected.equals(ristretto255.Point.fromHex(commitment.commitmentHex));
  } catch {
    return false;
  }
}

export interface SealedTelemetryEnvelope {
  nonceHex: string;
  ciphertextHex: string;
}

/** X448 shared secret stretched with HKDF-SHA256 into a 32-byte envelope key. */
export function deriveX448EnvelopeKey(
  secretKey: Uint8Array,
  peerPublicKey: Uint8Array,
  context = 'indian-road-trip:telemetry:v1'
): Uint8Array {
  const shared = x448.getSharedSecret(secretKey, peerPublicKey);
  return hkdf(sha256, shared, undefined, new TextEncoder().encode(context), 32);
}

export function sealTelemetryEnvelope(
  key: Uint8Array,
  plaintext: Uint8Array,
  nonce?: Uint8Array,
  aad?: Uint8Array
): SealedTelemetryEnvelope {
  const useNonce = nonce ?? randomBytes(12);
  if (useNonce.length !== 12) throw new Error('nonce must be 12 bytes');
  const ciphertext = chacha20poly1305(key, useNonce, aad).encrypt(plaintext);
  return { nonceHex: bytesToHex(useNonce), ciphertextHex: bytesToHex(ciphertext) };
}

export function openTelemetryEnvelope(
  key: Uint8Array,
  envelope: SealedTelemetryEnvelope,
  aad?: Uint8Array
): Uint8Array {
  return chacha20poly1305(key, hexToBytes(envelope.nonceHex), aad).decrypt(
    hexToBytes(envelope.ciphertextHex)
  );
}
