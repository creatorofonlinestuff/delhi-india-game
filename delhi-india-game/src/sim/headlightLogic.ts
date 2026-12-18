export type HeadlightBeamMode = 'auto' | 'low' | 'high';

export interface AdaptiveHeadlightInput {
  headlightsOn: boolean;
  beamMode: HeadlightBeamMode;
  visibilityMeters: number;
  fogDensity: number;
  vehiclePitchRad: number;
  roadSlopeDeltaRad: number;
  speedKmh: number;
  isHillTerrain: boolean;
  isAmbientDark: boolean;
}

export interface AdaptiveHeadlightState {
  activeBeam: 'off' | 'low' | 'high';
  /** Half-angle in radians for Three.js SpotLight.angle (full spread = 2x). Low beam spans 110–130 deg */
  lowBeamAngleRad: number;
  /** Focused high-beam half-angle in radians */
  highBeamAngleRad: number;
  /** Low beam range in meters */
  lowBeamDistanceM: number;
  /** High beam focused throw >= 250m */
  highBeamDistanceM: number;
  lowBeamIntensity: number;
  highBeamIntensity: number;
  /** 0..1 factor attenuating high-beam scatter when encountering dense volumetric fog */
  fogDipFactor: number;
  /** Counter-pitch angle in radians applied to headlight gimbal to stay level over crests/dips */
  pitchStabilizationRad: number;
  /** Extra wide-curb illumination intensity for hill hairpins */
  curbFillIntensity: number;
}

const DEG_TO_RAD = Math.PI / 180;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes terrain-adaptive wide-FOV low beam (110-130°), focused >= 250m high beam,
 * anti-glare volumetric fog dipping, and suspension/slope pitch stabilization.
 */
export function evaluateAdaptiveHeadlights(
  input: AdaptiveHeadlightInput
): AdaptiveHeadlightState {
  // Low beam wide horizontal spread: 120° full angle (half-angle = 60° = 1.0472 rad),
  // widening slightly to 128° in steep hill hairpins to illuminate roadside curbs & cliff drops.
  const lowHalfDeg = input.isHillTerrain ? 64 : 60;
  const lowBeamAngleRad = lowHalfDeg * DEG_TO_RAD;
  const highBeamAngleRad = 16.5 * DEG_TO_RAD;
  const lowBeamDistanceM = input.isHillTerrain ? 128 : 112;
  const highBeamDistanceM = 275; // >= 250m throw for unlit Haryana highway

  // Suspension-coupled + terrain-crest leveling: counter-rotates squat/dive & crest slope transitions
  const pitchStabilizationRad = clamp(
    -input.vehiclePitchRad * 0.92 - input.roadSlopeDeltaRad * 0.78,
    -0.18,
    0.18
  );

  if (!input.headlightsOn) {
    return {
      activeBeam: 'off',
      lowBeamAngleRad,
      highBeamAngleRad,
      lowBeamDistanceM,
      highBeamDistanceM,
      lowBeamIntensity: 0,
      highBeamIntensity: 0,
      fogDipFactor: 0,
      pitchStabilizationRad,
      curbFillIntensity: 0,
    };
  }

  // Dense volumetric fog (< 220m visibility or high exponential fog density) triggers glare dipping
  const visFogFactor = clamp((240 - input.visibilityMeters) / 180, 0, 1);
  const densityFogFactor = clamp((input.fogDensity - 0.0022) / 0.0085, 0, 1);
  const fogDipFactor = Math.max(visFogFactor, densityFogFactor);

  let wantHigh = false;
  if (input.beamMode === 'high') {
    wantHigh = true;
  } else if (input.beamMode === 'auto') {
    const clearEnoughForHigh = fogDipFactor < 0.35;
    const unlitOrFastStretch =
      (!input.isHillTerrain && input.speedKmh >= 48) || (input.isAmbientDark && clearEnoughForHigh);
    wantHigh = clearEnoughForHigh && unlitOrFastStretch;
  }

  const baseNightBoost = input.isAmbientDark ? 1.0 : 0.48;
  // In fog, boost downward wide low-beam curb/cliff spread while dipping forward high-beam glare
  const lowBeamIntensity =
    (11.5 + (input.isHillTerrain ? 2.6 : 0) + fogDipFactor * 2.4) * baseNightBoost;

  const rawHighIntensity = wantHigh ? 24.0 * baseNightBoost : 0;
  // Auto-dip / scatter dampener in fog even if forced high
  const highBeamIntensity =
    input.beamMode === 'auto'
      ? rawHighIntensity * (1 - fogDipFactor)
      : rawHighIntensity * (1 - fogDipFactor * 0.72);

  const curbFillIntensity = (input.isHillTerrain ? 5.2 : 3.2) * baseNightBoost;
  const activeBeam = highBeamIntensity > 2.0 ? 'high' : 'low';

  return {
    activeBeam,
    lowBeamAngleRad,
    highBeamAngleRad,
    lowBeamDistanceM,
    highBeamDistanceM,
    lowBeamIntensity: Number(lowBeamIntensity.toFixed(2)),
    highBeamIntensity: Number(highBeamIntensity.toFixed(2)),
    fogDipFactor: Number(fogDipFactor.toFixed(3)),
    pitchStabilizationRad: Number(pitchStabilizationRad.toFixed(4)),
    curbFillIntensity: Number(curbFillIntensity.toFixed(2)),
  };
}
