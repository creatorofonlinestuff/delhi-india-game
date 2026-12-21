import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computePanRouteSummary } from './panNorthIndiaRoute';
import { RouteNetwork, type RoadSegmentDef } from './routeGraph';
import { CANONICAL_CITY_ANCHORS, canonicalCityIds, resolveUnifiedPanRoute } from './unifiedRouteMap';

const network = new RouteNetwork();

function resolve(start: string, end: string) {
  return resolveUnifiedPanRoute(computePanRouteSummary(start, end), network);
}

describe('unified Pan route resolution onto the detailed world', () => {
  it('maps Gurugram → Shimla onto the existing NH-5 corridor', () => {
    const route = resolve('gurugram', 'shimla');
    assert.ok(route);
    assert.equal(route.startSegmentId, 'spr_gurugram');
    assert.equal(route.endSegmentId, 'nh5_narkanda');
    assert.equal(route.destinationId, 'shimla_ridge');
    assert.ok(route.path.includes('nh5_narkanda'));
    assert.ok(route.path.includes('pinjore_nh5'));
    assert.ok(route.corridorKm > 400, `${route.corridorKm} km`);
    assert.deepEqual(route.plan.segments.map((s) => s.id), route.path);
    assert.equal(route.plan.samples.length, 5);
    assert.ok(route.plan.corridorHeadline && route.plan.corridorHeadline.length > 10);
    for (const seg of route.plan.segments) assert.ok(seg.points.length >= 2);
  });

  it('keeps Gurugram → Kasauli on the same world and flags the canonical pair', () => {
    const route = resolve('gurugram', 'kasauli');
    assert.ok(route);
    assert.equal(route.destinationId, 'kasauli_ridge');
    assert.equal(route.endSegmentId, 'kasauli_old_mall');
    assert.equal(route.plan.isCanonicalGurugramKasauli, true);
    assert.ok(route.path.includes('himalayan_expy_dharampur'));
  });

  it('shares the same underlying segments between Kasauli and Shimla drives', () => {
    const kasauli = resolve('gurugram', 'kasauli');
    const shimla = resolve('gurugram', 'shimla');
    assert.ok(kasauli && shimla);
    const shared = shimla.path.filter((id) => kasauli.path.includes(id));
    assert.ok(shared.includes('spr_gurugram'));
    assert.ok(shared.includes('pinjore_nh5'));
    assert.ok(shared.length >= kasauli.path.length - 2);
  });

  it('resolves Delhi → Amritsar and Gurugram → Dehradun', () => {
    const amritsar = resolve('delhi', 'amritsar');
    assert.ok(amritsar);
    assert.equal(amritsar.startSegmentId, 'uer_ii');
    assert.equal(amritsar.destinationId, 'amritsar_golden');
    assert.equal(amritsar.endSegmentId, 'amritsar_nh44');
    const dehradun = resolve('gurugram', 'dehradun');
    assert.ok(dehradun);
    assert.equal(dehradun.endSegmentId, 'uttarakhand_dehradun');
    assert.equal(dehradun.destinationId, undefined);
  });

  it('departs a dead-end spur through its junction', () => {
    const route = resolve('kasauli', 'shimla');
    assert.ok(route);
    assert.equal(route.startSegmentId, 'nh5_dharampur_kumarhatti');
    assert.equal(route.endSegmentId, 'nh5_narkanda');
  });

  it('resolves from Chandigarh onto the shared Himalayan spine', () => {
    const route = resolve('chandigarh', 'shimla');
    assert.ok(route);
    assert.equal(route.destinationId, 'shimla_ridge');
    assert.ok(route.path.includes('pinjore_nh5'));
  });

  it('returns null for cities outside the detailed world', () => {
    assert.equal(resolve('jaipur', 'kasauli'), null);
    assert.equal(resolve('gurugram', 'manali'), null);
    assert.equal(resolve('leh', 'delhi'), null);
    assert.equal(CANONICAL_CITY_ANCHORS.jaipur, undefined);
  });

  it('exposes the set of detailed-world cities', () => {
    const ids = canonicalCityIds();
    for (const city of ['gurugram', 'delhi', 'chandigarh', 'kasauli', 'shimla', 'narkanda', 'rampur', 'amritsar', 'dehradun']) {
      assert.ok(ids.includes(city), city);
    }
  });

  it('appends new corridors without ever removing existing ones', () => {
    const world = new RouteNetwork();
    const originalCount = world.segmentList.length;
    const origin = world.getSegment('spr_gurugram');
    origin.nextOptions.push({
      targetSegmentId: 'test_branch',
      direction: 'straight',
      label: 'Test branch',
      recommended: true,
    });
    const branch: RoadSegmentDef = {
      id: 'test_branch',
      name: 'Test Branch Road',
      region: 'Haryana',
      roadClass: 'urban',
      realKm: 3,
      speedLimitKmh: 50,
      width: 8,
      hasMedian: false,
      elevated: false,
      gpsStart: [28.46, 77.03],
      gpsEnd: [28.48, 77.05],
      elevStartM: 225,
      elevEndM: 235,
      points: [
        [0, 0, 0],
        [0, 1, -40],
        [5, 2, -80],
        [10, 3, -120],
      ],
      features: [],
      signs: [],
      nextOptions: [
        {
          targetSegmentId: 'dwarka_expy',
          direction: 'straight',
          label: 'Rejoin expressway',
          recommended: true,
        },
      ],
    };
    assert.deepEqual(world.appendSegments([branch]), ['test_branch']);
    assert.equal(world.segmentList.length, originalCount + 1);
    assert.ok(world.segments.has('test_branch'));
    assert.deepEqual(world.appendSegments([branch]), [], 'append is idempotent');
    assert.equal(world.segmentList.length, originalCount + 1);
    assert.ok(world.getSegment('test_branch').prevOptions.some((o) => o.targetSegmentId === 'spr_gurugram'));
    assert.ok(world.getSegment('dwarka_expy').prevOptions.some((o) => o.targetSegmentId === 'test_branch'));
    const path = world.solveAStarCorridorRoute('spr_gurugram', 'test_branch', 'fastest');
    assert.ok(path && path.path.includes('test_branch'));
  });

  it('archives and restores Pan branches under unique city-pair ids', () => {
    const world = new RouteNetwork();
    const planA = computePanRouteSummary('gurugram', 'jaipur');
    const planB = computePanRouteSummary('delhi', 'manali');
    const a1 = world.activatePanBranch(planA);
    assert.ok(a1.added.length >= 4);
    const countAfterA = world.segmentList.length;
    const pan1A = world.getSegment('pan_leg_1');
    const aKm = pan1A.realKm;
    const aPoints = pan1A.points.length;

    const b1 = world.activatePanBranch(planB);
    assert.ok(b1.added.length >= 4);
    assert.ok(b1.archived.length >= 4);
    const pan1B = world.getSegment('pan_leg_1');
    assert.ok(pan1B.realKm !== aKm || pan1B.points.length !== aPoints, 'pan_leg_1 must now be B');
    assert.ok(world.segmentList.some((s) => s.id.startsWith('arch_gurugram_jaipur_')));

    const a2 = world.activatePanBranch(planA);
    assert.equal(a2.restored, true);
    assert.equal(a2.added.length, 0);
    const pan1A2 = world.getSegment('pan_leg_1');
    assert.equal(pan1A2.realKm, aKm);
    assert.equal(pan1A2.points.length, aPoints);
    // Restoring renames geometry; it never duplicates it.
    assert.equal(world.segmentList.length, countAfterA + b1.added.length);
    assert.equal(new Set(world.segmentList.map((s) => s.id)).size, world.segmentList.length);
  });

  it('rewires junction options when a segment is renamed', () => {
    const world = new RouteNetwork();
    const origin = world.getSegment('spr_gurugram');
    const nextId = origin.nextOptions[0].targetSegmentId;
    const targetBefore = world.getSegment(nextId);
    assert.ok(targetBefore.prevOptions.some((o) => o.targetSegmentId === 'spr_gurugram'));
    assert.equal(world.renameSegment('spr_gurugram', 'spr_gurugram_renamed'), true);
    assert.equal(origin.nextOptions[0].targetSegmentId, nextId);
    assert.ok(targetBefore.prevOptions.some((o) => o.targetSegmentId === 'spr_gurugram_renamed'));
    assert.equal(world.renameSegment('spr_gurugram_renamed', 'dwarka_expy'), false, 'no overwrite');
    world.renameSegment('spr_gurugram_renamed', 'spr_gurugram');
  });

  it('re-activating the same branch is idempotent', () => {
    const world = new RouteNetwork();
    const plan = computePanRouteSummary('gurugram', 'haridwar');
    world.activatePanBranch(plan);
    const count = world.segmentList.length;
    const again = world.activatePanBranch(plan);
    assert.equal(again.restored, true);
    assert.equal(again.added.length, 0);
    assert.equal(world.segmentList.length, count);
  });

  it('keeps a distinct archive when the same city pair has a different corridor', () => {
    const world = new RouteNetwork();
    const plan = computePanRouteSummary('gurugram', 'jaipur');
    world.activatePanBranch(plan);
    const variant = { ...plan, roadKm: plan.roadKm + 40 };
    const second = world.activatePanBranch(variant);
    assert.ok(second.added.length >= 4);
    // Activating a third corridor archives both variants instead of consuming them.
    world.activatePanBranch(computePanRouteSummary('delhi', 'shimla'));
    const keyA = `arch_gurugram_jaipur_${Math.round(plan.roadKm)}_pan_leg_1`;
    const keyB = `arch_gurugram_jaipur_${Math.round(variant.roadKm)}_pan_leg_1`;
    assert.ok(world.segments.has(keyA), keyA);
    assert.ok(world.segments.has(keyB), keyB);
  });

  it('drives plan progress and destination from a unified plan without custom-pan mode', () => {
    const world = new RouteNetwork();
    const route = resolveUnifiedPanRoute(computePanRouteSummary('gurugram', 'shimla'), world);
    assert.ok(route);
    world.setActiveUnifiedPlan(route.plan);
    assert.equal(world.isCustomPanRoute, false);
    assert.equal(world.getPanDestination('nh5_narkanda')?.id, 'shimla');
    const early = world.getPanProgressAt('spr_gurugram', 0.5);
    const late = world.getPanProgressAt('nh5_narkanda', 0.5);
    assert.ok(late > early);
    assert.ok(world.getPanRemainingKm('nh5_narkanda', 0.5)! < world.getPanRemainingKm('spr_gurugram', 0)!);
    assert.ok(world.getPanSampleAt('nh5_narkanda', 0.5));
    world.setActiveUnifiedPlan(null);
    assert.equal(world.getPanDestination('nh5_narkanda'), null);
  });
});
