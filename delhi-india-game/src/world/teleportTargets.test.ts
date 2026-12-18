import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTeleportPlaceQuery,
  hasExplicitTeleportIntent,
  resolveTeleportTarget,
} from './teleportTargets';

test('resolveTeleportTarget accurately distinguishes Sector 17, Tata Myst, Kasauli Ridge, Gurugram, and checkpoints', () => {
  const sec17 = resolveTeleportTarget('sector 17');
  assert.equal(sec17?.kind, 'destination');
  if (sec17?.kind === 'destination') {
    assert.equal(sec17.destination.id, 'chandigarh_s17');
  }

  const chd = resolveTeleportTarget('Take me to Chandigarh');
  assert.equal(chd?.kind, 'destination');
  if (chd?.kind === 'destination') {
    assert.equal(chd.destination.id, 'chandigarh_s17');
  }

  const tataMyst = resolveTeleportTarget('Teleport to Tata Myst');
  assert.equal(tataMyst?.kind, 'destination');
  if (tataMyst?.kind === 'destination') {
    assert.equal(tataMyst.destination.id, 'tata_myst_gate');
  }

  const kasauli = resolveTeleportTarget('kasauli');
  assert.equal(kasauli?.kind, 'destination');
  if (kasauli?.kind === 'destination') {
    assert.equal(kasauli.destination.id, 'tata_myst_gate');
  }

  const ridge = resolveTeleportTarget('kasauli ridge');
  assert.equal(ridge?.kind, 'destination');
  if (ridge?.kind === 'destination') {
    assert.equal(ridge.destination.id, 'kasauli_ridge');
  }

  const gurugram = resolveTeleportTarget('gurugram');
  assert.equal(gurugram?.kind, 'destination');
  if (gurugram?.kind === 'destination') {
    assert.equal(gurugram.destination.id, 'white_building');
  }

  const parwanoo = resolveTeleportTarget('parwanoo');
  assert.equal(parwanoo?.kind, 'destination');
  if (parwanoo?.kind === 'destination') {
    assert.equal(parwanoo.destination.id, 'pinjore_nh5');
  }

  const cp = resolveTeleportTarget('go to last checkpoint');
  assert.equal(cp?.kind, 'checkpoint');
});

test('hasExplicitTeleportIntent & extractTeleportPlaceQuery detect natural teleport prompts', () => {
  assert.equal(hasExplicitTeleportIntent('Take me to Dharampur'), true);
  assert.equal(hasExplicitTeleportIntent('What dhabas are ahead?'), false);
  assert.equal(extractTeleportPlaceQuery('Please teleport me to Kumarhatti now'), 'kumarhatti');
});
