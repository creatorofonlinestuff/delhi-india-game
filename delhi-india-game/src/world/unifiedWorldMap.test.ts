import assert from 'node:assert/strict';
import test from 'node:test';
import { CANONICAL_PATH_IDS, RouteNetwork } from './routeGraph';

test('Gurugram and Delhi are first-class connected nodes in one Pan-North world graph', () => {
  const net = new RouteNetwork();
  const ids = new Set(net.segmentList.map((s) => s.id));
  for (const id of [
    'spr_gurugram',
    'dwarka_expy',
    'uer_ii',
    'uer_nh9_connector',
    'nh9_to_kmp',
    'delhi_katra_trans_haryana',
  ]) {
    assert.ok(ids.has(id), `missing unified segment ${id}`);
  }
  const canonical = new Set(CANONICAL_PATH_IDS);
  assert.ok(canonical.has('spr_gurugram'), 'Gurugram SPR is on the canonical world path');
  assert.ok(canonical.has('uer_ii'), 'Delhi UER-II is on the canonical world path');
  assert.ok(canonical.has('delhi_katra_trans_haryana'), 'Delhi NH-44/NE-5 corridor included');
  assert.ok(canonical.has('nh5_narkanda'));
  assert.ok(canonical.has('nh5_rampur_bushahr'));
});

test('driving from Gurugram reaches Chandigarh, NH-5, Shimla/Narkanda and Rampur without a map swap', () => {
  const net = new RouteNetwork();
  const path: string[] = [];
  let current: string | null = 'spr_gurugram';
  for (let i = 0; i < 40 && current; i++) {
    path.push(current);
    const seg = net.getSegment(current);
    const next = seg.nextOptions.find((o) => o.recommended) ?? seg.nextOptions[0];
    current = next?.targetSegmentId ?? null;
  }
  for (const id of [
    'zirakpur_chd_border',
    'pinjore_nh5',
    'himalayan_expy_dharampur',
    'nh5_dharampur_kumarhatti',
    'nh5_narkanda',
    'nh5_rampur_bushahr',
  ]) {
    assert.ok(path.includes(id), `Gurugram drive should reach ${id} · path ${path.join(' > ')}`);
  }
  assert.ok(!path.includes('kasauli_old_mall'), 'NH-5 trunk must bypass the Kasauli ridge spur');
});

test('the Kasauli ridge spur forks at Dharampur as the scenic left turnoff', () => {
  const net = new RouteNetwork();
  assert.equal(
    net.chooseNextSegment('himalayan_expy_dharampur', -1, 0)?.targetSegmentId,
    'kasauli_old_mall'
  );
  assert.equal(
    net.chooseNextSegment('himalayan_expy_dharampur', 0, 0)?.targetSegmentId,
    'nh5_dharampur_kumarhatti',
    'straight stays on the NH-5 Dharampur-Solan-Shimla trunk'
  );
});
