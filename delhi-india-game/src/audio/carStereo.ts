export type StereoSourceMode = 'punjabi_synth' | 'mp3';

export interface WindowAcousticsProfile {
  windowsDown: boolean;
  cabinSubGainDb: number;
  stereoLowpassHz: number;
  canyonEchoWet: number;
  exteriorWindMultiplier: number;
  exteriorFilterHzCap: number;
}

export interface PunjabiGrooveStep {
  step: number; // 0..15 (16th notes @ ~98 BPM)
  kick808: boolean;
  subFreqHz: number | null;
  dholSlap: boolean;
  rimTick: boolean;
  tumbiFreqHz: number | null;
  accent: number; // 0..1
}

export interface CarStereoState {
  enabled: boolean;
  windowsDown: boolean;
  sourceMode: StereoSourceMode;
  mp3Name: string | null;
  volume: number; // 0..1
  bassEnergy: number; // 0..1
}

// 98 BPM Punjabi Trap / Escape groove: 16th step duration ~ 153 ms
export const STEREO_STEP_SEC = 60 / 98 / 4;

// D minor pentatonic / Bhairavi-flavored tumbi & 808 roots (D2/F2/G2/A2/C3)
const SUB_PATTERN: ReadonlyArray<number | null> = [
  58.27, // Bb1 / warm car sub
  null,
  null,
  58.27,
  null,
  null,
  65.41, // C2
  null,
  73.42, // D2
  null,
  null,
  73.42,
  null,
  87.31, // F2
  null,
  65.41,
];

const TUMBI_MELODY: ReadonlyArray<number | null> = [
  293.66, // D4
  null,
  349.23, // F4
  392.0, // G4
  null,
  440.0, // A4
  349.23, // F4
  null,
  293.66, // D4
  329.63, // E4
  349.23, // F4
  null,
  440.0, // A4
  523.25, // C5
  440.0, // A4
  392.0, // G4
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeWindowAcoustics(params: {
  windowsDown: boolean;
  elevationM: number;
  speedKmh: number;
}): WindowAcousticsProfile {
  const speedNorm = clamp(Math.abs(params.speedKmh) / 110, 0, 1);
  const hillFactor = clamp((params.elevationM - 450) / 850, 0, 1);

  if (!params.windowsDown) {
    // Sealed cabin: rich 60-90 Hz sub resonance, clean interior stereo, heavily muffled outside wind
    return {
      windowsDown: false,
      cabinSubGainDb: 7.5,
      stereoLowpassHz: 11800,
      canyonEchoWet: 0.04,
      exteriorWindMultiplier: 0.42,
      exteriorFilterHzCap: 390 + speedNorm * 95,
    };
  }

  // Windows rolled down: wide outdoor mountain wind & canyon stereo echo in hills
  return {
    windowsDown: true,
    cabinSubGainDb: 2.2,
    stereoLowpassHz: 18500,
    canyonEchoWet: clamp(0.1 + hillFactor * 0.28, 0.08, 0.38),
    exteriorWindMultiplier: 1.24 + speedNorm * 0.25,
    exteriorFilterHzCap: 1950,
  };
}

export function generatePunjabiGrooveStep(stepIndex: number): PunjabiGrooveStep {
  const step = ((stepIndex % 16) + 16) % 16;
  const kick808 = step === 0 || step === 3 || step === 6 || step === 8 || step === 11 || step === 14;
  const dholSlap = step === 4 || step === 10 || step === 12;
  const rimTick = step % 2 === 1 || step === 2;
  const subFreqHz = SUB_PATTERN[step] ?? null;
  const tumbiFreqHz = TUMBI_MELODY[step] ?? null;
  const accent = step === 0 || step === 8 ? 1 : step === 4 || step === 12 ? 0.85 : 0.62;

  return {
    step,
    kick808,
    subFreqHz,
    dholSlap,
    rimTick,
    tumbiFreqHz,
    accent,
  };
}

export class CarStereoEngine {
  private ctx: AudioContext | null = null;
  private busInput: GainNode | null = null;
  private cabinBassBoost: BiquadFilterNode | null = null;
  private interiorLowpass: BiquadFilterNode | null = null;
  private canyonDelayL: DelayNode | null = null;
  private canyonDelayR: DelayNode | null = null;
  private canyonFeedbackGain: GainNode | null = null;
  private canyonWetGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;
  private freqBins: Uint8Array<ArrayBuffer> | null = null;

  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private activeObjectUrl: string | null = null;

  private state: CarStereoState = {
    enabled: false,
    windowsDown: false,
    sourceMode: 'punjabi_synth',
    mp3Name: null,
    volume: 0.72,
    bassEnergy: 0,
  };

  private stepIndex = 0;
  private nextStepTime = 0;
  private simBassEnvelope = 0;
  private lastTickMs = 0;

  attachContext(ctx: AudioContext): void {
    if (this.ctx === ctx && this.masterGain) return;
    this.ctx = ctx;

    this.busInput = ctx.createGain();
    this.busInput.gain.value = 1;

    this.cabinBassBoost = ctx.createBiquadFilter();
    this.cabinBassBoost.type = 'lowshelf';
    this.cabinBassBoost.frequency.value = 82;
    this.cabinBassBoost.gain.value = 7.5;

    this.interiorLowpass = ctx.createBiquadFilter();
    this.interiorLowpass.type = 'lowpass';
    this.interiorLowpass.frequency.value = 11800;
    this.interiorLowpass.Q.value = 0.65;

    this.canyonDelayL = ctx.createDelay(0.6);
    this.canyonDelayL.delayTime.value = 0.145;
    this.canyonDelayR = ctx.createDelay(0.6);
    this.canyonDelayR.delayTime.value = 0.215;

    this.canyonFeedbackGain = ctx.createGain();
    this.canyonFeedbackGain.gain.value = 0.24;

    this.canyonWetGain = ctx.createGain();
    this.canyonWetGain.gain.value = 0.04;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 128;
    this.analyser.smoothingTimeConstant = 0.72;
    this.freqBins = new Uint8Array(
      new ArrayBuffer(this.analyser.frequencyBinCount)
    );

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0;

    // Main stereo chain
    this.busInput.connect(this.cabinBassBoost);
    this.cabinBassBoost.connect(this.interiorLowpass);
    this.interiorLowpass.connect(this.analyser);

    // Subtle open-window Himalayan canyon echo loop
    this.interiorLowpass.connect(this.canyonDelayL);
    this.canyonDelayL.connect(this.canyonDelayR);
    this.canyonDelayR.connect(this.canyonFeedbackGain);
    this.canyonFeedbackGain.connect(this.canyonDelayL);
    this.canyonDelayL.connect(this.canyonWetGain);
    this.canyonDelayR.connect(this.canyonWetGain);
    this.canyonWetGain.connect(this.analyser);

    this.analyser.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    this.nextStepTime = ctx.currentTime + 0.04;
    this.applyWindowAcoustics(230, 0);
  }

  getState(): CarStereoState {
    return { ...this.state };
  }

  setEnabled(enabled: boolean): CarStereoState {
    this.state.enabled = enabled;
    if (this.ctx) {
      if (enabled) {
        this.nextStepTime = Math.max(this.nextStepTime, this.ctx.currentTime + 0.02);
      }
      if (this.audioEl && this.state.sourceMode === 'mp3') {
        if (enabled) {
          void this.audioEl.play().catch(() => {
            // Browser autoplay handled on next gesture
          });
        } else {
          this.audioEl.pause();
        }
      }
    }
    if (!enabled) {
      this.simBassEnvelope = 0;
      this.state.bassEnergy = 0;
    }
    return this.getState();
  }

  toggleEnabled(): CarStereoState {
    return this.setEnabled(!this.state.enabled);
  }

  setWindowsDown(windowsDown: boolean): CarStereoState {
    this.state.windowsDown = windowsDown;
    return this.getState();
  }

  toggleWindowsDown(): CarStereoState {
    return this.setWindowsDown(!this.state.windowsDown);
  }

  setVolume(volume: number): CarStereoState {
    this.state.volume = Number.isFinite(volume) ? clamp(volume, 0, 1) : 0.72;
    return this.getState();
  }

  async loadAudioFile(file: File): Promise<CarStereoState> {
    if (typeof window === 'undefined') return this.getState();
    if (!this.audioEl) {
      this.audioEl = document.createElement('audio');
      this.audioEl.loop = true;
      this.audioEl.crossOrigin = 'anonymous';
    }
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    const url = URL.createObjectURL(file);
    this.activeObjectUrl = url;
    this.audioEl.src = url;
    this.audioEl.load();

    if (this.ctx && this.busInput && !this.mediaSource) {
      this.mediaSource = this.ctx.createMediaElementSource(this.audioEl);
      this.mediaSource.connect(this.busInput);
    }

    this.state.sourceMode = 'mp3';
    this.state.mp3Name = file.name.replace(/\.[^/.]+$/, '').slice(0, 32);
    this.state.enabled = true;
    try {
      await this.audioEl.play();
    } catch {
      // Wait for gesture
    }
    return this.getState();
  }

  switchToSynth(): CarStereoState {
    this.state.sourceMode = 'punjabi_synth';
    if (this.audioEl) {
      this.audioEl.pause();
    }
    return this.getState();
  }

  applyWindowAcoustics(elevationM: number, speedKmh: number): void {
    if (!this.ctx || !this.cabinBassBoost || !this.interiorLowpass || !this.canyonWetGain) {
      return;
    }
    const profile = computeWindowAcoustics({
      windowsDown: this.state.windowsDown,
      elevationM,
      speedKmh,
    });
    const now = this.ctx.currentTime;
    this.cabinBassBoost.gain.setTargetAtTime(profile.cabinSubGainDb, now, 0.12);
    this.interiorLowpass.frequency.setTargetAtTime(profile.stereoLowpassHz, now, 0.12);
    this.canyonWetGain.gain.setTargetAtTime(profile.canyonEchoWet, now, 0.16);
  }

  tick(params: {
    nowMs: number;
    muted: boolean;
    active: boolean;
    elevationM: number;
    speedKmh: number;
  }): number {
    const dtSec =
      this.lastTickMs > 0 ? Math.min(0.05, Math.max(0, (params.nowMs - this.lastTickMs) * 0.001)) : 0.016;
    this.lastTickMs = params.nowMs;

    this.applyWindowAcoustics(params.elevationM, params.speedKmh);

    const shouldPlay = this.state.enabled && !params.muted && params.active;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        shouldPlay ? this.state.volume * 0.65 : 0,
        this.ctx.currentTime,
        0.06
      );
    }

    if (!shouldPlay) {
      this.simBassEnvelope = Math.max(0, this.simBassEnvelope - dtSec * 4.5);
      this.state.bassEnergy = Number(this.simBassEnvelope.toFixed(3));
      return this.state.bassEnergy;
    }

    // Lookahead procedural scheduler for Punjabi 808 + Dhol + Tumbi synth mode
    if (this.ctx && this.busInput && this.state.sourceMode === 'punjabi_synth') {
      const lookaheadEnd = this.ctx.currentTime + 0.11;
      if (this.nextStepTime < this.ctx.currentTime - 0.2) {
        this.nextStepTime = this.ctx.currentTime + 0.02;
      }
      while (this.nextStepTime < lookaheadEnd) {
        const step = generatePunjabiGrooveStep(this.stepIndex);
        this.scheduleGrooveStep(step, this.nextStepTime);
        if (step.kick808 || step.subFreqHz !== null) {
          this.simBassEnvelope = Math.max(this.simBassEnvelope, 0.72 + step.accent * 0.28);
        }
        this.stepIndex = (this.stepIndex + 1) % 16;
        this.nextStepTime += STEREO_STEP_SEC;
      }
    }

    this.simBassEnvelope = Math.max(0, this.simBassEnvelope - dtSec * 3.1);

    let analyserBass = 0;
    if (this.analyser && this.freqBins) {
      this.analyser.getByteFrequencyData(this.freqBins);
      // Low 5 bins capture 40..220 Hz car subwoofer energy
      let sum = 0;
      const count = Math.min(5, this.freqBins.length);
      for (let i = 0; i < count; i++) {
        sum += this.freqBins[i] / 255;
      }
      analyserBass = count > 0 ? clamp((sum / count) * 1.45, 0, 1) : 0;
    }

    this.state.bassEnergy = Number(
      clamp(Math.max(analyserBass, this.simBassEnvelope * 0.85), 0, 1).toFixed(3)
    );
    return this.state.bassEnergy;
  }

  private scheduleGrooveStep(step: PunjabiGrooveStep, t0: number): void {
    if (!this.ctx || !this.busInput) return;

    // 1. Punchy 808 kick + sub-bass glide
    if (step.kick808) {
      const kickOsc = this.ctx.createOscillator();
      const kickGain = this.ctx.createGain();
      kickOsc.type = 'sine';
      kickOsc.frequency.setValueAtTime(128, t0);
      kickOsc.frequency.exponentialRampToValueAtTime(step.subFreqHz ?? 54, t0 + 0.085);
      kickGain.gain.setValueAtTime(0.001, t0);
      kickGain.gain.linearRampToValueAtTime(0.46 * step.accent, t0 + 0.008);
      kickGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      kickOsc.connect(kickGain);
      kickGain.connect(this.busInput);
      kickOsc.start(t0);
      kickOsc.stop(t0 + 0.36);
    } else if (step.subFreqHz !== null) {
      const subOsc = this.ctx.createOscillator();
      const subGain = this.ctx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(step.subFreqHz, t0);
      subGain.gain.setValueAtTime(0.001, t0);
      subGain.gain.linearRampToValueAtTime(0.28, t0 + 0.015);
      subGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
      subOsc.connect(subGain);
      subGain.connect(this.busInput);
      subOsc.start(t0);
      subOsc.stop(t0 + 0.3);
    }

    // 2. Syncopated Dholki slap
    if (step.dholSlap) {
      const dholOsc = this.ctx.createOscillator();
      const dholFilter = this.ctx.createBiquadFilter();
      const dholGain = this.ctx.createGain();
      dholOsc.type = 'triangle';
      dholOsc.frequency.setValueAtTime(310, t0);
      dholOsc.frequency.exponentialRampToValueAtTime(145, t0 + 0.075);
      dholFilter.type = 'bandpass';
      dholFilter.frequency.value = 620;
      dholFilter.Q.value = 1.6;
      dholGain.gain.setValueAtTime(0.001, t0);
      dholGain.gain.linearRampToValueAtTime(0.24 * step.accent, t0 + 0.005);
      dholGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.13);
      dholOsc.connect(dholFilter);
      dholFilter.connect(dholGain);
      dholGain.connect(this.busInput);
      dholOsc.start(t0);
      dholOsc.stop(t0 + 0.14);
    }

    // 3. Crisp rim/ghungroo tick
    if (step.rimTick) {
      const rimOsc = this.ctx.createOscillator();
      const rimFilter = this.ctx.createBiquadFilter();
      const rimGain = this.ctx.createGain();
      rimOsc.type = 'square';
      rimOsc.frequency.setValueAtTime(2400 + (step.step % 3) * 320, t0);
      rimFilter.type = 'highpass';
      rimFilter.frequency.value = 1800;
      rimGain.gain.setValueAtTime(0.001, t0);
      rimGain.gain.linearRampToValueAtTime(0.04, t0 + 0.002);
      rimGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.036);
      rimOsc.connect(rimFilter);
      rimFilter.connect(rimGain);
      rimGain.connect(this.busInput);
      rimOsc.start(t0);
      rimOsc.stop(t0 + 0.042);
    }

    // 4. Warm plucked Tumbi melody string
    if (step.tumbiFreqHz !== null) {
      const tumbiOsc = this.ctx.createOscillator();
      const tumbiMod = this.ctx.createOscillator();
      const modGain = this.ctx.createGain();
      const lp = this.ctx.createBiquadFilter();
      const env = this.ctx.createGain();

      tumbiOsc.type = 'sawtooth';
      tumbiOsc.frequency.setValueAtTime(step.tumbiFreqHz, t0);

      tumbiMod.type = 'sine';
      tumbiMod.frequency.setValueAtTime(step.tumbiFreqHz * 2, t0);
      modGain.gain.setValueAtTime(22, t0);
      modGain.gain.exponentialRampToValueAtTime(2, t0 + 0.14);
      tumbiMod.connect(modGain);
      modGain.connect(tumbiOsc.frequency);

      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2200, t0);
      lp.frequency.exponentialRampToValueAtTime(640, t0 + 0.17);

      env.gain.setValueAtTime(0.001, t0);
      env.gain.linearRampToValueAtTime(0.11 * step.accent, t0 + 0.006);
      env.gain.exponentialRampToValueAtTime(0.001, t0 + 0.19);

      tumbiOsc.connect(lp);
      lp.connect(env);
      env.connect(this.busInput);
      tumbiMod.start(t0);
      tumbiOsc.start(t0);
      tumbiMod.stop(t0 + 0.21);
      tumbiOsc.stop(t0 + 0.21);
    }
  }

  dispose(): void {
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.src = '';
    }
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
  }
}
