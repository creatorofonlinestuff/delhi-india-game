export type PlayerVehicleId = 'suv' | 'hatchback' | 'offroader' | 'bike';

export const VEHICLE_CATALOG = {
  suv: {
    label: 'Touring SUV',
    massKg: 1680,
    driveForceN: 7800,
    widthScale: 1,
    heightScale: 1,
    lengthScale: 1,
    peakPowerKw: 150,
    tireMu: 0.92,
    drivetrain: 'awd',
    wheelbaseM: 2.74,
    trackM: 1.57,
    cgHeightM: 0.56,
    frontWeightBias: 0.56,
  },
  hatchback: {
    label: 'City Hatchback',
    massKg: 1120,
    driveForceN: 5700,
    widthScale: 0.9,
    heightScale: 0.91,
    lengthScale: 0.84,
    peakPowerKw: 74,
    tireMu: 0.88,
    drivetrain: 'fwd',
    wheelbaseM: 2.47,
    trackM: 1.48,
    cgHeightM: 0.52,
    frontWeightBias: 0.62,
  },
  offroader: {
    label: 'Mountain 4×4',
    massKg: 1910,
    driveForceN: 9000,
    widthScale: 1.03,
    heightScale: 1.16,
    lengthScale: 0.94,
    peakPowerKw: 190,
    tireMu: 0.96,
    drivetrain: 'awd',
    wheelbaseM: 2.79,
    trackM: 1.62,
    cgHeightM: 0.62,
    frontWeightBias: 0.54,
  },
  bike: {
    label: 'Adventure Bike',
    massKg: 260,
    driveForceN: 2100,
    widthScale: 0.42,
    heightScale: 0.9,
    lengthScale: 0.53,
    peakPowerKw: 30,
    tireMu: 0.9,
    drivetrain: 'rwd',
    wheelbaseM: 1.46,
    trackM: 0.72,
    cgHeightM: 0.5,
    frontWeightBias: 0.5,
  },
} as const;

export const VEHICLE_IDS = Object.keys(VEHICLE_CATALOG) as PlayerVehicleId[];

export interface VehicleCockpitProfile {
  /** Driver-eye offset added to the shared cockpit camera mount (metres). */
  cameraX: number;
  cameraY: number;
  cameraZ: number;
  /** Scale of the dashboard / steering assembly. */
  dashScaleX: number;
  dashScaleY: number;
  dashScaleZ: number;
  dashOffsetY: number;
  dashOffsetZ: number;
  steeringWheelScale: number;
  hasSteeringWheel: boolean;
  hasWipers: boolean;
  mirrorYOffset: number;
}

/**
 * Per-vehicle first-person interior tuning. The SUV is the reference cabin;
 * the hatchback sits lower and tighter, the 4x4 rides taller with a chunky
 * wheel, and the bike swaps the whole dash for a handlebar pod.
 */
export const VEHICLE_COCKPIT_PROFILES: Record<PlayerVehicleId, VehicleCockpitProfile> = {
  suv: {
    cameraX: 0,
    cameraY: 0,
    cameraZ: 0,
    dashScaleX: 1,
    dashScaleY: 1,
    dashScaleZ: 1,
    dashOffsetY: 0,
    dashOffsetZ: 0,
    steeringWheelScale: 1,
    hasSteeringWheel: true,
    hasWipers: true,
    mirrorYOffset: 0,
  },
  hatchback: {
    cameraX: -0.02,
    cameraY: -0.035,
    cameraZ: 0.05,
    dashScaleX: 0.94,
    dashScaleY: 0.9,
    dashScaleZ: 0.94,
    dashOffsetY: -0.02,
    dashOffsetZ: 0.035,
    steeringWheelScale: 0.9,
    hasSteeringWheel: true,
    hasWipers: true,
    mirrorYOffset: -0.025,
  },
  offroader: {
    cameraX: 0.01,
    cameraY: 0.075,
    cameraZ: -0.02,
    dashScaleX: 1.04,
    dashScaleY: 1.1,
    dashScaleZ: 1.02,
    dashOffsetY: 0.035,
    dashOffsetZ: -0.02,
    steeringWheelScale: 1.08,
    hasSteeringWheel: true,
    hasWipers: true,
    mirrorYOffset: 0.03,
  },
  bike: {
    cameraX: -0.36,
    cameraY: 0.08,
    cameraZ: -0.06,
    dashScaleX: 0.62,
    dashScaleY: 0.62,
    dashScaleZ: 1,
    dashOffsetY: -0.14,
    dashOffsetZ: 0.06,
    steeringWheelScale: 0,
    hasSteeringWheel: false,
    hasWipers: false,
    mirrorYOffset: 0.02,
  },
};

export function getVehicleCockpitProfile(id: PlayerVehicleId = 'suv'): VehicleCockpitProfile {
  return VEHICLE_COCKPIT_PROFILES[id] ?? VEHICLE_COCKPIT_PROFILES.suv;
}
