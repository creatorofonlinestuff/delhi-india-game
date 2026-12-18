import type { RadioStationId } from './radioPresets';
import type { HudViewMode } from '../ui/hudLogic';

export type ParsedVoiceCommand =
  | { type: 'radio_station'; stationId: RadioStationId; label: string }
  | { type: 'radio_power'; enabled: boolean; label: string }
  | { type: 'radio_next'; label: string }
  | { type: 'hud_mode'; mode: HudViewMode; label: string }
  | { type: 'hud_toggle'; label: string }
  | { type: 'photo_capture'; label: string }
  | { type: 'teleport'; query: string; label: string }
  | { type: 'defroster'; enabled: boolean; label: string }
  | {
      type: 'climate_temp';
      tempC?: number;
      deltaC?: number;
      mode?: 'cool' | 'heat' | 'auto' | 'off';
      label: string;
    }
  | { type: 'night_shield'; enabled?: boolean; label: string }
  | { type: 'unknown'; raw: string };

export function parseCockpitVoiceCommand(rawTranscript: string): ParsedVoiceCommand {
  const normalized = rawTranscript
    .toLowerCase()
    .replace(/[^\w.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) {
    return { type: 'unknown', raw: rawTranscript };
  }

  // Windshield defroster / defogging commands (must match before generic climate)
  if (
    /\b(defrost|defroster|defog|demist|fog on glass|clear windshield|clear windscreen|clear fog)\b/.test(
      normalized
    )
  ) {
    const turnOff = /\b(off|stop|disable|deactivate|close)\b/.test(normalized);
    return {
      type: 'defroster',
      enabled: !turnOff,
      label: turnOff ? 'Windshield Defroster OFF' : 'Windshield Defroster ON',
    };
  }

  // Night Shield OLED mode commands
  if (/\b(night shield|oled mode|oled dark|low light mode)\b/.test(normalized)) {
    const turnOff = /\b(off|disable|deactivate)\b/.test(normalized);
    const turnOn = /\b(on|enable|activate)\b/.test(normalized);
    return {
      type: 'night_shield',
      enabled: turnOff ? false : turnOn ? true : undefined,
      label: turnOff ? 'Night Shield OFF' : 'Night Shield OLED',
    };
  }

  // Hands-free cabin climate & AC temperature commands
  const tempMatch = normalized.match(
    /(?:ac|climate|cabin|temperature|temp|heater|cooling|heat)\s*(?:to|at|for)?\s*(\d{2})\b/
  );
  if (tempMatch) {
    const tempC = Number(tempMatch[1]);
    if (Number.isFinite(tempC) && tempC >= 14 && tempC <= 32) {
      return {
        type: 'climate_temp',
        tempC,
        label: `Cabin AC ${tempC}°C`,
      };
    }
  }
  if (/\b(turn off ac|ac off|climate off|heater off|turn off climate)\b/.test(normalized)) {
    return { type: 'climate_temp', mode: 'off', label: 'Climate OFF' };
  }
  if (/\b(cooler|make it cool|cold air|turn down temp|lower temperature|max ac|cool cabin)\b/.test(normalized)) {
    return { type: 'climate_temp', deltaC: -2, mode: 'cool', label: 'Cabin Cooler (-2°C)' };
  }
  if (/\b(warmer|turn up heat|heater on|make it warm|raise temperature|warm cabin)\b/.test(normalized)) {
    return { type: 'climate_temp', deltaC: 2, mode: 'heat', label: 'Cabin Warmer (+2°C)' };
  }
  if (/\b(auto climate|auto ac|climate auto)\b/.test(normalized)) {
    return { type: 'climate_temp', mode: 'auto', label: 'Auto Climate 22°C' };
  }

  // Teleport / fast travel voice commands (e.g., "Teleport to Kasauli", "Take me to Chandigarh")
  const tpMatch = normalized.match(
    /^(?:teleport(?: me)? to|fast travel to|jump(?: me)? to|take me to|go to)\s+(.+)$/
  );
  if (tpMatch && tpMatch[1]?.trim()) {
    const query = tpMatch[1].trim();
    return { type: 'teleport', query, label: `Teleport: ${query}` };
  }

  // Photo capture commands
  if (
    /\b(photo|snapshot|capture|picture|screenshot|cheese|take a snap|snap road)\b/.test(
      normalized
    )
  ) {
    return { type: 'photo_capture', label: 'Photo Capture' };
  }

  // Specific radio stations
  if (
    /\b(nature|himachal|98\.?3|forest|bird|birds|pine|relax|fm 1)\b/.test(
      normalized
    )
  ) {
    return {
      type: 'radio_station',
      stationId: 'himachal_nature',
      label: '98.3 Himachal Nature',
    };
  }

  if (
    /\b(traffic|highway|104\.?2|news|advisory|fm 2)\b/.test(normalized)
  ) {
    return {
      type: 'radio_station',
      stationId: 'highway_traffic',
      label: '104.2 Highway Traffic',
    };
  }

  // Radio next / switch station
  if (
    /\b(next station|change station|switch station|change radio|switch radio|next channel)\b/.test(
      normalized
    )
  ) {
    return { type: 'radio_next', label: 'Switch Radio Station' };
  }

  // Radio power on/off
  if (
    /\b(radio off|turn off radio|stop radio|mute radio|music off|pause radio)\b/.test(
      normalized
    )
  ) {
    return { type: 'radio_power', enabled: false, label: 'Radio OFF' };
  }

  if (
    /\b(radio on|turn on radio|play radio|start radio|music on|play music|radio)\b/.test(
      normalized
    )
  ) {
    return { type: 'radio_power', enabled: true, label: 'Radio ON' };
  }

  // HUD view modes
  if (
    /\b(photo mode|minimal|hide hud|cinematic|clear screen|hide overlay|clean view)\b/.test(
      normalized
    )
  ) {
    return { type: 'hud_mode', mode: 'photo', label: 'HUD: Photo' };
  }

  if (
    /\b(planning|plan mode|full hud|telemetry hud|show details)\b/.test(
      normalized
    )
  ) {
    return { type: 'hud_mode', mode: 'planning', label: 'HUD: Planning' };
  }

  if (
    /\b(driving hud|show hud|normal hud|standard hud|default hud)\b/.test(
      normalized
    )
  ) {
    return { type: 'hud_mode', mode: 'driving', label: 'HUD: Driving' };
  }

  if (/\b(toggle hud|switch hud|cycle hud|change hud|hud)\b/.test(normalized)) {
    return { type: 'hud_toggle', label: 'Cycle HUD Mode' };
  }

  return { type: 'unknown', raw: rawTranscript.trim() };
}
