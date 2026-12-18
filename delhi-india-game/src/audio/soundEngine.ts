import {
  RadioPlayerState,
  RadioStationId,
  clampRadioVolume,
  createInitialRadioState,
} from './radioPresets';
import { WeatherMode } from '../sim/vehiclePhysics';
import { computeAmbientAudioLevels } from './ambientAudioLogic';
import { computeEngineSynthProfile } from './engineAndIndicatorLogic';
import { CarStereoEngine, CarStereoState } from './carStereo';

export interface SoundEngineTelemetry {
  started: boolean;
  muted: boolean;
  engineRpm: number;
  engineGear: number;
  engineHz: number;
  indicatorTickCount: number;
  stereoEnabled: boolean;
  windowsDown: boolean;
  bassEnergy: number;
  stereoSource: 'punjabi_synth' | 'mp3';
  mp3Name: string | null;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineHarmonicOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private engineHarmonicGain: GainNode | null = null;
  private engineSubGain: GainNode | null = null;
  private indicatorGain: GainNode | null = null;
  private clickNoiseBuf: AudioBuffer | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private lastEngineRpm = 780;
  private lastEngineGear = 1;
  private lastEngineHz = 24;
  private indicatorTickCount = 0;

  // In-car radio synthesis buses
  private radioMasterGain: GainNode | null = null;
  private natureMasterGain: GainNode | null = null;
  private natureWindSource: AudioBufferSourceNode | null = null;
  private natureWindLfo: OscillatorNode | null = null;
  private natureStreamSource: AudioBufferSourceNode | null = null;
  private trafficMasterGain: GainNode | null = null;
  private trafficBedSource: AudioBufferSourceNode | null = null;
  private trafficAirFilter: BiquadFilterNode | null = null;

  // Spatialized environmental Ambient Audio buses (wind, hill rain, urban traffic)
  private ambientMasterGain: GainNode | null = null;
  private ambientWindSource: AudioBufferSourceNode | null = null;
  private ambientWindFilter: BiquadFilterNode | null = null;
  private ambientWindGain: GainNode | null = null;
  private ambientWindPan: StereoPannerNode | null = null;
  private ambientRainSource: AudioBufferSourceNode | null = null;
  private ambientRainFilter: BiquadFilterNode | null = null;
  private ambientRainGain: GainNode | null = null;
  private ambientRainPan: StereoPannerNode | null = null;
  private ambientUrbanSource: AudioBufferSourceNode | null = null;
  private ambientUrbanFilter: BiquadFilterNode | null = null;
  private ambientUrbanGain: GainNode | null = null;
  private ambientUrbanPan: StereoPannerNode | null = null;
  private ambientMountainEchoSource: AudioBufferSourceNode | null = null;
  private ambientMountainEchoFilter: BiquadFilterNode | null = null;
  private ambientMountainEchoGain: GainNode | null = null;
  private nextUrbanBurstAtMs = 0;
  private nextCicadaBurstAtMs = 0;
  private nextWiperSoundAtMs = 0;

  private radioState: RadioPlayerState = createInitialRadioState();
  private carStereo = new CarStereoEngine();
  private nextChirpAtMs = 0;
  private nextPassByAtMs = 0;
  private ambientEnabled = true;
  private muted = false;
  private started = false;

  get isMuted(): boolean {
    return this.muted;
  }

  get isAmbientEnabled(): boolean {
    return this.ambientEnabled;
  }

  getStereoState(): CarStereoState {
    return this.carStereo.getState();
  }

  getBassEnergy(): number {
    return this.carStereo.getState().bassEnergy;
  }

  setStereoEnabled(enabled: boolean): CarStereoState {
    if (enabled) this.unlock();
    return this.carStereo.setEnabled(enabled);
  }

  toggleStereo(): CarStereoState {
    const next = !this.carStereo.getState().enabled;
    return this.setStereoEnabled(next);
  }

  setWindowsDown(windowsDown: boolean): CarStereoState {
    return this.carStereo.setWindowsDown(windowsDown);
  }

  toggleWindowsDown(): CarStereoState {
    return this.carStereo.toggleWindowsDown();
  }

  async loadStereoFile(file: File): Promise<CarStereoState> {
    this.unlock();
    return this.carStereo.loadAudioFile(file);
  }

  switchStereoToSynth(): CarStereoState {
    this.unlock();
    return this.carStereo.switchToSynth();
  }

  setStereoVolume(volume: number): CarStereoState {
    return this.carStereo.setVolume(volume);
  }

  setAmbientEnabled(enabled: boolean): boolean {
    this.ambientEnabled = enabled;
    if (enabled) this.unlock();
    if (this.ambientMasterGain && this.ctx) {
      const target = !enabled || this.muted ? 0 : 1;
      this.ambientMasterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
    }
    return this.ambientEnabled;
  }

  toggleAmbient(): boolean {
    return this.setAmbientEnabled(!this.ambientEnabled);
  }

  getRadioState(): RadioPlayerState {
    return { ...this.radioState };
  }

  getSynthTelemetry(): SoundEngineTelemetry {
    const stereo = this.carStereo.getState();
    return {
      started: this.started,
      muted: this.muted,
      engineRpm: this.lastEngineRpm,
      engineGear: this.lastEngineGear,
      engineHz: this.lastEngineHz,
      indicatorTickCount: this.indicatorTickCount,
      stereoEnabled: stereo.enabled,
      windowsDown: stereo.windowsDown,
      bassEnergy: stereo.bassEnergy,
      stereoSource: stereo.sourceMode,
      mp3Name: stereo.mp3Name,
    };
  }

  setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(mute ? 0 : 0.025, this.ctx.currentTime, 0.05);
    }
    if (this.indicatorGain && this.ctx) {
      this.indicatorGain.gain.setTargetAtTime(mute ? 0 : 1, this.ctx.currentTime, 0.03);
    }
    if (this.rainGain && this.ctx && mute) {
      this.rainGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
    if (this.radioMasterGain && this.ctx) {
      const target = mute || !this.radioState.enabled ? 0 : this.radioState.volume;
      this.radioMasterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06);
    }
    if (this.ambientMasterGain && this.ctx) {
      const target = mute || !this.ambientEnabled ? 0 : 1;
      this.ambientMasterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setRadioEnabled(enabled: boolean): RadioPlayerState {
    this.radioState = { ...this.radioState, enabled };
    if (enabled) this.unlock();
    this.applyRadioRouting(0, true);
    return this.getRadioState();
  }

  toggleRadio(): RadioPlayerState {
    return this.setRadioEnabled(!this.radioState.enabled);
  }

  setRadioStation(stationId: RadioStationId): RadioPlayerState {
    this.radioState = {
      ...this.radioState,
      stationId,
      enabled: true,
    };
    this.unlock();
    this.nextChirpAtMs = 0;
    this.nextPassByAtMs = 0;
    this.applyRadioRouting(0, true);
    return this.getRadioState();
  }

  setRadioVolume(volume: number): RadioPlayerState {
    this.radioState = {
      ...this.radioState,
      volume: clampRadioVolume(volume),
    };
    this.applyRadioRouting(0, true);
    return this.getRadioState();
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.started && this.ctx) {
      this.started = true;
      // Multi-harmonic powertrain bus (crank sawtooth + 2nd-order exhaust triangle + cabin sub-rumble)
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 260;
      this.engineFilter.Q.value = 0.85;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.value = 24;
      this.engineOsc.connect(this.engineFilter);

      this.engineHarmonicOsc = this.ctx.createOscillator();
      this.engineHarmonicOsc.type = 'triangle';
      this.engineHarmonicOsc.frequency.value = 48;
      this.engineHarmonicGain = this.ctx.createGain();
      this.engineHarmonicGain.gain.value = 0.36;
      this.engineHarmonicOsc.connect(this.engineHarmonicGain);
      this.engineHarmonicGain.connect(this.engineFilter);

      this.engineSubOsc = this.ctx.createOscillator();
      this.engineSubOsc.type = 'sine';
      this.engineSubOsc.frequency.value = 12;
      this.engineSubGain = this.ctx.createGain();
      this.engineSubGain.gain.value = 0.52;
      this.engineSubOsc.connect(this.engineSubGain);
      this.engineSubGain.connect(this.engineFilter);

      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.ctx.destination);
      this.engineOsc.start();
      this.engineHarmonicOsc.start();
      this.engineSubOsc.start();

      // Dedicated turn indicator mechanical relay bus
      this.indicatorGain = this.ctx.createGain();
      this.indicatorGain.gain.value = this.muted ? 0 : 1;
      this.indicatorGain.connect(this.ctx.destination);

      const clickSamples = Math.max(128, Math.floor(this.ctx.sampleRate * 0.04));
      this.clickNoiseBuf = this.ctx.createBuffer(1, clickSamples, this.ctx.sampleRate);
      const clickData = this.clickNoiseBuf.getChannelData(0);
      for (let i = 0; i < clickSamples; i++) {
        const decay = Math.exp((-i / clickSamples) * 6.5);
        clickData[i] = (Math.random() * 2 - 1) * decay;
      }

      // Shared white & pink-filtered noise buffers
      const bufferSize = this.ctx.sampleRate * 2;
      const whiteBuf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const whiteData = whiteBuf.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        whiteData[i] = Math.random() * 2 - 1;
      }

      const pinkBuf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const pinkData = pinkBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        pinkData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.14) * 0.9));
      }

      // Ambient rain bed for Monsoon weather
      this.rainSource = this.ctx.createBufferSource();
      this.rainSource.buffer = whiteBuf;
      this.rainSource.loop = true;

      const rainFilter = this.ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 1100;
      rainFilter.Q.value = 0.6;

      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0;
      this.rainSource.connect(rainFilter);
      rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.ctx.destination);
      this.rainSource.start();

      // Master radio output bus
      this.radioMasterGain = this.ctx.createGain();
      this.radioMasterGain.gain.value = 0;
      this.radioMasterGain.connect(this.ctx.destination);

      // Station 1: Himachal Nature (Pine wind + Kaushalya mountain brook)
      this.natureMasterGain = this.ctx.createGain();
      this.natureMasterGain.gain.value = 0;
      this.natureMasterGain.connect(this.radioMasterGain);

      this.natureWindSource = this.ctx.createBufferSource();
      this.natureWindSource.buffer = pinkBuf;
      this.natureWindSource.loop = true;
      const windFilter = this.ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 460;
      windFilter.Q.value = 0.65;

      const windModGain = this.ctx.createGain();
      windModGain.gain.value = 0.24;

      this.natureWindLfo = this.ctx.createOscillator();
      this.natureWindLfo.type = 'sine';
      this.natureWindLfo.frequency.value = 0.14;
      const lfoScale = this.ctx.createGain();
      lfoScale.gain.value = 0.11;
      this.natureWindLfo.connect(lfoScale);
      lfoScale.connect(windModGain.gain);
      this.natureWindLfo.start();

      this.natureWindSource.connect(windFilter);
      windFilter.connect(windModGain);
      windModGain.connect(this.natureMasterGain);
      this.natureWindSource.start();

      this.natureStreamSource = this.ctx.createBufferSource();
      this.natureStreamSource.buffer = whiteBuf;
      this.natureStreamSource.loop = true;
      const streamFilter = this.ctx.createBiquadFilter();
      streamFilter.type = 'bandpass';
      streamFilter.frequency.value = 1850;
      streamFilter.Q.value = 1.15;
      const streamGain = this.ctx.createGain();
      streamGain.gain.value = 0.08;
      this.natureStreamSource.connect(streamFilter);
      streamFilter.connect(streamGain);
      streamGain.connect(this.natureMasterGain);
      this.natureStreamSource.start();

      // Station 2: Highway Traffic (Tire hum + speed airflow + passing vehicles)
      this.trafficMasterGain = this.ctx.createGain();
      this.trafficMasterGain.gain.value = 0;
      this.trafficMasterGain.connect(this.radioMasterGain);

      this.trafficBedSource = this.ctx.createBufferSource();
      this.trafficBedSource.buffer = pinkBuf;
      this.trafficBedSource.loop = true;
      this.trafficAirFilter = this.ctx.createBiquadFilter();
      this.trafficAirFilter.type = 'lowpass';
      this.trafficAirFilter.frequency.value = 520;
      const trafficBedGain = this.ctx.createGain();
      trafficBedGain.gain.value = 0.34;
      this.trafficBedSource.connect(this.trafficAirFilter);
      this.trafficAirFilter.connect(trafficBedGain);
      trafficBedGain.connect(this.trafficMasterGain);
      this.trafficBedSource.start();

      // Spatialized Environmental Ambient Audio Master & Stereo Buses
      this.ambientMasterGain = this.ctx.createGain();
      this.ambientMasterGain.gain.value = !this.muted && this.ambientEnabled ? 1 : 0;
      this.ambientMasterGain.connect(this.ctx.destination);

      const createPanner = (): StereoPannerNode | null =>
        typeof this.ctx?.createStereoPanner === 'function'
          ? this.ctx.createStereoPanner()
          : null;

      // 1. Motorway Wind bus
      this.ambientWindSource = this.ctx.createBufferSource();
      this.ambientWindSource.buffer = pinkBuf;
      this.ambientWindSource.loop = true;
      this.ambientWindFilter = this.ctx.createBiquadFilter();
      this.ambientWindFilter.type = 'bandpass';
      this.ambientWindFilter.frequency.value = 340;
      this.ambientWindFilter.Q.value = 0.55;
      this.ambientWindGain = this.ctx.createGain();
      this.ambientWindGain.gain.value = 0;
      this.ambientWindPan = createPanner();
      this.ambientWindSource.connect(this.ambientWindFilter);
      this.ambientWindFilter.connect(this.ambientWindGain);
      if (this.ambientWindPan) {
        this.ambientWindGain.connect(this.ambientWindPan);
        this.ambientWindPan.connect(this.ambientMasterGain);
      } else {
        this.ambientWindGain.connect(this.ambientMasterGain);
      }
      this.ambientWindSource.start();

      // 2. Hill Canopy Rain & Mist bus
      this.ambientRainSource = this.ctx.createBufferSource();
      this.ambientRainSource.buffer = whiteBuf;
      this.ambientRainSource.loop = true;
      this.ambientRainFilter = this.ctx.createBiquadFilter();
      this.ambientRainFilter.type = 'bandpass';
      this.ambientRainFilter.frequency.value = 1480;
      this.ambientRainFilter.Q.value = 0.72;
      this.ambientRainGain = this.ctx.createGain();
      this.ambientRainGain.gain.value = 0;
      this.ambientRainPan = createPanner();
      this.ambientRainSource.connect(this.ambientRainFilter);
      this.ambientRainFilter.connect(this.ambientRainGain);
      if (this.ambientRainPan) {
        this.ambientRainGain.connect(this.ambientRainPan);
        this.ambientRainPan.connect(this.ambientMasterGain);
      } else {
        this.ambientRainGain.connect(this.ambientMasterGain);
      }
      this.ambientRainSource.start();

      // 3. Urban Sector Traffic Ambience bus
      this.ambientUrbanSource = this.ctx.createBufferSource();
      this.ambientUrbanSource.buffer = pinkBuf;
      this.ambientUrbanSource.loop = true;
      this.ambientUrbanFilter = this.ctx.createBiquadFilter();
      this.ambientUrbanFilter.type = 'lowpass';
      this.ambientUrbanFilter.frequency.value = 540;
      this.ambientUrbanGain = this.ctx.createGain();
      this.ambientUrbanGain.gain.value = 0;
      this.ambientUrbanPan = createPanner();
      this.ambientUrbanSource.connect(this.ambientUrbanFilter);
      this.ambientUrbanFilter.connect(this.ambientUrbanGain);
      if (this.ambientUrbanPan) {
        this.ambientUrbanGain.connect(this.ambientUrbanPan);
        this.ambientUrbanPan.connect(this.ambientMasterGain);
      } else {
        this.ambientUrbanGain.connect(this.ambientMasterGain);
      }
      this.ambientUrbanSource.start();

      // 4. Kasauli Echoing Mountain Ridge Wind bus
      this.ambientMountainEchoSource = this.ctx.createBufferSource();
      this.ambientMountainEchoSource.buffer = pinkBuf;
      this.ambientMountainEchoSource.loop = true;
      this.ambientMountainEchoFilter = this.ctx.createBiquadFilter();
      this.ambientMountainEchoFilter.type = 'bandpass';
      this.ambientMountainEchoFilter.frequency.value = 215;
      this.ambientMountainEchoFilter.Q.value = 1.65;
      this.ambientMountainEchoGain = this.ctx.createGain();
      this.ambientMountainEchoGain.gain.value = 0;
      this.ambientMountainEchoSource.connect(this.ambientMountainEchoFilter);
      this.ambientMountainEchoFilter.connect(this.ambientMountainEchoGain);
      this.ambientMountainEchoGain.connect(this.ambientMasterGain);
      this.ambientMountainEchoSource.start();

      // Attach Punjabi Escape Car Stereo & MP3 acoustic bus
      this.carStereo.attachContext(this.ctx);
    } else if (this.ctx) {
      this.carStereo.attachContext(this.ctx);
    }
  }

  updateEngine(
    speedKmh: number,
    active: boolean,
    isMonsoon = false,
    engineLoad = 0.25,
    gradientPct = 0
  ): void {
    const profile = computeEngineSynthProfile({
      speedKmh,
      engineLoad,
      gradientPct,
    });
    this.lastEngineRpm = profile.rpm;
    this.lastEngineGear = profile.gear;
    this.lastEngineHz = profile.fundamentalHz;

    if (!this.ctx || !this.engineOsc || !this.engineGain) return;
    const now = this.ctx.currentTime;
    if (this.muted || !active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      if (this.rainGain) this.rainGain.gain.setTargetAtTime(0, now, 0.08);
      this.applyRadioRouting(speedKmh, false);
      return;
    }

    this.engineOsc.frequency.setTargetAtTime(profile.fundamentalHz, now, 0.06);
    this.engineHarmonicOsc?.frequency.setTargetAtTime(profile.harmonicHz, now, 0.06);
    this.engineSubOsc?.frequency.setTargetAtTime(profile.subBassHz, now, 0.07);
    this.engineFilter?.frequency.setTargetAtTime(profile.intakeFilterHz, now, 0.08);
    this.engineGain.gain.setTargetAtTime(profile.masterGain, now, 0.08);

    if (this.rainGain) {
      this.rainGain.gain.setTargetAtTime(isMonsoon ? 0.024 : 0, now, 0.25);
    }

    this.applyRadioRouting(speedKmh, true);
  }

  /**
   * Plays an authentic dual-phase mechanical automotive turn-indicator relay 'tick' or 'tock'.
   */
  playTurnIndicatorPulse(isTick: boolean): void {
    this.indicatorTickCount += 1;
    if (this.muted || !this.ctx || !this.indicatorGain) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;

    // 1. Crisp relay contact transient burst (noise + bandpass filter)
    if (this.clickNoiseBuf) {
      const clickSrc = this.ctx.createBufferSource();
      clickSrc.buffer = this.clickNoiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(isTick ? 1950 : 1420, now);
      bp.Q.value = 3.2;

      const env = this.ctx.createGain();
      const peak = isTick ? 0.095 : 0.068;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);

      clickSrc.connect(bp);
      bp.connect(env);
      env.connect(this.indicatorGain);
      clickSrc.start(now);
      clickSrc.stop(now + 0.028);
    }

    // 2. Short damped dashboard solenoid body thump
    const bodyOsc = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(isTick ? 210 : 155, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(64, now + 0.018);
    bodyGain.gain.setValueAtTime(isTick ? 0.045 : 0.032, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.02);
    bodyOsc.connect(bodyGain);
    bodyGain.connect(this.indicatorGain);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.024);
  }

  updateAmbient(params: {
    roadClass: string;
    segmentId: string;
    speedKmh: number;
    weatherMode: WeatherMode;
    elevationM: number;
    active: boolean;
    timeSec?: number;
    rainIntensityOverride?: number;
    inTunnel?: boolean;
  }): void {
    if (
      !this.ctx ||
      !this.ambientMasterGain ||
      !this.ambientWindGain ||
      !this.ambientWindFilter ||
      !this.ambientRainGain ||
      !this.ambientUrbanGain
    ) {
      return;
    }

    const nowMs = performance.now();
    const stereoState = this.carStereo.getState();
    this.carStereo.tick({
      nowMs,
      muted: this.muted,
      active: params.active,
      elevationM: params.elevationM,
      speedKmh: params.speedKmh,
    });

    const levels = computeAmbientAudioLevels({
      enabled: this.ambientEnabled,
      muted: this.muted,
      active: params.active,
      roadClass: params.roadClass,
      segmentId: params.segmentId,
      speedKmh: Math.abs(params.speedKmh),
      weatherMode: params.weatherMode,
      elevationM: params.elevationM,
      timeSec: params.timeSec ?? nowMs * 0.001,
      rainIntensityOverride: params.rainIntensityOverride,
      inTunnel: params.inTunnel,
      windowsDown: stereoState.windowsDown,
    });

    const now = this.ctx.currentTime;
    this.ambientMasterGain.gain.setTargetAtTime(
      this.ambientEnabled && !this.muted && params.active ? 1 : 0,
      now,
      0.08
    );
    this.ambientWindGain.gain.setTargetAtTime(levels.windGain, now, 0.14);
    this.ambientWindFilter.frequency.setTargetAtTime(levels.windFilterHz, now, 0.14);
    this.ambientWindPan?.pan.setTargetAtTime(levels.windPan, now, 0.18);

    this.ambientRainGain.gain.setTargetAtTime(levels.hillRainGain, now, 0.2);
    this.ambientRainPan?.pan.setTargetAtTime(levels.hillRainPan, now, 0.22);

    this.ambientUrbanGain.gain.setTargetAtTime(levels.urbanTrafficGain, now, 0.18);
    this.ambientUrbanPan?.pan.setTargetAtTime(levels.urbanTrafficPan, now, 0.2);

    if (this.ambientMountainEchoGain && this.ambientMountainEchoFilter) {
      this.ambientMountainEchoGain.gain.setTargetAtTime(levels.mountainWindEchoGain, now, 0.28);
      const echoHz = 185 + Math.sin((params.timeSec ?? nowMs * 0.001) * 0.35) * 45;
      this.ambientMountainEchoFilter.frequency.setTargetAtTime(echoHz, now, 0.25);
    }

    if (this.ambientEnabled && !this.muted && params.active) {
      if (levels.urbanTrafficGain > 0.025) {
        if (this.nextUrbanBurstAtMs === 0) {
          this.nextUrbanBurstAtMs = nowMs + 1400;
        } else if (nowMs >= this.nextUrbanBurstAtMs) {
          this.triggerSpatialUrbanHornOrRickshaw();
          this.nextUrbanBurstAtMs = nowMs + 2800 + Math.random() * 3400;
        }
      }

      if (levels.cicadaBirdsGain > 0.015) {
        if (this.nextCicadaBurstAtMs === 0) {
          this.nextCicadaBurstAtMs = nowMs + 700;
        } else if (nowMs >= this.nextCicadaBurstAtMs) {
          this.triggerChandigarhCicadaOrBird(levels.cicadaBirdsGain);
          this.nextCicadaBurstAtMs = nowMs + 1700 + Math.random() * 2200;
        }
      }

      if (levels.wiperCadenceSec > 0) {
        if (this.nextWiperSoundAtMs === 0) {
          this.nextWiperSoundAtMs = nowMs + 450;
        } else if (nowMs >= this.nextWiperSoundAtMs) {
          this.triggerWiperSweepWhoosh();
          this.nextWiperSoundAtMs = nowMs + levels.wiperCadenceSec * 1000;
        }
      } else {
        this.nextWiperSoundAtMs = 0;
      }
    }
  }

  private triggerChandigarhCicadaOrBird(gainScale: number): void {
    if (!this.ctx || !this.ambientMasterGain) return;
    const now = this.ctx.currentTime;
    const panVal = (Math.random() - 0.5) * 1.4;
    const panner =
      typeof this.ctx.createStereoPanner === 'function'
        ? this.ctx.createStereoPanner()
        : null;
    if (panner) {
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, panVal)), now);
      panner.connect(this.ambientMasterGain);
    }
    const target: AudioNode = panner ?? this.ambientMasterGain;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const isCicada = Math.random() > 0.45;
    osc.type = isCicada ? 'triangle' : 'sine';
    const baseHz = isCicada ? 4200 + Math.random() * 750 : 2300 + Math.random() * 900;
    const dur = isCicada ? 0.42 : 0.18;
    osc.frequency.setValueAtTime(baseHz, now);
    if (!isCicada) {
      osc.frequency.exponentialRampToValueAtTime(baseHz * 1.24, now + dur * 0.6);
    }
    const peak = Math.min(0.032, gainScale * 0.25);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(target);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private triggerWiperSweepWhoosh(): void {
    if (!this.ctx || !this.ambientMasterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.linearRampToValueAtTime(175, now + 0.14);
    osc.frequency.linearRampToValueAtTime(105, now + 0.34);
    filter.type = 'bandpass';
    filter.frequency.value = 320;
    filter.Q.value = 1.2;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.028, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ambientMasterGain);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  private triggerSpatialUrbanHornOrRickshaw(): void {
    if (!this.ctx || !this.ambientMasterGain) return;
    const now = this.ctx.currentTime;
    const panVal = Math.random() > 0.5 ? 0.65 + Math.random() * 0.25 : -(0.65 + Math.random() * 0.25);
    const panner =
      typeof this.ctx.createStereoPanner === 'function'
        ? this.ctx.createStereoPanner()
        : null;
    if (panner) {
      panner.pan.setValueAtTime(panVal, now);
      panner.connect(this.ambientMasterGain);
    }
    const target: AudioNode = panner ?? this.ambientMasterGain;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const baseHz = 360 + Math.random() * 140;
    osc.frequency.setValueAtTime(baseHz, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.018, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(target);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  private applyRadioRouting(speedKmh: number, active: boolean): void {
    if (
      !this.ctx ||
      !this.radioMasterGain ||
      !this.natureMasterGain ||
      !this.trafficMasterGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const shouldPlay = active && !this.muted && this.radioState.enabled;
    this.radioMasterGain.gain.setTargetAtTime(
      shouldPlay ? this.radioState.volume : 0,
      now,
      0.1
    );

    const isNature = this.radioState.stationId === 'himachal_nature';
    this.natureMasterGain.gain.setTargetAtTime(
      shouldPlay && isNature ? 0.36 : 0,
      now,
      0.16
    );
    this.trafficMasterGain.gain.setTargetAtTime(
      shouldPlay && !isNature ? 0.32 : 0,
      now,
      0.16
    );

    if (this.trafficAirFilter) {
      const speedNorm = Math.min(1, Math.abs(speedKmh) / 130);
      this.trafficAirFilter.frequency.setTargetAtTime(420 + speedNorm * 680, now, 0.14);
    }

    if (!shouldPlay) return;

    const nowMs = performance.now();
    if (isNature) {
      if (this.nextChirpAtMs === 0) {
        this.nextChirpAtMs = nowMs + 900;
      } else if (nowMs >= this.nextChirpAtMs) {
        this.triggerBirdChirp();
        this.nextChirpAtMs = nowMs + 2200 + Math.random() * 2800;
      }
    } else {
      if (this.nextPassByAtMs === 0) {
        this.nextPassByAtMs = nowMs + 1100;
      } else if (nowMs >= this.nextPassByAtMs) {
        this.triggerTrafficPassBy();
        this.nextPassByAtMs = nowMs + 2400 + Math.random() * 2900;
      }
    }
  }

  private triggerBirdChirp(): void {
    if (!this.ctx || !this.natureMasterGain) return;
    const now = this.ctx.currentTime;
    const baseFreq = 2500 + Math.random() * 1400;
    const notes = Math.random() > 0.45 ? 3 : 2;
    for (let i = 0; i < notes; i++) {
      const t0 = now + i * 0.11;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq * (1 + i * 0.08), t0);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * (0.86 + i * 0.1), t0 + 0.08);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.045, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.085);
      osc.connect(gain);
      gain.connect(this.natureMasterGain);
      osc.start(t0);
      osc.stop(t0 + 0.095);
    }
  }

  private triggerTrafficPassBy(): void {
    if (!this.ctx || !this.trafficMasterGain) return;
    const now = this.ctx.currentTime;
    // Doppler convoy pass-by hum
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(215 + Math.random() * 55, now);
    osc.frequency.exponentialRampToValueAtTime(92 + Math.random() * 20, now + 0.72);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(480, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.24);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.74);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.trafficMasterGain);
    osc.start(now);
    osc.stop(now + 0.78);

    // Occasional distant highway horn
    if (Math.random() < 0.28) {
      const hornTime = now + 0.15;
      const hornOsc = this.ctx.createOscillator();
      const hornGain = this.ctx.createGain();
      hornOsc.type = 'triangle';
      hornOsc.frequency.setValueAtTime(415, hornTime);
      hornGain.gain.setValueAtTime(0.0001, hornTime);
      hornGain.gain.linearRampToValueAtTime(0.025, hornTime + 0.03);
      hornGain.gain.exponentialRampToValueAtTime(0.0001, hornTime + 0.22);
      hornOsc.connect(hornGain);
      hornGain.connect(this.trafficMasterGain);
      hornOsc.start(hornTime);
      hornOsc.stop(hornTime + 0.24);
    }
  }

  playBump(heavy: boolean): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(heavy ? 115 : 82, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.14);
    gain.gain.setValueAtTime(heavy ? 0.18 : 0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playTollChime(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    [660, 880].forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.09, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.22);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.24);
    });
  }

  playHorn(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    for (const freq of [340, 425]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.28);
    }
  }

  playArrivalFanfare(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.11, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.45);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.48);
    });
  }

  playNextTurnCue(
    kind: 'junction' | 'cloverleaf' | 'switchback' | 'speed_camera',
    urgency: 'early' | 'imminent'
  ): void {
    if (kind === 'speed_camera') {
      // Audible radar chime is exclusively gated by overspeed checks in syncTurnNotification
      return;
    }
    if (this.muted || !this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;
    const freqs =
      urgency === 'imminent'
        ? kind === 'switchback'
          ? [740, 988, 1175]
          : [784, 1046.5]
        : kind === 'cloverleaf'
          ? [587.33, 784]
          : [523.25, 659.25];
    freqs.forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = urgency === 'imminent' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.095);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.095);
      gain.gain.linearRampToValueAtTime(
        urgency === 'imminent' ? 0.11 : 0.075,
        now + idx * 0.095 + 0.02
      );
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.095 + 0.24);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.095);
      osc.stop(now + idx * 0.095 + 0.26);
    });
  }

  private lastCollisionSoundAtMs = 0;

  playSpeedCameraAlert(overspeeding: boolean): void {
    if (this.muted || !this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;
    const freqs = overspeeding ? [1320, 1760, 1320] : [980, 1240];
    freqs.forEach((freq, idx) => {
      if (!this.ctx) return;
      const t0 = now + idx * 0.088;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = overspeeding ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(overspeeding ? 0.085 : 0.06, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.13);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.14);
    });
  }

  playCollisionScrape(intensity: number): void {
    if (this.muted || !this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastCollisionSoundAtMs < 220) return;
    this.lastCollisionSoundAtMs = nowMs;

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const power = Math.max(0.15, Math.min(1, intensity));
    const now = this.ctx.currentTime;

    // Low metallic barrier/retaining thud
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140 + power * 65, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.16);
    gain.gain.setValueAtTime(0.05 + power * 0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  dispose(): void {
    const sources = [
      this.engineOsc,
      this.engineHarmonicOsc,
      this.engineSubOsc,
      this.rainSource,
      this.natureWindSource,
      this.natureWindLfo,
      this.natureStreamSource,
      this.trafficBedSource,
      this.ambientWindSource,
      this.ambientRainSource,
      this.ambientUrbanSource,
      this.ambientMountainEchoSource,
    ];
    for (const src of sources) {
      if (!src) continue;
      try {
        src.stop();
      } catch {
        // ignore
      }
      src.disconnect();
    }
    this.carStereo.dispose();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
