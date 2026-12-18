export type RadioStationId = 'himachal_nature' | 'highway_traffic';

export interface RadioStationPreset {
  id: RadioStationId;
  frequencyMhz: string;
  shortName: string;
  title: string;
  subtitle: string;
  moodColor: string;
}

export interface RadioPlayerState {
  enabled: boolean;
  stationId: RadioStationId;
  volume: number; // 0..1
}

export const RADIO_STATIONS: ReadonlyArray<RadioStationPreset> = [
  {
    id: 'himachal_nature',
    frequencyMhz: '98.3 FM',
    shortName: 'Himachal Nature',
    title: 'Shivalik Pine Wind & Mountain Stream',
    subtitle: 'Ambient Pine Breeze · Birdsong · Kaushalya Brook',
    moodColor: '#34d399',
  },
  {
    id: 'highway_traffic',
    frequencyMhz: '104.2 FM',
    shortName: 'Highway Traffic',
    title: 'Expressway Tire Hum & Passing Convoy',
    subtitle: 'Asphalt Tire Wash · Doppler Pass-bys · Distant Horns',
    moodColor: '#38bdf8',
  },
];

export function createInitialRadioState(): RadioPlayerState {
  return {
    enabled: false,
    stationId: 'himachal_nature',
    volume: 0.68,
  };
}

export function getRadioStation(stationId: RadioStationId): RadioStationPreset {
  return RADIO_STATIONS.find((s) => s.id === stationId) ?? RADIO_STATIONS[0];
}

export function cycleRadioStation(current: RadioStationId): RadioStationId {
  const idx = RADIO_STATIONS.findIndex((s) => s.id === current);
  const nextIdx = (idx + 1) % RADIO_STATIONS.length;
  return RADIO_STATIONS[nextIdx].id;
}

export function clampRadioVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0.68;
  return Math.max(0, Math.min(1, Math.round(volume * 100) / 100));
}
