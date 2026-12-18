import type { HillVisibilityMode, TimeOfDayMode, WeatherMode } from './vehiclePhysics';
import type { SeasonId } from '../world/weatherState';

export type RouteComparisonId = 'kmp_direct' | 'chandigarh_scenic' | 'dehradun_foothills';

export interface RouteComparisonOption {
  id: RouteComparisonId;
  label: string;
  totalDistanceKm: number;
  totalAscentM: number;
  totalDescentM: number;
  estimatedMinutes: number;
  scenicScore: number;
  color: string;
  summary: string;
}

export const ROUTE_COMPARISON_OPTIONS: RouteComparisonOption[] = [
  {
    id: 'kmp_direct',
    label: 'Direct KMP + NH-152D → NH-5',
    totalDistanceKm: 400,
    totalAscentM: 1520,
    totalDescentM: 185,
    estimatedMinutes: 340,
    scenicScore: 86,
    color: '#38bdf8',
    summary: 'High-speed expressway spine via Dwarka Expy, KMP, Trans-Haryana 152D, Zirakpur & Dharampur.',
  },
  {
    id: 'chandigarh_scenic',
    label: 'Chandigarh Grid + Pinjore Gardens',
    totalDistanceKm: 414,
    totalAscentM: 1585,
    totalDescentM: 220,
    estimatedMinutes: 368,
    scenicScore: 95,
    color: '#4ade80',
    summary: 'Loops through Sector 17 Piazza, Rose Garden, Madhya Marg avenues & heritage Pinjore foothills.',
  },
  {
    id: 'dehradun_foothills',
    label: 'Dehradun / Narkanda Crest Remix',
    totalDistanceKm: 465,
    totalAscentM: 2700,
    totalDescentM: 410,
    estimatedMinutes: 445,
    scenicScore: 98,
    color: '#f59e0b',
    summary: 'Extends past Kasauli toward Shimla–Narkanda ridge or branches east to Rajaji Sal forests.',
  },
];

export type ExperimentId =
  | 'kumarhatti_monsoon'
  | 'kasauli_night'
  | 'ev_climb_range'
  | 'zirakpur_jam_remix'
  | 'chandigarh_to_kmp_vista';

export interface ExperimentScenarioDef {
  id: ExperimentId;
  title: string;
  question: string;
  impactSummary: string;
  weatherMode?: WeatherMode;
  season?: SeasonId;
  weatherSeed?: number;
  timeOfDay?: TimeOfDayMode;
  hillVisibility?: HillVisibilityMode;
  speedLimitDeltaKmh?: number;
}

export const EXPERIMENT_SCENARIOS: ExperimentScenarioDef[] = [
  {
    id: 'kumarhatti_monsoon',
    title: 'Kumarhatti Heavy Monsoon',
    question: 'What if heavy rain hits Kumarhatti switchbacks?',
    impactSummary: 'Visibility drops to 180m, road grip falls to 82% wet, wipers sweep continuously.',
    weatherMode: 'monsoon',
    season: 'monsoon',
    hillVisibility: 'near',
  },
  {
    id: 'kasauli_night',
    title: 'Night Hairpin Ascent',
    question: 'What if we climb Kasauli hairpins at 9:30 PM?',
    impactSummary: 'Switches clock to 21:30, activates wide 125° hill beams & fog-dipped reflectors.',
    timeOfDay: 'night',
    hillVisibility: 'far',
  },
  {
    id: 'ev_climb_range',
    title: 'EV Climb Energy Audit',
    question: 'Can a 60 kWh EV complete Gurugram → Kasauli (+1,335m gain)?',
    impactSummary: 'Calculates climbing kWh draw on +6.4% Dharampur & +7.4% Kasauli grades + charger stops.',
    hillVisibility: 'far',
  },
  {
    id: 'zirakpur_jam_remix',
    title: 'Zirakpur Bottleneck Remix',
    question: 'What if Zirakpur flyover is jammed (+35 min) and we route via Chandigarh grid?',
    impactSummary: 'Routes west via Sector 17 / Madhya Marg scenic grid (+14 km, +95 scenic score).',
    weatherMode: 'auto',
    hillVisibility: 'far',
  },
  {
    id: 'chandigarh_to_kmp_vista',
    title: 'Visualize KMP / Delhi from CHD',
    question: 'How would KMP & Delhi look looking South from Chandigarh (322m ASL)?',
    impactSummary: 'Computes Earth curvature (~4.5 km drop over 240 km) + queries Gemini skyline vista.',
    hillVisibility: 'far',
  },
];

export interface EvJourneySimulationResult {
  batteryCapacityKwh: number;
  remainingRangeKm: number;
  remainingBatteryPct: number;
  recommendedStops: string[];
  gradeEnergyPenaltyPct: number;
  canReachWithoutStop: boolean;
  summary: string;
}

export function simulateEvCorridorJourney(
  currentKm: number,
  currentElevationM: number,
  targetKm = 400,
  targetElevationM = 1560,
  batteryCapacityKwh = 60,
  startingSocPct = 92
): EvJourneySimulationResult {
  const remainingKm = Math.max(0, targetKm - currentKm);
  const netClimbM = Math.max(0, targetElevationM - currentElevationM);
  // Base 0.165 kWh/km on highway + extra potential-energy draw (~0.0072 kWh per m climb including drivetrain inefficiency)
  const baseKwhNeeded = remainingKm * 0.165;
  const climbKwhNeeded = netClimbM * 0.0072;
  const totalKwhNeeded = baseKwhNeeded + climbKwhNeeded;
  const availableKwh = (startingSocPct / 100) * batteryCapacityKwh;
  const remainingKwh = availableKwh - totalKwhNeeded;
  const remainingBatteryPct = Math.round((remainingKwh / batteryCapacityKwh) * 100);
  const gradeEnergyPenaltyPct =
    totalKwhNeeded > 0 ? Math.round((climbKwhNeeded / totalKwhNeeded) * 100) : 0;

  const recommendedStops: string[] = [];
  if (currentKm < 195) recommendedStops.push('Karnal / Gharaunda Fast Charger (120 kW)');
  if (currentKm < 335) recommendedStops.push('Zirakpur / Panchkula DC Hub (60 kW)');

  const canReachWithoutStop = remainingBatteryPct >= 14;
  return {
    batteryCapacityKwh,
    remainingRangeKm: Math.round(remainingKm),
    remainingBatteryPct,
    recommendedStops: canReachWithoutStop ? ['Direct arrival feasible (no stop needed)'] : recommendedStops,
    gradeEnergyPenaltyPct,
    canReachWithoutStop,
    summary: canReachWithoutStop
      ? `60 kWh EV arrives at Tata Myst with ~${remainingBatteryPct}% SoC (${gradeEnergyPenaltyPct}% energy spent climbing Dharampur/Kasauli).`
      : `Needs 1 top-up at ${recommendedStops[0] ?? 'Zirakpur DC Hub'} (+18 min) because +${Math.round(netClimbM)}m climb consumes ${gradeEnergyPenaltyPct}% of remaining energy.`,
  };
}

export interface ChandigarhDelhiVistaAnalysis {
  distanceKm: number;
  chandigarhElevM: number;
  kmpElevM: number;
  earthCurvatureDropM: number;
  bearingDeg: number;
  headline: string;
  explanation: string;
}

export function computeChandigarhToKmpVista(): ChandigarhDelhiVistaAnalysis {
  const distanceKm = 240;
  const earthRadiusKm = 6371;
  // Approximate geometric curvature drop h = d^2 / (2R)
  const earthCurvatureDropM = Math.round(((distanceKm * distanceKm) / (2 * earthRadiusKm)) * 1000);
  return {
    distanceKm,
    chandigarhElevM: 322,
    kmpElevM: 224,
    earthCurvatureDropM,
    bearingDeg: 176,
    headline: 'Looking South from Chandigarh toward KMP & Delhi (~240 km)',
    explanation: `From Chandigarh Sector 17 (322m ASL) looking south at bearing 176° S, KMP Expressway & Delhi lie ~${distanceKm} km away across flat Indo-Gangetic alluvium (~224m ASL). Because Earth’s curvature drops ~${earthCurvatureDropM.toLocaleString()} meters over 240 km, Delhi & KMP sit miles below the true geometric horizon—even on a crystal-clear day, only atmospheric haze and the opposite Shivalik mountains north (not Delhi) frame Chandigarh’s skyline.`,
  };
}
