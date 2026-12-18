import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteNetwork } from '../world/routeGraph';
import {
  computeMinimapZoomProfile,
  detectComplexFeatureAhead,
  extractUpcomingRoutePreview,
  findUpcomingJunctionFeature,
} from './upcomingMinimap';

test('extractUpcomingRoutePreview renders cloverleaf interchange ahead of KMP / SPR approach', () => {
  const network = new RouteNetwork();
  const seg = network.getSegment('dwarka_expy');
  // Approach near end of Dwarka Expy toward KMP Expressways cloverleaf
  const sampleS = seg.worldLength * 0.85;
  const sp = network.sampleAtS('dwarka_expy', sampleS);

  const preview = extractUpcomingRoutePreview(network, {
    segmentId: 'dwarka_expy',
    s: sampleS,
    tripDirection: 1,
    worldPosition: { x: sp.position.x, z: sp.position.z },
    forwardXZ: { x: sp.tangent.x, z: sp.tangent.z },
    lookaheadMeters: 850,
  });

  assert.ok(preview.paths.some((p) => p.kind === 'main'));
  assert.ok(preview.hasCloverleaf, 'Expected upcoming KMP/Dwarka cloverleaf loops in preview');
  assert.ok(preview.paths.some((p) => p.kind === 'cloverleaf'));
  assert.ok(preview.badgeLabel.length > 0);
});

test('extractUpcomingRoutePreview includes Chandigarh roundabouts and cross avenues', () => {
  const network = new RouteNetwork();
  const seg = network.getSegment('chandigarh_dakshin_marg');
  const sp = network.sampleAtS('chandigarh_dakshin_marg', seg.worldLength * 0.15);

  const preview = extractUpcomingRoutePreview(network, {
    segmentId: 'chandigarh_dakshin_marg',
    s: seg.worldLength * 0.15,
    tripDirection: 1,
    worldPosition: { x: sp.position.x, z: sp.position.z },
    forwardXZ: { x: sp.tangent.x, z: sp.tangent.z },
    lookaheadMeters: 850,
  });

  assert.ok(preview.paths.some((p) => p.kind === 'main'));
  assert.ok(preview.markers.some((m) => m.kind === 'roundabout'));
  assert.ok(preview.paths.some((p) => p.kind === 'crossbar'));
});

test('computeMinimapZoomProfile pulls back at highway speeds and zooms in for interchanges and Chandigarh Chowks', () => {
  const network = new RouteNetwork();

  const highwayZoom = computeMinimapZoomProfile(115, 'trans_haryana_north', false);
  assert.ok(highwayZoom.lookaheadMeters >= 1000);
  assert.equal(highwayZoom.googleZoom, 14);
  assert.equal(highwayZoom.zoomTag, 'HIGHWAY CRUISE');

  const roundaboutAhead = detectComplexFeatureAhead(
    network,
    'chandigarh_dakshin_marg',
    120,
    1
  );
  assert.equal(roundaboutAhead, true);

  const chdZoom = computeMinimapZoomProfile(72, 'chandigarh_dakshin_marg', roundaboutAhead);
  assert.ok(chdZoom.lookaheadMeters <= 400);
  assert.equal(chdZoom.googleZoom, 16);
  assert.equal(chdZoom.zoomTag, 'JUNCTION ZOOM');
});

test('findUpcomingJunctionFeature returns junction strictly within 400 m and null beyond 400 m', () => {
  const network = new RouteNetwork();

  // At initial Gurugram spawn (s=18), Vatika Chowk Cloverleaf is ~363 m ahead (<= 400 m)
  const atSpawn = findUpcomingJunctionFeature(network, 'spr_gurugram', 18, 1);
  assert.ok(atSpawn, 'Expected Vatika Chowk Cloverleaf within 400 m at spawn');
  assert.ok(atSpawn.distanceM <= 400);
  assert.match(atSpawn.title, /Vatika Chowk/i);

  // Far from any junction/roundabout/crossing on Trans-Haryana expressway (> 400 m away)
  const th = network.getSegment('trans_haryana_north');
  const openRoadS = th.worldLength * 0.1;
  const openAhead = findUpcomingJunctionFeature(network, 'trans_haryana_north', openRoadS, 1);
  assert.equal(openAhead, null);
  assert.equal(detectComplexFeatureAhead(network, 'trans_haryana_north', openRoadS, 1), false);
});
