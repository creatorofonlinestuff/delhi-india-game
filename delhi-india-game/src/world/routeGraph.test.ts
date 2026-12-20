import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  KASAULI_RIDGE_WORLD_POS,
  RouteNetwork,
  TATA_MYST_HAVERSINE_KM,
  TATA_MYST_WORLD_POS,
  terrainElevationPunjabHimachal,
} from './routeGraph';
import { computeProceduralSigns } from './signage';

test('RouteNetwork connects White Building through all key NCR -> Saha -> Chandigarh Grid -> Himachal segments', () => {
  const net = new RouteNetwork();
  const required = [
    'spr_gurugram',
    'dwarka_expy',
    'uer_ii',
    'uer_nh9_connector',
    'nh9_to_kmp',
    'delhi_katra_trans_haryana',
    'trans_haryana_north',
    'nh152_saha_road',
    'zirakpur_chd_border',
    'chandigarh_dakshin_marg',
    'chandigarh_himalaya_marg',
    'chandigarh_jan_marg',
    'chandigarh_madhya_marg',
    'gt_road_north',
    'kgp_uttarakhand',
    'delhi_katra_spur',
    'pinjore_nh5',
    'himalayan_expy_dharampur',
    'kumarhatti_nahan_joharji',
    'joharji_tata_myst',
  ];

  for (const id of required) {
    const seg = net.getSegment(id);
    assert.ok(seg.worldLength > 50, `${id} has valid worldLength`);
    assert.ok(seg.realKm > 0, `${id} has valid realKm`);
  }
});

test('Main corridor totals 370-400 km road while straight-line aerial is ~270 km', () => {
  const net = new RouteNetwork();
  const mainRouteIds = [
    'spr_gurugram',
    'dwarka_expy',
    'uer_ii',
    'uer_nh9_connector',
    'nh9_to_kmp',
    'delhi_katra_trans_haryana',
    'trans_haryana_north',
    'nh152_saha_road',
    'zirakpur_chd_border',
    'pinjore_nh5',
    'himalayan_expy_dharampur',
    'kumarhatti_nahan_joharji',
    'joharji_tata_myst',
  ];
  const totalRoadKm = mainRouteIds.reduce(
    (sum, id) => sum + net.getSegment(id).realKm,
    0
  );
  assert.ok(
    totalRoadKm >= 370 && totalRoadKm <= 400,
    `Main corridor road distance (${totalRoadKm} km) should be within 370-400 km`
  );

  assert.equal(net.computeAerialKmFromStart(net.spawnPosition), 0);
  const aerialKm = net.computeAerialKmFromStart(
    new THREE.Vector3(...TATA_MYST_WORLD_POS)
  );
  assert.ok(
    Math.abs(aerialKm - TATA_MYST_HAVERSINE_KM) < 0.6 && aerialKm > 268 && aerialKm < 275,
    `Aerial distance (${aerialKm.toFixed(2)} km) should match WGS-84 Haversine (~271 km)`
  );
  const kasauliRidgeAerialKm = net.computeAerialKmFromStart(
    new THREE.Vector3(...KASAULI_RIDGE_WORLD_POS)
  );
  assert.ok(kasauliRidgeAerialKm > 265 && kasauliRidgeAerialKm < 280);
  const gpsStart = net.getGpsAtPosition('spr_gurugram', 0);
  const gpsEnd = net.getGpsAtPosition('joharji_tata_myst', 1);
  assert.equal(net.computeCorridorAerialKm(gpsStart), 0);
  assert.ok(Math.abs(net.computeCorridorAerialKm(gpsEnd) - TATA_MYST_HAVERSINE_KM) < 0.5);

  // Verify gradual Chandigarh entry (tangent dot product at Saha -> Chandigarh Dakshin Marg boundary >= 0.75)
  const sahaEnd = net.getSegment('nh152_saha_road').samples.slice(-1)[0].tangent;
  const chdStart = net.getSegment('chandigarh_dakshin_marg').samples[0].tangent;
  assert.ok(
    sahaEnd.dot(chdStart) >= 0.75,
    `Chandigarh entry tangent dot (${sahaEnd.dot(chdStart).toFixed(2)}) should transition smoothly without abrupt corner`
  );
});

test('Chandigarh multi-road grid includes Sector avenues and Chowk roundabouts', () => {
  const net = new RouteNetwork();
  const dakshin = net.getSegment('chandigarh_dakshin_marg');
  const himalaya = net.getSegment('chandigarh_himalaya_marg');
  const jan = net.getSegment('chandigarh_jan_marg');
  const madhya = net.getSegment('chandigarh_madhya_marg');

  assert.ok((dakshin.roundabouts?.length ?? 0) >= 2, 'Dakshin Marg has Tribune & Kisan Bhawan Chowks');
  assert.ok((himalaya.roundabouts?.length ?? 0) >= 1, 'Himalaya Marg has Aroma Chowk');
  assert.ok((jan.roundabouts?.length ?? 0) >= 1, 'Jan Marg has Matka Chowk');
  assert.ok((madhya.roundabouts?.length ?? 0) >= 1, 'Madhya Marg has Transport/Press Chowks');

  const sarovar = net.getSegment('chandigarh_sarovar_path');
  const udyog = net.getSegment('chandigarh_udyog_path');
  const sukhna = net.getSegment('chandigarh_sukhna_path');
  assert.ok(sarovar.worldLength > 400 && udyog.worldLength > 400 && sukhna.worldLength > 800, 'Chandigarh cross avenues are drivable');

  const kmpLoop = net.getSegment('kmp_ne5_cloverleaf_loop');
  assert.equal(kmpLoop.surfaceVariant, 'loop_ramp');
  assert.ok((kmpLoop.bankAngle ?? 0) > 0.1, 'KMP cloverleaf loop defines curve superelevation');

  // Verify Dakshin Marg and Zirakpur Bypass cleanly diverge without deck/barrier overlap
  const zrk = net.getSegment('zirakpur_chd_border');
  let minSep = Infinity;
  for (const sA of dakshin.samples) {
    if (sA.t < 0.16 || sA.t > 0.85) continue;
    for (const sB of zrk.samples) {
      if (sB.t < 0.16 || sB.t > 0.85) continue;
      const d = sA.position.distanceTo(sB.position);
      if (d < minSep) minSep = d;
    }
  }
  assert.ok(minSep >= 42, `Dakshin Marg & Zirakpur Bypass min separation (${minSep.toFixed(1)}m) must prevent overlap`);
});

test('GPS coordinates and elevations progress accurately from Gurugram to Tata Myst Kasauli', () => {
  const net = new RouteNetwork();
  const startGps = net.getGpsAtPosition('spr_gurugram', 0);
  const endGps = net.getGpsAtPosition('joharji_tata_myst', 1);

  assert.ok(Math.abs(startGps.lat - 28.4065) < 0.01);
  assert.ok(Math.abs(endGps.lat - 30.8443) < 0.01);
  assert.ok(endGps.elevationM >= 1500, 'Tata Myst elevation should exceed 1500m ASL');
});

test('Hill road calculus makes road distance > aerial distance on Kumarhatti -> Joharji -> Tata Myst', () => {
  const net = new RouteNetwork();
  const nahan = net.getSegment('kumarhatti_nahan_joharji');
  const myst = net.getSegment('joharji_tata_myst');

  assert.equal(nahan.realKm, 12.0);
  assert.equal(myst.realKm, 6.5);
  assert.ok(
    nahan.realKm > nahan.aerialKm * 1.25,
    `Nahan road realKm (${nahan.realKm}) should exceed aerialKm (${nahan.aerialKm.toFixed(2)})`
  );
  assert.ok(
    myst.realKm > myst.aerialKm * 1.6,
    `Tata Myst switchbacks realKm (${myst.realKm}) should significantly exceed aerialKm (${myst.aerialKm.toFixed(2)})`
  );
});

test('Speed limits match expressways (120-125 km/h) vs GT Road (85 km/h)', () => {
  const net = new RouteNetwork();
  assert.equal(net.getSegment('dwarka_expy').speedLimitKmh, 120);
  assert.equal(net.getSegment('trans_haryana_north').speedLimitKmh, 125);
  assert.equal(net.getSegment('nh152_saha_road').speedLimitKmh, 110);
  assert.equal(net.getSegment('gt_road_north').speedLimitKmh, 85);
});

test('Junction selection respects northbound and southbound steering choices', () => {
  const net = new RouteNetwork();
  assert.equal(
    net.chooseNextSegment('nh9_to_kmp', 0, 0)?.targetSegmentId,
    'delhi_katra_trans_haryana'
  );
  assert.equal(
    net.chooseNextSegment('nh9_to_kmp', -1, 0)?.targetSegmentId,
    'delhi_katra_spur'
  );
  assert.equal(
    net.chooseNextSegment('nh9_to_kmp', 1, 0)?.targetSegmentId,
    'gt_road_north'
  );
  assert.equal(
    net.chooseNextSegment('nh152_saha_road', -1, 0)?.targetSegmentId,
    'chandigarh_dakshin_marg'
  );
  assert.equal(
    net.chooseNextSegment('nh152_saha_road', 0, 0)?.targetSegmentId,
    'zirakpur_chd_border'
  );
  assert.equal(
    net.chooseNextSegment('himalayan_expy_dharampur', 0, 0)?.targetSegmentId,
    'nh5_dharampur_kumarhatti',
    'NH-5 continues straight past Dharampur toward Solan/Shimla/Narkanda'
  );
  assert.equal(
    net.chooseNextSegment('himalayan_expy_dharampur', 1, 0)?.targetSegmentId,
    'nh5_dharampur_kumarhatti',
    'No right-hand branch exists at Dharampur; the recommended NH-5 trunk wins'
  );
  assert.equal(
    net.chooseNextSegment('himalayan_expy_dharampur', -1, 0)?.targetSegmentId,
    'kasauli_old_mall',
    'Left at Dharampur is the scenic Kasauli ridge spur'
  );
  assert.equal(
    net.chooseNextSegment('nh5_dharampur_kumarhatti', 0, 0)?.targetSegmentId,
    'nh5_narkanda'
  );
  assert.equal(
    net.chooseNextSegment('nh5_dharampur_kumarhatti', 1, 0)?.targetSegmentId,
    'kumarhatti_nahan_joharji'
  );

  // Reverse (southbound) routing
  assert.equal(
    net.choosePrevSegment('joharji_tata_myst', 0, 0)?.targetSegmentId,
    'kumarhatti_nahan_joharji'
  );
  assert.equal(
    net.choosePrevSegment('dwarka_expy', 0, 0)?.targetSegmentId,
    'spr_gurugram'
  );
});

test('NH-5 trunk to Shimla and Rampur Bushahr never detours through Garkhal or Kasauli', () => {
  const net = new RouteNetwork();
  const walkRecommended = (start: string): string[] => {
    const path: string[] = [];
    let current: string | null = start;
    for (let i = 0; i < 24 && current; i++) {
      path.push(current);
      const seg = net.getSegment(current);
      const next = seg.nextOptions.find((o) => o.recommended) ?? seg.nextOptions[0];
      current = next?.targetSegmentId ?? null;
    }
    return path;
  };

  for (const start of ['zirakpur_chd_border', 'pinjore_nh5']) {
    const path = walkRecommended(start);
    assert.ok(path.includes('himalayan_expy_dharampur'), `${start} reaches Dharampur NH-5`);
    assert.ok(path.includes('nh5_dharampur_kumarhatti'), `${start} stays on NH-5 past Dharampur`);
    assert.ok(path.includes('nh5_narkanda'), `${start} reaches Solan-Shimla-Narkanda NH-5`);
    assert.ok(path.includes('nh5_rampur_bushahr'), `${start} continues to Rampur Bushahr`);
    assert.ok(!path.includes('kasauli_old_mall'), `${start} must not force through Kasauli`);
    assert.ok(!path.includes('kumarhatti_nahan_joharji'), `${start} must not force Nahan Rd`);
  }

  const fork = net.getSegment('himalayan_expy_dharampur');
  const spur = net.getSegment('kasauli_old_mall');
  const spurStart = spur.curve.getPoint(0);
  const forkEnd = fork.curve.getPoint(1);
  assert.ok(spurStart.distanceTo(forkEnd) < 0.5, 'Kasauli spur must split exactly at Dharampur');
  assert.ok(
    net.getSegment('kasauli_old_mall').width < net.getSegment('nh5_dharampur_kumarhatti').width,
    'Kasauli is a narrow ridge spur, not the main NH-5'
  );
});

test('Constant NH-5 A* solver, 3D surface distance, and multi-destination ahead estimates work accurately', () => {
  const net = new RouteNetwork();
  const nh5Fast = net.solveAStarCorridorRoute('spr_gurugram', 'nh5_narkanda', 'fastest');
  const nh5Scenic = net.solveAStarCorridorRoute('spr_gurugram', 'nh5_narkanda', 'scenic');
  assert.ok(nh5Fast && nh5Scenic);
  assert.ok(
    !nh5Fast.path.includes('joharji_tata_myst'),
    'Constant NH-5 route must NOT detour through Tata Myst'
  );
  assert.ok(nh5Scenic.path.includes('chandigarh_dakshin_marg') || nh5Scenic.avgScenicScore >= nh5Fast.avgScenicScore);

  const kasauliSeg = net.getSegment('kasauli_old_mall');
  assert.ok(kasauliSeg.surfaceKm > kasauliSeg.aerialKm, '3D surface distance exceeds horizontal geodesic on Kasauli climb');
  assert.ok(kasauliSeg.elevEndM >= 1800, 'Kasauli Ridge climbs to >= 1800m ASL');

  const ahead = net.computeUpcomingDestinations(350, 420, { lat: 30.78, lon: 76.88, elevationM: 420 }, 65);
  assert.ok(ahead.length >= 3);
  assert.equal(ahead[0].id, 'pinjore');
  assert.ok(ahead.some((d) => d.id === 'kasauli' && d.climbRemainingM >= 1300));
});

test('Punjab-Himachal DEM renders flat plains vs Kaushalya gorge dip vs elevated Kasauli massif', () => {
  const gurugramPlainY = terrainElevationPunjabHimachal(0, -1000);
  const pinjoreTerraceY = terrainElevationPunjabHimachal(-400, -18750);
  const kaushalyaGorgeY = terrainElevationPunjabHimachal(210, -19350);
  const kasauliRidgeY = terrainElevationPunjabHimachal(460, -20920);

  assert.equal(gurugramPlainY, 0, 'Gurugram/Haryana plains south of Pinjore stay flat');
  assert.ok(pinjoreTerraceY > 0, `Pinjore foothills (${pinjoreTerraceY.toFixed(1)}m) begin rising`);
  assert.ok(
    kaushalyaGorgeY < kasauliRidgeY - 120,
    `Kaushalya gorge (${kaushalyaGorgeY.toFixed(1)}m) sits substantially below Kasauli crest (${kasauliRidgeY.toFixed(1)}m)`
  );
  assert.ok(
    kasauliRidgeY >= 200,
    `Kasauli/Tata Myst massif (${kasauliRidgeY.toFixed(1)}m) reaches Shivalik ridge elevation`
  );
});

test('Procedural NHAI signage generator produces blue bilingual WPE signs, exit gantries, and southbound return boards', () => {
  const net = new RouteNetwork();
  const signs = computeProceduralSigns(net);

  const exitGantries = signs.filter((s) => s.kind === 'exit_gantry');
  const distBoards = signs.filter((s) => s.kind === 'distance_board');
  const speedLimits = signs.filter((s) => s.kind === 'speed_limit');
  const milestones = signs.filter((s) => s.kind === 'milestone');
  const southboundBoards = distBoards.filter((s) => s.facing === -1);

  assert.ok(exitGantries.length >= 5, `Expected >= 5 exit gantries, got ${exitGantries.length}`);
  assert.ok(
    exitGantries.some((s) => s.exitTab === 'EXIT E-09' && s.segmentId === 'nh9_to_kmp' && s.bgHex === '#0b4ea2'),
    'Includes Bharatmala Interchange EXIT E-09 in NHAI blue on KMP'
  );
  assert.ok(
    distBoards.some(
      (s) => s.id === 'nh9_to_kmp_wpe_blue' && s.bgHex === '#0b4ea2' && s.shield === 'WPE'
    ),
    'Includes authentic NHAI blue WPE bilingual Hindi+English sign on KMP'
  );
  assert.ok(
    distBoards.every((s) => s.bgHex === '#0b4ea2'),
    'All expressway and corridor directional boards use uniform NHAI #0b4ea2 royal blue'
  );
  assert.ok(
    signs.some((s) => s.kind === 'cantilever' && s.title.includes('TOLL BOOTH AHEAD')),
    'Includes NHAI blue cantilever TOLL BOOTH AHEAD warning signs'
  );
  assert.ok(
    signs.some((s) => s.kind === 'sector_board' && s.title.includes('SECTOR 22C')),
    'Includes Chandigarh blue Sector grid directional signs'
  );
  assert.ok(
    southboundBoards.length >= 5,
    `Includes southbound return confirmation signs (got ${southboundBoards.length})`
  );
  assert.ok(
    speedLimits.some((s) => s.segmentId === 'gt_road_north' && s.speedLimitKmh === 85),
    'Includes 85 km/h IRC speed limit pole on GT Road'
  );
  assert.ok(
    milestones.some((s) => s.segmentId === 'himalayan_expy_dharampur' && s.kmFromStart > 300),
    'Includes NHAI km milestone pillar on NH-5 Himachal stretch'
  );
});

test('Expressway flyover undulating crests reach >= 8.5m and Chandigarh exposes orthogonal grid sectors', async () => {
  const { CHANDIGARH_CROSS_AVENUES, CHANDIGARH_SECTORS } = await import('./routeGraph');
  const net = new RouteNetwork();
  for (const id of ['dwarka_expy', 'uer_ii', 'nh9_to_kmp', 'trans_haryana_north', 'nh152_saha_road']) {
    const seg = net.getSegment(id);
    const maxY = Math.max(...seg.samples.map((s) => s.position.y));
    assert.ok(maxY >= 8.5, `Segment ${id} should include undulating flyover crest >= 8.5m (got ${maxY.toFixed(1)}m)`);
  }
  assert.ok(CHANDIGARH_CROSS_AVENUES.length >= 4, 'Includes orthogonal Chandigarh cross avenues');
  assert.ok(CHANDIGARH_SECTORS.length >= 6, 'Includes 6+ distinct architectural Chandigarh sectors');
  assert.ok(
    CHANDIGARH_SECTORS.some((s) => s.pinkBlossomWeight >= 0.7),
    'Chandigarh sectors include flowering pink blossom park ratios'
  );
});

test('Corridors assign distinct custom streetLightStyle profiles, Pinjore NH-5 exists, and throughContinuations avoid dead ends', () => {
  const net = new RouteNetwork();
  const kmp = net.getSegment('nh9_to_kmp');
  const dwarka = net.getSegment('dwarka_expy');
  const ne5 = net.getSegment('delhi_katra_trans_haryana');
  const nh152d = net.getSegment('trans_haryana_north');
  const gt = net.getSegment('gt_road_north');
  const chdDakshin = net.getSegment('chandigarh_dakshin_marg');
  const chdJan = net.getSegment('chandigarh_jan_marg');
  const pinjore = net.getSegment('pinjore_nh5');

  const uniqueStyles = new Set([
    kmp.streetLightStyle,
    dwarka.streetLightStyle,
    ne5.streetLightStyle,
    nh152d.streetLightStyle,
    gt.streetLightStyle,
    chdDakshin.streetLightStyle,
    chdJan.streetLightStyle,
    pinjore.streetLightStyle,
  ]);
  assert.ok(uniqueStyles.size >= 7, `Expected >= 7 distinct streetlight styles, got ${uniqueStyles.size}`);
  assert.ok((kmp.throughContinuations?.length ?? 0) >= 1, 'KMP defines straight through-road continuation');
  assert.ok((sprEndContinuations(net)) >= 1, 'SPR defines straight through-road continuation');
  assert.equal(pinjore.nextOptions[0].targetSegmentId, 'himalayan_expy_dharampur');
});

test('Calibrated KMP->Zirakpur (230 km) & KMP->Chandigarh (242 km), Narkanda, Uttarakhand, curvy NH-5 & green Shimla signs', async () => {
  const { computeRouteCumulativeKm } = await import('./routeGraph');
  const net = new RouteNetwork();

  const kmpEndKm = computeRouteCumulativeKm('nh9_to_kmp', 1);
  const zirakpurStartKm = computeRouteCumulativeKm('zirakpur_chd_border', 0);
  const chdStartKm = computeRouteCumulativeKm('chandigarh_himalaya_marg', 0);

  assert.equal(zirakpurStartKm - kmpEndKm, 230, 'Zirakpur must be 230 km from KMP');
  assert.equal(chdStartKm - kmpEndKm, 242, 'Chandigarh must be 242 km from KMP');

  const narkanda = net.getSegment('nh5_narkanda');
  const uttarakhand = net.getSegment('uttarakhand_dehradun');
  assert.ok(narkanda.elevEndM >= 2650, 'NH-5 extends up to Narkanda (~2700m ASL)');
  assert.ok(uttarakhand.worldLength > 3000, 'Uttarakhand Delhi-Dehradun expressway branch exists');

  const dharampur = net.getSegment('himalayan_expy_dharampur');
  const xSpan = Math.max(...dharampur.samples.map((s) => s.position.x)) - Math.min(...dharampur.samples.map((s) => s.position.x));
  assert.ok(xSpan >= 140, `Himalayan Expressway curve spans >= 140m laterally (got ${xSpan.toFixed(1)}m)`);

  const signs = computeProceduralSigns(net);
  assert.ok(
    signs.some(
      (s) =>
        s.bgHex === '#06603b' &&
        (s.title.includes('Shimla') ||
          s.subtitle.toUpperCase().includes('SHIMLA') ||
          s.destinations?.some((d) => d.place.toUpperCase().includes('SHIMLA')))
    ),
    'Includes IRC green (#06603b) Shimla/Chandigarh NH-5 sign'
  );
  assert.ok(
    signs.some((s) => s.kind === 'sector_board' && s.title.includes('20A') && s.title.includes('21D')),
    'Includes Sector 20A / Sector 21D Sarovar Path directional board'
  );
});

function sprEndContinuations(net: RouteNetwork): number {
  return net.getSegment('spr_gurugram').throughContinuations?.length ?? 0;
}

test('SELECTABLE_DESTINATIONS defaults to Kasauli/NH-5 spine and buildCorridorDirectory enumerates junctions, tolls, and towns', async () => {
  const { buildCorridorDirectory, SELECTABLE_DESTINATIONS } = await import('./routeGraph');
  assert.equal(SELECTABLE_DESTINATIONS[0].id, 'kasauli_ridge');
  assert.ok(SELECTABLE_DESTINATIONS.some((d) => d.id === 'nh5_narkanda'));
  const myst = SELECTABLE_DESTINATIONS.find((d) => d.id === 'tata_myst');
  assert.equal(myst?.isOptionalSpur, true);

  const dir = buildCorridorDirectory();
  assert.ok(dir.length >= 25, `Expected full route directory >= 25 entries, got ${dir.length}`);
  assert.ok(dir.some((e) => e.kind === 'interchange'));
  assert.ok(dir.some((e) => e.kind === 'roundabout'));
  assert.ok(dir.some((e) => e.kind === 'toll'));
  assert.ok(dir.some((e) => e.kind === 'highway_change'));
});

test('Corridor exposes all 8 interchange styles, highway tunnels, Kalka-Shimla Toy Train, 5-6 min pace scaling, and no backward northbound boards', async () => {
  const { computeRouteActScale, LANDMARK_JUMPS } = await import('./routeGraph');
  const net = new RouteNetwork();

  const styles = new Set<string>();
  let tunnelCount = 0;
  let heritageRailwaySegs = 0;
  for (const seg of net.segmentList) {
    for (const fly of seg.flyoverCrossings ?? []) {
      styles.add(fly.interchangeStyle ?? 'cloverleaf');
    }
    tunnelCount += seg.tunnels?.length ?? 0;
    if (seg.hasHeritageRailway) heritageRailwaySegs++;
  }

  assert.equal(
    styles.size,
    8,
    `Expected all 8 distinct interchange styles across corridor, got ${[...styles].join(', ')}`
  );
  assert.ok(tunnelCount >= 2, `Expected >= 2 highway tunnels on foothills/NH-5, got ${tunnelCount}`);
  assert.ok(heritageRailwaySegs >= 1, 'Expected Kalka-Shimla heritage railway on Himalayan Expy');

  // Verify ~5-6.5 min canonical trip time with simSpeedScale at realistic cruise
  // speeds. NH-5 hill segments are now posted at 60-65 km/h, which lengthens the
  // compressed run slightly toward the app's 6.5-minute target.
  const { WORLD_MS_PER_KMH } = await import('../sim/vehiclePhysics');
  const canonicalIds = [
    'spr_gurugram',
    'dwarka_expy',
    'uer_ii',
    'uer_nh9_connector',
    'nh9_to_kmp',
    'delhi_katra_trans_haryana',
    'trans_haryana_north',
    'nh152_saha_road',
    'zirakpur_chd_border',
    'pinjore_nh5',
    'himalayan_expy_dharampur',
    'kumarhatti_nahan_joharji',
    'joharji_tata_myst',
  ];
  let totalSec = 0;
  for (const id of canonicalIds) {
    const seg = net.getSegment(id);
    const cruiseMps = Math.min(seg.speedLimitKmh, 118) * WORLD_MS_PER_KMH * (seg.simSpeedScale ?? 1);
    totalSec += seg.worldLength / cruiseMps;
  }
  assert.ok(
    totalSec >= 295 && totalSec <= 400,
    `Canonical Gurugram->Kasauli scaled drive time (${totalSec.toFixed(1)}s) should land around 5-6.5 minutes`
  );

  const act1 = computeRouteActScale('spr_gurugram', 0.2);
  assert.equal(act1.actNumber, 1);
  const act2 = computeRouteActScale('delhi_katra_trans_haryana', 0.5);
  assert.equal(act2.actNumber, 2);
  assert.equal(act2.isWarp, true);
  assert.ok(LANDMARK_JUMPS.some((j) => j.id === 'kasauli_65km_foothills'));

  // Northbound signage must not point backwards to Gurugram/NH-9 on KMP or Chandigarh on NH-5 foothills
  const signs = computeProceduralSigns(net);
  const kmpBlue = signs.find((s) => s.id === 'nh9_to_kmp_wpe_blue');
  assert.ok(kmpBlue);
  assert.ok(
    !kmpBlue.destinations?.some((d) => d.place.toUpperCase().includes('GURUGRAM') || d.place.toUpperCase().includes('NH-9')),
    'Northbound KMP board must not show backward Gurugram/NH-9 distances'
  );
  const pinjoreGreen = signs.find((s) => s.id === 'pinjore_nh5_nh5_green_cantilever');
  assert.ok(pinjoreGreen);
  assert.ok(
    !pinjoreGreen.destinations?.some((d) => d.place.toUpperCase().includes('CHANDIGARH')),
    'Northbound Pinjore NH-5 cantilever must not show backward Chandigarh'
  );
});

test('Plains expressways use strictly monotonic elevation while mountain roads are non-monotonic across North India hubs', async () => {
  const {
    PLAINS_MONOTONIC_SEGMENT_IDS,
    SELECTABLE_DESTINATIONS,
    isMonotonicNonDecreasing,
    terrainElevationPunjabHimachal,
  } = await import('./routeGraph');
  const net = new RouteNetwork();

  for (const segId of PLAINS_MONOTONIC_SEGMENT_IDS) {
    const seg = net.getSegment(segId);
    const ys = seg.points.map((p) => p[1]);
    assert.equal(
      isMonotonicNonDecreasing(ys),
      true,
      `Plains segment ${segId} elevation must be strictly monotonic non-decreasing (${ys.join(', ')})`
    );
  }

  for (const hillId of ['himalayan_expy_dharampur', 'kumarhatti_nahan_joharji', 'joharji_tata_myst', 'nh5_narkanda']) {
    const seg = net.getSegment(hillId);
    const ys = seg.points.map((p) => p[1]);
    assert.equal(
      isMonotonicNonDecreasing(ys),
      false,
      `Mountain segment ${hillId} should have non-monotonic ridge/valley switchback elevation (${ys.join(', ')})`
    );
  }

  const destIds = new Set(SELECTABLE_DESTINATIONS.map((d) => d.id));
  for (const required of ['gurugram_cyberhub', 'delhi_ncr', 'chandigarh_s17', 'kasauli_ridge', 'shimla_ridge', 'amritsar_golden']) {
    assert.ok(destIds.has(required as never), `Missing North India destination ${required}`);
  }

  // Western NH-44 Punjab Doaba corridor toward Amritsar remains flat plains (no Himalayan uplift)
  assert.ok(
    terrainElevationPunjabHimachal(-3000, -19800) <= 14,
    'Amritsar NH-44 corridor should stay flat Punjab plains (<= 14m world height)'
  );
  const amritsarSeg = net.getSegment('amritsar_nh44');
  assert.equal(amritsarSeg.elevEndM, 234);
});




