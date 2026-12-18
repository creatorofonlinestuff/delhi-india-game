export interface CabinClimateState {
  acEnabled: boolean;
  targetTempC: number;
  cabinTempC: number;
  fanLevel: number; // 0..5
  defrosterActive: boolean;
  defrostProgress: number; // 0 = fogged, 1 = crystal clear windshield
  lastCommandLabel: string;
}

export type CabinClimateAction =
  | { type: 'set_temp'; targetTempC: number; label?: string }
  | { type: 'delta_temp'; deltaC: number; label?: string }
  | { type: 'set_mode'; mode: 'cool' | 'heat' | 'auto' | 'off'; label?: string }
  | { type: 'defroster'; enabled: boolean; label?: string };

export function createInitialCabinClimateState(outsideTempC = 23): CabinClimateState {
  return {
    acEnabled: true,
    targetTempC: 22,
    cabinTempC: Math.max(16, Math.min(34, outsideTempC)),
    fanLevel: 2,
    defrosterActive: false,
    defrostProgress: 0.45,
    lastCommandLabel: 'Auto 22°C',
  };
}

export function clampTargetCabinTempC(tempC: number): number {
  if (!Number.isFinite(tempC)) return 22;
  return Math.round(Math.max(16, Math.min(28, tempC)));
}

export function applyCabinClimateAction(
  state: CabinClimateState,
  action: CabinClimateAction
): CabinClimateState {
  switch (action.type) {
    case 'set_temp': {
      const targetTempC = clampTargetCabinTempC(action.targetTempC);
      return {
        ...state,
        acEnabled: true,
        targetTempC,
        fanLevel: Math.max(2, state.fanLevel),
        lastCommandLabel: action.label ?? `Cabin AC ${targetTempC}°C`,
      };
    }
    case 'delta_temp': {
      const targetTempC = clampTargetCabinTempC(state.targetTempC + action.deltaC);
      return {
        ...state,
        acEnabled: true,
        targetTempC,
        fanLevel: Math.max(2, state.fanLevel),
        lastCommandLabel:
          action.label ?? `${action.deltaC < 0 ? 'Cooler' : 'Warmer'} → ${targetTempC}°C`,
      };
    }
    case 'set_mode': {
      if (action.mode === 'off') {
        return {
          ...state,
          acEnabled: false,
          fanLevel: 0,
          lastCommandLabel: action.label ?? 'Climate OFF',
        };
      }
      const nextTarget =
        action.mode === 'cool'
          ? clampTargetCabinTempC(Math.min(state.targetTempC, 19))
          : action.mode === 'heat'
            ? clampTargetCabinTempC(Math.max(state.targetTempC, 25))
            : 22;
      return {
        ...state,
        acEnabled: true,
        targetTempC: nextTarget,
        fanLevel: action.mode === 'auto' ? 2 : 3,
        lastCommandLabel: action.label ?? `Climate ${action.mode.toUpperCase()} (${nextTarget}°C)`,
      };
    }
    case 'defroster': {
      return {
        ...state,
        defrosterActive: action.enabled,
        acEnabled: action.enabled ? true : state.acEnabled,
        fanLevel: action.enabled ? Math.max(4, state.fanLevel) : Math.min(2, state.fanLevel),
        lastCommandLabel:
          action.label ??
          (action.enabled ? 'Windshield Defroster ON' : 'Windshield Defroster OFF'),
      };
    }
  }
}

/**
 * Advances cabin interior temperature and windshield defroster clearing asymptotically
 * (exponential saturation toward target setpoint / clear glass equilibrium).
 */
export function stepCabinClimateState(
  state: CabinClimateState,
  outsideTempC: number,
  ambientDewIntensity: number,
  dt: number
): CabinClimateState {
  const safeDt = Math.max(0, Math.min(0.25, dt));
  if (safeDt <= 0) return state;

  const target = state.acEnabled ? state.targetTempC : outsideTempC;
  const thermalRate = state.acEnabled ? 0.14 + state.fanLevel * 0.055 : 0.04;
  const tempAlpha = 1 - Math.exp(-thermalRate * safeDt);
  const nextCabinTempC = Number(
    (state.cabinTempC + (target - state.cabinTempC) * tempAlpha).toFixed(2)
  );

  // Defroster clears condensation at fast asymptotic rate; without it, high outside dew gently fogs glass
  const fogPressure = Math.max(0, Math.min(1, ambientDewIntensity));
  const defrostTarget = state.defrosterActive ? 1.0 : Math.max(0.18, 1.0 - fogPressure * 0.85);
  const defrostRate = state.defrosterActive ? 0.42 : 0.12;
  const defrostAlpha = 1 - Math.exp(-defrostRate * safeDt);
  const nextDefrostProgress = Math.max(
    0,
    Math.min(1, state.defrostProgress + (defrostTarget - state.defrostProgress) * defrostAlpha)
  );

  return {
    ...state,
    cabinTempC: nextCabinTempC,
    defrostProgress: nextDefrostProgress,
  };
}
