import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoadsideSession, stepNearMiss, stepPitService } from './roadsideGameplay';

test('pit service requires a stop and completes only once per visit', () => {
  const session = createRoadsideSession();
  assert.equal(stepPitService(session, true, 30, 0.05), false);
  let serviced = 0;
  for (let i = 0; i < 100; i++) if (stepPitService(session, true, 0, 0.05)) serviced++;
  assert.equal(serviced, 1);
  stepPitService(session, false, 0, 0.05);
  assert.equal(session.pitComplete, false);
});

test('close passes score once and collisions cancel the reward', () => {
  const session = createRoadsideSession();
  stepNearMiss(session, [{ id: 1, longitudinalM: 2, lateralM: 3 }], 50, false, 1000);
  assert.equal(stepNearMiss(session, [], 50, false, 1100), 50);
  assert.equal(stepNearMiss(session, [], 50, false, 1200), 0);
  stepNearMiss(session, [{ id: 2, longitudinalM: 2, lateralM: 3 }], 50, false, 3000);
  assert.equal(stepNearMiss(session, [], 50, true, 3100), 0);
});
