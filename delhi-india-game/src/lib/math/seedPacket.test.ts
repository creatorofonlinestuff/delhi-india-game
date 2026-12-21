import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  hash64,
  packRouteSeedPacket,
  ROUTE_PACKET_LIMIT_BYTES,
  seedFromHex,
  seedToHex,
  splitmix64,
  unpackRouteSeedPacket,
  type RouteSeedPoint,
} from './seedPacket';

describe('64-bit seed packet', () => {
  it('produces deterministic SplitMix64 streams', () => {
    const a = splitmix64(0x1234_5678_9abc_def0n);
    const b = splitmix64(0x1234_5678_9abc_def0n);
    assert.equal(a.next(), b.next());
    assert.equal(a.next(), b.next());
    const c = splitmix64(0x1234_5678_9abc_def1n);
    assert.notEqual(c.next(), splitmix64(0x1234_5678_9abc_def0n).next());
    const stream = splitmix64(42n);
    for (let i = 0; i < 200; i++) {
      const value = stream.next();
      assert.ok(value >= 0n && value <= 0xffffffffffffffffn);
      const f = stream.nextFloat();
      assert.ok(f >= 0 && f < 1);
      const n = stream.nextInt(7);
      assert.ok(Number.isInteger(n) && n >= 0 && n < 7);
    }
    const forked = splitmix64(7n).fork();
    assert.ok(forked.next() >= 0n);
  });

  it('hashes names to stable 64-bit values', () => {
    assert.equal(hash64('kasauli'), hash64('kasauli'));
    assert.notEqual(hash64('kasauli'), hash64('narkanda'));
    assert.ok(hash64('x') >= 0n && hash64('x') <= 0xffffffffffffffffn);
    assert.equal(seedFromHex(seedToHex(0xdead_beef_1234_5678n)), 0xdead_beef_1234_5678n);
    assert.equal(seedToHex(1n), '0000000000000001');
  });

  it('packs a 200-point route into less than 2 KB and round-trips it', () => {
    const points: RouteSeedPoint[] = [];
    for (let i = 0; i < 200; i++) {
      points.push({
        x: Math.sin(i * 0.13) * 340,
        y: 225 + i * 6.25,
        z: -i * 180,
      });
    }
    const packet = packRouteSeedPacket({ seed: 0x5eed_2026_cafe_baben, biome: 3, weather: 7, points });
    assert.ok(packet.length < ROUTE_PACKET_LIMIT_BYTES, `${packet.length} bytes`);
    const unpacked = unpackRouteSeedPacket(packet);
    assert.equal(unpacked.seed, 0x5eed_2026_cafe_baben);
    assert.equal(unpacked.biome, 3);
    assert.equal(unpacked.weather, 7);
    assert.equal(unpacked.points.length, points.length);
    for (let i = 0; i < points.length; i++) {
      assert.ok(Math.abs(unpacked.points[i].x - points[i].x) <= 0.125);
      assert.ok(Math.abs(unpacked.points[i].y - points[i].y) <= 0.125);
      assert.ok(Math.abs(unpacked.points[i].z - points[i].z) <= 0.125);
    }
  });

  it('handles an empty route', () => {
    const packet = packRouteSeedPacket({ seed: 1n, biome: 0, weather: 0, points: [] });
    const unpacked = unpackRouteSeedPacket(packet);
    assert.equal(unpacked.points.length, 0);
    assert.equal(unpacked.seed, 1n);
  });

  it('rejects corrupt, truncated or foreign packets', () => {
    const packet = packRouteSeedPacket({
      seed: 9n,
      biome: 1,
      weather: 2,
      points: [{ x: 1, y: 2, z: 3 }],
    });
    const corrupted = packet.slice();
    corrupted[corrupted.length - 6] ^= 0xff;
    assert.throws(() => unpackRouteSeedPacket(corrupted), /checksum|magic|version/);
    assert.throws(() => unpackRouteSeedPacket(packet.subarray(0, 5)), /short/);
    const badMagic = packet.slice();
    badMagic[0] ^= 0xff;
    assert.throws(() => unpackRouteSeedPacket(badMagic), /magic/);
  });
});
