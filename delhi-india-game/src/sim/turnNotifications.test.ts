import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteNetwork } from '../world/routeGraph';
import {
  evaluateNextTurnNotification,
  findUpcomingSpeedCamera,
  findUpcomingSwitchback,
  shouldPlaySpeedCameraChime,
} from './turnNotifications';

test('evaluateNextTurnNotification fires cloverleaf alert ahead of KMP / NE-5 split with steering choices', () => {
  const network = new RouteNetwork();
  const kmp = network.getSegment('nh9_to_kmp');

  const early = evaluateNextTurnNotification(network, {
    segmentId: 'nh9_to_kmp',
    s: kmp.worldLength - 210,
    tripDirection: 1,
    steeredDirection: 'left',
  });
  assert.ok(early, 'Expected early cloverleaf notification within 210m');
  assert.equal(early.kind, 'cloverleaf');
  assert.equal(early.urgency, 'early');
  assert.equal(early.direction, 'left');
  assert.ok(early.distanceM >= 200 && early.distanceM <= 220);

  const imminent = evaluateNextTurnNotification(network, {
    segmentId: 'nh9_to_kmp',
    s: kmp.worldLength - 65,
    tripDirection: 1,
    steeredDirection: 'right',
  });
  assert.ok(imminent, 'Expected imminent cloverleaf notification within 65m');
  assert.equal(imminent.urgency, 'imminent');
  assert.equal(imminent.direction, 'right');
});

test('evaluateNextTurnNotification detects Kumarhatti sharp mountain switchbacks dynamically', () => {
  const network = new RouteNetwork();
  const nahan = network.getSegment('kumarhatti_nahan_joharji');

  // Find a spot upstream of a sharp bend on Nahan Road
  let detected = null;
  for (let frac = 0.05; frac <= 0.78; frac += 0.08) {
    const candidate = findUpcomingSwitchback(nahan, nahan.worldLength * frac, 1, 230);
    if (candidate) {
      detected = candidate;
      break;
    }
  }
  assert.ok(detected, 'Expected Kumarhatti–Nahan Road curvature to trigger switchback alert');
  assert.equal(detected.kind, 'switchback');
  assert.ok(
    detected.direction === 'hairpin_left' || detected.direction === 'hairpin_right',
    `Expected hairpin direction, got ${detected.direction}`
  );
  assert.ok(detected.distanceM >= 10 && detected.distanceM <= 230);
});

test('evaluateNextTurnNotification alerts right turn onto Joharji switchbacks at end of Kumarhatti Nahan Rd', () => {
  const network = new RouteNetwork();
  const nahan = network.getSegment('kumarhatti_nahan_joharji');

  const turnEnd = evaluateNextTurnNotification(network, {
    segmentId: 'kumarhatti_nahan_joharji',
    s: nahan.worldLength - 70,
    tripDirection: 1,
    steeredDirection: 'straight',
  });
  assert.ok(turnEnd, 'Expected end-of-segment turn alert for Joharji right turn');
  assert.equal(turnEnd.direction, 'right');
  assert.equal(turnEnd.urgency, 'imminent');
});

test('evaluateNextTurnNotification supports southbound return junctions', () => {
  const network = new RouteNetwork();
  const zirakpur = network.getSegment('zirakpur_chd_border');

  const southAlert = evaluateNextTurnNotification(network, {
    segmentId: 'zirakpur_chd_border',
    s: 140,
    tripDirection: -1,
    steeredDirection: 'straight',
  });
  assert.ok(southAlert, 'Expected southbound return junction alert near Zirakpur start');
  assert.equal(southAlert.urgency, 'early');
});

test('evaluateNextTurnNotification surfaces speed camera zones along NE-5/NH-5 and switchback voice guidance', () => {
  const network = new RouteNetwork();
  const ne5 = network.getSegment('delhi_katra_trans_haryana');
  const camS = ne5.worldLength * 0.34;

  const camOverspeed = evaluateNextTurnNotification(network, {
    segmentId: 'delhi_katra_trans_haryana',
    s: camS - 180,
    tripDirection: 1,
    steeredDirection: 'straight',
    speedKmh: 132,
  });
  assert.ok(camOverspeed, 'Expected speed camera alert ahead on NE-5');
  assert.equal(camOverspeed.kind, 'speed_camera');
  assert.equal(camOverspeed.speedLimitKmh, 120);
  assert.equal(camOverspeed.overspeeding, true);
  assert.equal(camOverspeed.urgency, 'imminent');
  assert.ok(camOverspeed.voiceText && camOverspeed.voiceText.includes('120'));

  const nahan = network.getSegment('kumarhatti_nahan_joharji');
  let sw = null;
  for (let frac = 0.05; frac <= 0.78; frac += 0.08) {
    const candidate = findUpcomingSwitchback(nahan, nahan.worldLength * frac, 1, 230);
    if (candidate) {
      sw = candidate;
      break;
    }
  }
  assert.ok(sw?.voiceText && sw.voiceText.length > 10, 'Switchbacks must populate spoken voiceText');
});

test('evaluateNextTurnNotification scales junction and camera lookahead with paceScale', () => {
  const network = new RouteNetwork();
  const ne5 = network.getSegment('delhi_katra_trans_haryana');
  const camS = ne5.worldLength * 0.34;

  // At 360m ahead with paceScale=1, 320m camera lookahead misses; with paceScale=1.6, it triggers early
  const unscaled = evaluateNextTurnNotification(network, {
    segmentId: 'delhi_katra_trans_haryana',
    s: camS - 360,
    tripDirection: 1,
    steeredDirection: 'straight',
    speedKmh: 118,
    paceScale: 1,
  });
  assert.equal(unscaled?.kind === 'speed_camera', false);

  const scaled = evaluateNextTurnNotification(network, {
    segmentId: 'delhi_katra_trans_haryana',
    s: camS - 360,
    tripDirection: 1,
    steeredDirection: 'straight',
    speedKmh: 118,
    paceScale: 1.6,
  });
  assert.ok(scaled);
  assert.equal(scaled.kind, 'speed_camera');
});

test('Speed camera audible radar chimes trigger ONLY when overspeeding above posted limit', () => {
  const network = new RouteNetwork();
  const ne5 = network.getSegment('delhi_katra_trans_haryana');
  const camS = ne5.worldLength * 0.34;

  const withinLimit = findUpcomingSpeedCamera(
    network,
    {
      segmentId: 'delhi_katra_trans_haryana',
      s: camS - 140,
      tripDirection: 1,
      steeredDirection: 'straight',
      speedKmh: 112,
    },
    320
  );
  assert.ok(withinLimit);
  assert.equal(withinLimit.overspeeding, false);
  assert.equal(shouldPlaySpeedCameraChime(withinLimit), false);

  const aboveLimit = findUpcomingSpeedCamera(
    network,
    {
      segmentId: 'delhi_katra_trans_haryana',
      s: camS - 140,
      tripDirection: 1,
      steeredDirection: 'straight',
      speedKmh: 129,
    },
    320
  );
  assert.ok(aboveLimit);
  assert.equal(aboveLimit.overspeeding, true);
  assert.equal(shouldPlaySpeedCameraChime(aboveLimit), true);
  assert.equal(shouldPlaySpeedCameraChime(null), false);
});



