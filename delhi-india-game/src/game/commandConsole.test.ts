import test from 'node:test';
import assert from 'node:assert';
import { parseMinecraftCommand } from './commandConsole';

test('Minecraft command console parses /tp, /time, /weather, /speed, /spawn, and /clear correctly', () => {
  const tpRes = parseMinecraftCommand('/tp pinjore_nh5');
  assert.strictEqual(tpRes.success, true);
  assert.strictEqual(tpRes.action?.type, 'tp');
  assert.strictEqual(tpRes.action?.arg, 'pinjore_nh5');

  const timeRes = parseMinecraftCommand('/time set 1700');
  assert.strictEqual(timeRes.success, true);
  assert.strictEqual(timeRes.action?.type, 'time');
  assert.strictEqual(timeRes.action?.value, 1700);

  const weatherRes = parseMinecraftCommand('/weather monsoon');
  assert.strictEqual(weatherRes.success, true);
  assert.strictEqual(weatherRes.action?.type, 'weather');
  assert.strictEqual(weatherRes.action?.arg, 'monsoon');

  const speedRes = parseMinecraftCommand('/speed 140');
  assert.strictEqual(speedRes.success, true);
  assert.strictEqual(speedRes.action?.type, 'speed');
  assert.strictEqual(speedRes.action?.value, 140);

  const spawnRes = parseMinecraftCommand('/spawn suv');
  assert.strictEqual(spawnRes.success, true);
  assert.strictEqual(spawnRes.action?.type, 'spawn');

  const clearRes = parseMinecraftCommand('/clear');
  assert.strictEqual(clearRes.success, true);
  assert.strictEqual(clearRes.action?.type, 'clear');

  const invalidRes = parseMinecraftCommand('hello world');
  assert.strictEqual(invalidRes.success, false);

  const multiWordTp = parseMinecraftCommand('/tp sector 17');
  assert.strictEqual(multiWordTp.success, true);
  assert.strictEqual(multiWordTp.action?.type, 'tp');
  assert.strictEqual(multiWordTp.action?.arg, 'sector 17');

  const naturalTp = parseMinecraftCommand('/teleport tata myst');
  assert.strictEqual(naturalTp.success, true);
  assert.strictEqual(naturalTp.action?.arg, 'tata myst');
});
