import { MINIMAP_JUNCTION_CONFIG } from '../config';
import type { JunctionOption, RoadSegmentRuntime, RouteNetwork } from '../world/routeGraph';

export type TurnNotificationKind = 'junction' | 'cloverleaf' | 'switchback' | 'speed_camera';
export type TurnNotificationUrgency = 'early' | 'imminent';
export type TurnNotificationDirection =
  | 'left'
  | 'right'
  | 'straight'
  | 'hairpin_left'
  | 'hairpin_right';

export interface LaneAssistCell {
  arrow: 'left' | 'straight' | 'right';
  active: boolean;
}

export interface SpeedCameraZoneDef {
  id: string;
  segmentId: string;
  t: number;
  name: string;
  speedLimitKmh: number;
  corridor: string;
}

export const SPEED_CAMERA_ZONES: SpeedCameraZoneDef[] = [
  {
    id: 'cam_kmp_asaudha',
    segmentId: 'nh9_to_kmp',
    t: 0.42,
    name: 'KMP Asaudha ANPR Gantry',
    speedLimitKmh: 120,
    corridor: 'KMP WPE',
  },
  {
    id: 'cam_ne5_spur',
    segmentId: 'delhi_katra_spur',
    t: 0.46,
    name: 'NE-5 Spur Speed Enforcement',
    speedLimitKmh: 120,
    corridor: 'Delhi–Katra NE-5',
  },
  {
    id: 'cam_ne5_sampla',
    segmentId: 'delhi_katra_trans_haryana',
    t: 0.34,
    name: 'NE-5 Gohana–Rohtak ANPR Gate',
    speedLimitKmh: 120,
    corridor: 'Delhi–Katra NE-5',
  },
  {
    id: 'cam_ne5_kaithal',
    segmentId: 'delhi_katra_trans_haryana',
    t: 0.74,
    name: 'NE-5 Kaithal Overhead Radar',
    speedLimitKmh: 120,
    corridor: 'Delhi–Katra NE-5',
  },
  {
    id: 'cam_152d_pehowa',
    segmentId: 'trans_haryana_north',
    t: 0.38,
    name: 'NH-152D Pehowa E-Challan Zone',
    speedLimitKmh: 125,
    corridor: 'Trans-Haryana NH-152D',
  },
  {
    id: 'cam_152d_ismailabad',
    segmentId: 'trans_haryana_north',
    t: 0.78,
    name: 'NH-152D Ismailabad Section Cam',
    speedLimitKmh: 125,
    corridor: 'Trans-Haryana NH-152D',
  },
  {
    id: 'cam_152_saha',
    segmentId: 'nh152_saha_road',
    t: 0.56,
    name: 'NH-152 Saha–Ambala Radar Gate',
    speedLimitKmh: 110,
    corridor: 'NH-152',
  },
  {
    id: 'cam_nh5_pinjore',
    segmentId: 'pinjore_nh5',
    t: 0.62,
    name: 'NH-5 Pinjore–Parwanoo Cam',
    speedLimitKmh: 60,
    corridor: 'NH-5',
  },
  {
    id: 'cam_nh5_timber',
    segmentId: 'himalayan_expy_dharampur',
    t: 0.36,
    name: 'NH-5 Jabli–Timber Trail Cam',
    speedLimitKmh: 60,
    corridor: 'NH-5',
  },
  {
    id: 'cam_nh5_dharampur',
    segmentId: 'himalayan_expy_dharampur',
    t: 0.76,
    name: 'NH-5 Dharampur Slope Camera',
    speedLimitKmh: 60,
    corridor: 'NH-5',
  },
  {
    id: 'cam_nh5_solan',
    segmentId: 'nh5_narkanda',
    t: 0.42,
    name: 'NH-5 Barog–Solan Hill Radar',
    speedLimitKmh: 60,
    corridor: 'NH-5',
  },
];

export interface NextTurnNotification {
  id: string;
  kind: TurnNotificationKind;
  urgency: TurnNotificationUrgency;
  direction: TurnNotificationDirection;
  distanceM: number;
  title: string;
  subtitle: string;
  keyHint: string;
  arrowGlyph: string;
  optionsSummary?: string;
  lanes?: LaneAssistCell[];
  voiceText?: string;
  speedLimitKmh?: number;
  overspeeding?: boolean;
  cameraZoneName?: string;
}

export interface TurnEvaluationInput {
  segmentId: string;
  s: number;
  tripDirection: 1 | -1;
  steeredDirection: 'straight' | 'left' | 'right';
  speedKmh?: number;
  paceScale?: number;
}

function chooseTargetOption(
  options: readonly JunctionOption[],
  steeredDirection: 'straight' | 'left' | 'right'
): JunctionOption | null {
  if (options.length === 0) return null;
  const steered = options.find((o) => o.direction === steeredDirection);
  if (steered) return steered;
  return options.find((o) => o.recommended) ?? options[0];
}

function formatOptionArrow(direction: 'left' | 'right' | 'straight'): string {
  if (direction === 'left') return '↰ [A]';
  if (direction === 'right') return '↱ [D]';
  return '↑ [W]';
}

function formatOptionsList(options: readonly JunctionOption[]): string {
  return options
    .map((opt) => `${formatOptionArrow(opt.direction)} ${opt.label}`)
    .join('  ·  ');
}

function isCloverleafRelated(segmentId: string, options: readonly JunctionOption[]): boolean {
  if (
    segmentId.includes('cloverleaf') ||
    segmentId.includes('kmp') ||
    segmentId === 'nh9_to_kmp' ||
    segmentId === 'nh152_saha_road' ||
    segmentId === 'uer_ii'
  ) {
    return true;
  }
  return options.some(
    (o) =>
      o.targetSegmentId.includes('cloverleaf') ||
      o.label.toLowerCase().includes('cloverleaf') ||
      o.label.toLowerCase().includes('kmp') ||
      o.label.toLowerCase().includes('ne-5')
  );
}

/**
 * Scans forward along `seg.samples` to detect sharp mountain bends or hairpin switchbacks
 * (e.g., Kumarhatti–Nahan Rd, Joharji–Tata Myst, NH-5 Dharampur–Narkanda).
 */
export function findUpcomingSwitchback(
  seg: RoadSegmentRuntime,
  s: number,
  tripDirection: 1 | -1,
  maxLookaheadM = 240
): NextTurnNotification | null {
  const samples = seg.samples;
  if (samples.length < 6) return null;

  const isHillOrLoop =
    seg.roadClass === 'hill_nahan' ||
    seg.roadClass === 'hill_myst' ||
    seg.id === 'pinjore_nh5' ||
    seg.id === 'himalayan_expy_dharampur' ||
    seg.id.includes('cloverleaf');

  // Step through samples in direction of travel
  const avgStepM = seg.worldLength / Math.max(1, samples.length - 1);
  const windowSteps = Math.max(2, Math.round(55 / Math.max(1, avgStepM)));
  const minTurnRad = isHillOrLoop ? (26 * Math.PI) / 180 : (42 * Math.PI) / 180;

  let bestIdx = -1;
  let bestAbsAngle = 0;
  let bestSignedAngle = 0;
  let bestDistM = Infinity;

  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    const aheadM = (sample.s - s) * tripDirection;
    if (aheadM < 14 || aheadM > maxLookaheadM) continue;

    const j = Math.max(
      0,
      Math.min(samples.length - 1, i + tripDirection * windowSteps)
    );
    if (j === i) continue;

    const f1x = sample.tangent.x * tripDirection;
    const f1z = sample.tangent.z * tripDirection;
    const r1x = sample.right.x * tripDirection;
    const r1z = sample.right.z * tripDirection;

    const f2x = samples[j].tangent.x * tripDirection;
    const f2z = samples[j].tangent.z * tripDirection;

    // Horizontal projection dot/right gives true signed turn angle (+ = Right, - = Left)
    const forwardDot = f1x * f2x + f1z * f2z;
    const rightDot = f2x * r1x + f2z * r1z;
    const signedAngle = Math.atan2(rightDot, forwardDot);
    const absAngle = Math.abs(signedAngle);

    if (absAngle >= minTurnRad && (aheadM < bestDistM - 28 || absAngle > bestAbsAngle + 0.14)) {
      if (aheadM < bestDistM || bestIdx === -1) {
        bestIdx = i;
        bestAbsAngle = absAngle;
        bestSignedAngle = signedAngle;
        bestDistM = aheadM;
        break; // Always alert the earliest sharp bend ahead first
      }
    }
  }

  if (bestIdx < 0) return null;

  const distanceM = Math.max(5, Math.round(bestDistM));
  const deg = Math.round((bestAbsAngle * 180) / Math.PI);
  const isRight = bestSignedAngle > 0;
  const isHairpin = deg >= 48 || seg.id.includes('cloverleaf');
  const urgency: TurnNotificationUrgency = distanceM <= 88 ? 'imminent' : 'early';

  const title = seg.id.includes('cloverleaf')
    ? `Banked Cloverleaf Loop (${deg}° ${isRight ? 'Right' : 'Left'})`
    : isHairpin
      ? `${isRight ? 'Right' : 'Left'} Hairpin Switchback (${deg}°)`
      : `Sharp ${isRight ? 'Right' : 'Left'} Mountain Bend (${deg}°)`;

  const subtitle = seg.id.includes('cloverleaf')
    ? `Hold ${isRight ? '[D]' : '[A]'} or steer with trackpad along superelevated ramp`
    : `${seg.name} · Brake gently & hold ${isRight ? '[D]' : '[A]'}`;

  const bucket = Math.round(samples[bestIdx].s / 45) * 45;
  const voiceText = seg.id.includes('cloverleaf')
    ? `In ${distanceM} meters, follow banked loop ${isRight ? 'right' : 'left'}.`
    : `In ${distanceM} meters, ${isRight ? 'right' : 'left'} ${
        isHairpin ? 'hairpin switchback' : 'mountain bend'
      }, slow down and steer ${isRight ? 'right' : 'left'}.`;

  return {
    id: `switchback:${seg.id}:${tripDirection}:${bucket}:${isRight ? 'R' : 'L'}`,
    kind: seg.id.includes('cloverleaf') ? 'cloverleaf' : 'switchback',
    urgency,
    direction: isRight ? 'hairpin_right' : 'hairpin_left',
    distanceM,
    title,
    subtitle,
    keyHint: isRight ? 'Steer Right [D]' : 'Steer Left [A]',
    arrowGlyph: isRight ? '↷' : '↶',
    lanes: [
      { arrow: 'left', active: !isRight },
      { arrow: 'right', active: isRight },
    ],
    voiceText,
  };
}

/**
 * Evaluates upcoming ANPR / speed camera enforcement zones along NE-5, NH-152D, KMP, and NH-5.
 */
export function findUpcomingSpeedCamera(
  network: RouteNetwork,
  player: TurnEvaluationInput,
  maxLookaheadM = 320
): NextTurnNotification | null {
  const seg = network.getSegment(player.segmentId);
  let bestZone: SpeedCameraZoneDef | null = null;
  let bestDistM = Infinity;

  for (const zone of SPEED_CAMERA_ZONES) {
    if (zone.segmentId !== player.segmentId) continue;
    const zoneS = zone.t * seg.worldLength;
    const aheadM = (zoneS - player.s) * player.tripDirection;
    if (aheadM >= -12 && aheadM <= maxLookaheadM && aheadM < bestDistM) {
      bestDistM = aheadM;
      bestZone = zone;
    }
  }

  if (!bestZone) return null;

  const distanceM = Math.max(4, Math.round(bestDistM));
  const overspeeding =
    player.speedKmh !== undefined && player.speedKmh > bestZone.speedLimitKmh + 2;
  const urgency: TurnNotificationUrgency =
    overspeeding || distanceM <= 115 ? 'imminent' : 'early';

  return {
    id: `camera:${bestZone.id}:${player.tripDirection}`,
    kind: 'speed_camera',
    urgency,
    direction: 'straight',
    distanceM,
    title: overspeeding
      ? `SPEED CAMERA · SLOW DOWN (${bestZone.speedLimitKmh} km/h)`
      : `Speed Camera Zone · Limit ${bestZone.speedLimitKmh} km/h`,
    subtitle: `${bestZone.name} · ${bestZone.corridor} ANPR Enforcement`,
    keyHint: overspeeding
      ? `Brake to ≤${bestZone.speedLimitKmh} km/h`
      : `Limit ${bestZone.speedLimitKmh} km/h`,
    arrowGlyph: '📷',
    speedLimitKmh: bestZone.speedLimitKmh,
    overspeeding,
    cameraZoneName: bestZone.name,
    voiceText: overspeeding
      ? `Speed camera ahead in ${distanceM} meters. Reduce speed to ${bestZone.speedLimitKmh} kilometers per hour.`
      : distanceM <= 180
        ? `Speed camera zone ahead, limit ${bestZone.speedLimitKmh}.`
        : undefined,
  };
}

/**
 * Evaluates upcoming road junctions, banked cloverleaf ramps, speed camera zones, and sharp hill switchbacks
 * to drive both the visual Next Turn HUD banner and auditory alert chimes.
 */
export function evaluateNextTurnNotification(
  network: RouteNetwork,
  player: TurnEvaluationInput
): NextTurnNotification | null {
  const seg = network.getSegment(player.segmentId);
  const options = player.tripDirection === 1 ? seg.nextOptions : seg.prevOptions;
  const remainingM =
    player.tripDirection === 1 ? seg.worldLength - player.s : player.s;

  let junctionAlert: NextTurnNotification | null = null;
  const hasMultipleChoices = options.length > 1;
  const hasExplicitTurn =
    options.length === 1 &&
    (options[0].direction !== 'straight' ||
      options[0].targetSegmentId.includes('cloverleaf') ||
      seg.id.includes('cloverleaf'));

  const scale = Math.max(1, Math.min(2.2, player.paceScale ?? 1));
  const maxLookahead = MINIMAP_JUNCTION_CONFIG.maxTurnNotificationLookaheadM;
  const junctionLookaheadM = Math.min(maxLookahead, Math.round(270 * scale));
  const switchbackLookaheadM = Math.min(maxLookahead, Math.round(230 * Math.min(1.5, scale)));
  const cameraLookaheadM = Math.min(maxLookahead, Math.round(320 * scale));

  if ((hasMultipleChoices || hasExplicitTurn) && remainingM <= junctionLookaheadM && remainingM >= 2) {
    const distanceM = Math.max(4, Math.round(remainingM));
    const chosen = chooseTargetOption(options, player.steeredDirection);
    if (chosen) {
      const clover = isCloverleafRelated(seg.id, options);
      const urgency: TurnNotificationUrgency = distanceM <= 95 ? 'imminent' : 'early';
      const arrowGlyph =
        chosen.direction === 'left'
          ? '↰'
          : chosen.direction === 'right'
            ? '↱'
            : '↑';
      const keyHint =
        chosen.direction === 'left'
          ? 'Press [A] Left'
          : chosen.direction === 'right'
            ? 'Press [D] Right'
            : 'Keep [W] Straight';

      const lanes: LaneAssistCell[] = [
        {
          arrow: 'left',
          active: chosen.direction === 'left' || options.some((o) => o.direction === 'left' && o.recommended),
        },
        {
          arrow: 'straight',
          active: chosen.direction === 'straight',
        },
        {
          arrow: 'right',
          active: chosen.direction === 'right',
        },
      ];

      junctionAlert = {
        id: `${clover ? 'cloverleaf' : 'junction'}:${seg.id}:${player.tripDirection}:${chosen.targetSegmentId}`,
        kind: clover ? 'cloverleaf' : 'junction',
        urgency,
        direction: chosen.direction,
        distanceM,
        title: clover
          ? `Cloverleaf Transition → ${chosen.label}`
          : `Next Turn → ${chosen.label}`,
        subtitle:
          options.length > 1
            ? formatOptionsList(options)
            : `${keyHint} to merge cleanly`,
        keyHint,
        arrowGlyph,
        optionsSummary: formatOptionsList(options),
        lanes,
        voiceText:
          chosen.direction === 'left'
            ? `In ${distanceM} meters, keep left for ${chosen.label}.`
            : chosen.direction === 'right'
              ? `In ${distanceM} meters, keep right for ${chosen.label}.`
              : `Continue straight toward ${chosen.label}.`,
      };
    }
  }

  const switchbackAlert = findUpcomingSwitchback(
    seg,
    player.s,
    player.tripDirection,
    switchbackLookaheadM
  );
  const cameraAlert = findUpcomingSpeedCamera(network, player, cameraLookaheadM);

  if (junctionAlert && junctionAlert.distanceM <= 95) {
    return junctionAlert;
  }

  if (cameraAlert && (cameraAlert.overspeeding || cameraAlert.distanceM <= 140)) {
    if (!switchbackAlert || switchbackAlert.distanceM > 85) {
      return cameraAlert;
    }
  }

  const candidates = [junctionAlert, switchbackAlert, cameraAlert].filter(
    (item): item is NextTurnNotification => item !== null
  );
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => a.distanceM - b.distanceM);
  if (junctionAlert && junctionAlert.distanceM <= 115) {
    return junctionAlert;
  }
  return candidates[0];
}

/**
 * Audible speed camera radar chimes trigger strictly when approaching an active enforcement
 * zone above the posted speed limit (`overspeeding === true`).
 */
export function shouldPlaySpeedCameraChime(
  alert: Pick<NextTurnNotification, 'overspeeding'> | null | undefined
): boolean {
  return Boolean(alert?.overspeeding);
}
