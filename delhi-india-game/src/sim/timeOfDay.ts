import * as THREE from 'three';
import type { TimeOfDayMode, WeatherMode } from './vehiclePhysics';
import type { LiveShivalikWeather, SkyDomeTheme } from '../world/weatherState';

/**
 * Strictly locked simulation time scale:
 * 1.5 real-world minutes (90 real seconds) = 1 in-game hour.
 * A 6-hour drive (e.g. 5:00 PM -> 11:00 PM) takes 6 * 90s = 540s (9.0 real minutes).
 */
export const REAL_SECONDS_PER_GAME_HOUR = 90;
export const GAME_MINUTES_PER_REAL_SECOND = 60 / REAL_SECONDS_PER_GAME_HOUR; // 0.6667 min/s (40 in-game sec per real sec)

/**
 * Default start hour: 2:30 PM (14.5) so initial drive matches the bright peaceful green
 * atmosphere of the reference photos, and a 6-hour drive (9 real min) smoothly progresses
 * through golden hour (5:00 PM) -> sunset dusk (6:30 PM) -> highway night (8:30 PM).
 */
export const DEFAULT_START_TIME_HOURS = 14.5;

export interface ContinuousLightingKeyframe {
  hour: number;
  elevDeg: number;
  azimDeg: number;
  fogHex: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  dirColor: number;
  dirIntensity: number;
  envIntensity: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
  lampBoost: number;
  coneOpacity: number;
  signGlow: number;
  exposure: number;
  zenithHex: number;
  midSkyHex: number;
  horizonHex: number;
  cloudColorHex: number;
  cloudShadowHex: number;
  cloudCoverage: number;
  mistDensity: number;
  starVisibility: number;
  sunGlowHex: number;
  sunGlowStrength: number;
  skyDomeOpacity: number;
}

export interface ContinuousLightingResult {
  hours: number;
  presetMode: TimeOfDayMode;
  elevDeg: number;
  azimDeg: number;
  fogHex: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  dirColor: number;
  dirIntensity: number;
  envIntensity: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
  lampBoost: number;
  coneOpacity: number;
  signGlow: number;
  exposure: number;
  headlightsOn: boolean;
  skyDomeTheme: SkyDomeTheme;
  skyDomeOpacity: number;
}

const KEYFRAMES: ContinuousLightingKeyframe[] = [
  {
    hour: 0.0, // Midnight
    elevDeg: -14.0,
    azimDeg: 255,
    fogHex: 0x050a16,
    fogDensity: 0.00094,
    hemiSky: 0x16294a,
    hemiGround: 0x03050c,
    hemiIntensity: 0.16,
    dirColor: 0x4b7ec4,
    dirIntensity: 0.18,
    envIntensity: 0.04,
    turbidity: 2.5,
    rayleigh: 0.8,
    mie: 0.005,
    mieG: 0.78,
    lampBoost: 4.2,
    coneOpacity: 0.135,
    signGlow: 0.74,
    exposure: 0.94,
    zenithHex: 0x030816,
    midSkyHex: 0x0b162d,
    horizonHex: 0x172642,
    cloudColorHex: 0x1e293b,
    cloudShadowHex: 0x0f172a,
    cloudCoverage: 0.24,
    mistDensity: 0.18,
    starVisibility: 0.94,
    sunGlowHex: 0x93c5fd,
    sunGlowStrength: 0.1,
    skyDomeOpacity: 1.0,
  },
  {
    hour: 4.5, // Pre-dawn astronomical twilight
    elevDeg: -4.0,
    azimDeg: 118,
    fogHex: 0x161d33,
    fogDensity: 0.00086,
    hemiSky: 0x3b4d78,
    hemiGround: 0x0b101d,
    hemiIntensity: 0.28,
    dirColor: 0x7a96cc,
    dirIntensity: 0.34,
    envIntensity: 0.12,
    turbidity: 5.5,
    rayleigh: 1.9,
    mie: 0.012,
    mieG: 0.82,
    lampBoost: 3.1,
    coneOpacity: 0.095,
    signGlow: 0.56,
    exposure: 0.95,
    zenithHex: 0x0d1b36,
    midSkyHex: 0x263554,
    horizonHex: 0x4a5275,
    cloudColorHex: 0x475569,
    cloudShadowHex: 0x1e293b,
    cloudCoverage: 0.3,
    mistDensity: 0.28,
    starVisibility: 0.55,
    sunGlowHex: 0xa5b4fc,
    sunGlowStrength: 0.24,
    skyDomeOpacity: 0.98,
  },
  {
    hour: 6.0, // Dawn rose-gold sunrise
    elevDeg: 4.5,
    azimDeg: 132,
    fogHex: 0xd2a8bc,
    fogDensity: 0.00068,
    hemiSky: 0xfbcfe8,
    hemiGround: 0x2d2438,
    hemiIntensity: 0.72,
    dirColor: 0xfda4af,
    dirIntensity: 1.55,
    envIntensity: 0.38,
    turbidity: 9.2,
    rayleigh: 3.1,
    mie: 0.022,
    mieG: 0.86,
    lampBoost: 1.55,
    coneOpacity: 0.048,
    signGlow: 0.28,
    exposure: 0.97,
    zenithHex: 0x314a76,
    midSkyHex: 0x8f6b82,
    horizonHex: 0xf5b8b8,
    cloudColorHex: 0xfde2e4,
    cloudShadowHex: 0x7f5e76,
    cloudCoverage: 0.38,
    mistDensity: 0.38,
    starVisibility: 0.05,
    sunGlowHex: 0xfca5a5,
    sunGlowStrength: 0.62,
    skyDomeOpacity: 0.94,
  },
  {
    hour: 8.5, // Peaceful crisp morning
    elevDeg: 26.0,
    azimDeg: 144,
    fogHex: 0xc2d8ea,
    fogDensity: 0.00048,
    hemiSky: 0xdbeafe,
    hemiGround: 0x4b5e3c,
    hemiIntensity: 1.24,
    dirColor: 0xfff3d6,
    dirIntensity: 2.18,
    envIntensity: 0.74,
    turbidity: 4.6,
    rayleigh: 1.8,
    mie: 0.007,
    mieG: 0.8,
    lampBoost: 0.22,
    coneOpacity: 0,
    signGlow: 0.14,
    exposure: 1.03,
    zenithHex: 0x326fb8,
    midSkyHex: 0x76acd8,
    horizonHex: 0xd0e2ef,
    cloudColorHex: 0xf8fafc,
    cloudShadowHex: 0xb4c7d9,
    cloudCoverage: 0.32,
    mistDensity: 0.22,
    starVisibility: 0,
    sunGlowHex: 0xfef3c7,
    sunGlowStrength: 0.44,
    skyDomeOpacity: 0.92,
  },
  {
    hour: 12.5, // Midday peaceful sun
    elevDeg: 48.0,
    azimDeg: 162,
    fogHex: 0xc2d8eb,
    fogDensity: 0.00042,
    hemiSky: 0xe0f2fe,
    hemiGround: 0x4f6340,
    hemiIntensity: 1.42,
    dirColor: 0xfff6df,
    dirIntensity: 2.42,
    envIntensity: 0.84,
    turbidity: 3.8,
    rayleigh: 1.45,
    mie: 0.005,
    mieG: 0.78,
    lampBoost: 0.16,
    coneOpacity: 0,
    signGlow: 0.12,
    exposure: 1.05,
    zenithHex: 0x2b6ab5,
    midSkyHex: 0x79aedb,
    horizonHex: 0xd2e4f0,
    cloudColorHex: 0xf8fafc,
    cloudShadowHex: 0xb8cadb,
    cloudCoverage: 0.3,
    mistDensity: 0.18,
    starVisibility: 0,
    sunGlowHex: 0xfef9c3,
    sunGlowStrength: 0.36,
    skyDomeOpacity: 0.92,
  },
  {
    hour: 16.0, // Late afternoon serene light (reference Street View mood)
    elevDeg: 22.0,
    azimDeg: 186,
    fogHex: 0xc8d8e6,
    fogDensity: 0.00046,
    hemiSky: 0xffeccf,
    hemiGround: 0x4b5c3b,
    hemiIntensity: 1.18,
    dirColor: 0xffe4b8,
    dirIntensity: 2.24,
    envIntensity: 0.68,
    turbidity: 6.2,
    rayleigh: 2.2,
    mie: 0.011,
    mieG: 0.82,
    lampBoost: 0.35,
    coneOpacity: 0,
    signGlow: 0.15,
    exposure: 1.02,
    zenithHex: 0x3569ad,
    midSkyHex: 0x85a9cf,
    horizonHex: 0xdfded8,
    cloudColorHex: 0xfff7ed,
    cloudShadowHex: 0xb9becc,
    cloudCoverage: 0.36,
    mistDensity: 0.24,
    starVisibility: 0,
    sunGlowHex: 0xfde68a,
    sunGlowStrength: 0.48,
    skyDomeOpacity: 0.92,
  },
  {
    hour: 17.25, // Golden Hour sunset warm amber glow (5:15 PM departure mood)
    elevDeg: 6.2,
    azimDeg: 198,
    fogHex: 0xd99b66,
    fogDensity: 0.00062,
    hemiSky: 0xfcd34d,
    hemiGround: 0x452d1a,
    hemiIntensity: 0.88,
    dirColor: 0xffa245,
    dirIntensity: 2.28,
    envIntensity: 0.44,
    turbidity: 10.8,
    rayleigh: 3.5,
    mie: 0.023,
    mieG: 0.88,
    lampBoost: 1.08,
    coneOpacity: 0.024,
    signGlow: 0.24,
    exposure: 0.98,
    zenithHex: 0x2e4975,
    midSkyHex: 0x8d5b74,
    horizonHex: 0xf59e66,
    cloudColorHex: 0xfed7aa,
    cloudShadowHex: 0x7c4e66,
    cloudCoverage: 0.44,
    mistDensity: 0.34,
    starVisibility: 0.04,
    sunGlowHex: 0xfb923c,
    sunGlowStrength: 0.74,
    skyDomeOpacity: 0.94,
  },
  {
    hour: 18.6, // Blue Hour Dusk (6:36 PM)
    elevDeg: 0.8,
    azimDeg: 210,
    fogHex: 0x2c3254,
    fogDensity: 0.00078,
    hemiSky: 0x6366f1,
    hemiGround: 0x111827,
    hemiIntensity: 0.44,
    dirColor: 0xf97316,
    dirIntensity: 0.72,
    envIntensity: 0.21,
    turbidity: 12.0,
    rayleigh: 4.0,
    mie: 0.032,
    mieG: 0.9,
    lampBoost: 2.85,
    coneOpacity: 0.085,
    signGlow: 0.48,
    exposure: 0.95,
    zenithHex: 0x162242,
    midSkyHex: 0x433b68,
    horizonHex: 0x9b5a68,
    cloudColorHex: 0x94798c,
    cloudShadowHex: 0x2c2c48,
    cloudCoverage: 0.38,
    mistDensity: 0.36,
    starVisibility: 0.38,
    sunGlowHex: 0xf97316,
    sunGlowStrength: 0.36,
    skyDomeOpacity: 0.97,
  },
  {
    hour: 20.25, // Night onset (8:15 PM)
    elevDeg: -8.0,
    azimDeg: 235,
    fogHex: 0x050914,
    fogDensity: 0.00092,
    hemiSky: 0x16294a,
    hemiGround: 0x03050c,
    hemiIntensity: 0.16,
    dirColor: 0x4b7ec4,
    dirIntensity: 0.18,
    envIntensity: 0.04,
    turbidity: 2.5,
    rayleigh: 0.8,
    mie: 0.005,
    mieG: 0.78,
    lampBoost: 4.2,
    coneOpacity: 0.13,
    signGlow: 0.72,
    exposure: 0.94,
    zenithHex: 0x030816,
    midSkyHex: 0x0b162d,
    horizonHex: 0x182947,
    cloudColorHex: 0x1e293b,
    cloudShadowHex: 0x0f172a,
    cloudCoverage: 0.24,
    mistDensity: 0.18,
    starVisibility: 0.92,
    sunGlowHex: 0x93c5fd,
    sunGlowStrength: 0.12,
    skyDomeOpacity: 1.0,
  },
  {
    hour: 24.0, // Midnight wrap
    elevDeg: -14.0,
    azimDeg: 255,
    fogHex: 0x050a16,
    fogDensity: 0.00094,
    hemiSky: 0x16294a,
    hemiGround: 0x03050c,
    hemiIntensity: 0.16,
    dirColor: 0x4b7ec4,
    dirIntensity: 0.18,
    envIntensity: 0.04,
    turbidity: 2.5,
    rayleigh: 0.8,
    mie: 0.005,
    mieG: 0.78,
    lampBoost: 4.2,
    coneOpacity: 0.135,
    signGlow: 0.74,
    exposure: 0.94,
    zenithHex: 0x030816,
    midSkyHex: 0x0b162d,
    horizonHex: 0x172642,
    cloudColorHex: 0x1e293b,
    cloudShadowHex: 0x0f172a,
    cloudCoverage: 0.24,
    mistDensity: 0.18,
    starVisibility: 0.94,
    sunGlowHex: 0x93c5fd,
    sunGlowStrength: 0.1,
    skyDomeOpacity: 1.0,
  },
];

const _colA = new THREE.Color();
const _colB = new THREE.Color();

function lerpColorHex(hexA: number, hexB: number, t: number): number {
  _colA.setHex(hexA);
  _colB.setHex(hexB);
  return _colA.lerp(_colB, t).getHex();
}

function toHexString(hex: number): string {
  return `#${(hex >>> 0).toString(16).padStart(6, '0')}`;
}

export function normalizeTimeHours(hours: number): number {
  if (!Number.isFinite(hours)) return DEFAULT_START_TIME_HOURS;
  const mod = hours % 24;
  return mod < 0 ? mod + 24 : mod;
}

export function advanceTimeOfDayHours(hours: number, realDtSeconds: number): number {
  const dt = Math.max(0, realDtSeconds);
  return normalizeTimeHours(hours + dt / REAL_SECONDS_PER_GAME_HOUR);
}

/**
 * Formats fractional 24h hours into human-readable AM/PM clock (e.g., "5:00 PM", "11:08 PM", "12:15 AM").
 */
export function formatClockAmPm(hours: number): string {
  const norm = normalizeTimeHours(hours);
  const totalMinutes = Math.floor(norm * 60) % (24 * 60);
  const h24 = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mins.toString().padStart(2, '0')} ${period}`;
}

/**
 * Formats fractional hours in HH:MM (24h) or HHMM military format.
 */
export function formatClock24h(hours: number): string {
  const norm = normalizeTimeHours(hours);
  const totalMinutes = Math.floor(norm * 60) % (24 * 60);
  const h24 = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${h24.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
}

export function presetModeToTimeHours(mode: TimeOfDayMode): number {
  switch (mode) {
    case 'dawn':
      return 6.0;
    case 'day':
      return 12.5;
    case 'golden':
      return 17.0;
    case 'dusk':
      return 18.5;
    case 'night':
      return 21.5;
  }
}

export function timeHoursToPresetMode(hours: number): TimeOfDayMode {
  const h = normalizeTimeHours(hours);
  if (h >= 5.25 && h < 7.5) return 'dawn';
  if (h >= 7.5 && h < 16.5) return 'day';
  if (h >= 16.5 && h < 18.0) return 'golden';
  if (h >= 18.0 && h < 19.6) return 'dusk';
  return 'night';
}

/**
 * Parses `/time set ...` strings ("1700", "5pm", "5:30pm", "18:45", "11am", "17.5", "golden", "night")
 * into fractional hours [0..24) or null if invalid.
 */
export function parseTimeCommandValue(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s === 'dawn' || s === 'sunrise') return 6.0;
  if (s === 'day' || s === 'noon' || s === 'midday') return 12.5;
  if (s === 'golden' || s === 'sunset' || s === 'evening') return 17.0;
  if (s === 'dusk' || s === 'twilight') return 18.5;
  if (s === 'night' || s === 'midnight') return 22.0;

  const amPmMatch = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if (amPmMatch) {
    let h = parseInt(amPmMatch[1], 10);
    const m = amPmMatch[2] ? parseInt(amPmMatch[2], 10) : 0;
    if (h < 1 || h > 12 || m < 0 || m >= 60) return null;
    if (amPmMatch[3] === 'am') {
      h = h === 12 ? 0 : h;
    } else {
      h = h === 12 ? 12 : h + 12;
    }
    return normalizeTimeHours(h + m / 60);
  }

  const colonMatch = s.match(/^(\d{1,2}):(\d{2})$/);
  if (colonMatch) {
    const h = parseInt(colonMatch[1], 10);
    const m = parseInt(colonMatch[2], 10);
    if (h < 0 || h > 24 || m < 0 || m >= 60) return null;
    return normalizeTimeHours(h + m / 60);
  }

  const num = Number(s);
  if (!Number.isFinite(num) || num < 0) return null;
  if (num <= 24) {
    return normalizeTimeHours(num);
  }
  if (num <= 2400) {
    const hhmm = Math.round(num);
    const h = Math.floor(hhmm / 100);
    const m = hhmm % 100;
    if (h > 24 || m >= 60) return null;
    return normalizeTimeHours(h + m / 60);
  }
  return null;
}

export function evaluateContinuousTimeLighting(
  rawHours: number,
  weather: WeatherMode,
  altitudeFactor = 0,
  liveWeather?: LiveShivalikWeather | null
): ContinuousLightingResult {
  const hours = normalizeTimeHours(rawHours);
  let k0 = KEYFRAMES[0];
  let k1 = KEYFRAMES[KEYFRAMES.length - 1];
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (hours >= KEYFRAMES[i].hour && hours <= KEYFRAMES[i + 1].hour) {
      k0 = KEYFRAMES[i];
      k1 = KEYFRAMES[i + 1];
      break;
    }
  }
  const span = Math.max(0.0001, k1.hour - k0.hour);
  const rawT = THREE.MathUtils.clamp((hours - k0.hour) / span, 0, 1);
  // Smoothstep for silky continuous sky/shadow/light transitions
  const t = rawT * rawT * (3 - 2 * rawT);

  const elevDeg = THREE.MathUtils.lerp(k0.elevDeg, k1.elevDeg, t);
  const azimDeg = THREE.MathUtils.lerp(k0.azimDeg, k1.azimDeg, t);
  const hillFogAdd =
    altitudeFactor *
    THREE.MathUtils.lerp(0.00022, 0.00018, THREE.MathUtils.clamp(elevDeg / 45, 0, 1));
  let fogHex = lerpColorHex(k0.fogHex, k1.fogHex, t);
  // Subtle crisp blue mountain haze uplift in clear daytime hills
  if (elevDeg > 12 && altitudeFactor > 0.35 && weather === 'summer') {
    fogHex = lerpColorHex(fogHex, 0xaecae6, 0.32 * altitudeFactor);
  }
  const fogDensity = THREE.MathUtils.lerp(k0.fogDensity, k1.fogDensity, t) + hillFogAdd;
  const hemiSky = lerpColorHex(k0.hemiSky, k1.hemiSky, t);
  const hemiGround = lerpColorHex(k0.hemiGround, k1.hemiGround, t);
  const hemiIntensity = THREE.MathUtils.lerp(k0.hemiIntensity, k1.hemiIntensity, t);
  const dirColor = lerpColorHex(k0.dirColor, k1.dirColor, t);
  const dirIntensity = THREE.MathUtils.lerp(k0.dirIntensity, k1.dirIntensity, t);
  const envIntensity = THREE.MathUtils.lerp(k0.envIntensity, k1.envIntensity, t);
  const turbidity = THREE.MathUtils.lerp(k0.turbidity, k1.turbidity, t);
  const rayleigh = THREE.MathUtils.lerp(k0.rayleigh, k1.rayleigh, t);
  const mie = THREE.MathUtils.lerp(k0.mie, k1.mie, t);
  const mieG = THREE.MathUtils.lerp(k0.mieG, k1.mieG, t);
  const lampBoost = THREE.MathUtils.lerp(k0.lampBoost, k1.lampBoost, t);
  const coneOpacity = THREE.MathUtils.lerp(k0.coneOpacity, k1.coneOpacity, t);
  const signGlow = THREE.MathUtils.lerp(k0.signGlow, k1.signGlow, t);
  const exposure = THREE.MathUtils.lerp(k0.exposure, k1.exposure, t);

  let zenithHex = lerpColorHex(k0.zenithHex, k1.zenithHex, t);
  let midSkyHex = lerpColorHex(k0.midSkyHex, k1.midSkyHex, t);
  let horizonHex = lerpColorHex(k0.horizonHex, k1.horizonHex, t);
  let cloudColorHex = lerpColorHex(k0.cloudColorHex, k1.cloudColorHex, t);
  let cloudShadowHex = lerpColorHex(k0.cloudShadowHex, k1.cloudShadowHex, t);
  let cloudCoverage = THREE.MathUtils.lerp(k0.cloudCoverage, k1.cloudCoverage, t);
  let mistDensity =
    THREE.MathUtils.lerp(k0.mistDensity, k1.mistDensity, t) + altitudeFactor * 0.18;
  let starVisibility = THREE.MathUtils.lerp(k0.starVisibility, k1.starVisibility, t);
  let sunGlowHex = lerpColorHex(k0.sunGlowHex, k1.sunGlowHex, t);
  let sunGlowStrength = THREE.MathUtils.lerp(k0.sunGlowStrength, k1.sunGlowStrength, t);
  const skyDomeOpacity = THREE.MathUtils.lerp(k0.skyDomeOpacity, k1.skyDomeOpacity, t);

  if (weather === 'monsoon') {
    const nightWeight = THREE.MathUtils.clamp((10 - elevDeg) / 18, 0, 1);
    zenithHex = lerpColorHex(0x4b5a6e, 0x0b1322, nightWeight);
    midSkyHex = lerpColorHex(0x6c7c8e, 0x172338, nightWeight);
    horizonHex = lerpColorHex(0x9aa8b6, 0x273549, nightWeight);
    cloudColorHex = lerpColorHex(0x7b8b9c, 0x334155, nightWeight);
    cloudShadowHex = lerpColorHex(0x3e4c5c, 0x0f172a, nightWeight);
    cloudCoverage = Math.max(cloudCoverage, 0.84);
    mistDensity = Math.max(mistDensity, 0.65 + altitudeFactor * 0.22);
    starVisibility *= 0.14;
    sunGlowStrength *= 0.25;
  } else if (weather === 'winter') {
    const nightWeight = THREE.MathUtils.clamp((8 - elevDeg) / 16, 0, 1);
    zenithHex = lerpColorHex(0x8aa4be, 0x10182b, nightWeight);
    midSkyHex = lerpColorHex(0xb4c6d6, 0x1e2c44, nightWeight);
    horizonHex = lerpColorHex(0xdbe4ed, 0x2f3e59, nightWeight);
    cloudColorHex = lerpColorHex(0xd5dfe8, 0x3b4860, nightWeight);
    cloudShadowHex = lerpColorHex(0x94a3b8, 0x111a2c, nightWeight);
    cloudCoverage = Math.max(cloudCoverage, 0.62);
    mistDensity = Math.max(mistDensity, 0.82);
    starVisibility *= 0.18;
    sunGlowStrength *= 0.45;
  } else if (weather === 'golden' && elevDeg > 7) {
    // Golden weather preset warms daylight sky smoothly without clipping night
    const warmW = THREE.MathUtils.clamp((elevDeg - 5) / 22, 0, 1) * 0.65;
    zenithHex = lerpColorHex(zenithHex, 0x2e4975, warmW);
    midSkyHex = lerpColorHex(midSkyHex, 0x8d5b74, warmW);
    horizonHex = lerpColorHex(horizonHex, 0xf59e66, warmW);
    cloudColorHex = lerpColorHex(cloudColorHex, 0xfed7aa, warmW);
    sunGlowHex = lerpColorHex(sunGlowHex, 0xfb923c, warmW);
    sunGlowStrength = Math.max(sunGlowStrength, 0.66);
  } else if (weather === 'live' && liveWeather) {
    cloudCoverage = THREE.MathUtils.lerp(
      cloudCoverage,
      Math.max(0.12, Math.min(0.95, liveWeather.cloudCoverPct / 100)),
      0.7
    );
  }

  return {
    hours,
    presetMode: timeHoursToPresetMode(hours),
    elevDeg,
    azimDeg,
    fogHex,
    fogDensity,
    hemiSky,
    hemiGround,
    hemiIntensity,
    dirColor,
    dirIntensity,
    envIntensity,
    turbidity,
    rayleigh,
    mie,
    mieG,
    lampBoost,
    coneOpacity,
    signGlow,
    exposure,
    headlightsOn: elevDeg < 6.0 || weather === 'monsoon' || (weather === 'winter' && altitudeFactor > 0.4),
    skyDomeOpacity,
    skyDomeTheme: {
      zenithHex: toHexString(zenithHex),
      midSkyHex: toHexString(midSkyHex),
      horizonHex: toHexString(horizonHex),
      cloudColorHex: toHexString(cloudColorHex),
      cloudShadowHex: toHexString(cloudShadowHex),
      cloudCoverage,
      mistDensity,
      starVisibility,
      sunGlowHex: toHexString(sunGlowHex),
      sunGlowStrength,
    },
  };
}
