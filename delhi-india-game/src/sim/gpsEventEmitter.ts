import { computeHaversineKm, GpsReading } from '../world/routeGraph';
import { toSpokenPlaceNames } from '../audio/placePronunciation';

export type GpsExitStage = 'approach' | 'imminent';

export interface GpsExitMilestone {
  id: string;
  label: string;
  voicePrompt: string;
  approachVoicePrompt?: string;
  imminentVoicePrompt?: string;
  lat: number;
  lon: number;
  approachRadiusKm: number;
  imminentRadiusKm: number;
  segmentHints?: string[];
}

export interface GpsExitAlert {
  milestone: GpsExitMilestone;
  stage: GpsExitStage;
  distanceKm: number;
  spokenMessage: string;
}

export const CORRIDOR_GPS_EXITS: GpsExitMilestone[] = [
  {
    id: 'exit_dwarka_uer2',
    label: 'Exit 4 · UER II Merge Interchange',
    voicePrompt: 'Keep left to merge onto UER II.',
    approachVoicePrompt: 'In 800 meters, keep left to merge onto UER II.',
    imminentVoicePrompt: 'Take Exit 4 now onto UER II elevated interchange.',
    lat: 28.532,
    lon: 76.972,
    approachRadiusKm: 0.9,
    imminentRadiusKm: 0.25,
  },
  {
    id: 'exit_kmp_ne5',
    label: 'EXIT E-09 · KMP / Delhi–Katra NE-5 Cloverleaf',
    voicePrompt: 'Take Exit E-09 for KMP and Delhi Katra NE-5.',
    approachVoicePrompt: 'In 800 meters, take Exit E-09 for KMP and Delhi Katra NE-5.',
    imminentVoicePrompt: 'Take Exit E-09 now onto the NE-5 cloverleaf ramp.',
    lat: 28.838,
    lon: 76.824,
    approachRadiusKm: 0.9,
    imminentRadiusKm: 0.25,
  },
  {
    id: 'exit_ambala_cantt_flyover',
    label: 'Ambala Cantt Flyover · NH-44 / NH-152',
    voicePrompt: 'Keep right for the Ambala Cantt flyover toward Chandigarh.',
    approachVoicePrompt: 'In 800 meters, keep right for the Ambala Cantt elevated flyover.',
    imminentVoicePrompt: 'Keep right now onto the Ambala Cantt flyover toward Zirakpur.',
    lat: 30.335,
    lon: 76.842,
    approachRadiusKm: 0.9,
    imminentRadiusKm: 0.25,
  },
  {
    id: 'exit_zirakpur_corridor',
    label: 'Zirakpur Elevated Corridor · Chandigarh Split',
    voicePrompt: 'Keep left for Chandigarh Dakshin Marg or stay straight for Zirakpur elevated corridor.',
    approachVoicePrompt: 'In 800 meters, prepare for the Zirakpur elevated corridor split.',
    imminentVoicePrompt: 'Keep left for Chandigarh avenues or stay elevated for NH-5.',
    lat: 30.6425,
    lon: 76.8173,
    approachRadiusKm: 0.9,
    imminentRadiusKm: 0.25,
  },
  {
    id: 'exit_chd_sec17_chowk',
    label: 'Sector 17 Chowk · Jan Marg Roundabout',
    voicePrompt: 'At the Sector 17 Chowk, take the third exit.',
    approachVoicePrompt: 'In 800 meters, approach the Sector 17 Chowk roundabout.',
    imminentVoicePrompt: 'At the Sector 17 Chowk, take the third exit onto Jan Marg.',
    lat: 30.7398,
    lon: 76.7827,
    approachRadiusKm: 0.9,
    imminentRadiusKm: 0.25,
  },
  {
    id: 'exit_pinjore_nh5',
    label: 'Pinjore–Parwanoo Bypass · NH-5 Exit 4',
    voicePrompt: 'Keep left for NH-5 toward Kasauli.',
    approachVoicePrompt: 'In 800 meters, keep left for NH-5 toward Parwanoo and Kasauli.',
    imminentVoicePrompt: 'Take Exit 4 now for NH-5 toward Kasauli.',
    lat: 30.805,
    lon: 76.912,
    approachRadiusKm: 0.9,
    imminentRadiusKm: 0.25,
  },
  {
    id: 'exit_kumarhatti_switchback',
    label: 'Kumarhatti NH-5 Split · Solan / Kasauli Ridge',
    voicePrompt: 'Stay straight on NH-5 for Solan and Shimla, or keep left for Kasauli Heritage Ridge.',
    approachVoicePrompt: 'In 800 meters at Kumarhatti, keep straight for NH-5 or bear left for Kasauli Ridge.',
    imminentVoicePrompt: 'At Kumarhatti split: keep straight for continuous NH-5, or turn left for Kasauli Ridge.',
    lat: 30.892,
    lon: 76.994,
    approachRadiusKm: 0.9,
    imminentRadiusKm: 0.25,
  },
  {
    id: 'exit_kasauli_ridge',
    label: 'Kasauli Sunset Point & Heritage Mall (1,820 m)',
    voicePrompt: 'Arriving at Kasauli Heritage Ridge and Sunset Point among pine and mist.',
    approachVoicePrompt: 'In 800 meters, arriving at Kasauli Sunset Ridge.',
    imminentVoicePrompt: 'You have arrived at Kasauli Heritage Ridge.',
    lat: 30.8984,
    lon: 76.9652,
    approachRadiusKm: 0.85,
    imminentRadiusKm: 0.25,
  },
  {
    id: 'exit_tata_myst_gate',
    label: 'Tata Myst Sanctuary · Optional Estate Spur',
    voicePrompt: 'Arriving at Tata Myst pine sanctuary in Kasauli.',
    approachVoicePrompt: 'In 800 meters, arriving at Tata Myst pine sanctuary.',
    imminentVoicePrompt: 'You have arrived at Tata Myst Kasauli.',
    lat: 30.8443,
    lon: 77.0444,
    approachRadiusKm: 0.85,
    imminentRadiusKm: 0.22,
  },
];

export class GpsEventEmitter extends EventTarget {
  private firedKeys = new Set<string>();
  private milestones: GpsExitMilestone[];

  constructor(milestones: GpsExitMilestone[] = CORRIDOR_GPS_EXITS) {
    super();
    this.milestones = milestones;
  }

  reset(): void {
    this.firedKeys.clear();
  }

  evaluate(
    gps: GpsReading,
    _speedKmh: number,
    segmentId?: string,
    paceScale = 1
  ): GpsExitAlert | null {
    const effectiveApproachFactor = Math.max(1, (paceScale - 1) * 0.45 + 1);
    for (const m of this.milestones) {
      if (m.segmentHints && segmentId && !m.segmentHints.includes(segmentId)) {
        continue;
      }
      const distKm = computeHaversineKm(gps.lat, gps.lon, m.lat, m.lon);
      const approachRadiusKm = Math.min(1.5, m.approachRadiusKm * effectiveApproachFactor);
      let stage: GpsExitStage | null = null;
      if (distKm <= m.imminentRadiusKm) {
        stage = 'imminent';
      } else if (distKm <= approachRadiusKm) {
        stage = 'approach';
      }
      if (!stage) continue;

      const key = `${m.id}:${stage}`;
      if (this.firedKeys.has(key)) continue;
      this.firedKeys.add(key);

      const distLabel =
        distKm < 1
          ? `${Math.max(50, Math.round(distKm * 1000))} meters`
          : `${distKm.toFixed(1)} km`;
      const spokenMessage =
        stage === 'imminent'
          ? m.imminentVoicePrompt ?? `Now in ${distLabel}: ${m.voicePrompt}`
          : m.approachVoicePrompt ?? `In ${distLabel}: ${m.voicePrompt}`;

      const alert: GpsExitAlert = {
        milestone: m,
        stage,
        distanceKm: Number(distKm.toFixed(2)),
        spokenMessage,
      };
      this.dispatchEvent(new CustomEvent<GpsExitAlert>('exit-alert', { detail: alert }));
      return alert;
    }
    return null;
  }
}

let pendingVoiceSlot: { message: string; enabled: boolean } | null = null;

export function resetVoiceGuidanceQueue(): void {
  pendingVoiceSlot = null;
}

function selectPreferredEnglishVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | null {
  try {
    const voices = synth.getVoices?.() ?? [];
    if (voices.length === 0) return null;
    return (
      voices.find((v) => v.lang.toLowerCase().startsWith('en-in')) ??
      voices.find((v) => v.lang.toLowerCase().startsWith('en-gb')) ??
      voices.find((v) => v.lang.toLowerCase().startsWith('en')) ??
      null
    );
  } catch {
    return null;
  }
}

export function speakGpsExitAlert(alert: GpsExitAlert, enabled: boolean): boolean {
  return speakTurnVoiceGuidance(
    alert.spokenMessage,
    enabled,
    alert.stage === 'imminent' ? 'urgent' : 'normal'
  );
}

export function speakTurnVoiceGuidance(
  message: string,
  enabled: boolean,
  priority: 'normal' | 'urgent' = 'normal'
): boolean {
  if (!enabled || !message.trim()) return false;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }
  try {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return false;

    if (priority === 'urgent') {
      pendingVoiceSlot = null;
      synth.cancel();
    } else if (synth.speaking || synth.pending) {
      pendingVoiceSlot = { message, enabled };
      return true;
    }

    const utter = new SpeechSynthesisUtterance(toSpokenPlaceNames(message));
    const voice = selectPreferredEnglishVoice(synth);
    if (voice) utter.voice = voice;
    utter.rate = 1.04;
    utter.pitch = 1.0;
    utter.volume = 0.86;
    utter.onend = () => {
      if (pendingVoiceSlot) {
        const next = pendingVoiceSlot;
        pendingVoiceSlot = null;
        speakTurnVoiceGuidance(next.message, next.enabled, 'normal');
      }
    };
    utter.onerror = () => {
      pendingVoiceSlot = null;
    };
    synth.speak(utter);
    return true;
  } catch {
    return false;
  }
}
