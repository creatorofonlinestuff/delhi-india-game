import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteNetwork } from '../world/routeGraph';
import { createInitialPlayerState, spawnTrafficVehicle } from './vehiclePhysics';
import {
  computeOsmTrafficCameraPose,
  computeTrafficCameraPose,
  HIGHWAY_TRAFFIC_CAMERAS,
} from './trafficCameras';
import { validateAndNormalizeRouteJson } from '../world/routeSchema';
import { buildOsmRoadPlan } from '../world/osmRoadBuilder';

test('HIGHWAY_TRAFFIC_CAMERAS spans NCR urban plains to Kasauli pine ridge on valid RouteNetwork segments', () => {
  const net = new RouteNetwork();
  assert.equal(HIGHWAY_TRAFFIC_CAMERAS.length, 6);

  let prevKm = -1;
  for (const spec of HIGHWAY_TRAFFIC_CAMERAS) {
    const seg = net.getSegment(spec.segmentId);
    assert.ok(seg, `segment ${spec.segmentId} must exist`);
    assert.ok(spec.t > 0 && spec.t < 1);
    assert.ok(spec.kmMark > prevKm, 'cameras should progress northward along route');
    prevKm = spec.kmMark;
  }

  assert.ok(HIGHWAY_TRAFFIC_CAMERAS[0].elevationM < 300);
  assert.ok(HIGHWAY_TRAFFIC_CAMERAS[HIGHWAY_TRAFFIC_CAMERAS.length - 1].elevationM >= 1000);
});

test('computeTrafficCameraPose tracks nearest active AI vehicle passing beneath CCTV mast', () => {
  const net = new RouteNetwork();
  const player = createInitialPlayerState(net);
  const spec = HIGHWAY_TRAFFIC_CAMERAS[3]; // NH-152D
  const seg = net.getSegment(spec.segmentId);
  const s = spec.t * seg.worldLength;
  const pt = net.sampleAtS(seg.id, s + 22);

  const nearbyCar = spawnTrafficVehicle(
    net,
    { ...player, segmentId: seg.id, s },
    401,
    1.0,
    {
      aheadMeters: 22,
      kind: 'truck',
    }
  );
  nearbyCar.worldPosition.set(pt.position.x, pt.position.y, pt.position.z);
  nearbyCar.targetSpeedKmh = 84;

  const emptyPose = computeTrafficCameraPose(spec, net, []);
  assert.equal(emptyPose.trackedVehicleId, null);
  assert.equal(emptyPose.nearbyVehicleCount, 0);

  const livePose = computeTrafficCameraPose(spec, net, [nearbyCar]);
  assert.equal(livePose.trackedVehicleId, 401);
  assert.equal(livePose.nearbyVehicleCount, 1);
  assert.equal(livePose.avgFlowKmh, 84);
  assert.ok(livePose.position.y > pt.position.y + 5.5, 'CCTV camera must sit elevated above road deck');
});

test('computeOsmTrafficCameraPose places non-tunnel elevated highway cameras on loaded OSM routes', () => {
  const raw = {
    version: 1,
    source: 'OSM CCTV Test',
    total_m: 1200,
    origin: { lat: 30.8, lon: 76.95, elev_m: 520 },
    carriageways: [
      {
        id: 'nh5',
        name: 'NH-5 Test',
        direction: 'bidirectional' as const,
        points: [
          { lat: 30.8, lon: 76.95, s_m: 0, heading: 0, elev_m: 520, highway: 'trunk', lanes: 4 },
          { lat: 30.8054, lon: 76.95, s_m: 600, heading: 0, elev_m: 560, highway: 'trunk', lanes: 4 },
          { lat: 30.8108, lon: 76.95, s_m: 1200, heading: 0, elev_m: 600, highway: 'trunk', lanes: 4 },
        ],
      },
    ],
  };
  const route = validateAndNormalizeRouteJson(raw);
  const plan = buildOsmRoadPlan(route);
  const pose = computeOsmTrafficCameraPose(2, plan.paths, route);
  assert.ok(pose);
  assert.equal(pose.code, 'CAM-03');
  assert.ok(pose.elevationM >= 520);
  assert.ok(pose.position.y > 5);
});
