export interface LiveTranslateState {
  active: boolean;
  connecting: boolean;
  targetLanguageCode: string;
  status: string;
  inputTranscript: string;
  outputTranscript: string;
  error: string | null;
}

export const LIVE_TRANSLATE_LANGUAGES = [
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'en', label: 'English' },
  { code: 'pa', label: 'Punjabi (ਪੰਜਾਬੀ)' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
];

function floatToInt16Base64(floatData: Float32Array): string {
  const int16 = new Int16Array(floatData.length);
  for (let i = 0; i < floatData.length; i++) {
    const s = Math.max(-1, Math.min(1, floatData[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64PcmToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(
    bytes.buffer,
    bytes.byteOffset,
    Math.floor(bytes.byteLength / 2)
  );
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

export class LiveTranslateClient {
  private ws: WebSocket | null = null;
  private captureCtx: AudioContext | null = null;
  private playbackCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private nextPlaybackTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();

  private state: LiveTranslateState = {
    active: false,
    connecting: false,
    targetLanguageCode: 'hi',
    status: 'Standby',
    inputTranscript: '',
    outputTranscript: '',
    error: null,
  };

  constructor(private onChange: (state: LiveTranslateState) => void) {}

  getState(): LiveTranslateState {
    return { ...this.state };
  }

  setTargetLanguage(code: string): void {
    this.state.targetLanguageCode = code;
    this.emit();
  }

  private emit(): void {
    this.onChange({ ...this.state });
  }

  async start(targetLanguageCode = this.state.targetLanguageCode): Promise<void> {
    if (this.state.active || this.state.connecting) return;
    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.state.error = 'Microphone capture is unavailable in this browser.';
      this.state.status = 'Mic Unavailable';
      this.emit();
      return;
    }

    this.state = {
      active: false,
      connecting: true,
      targetLanguageCode,
      status: 'Connecting mic & Live Translation…',
      inputTranscript: '',
      outputTranscript: '',
      error: null,
    };
    this.emit();

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });

      this.captureCtx = new AudioContext({ sampleRate: 16000 });
      this.playbackCtx = new AudioContext({ sampleRate: 24000 });
      this.nextPlaybackTime = 0;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/api/live-translate`);
      this.ws = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            targetLanguageCode,
          })
        );
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as {
            type?: string;
            text?: string;
            data?: string;
            error?: string;
          };
          if (msg.type === 'ready') {
            this.state.connecting = false;
            this.state.active = true;
            this.state.status = `Translating live → ${targetLanguageCode.toUpperCase()}`;
            this.startAudioCaptureLoop();
            this.emit();
          } else if (msg.type === 'inputTranscript' && msg.text) {
            this.state.inputTranscript += msg.text;
            this.emit();
          } else if (msg.type === 'outputTranscript' && msg.text) {
            this.state.outputTranscript += msg.text;
            this.emit();
          } else if (msg.type === 'audio' && msg.data) {
            this.schedulePcm24Playback(msg.data);
          } else if (msg.type === 'interrupted') {
            this.clearPlaybackQueue();
          } else if (msg.type === 'turnComplete') {
            if (this.state.inputTranscript && !this.state.inputTranscript.endsWith('\n')) {
              this.state.inputTranscript += '\n';
            }
            if (this.state.outputTranscript && !this.state.outputTranscript.endsWith('\n')) {
              this.state.outputTranscript += '\n';
            }
            this.emit();
          } else if (msg.type === 'error') {
            this.state.error = msg.error || 'Live Translation error.';
            this.state.status = 'Translation Error';
            this.stopCleanupOnly();
            this.emit();
          } else if (msg.type === 'closed') {
            this.stopCleanupOnly();
            this.state.status = 'Standby';
            this.emit();
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        this.state.error = 'WebSocket connection to /api/live-translate failed.';
        this.state.status = 'Connection Failed';
        this.stopCleanupOnly();
        this.emit();
      };

      ws.onclose = () => {
        if (this.state.active || this.state.connecting) {
          this.stopCleanupOnly();
          this.state.status = this.state.error ? 'Error' : 'Standby';
          this.emit();
        }
      };
    } catch (err) {
      this.state.error =
        err instanceof Error ? err.message : 'Unable to access microphone.';
      this.state.status = 'Mic Permission Needed';
      this.stopCleanupOnly();
      this.emit();
    }
  }

  private startAudioCaptureLoop(): void {
    if (!this.captureCtx || !this.mediaStream || !this.ws) return;
    const source = this.captureCtx.createMediaStreamSource(this.mediaStream);
    const processor = this.captureCtx.createScriptProcessor(4096, 1, 1);
    const muteGain = this.captureCtx.createGain();
    muteGain.gain.value = 0;

    processor.onaudioprocess = (e) => {
      if (!this.state.active || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return;
      }
      const input = e.inputBuffer.getChannelData(0);
      const b64 = floatToInt16Base64(input);
      this.ws.send(JSON.stringify({ type: 'audio', data: b64 }));
    };

    source.connect(processor);
    processor.connect(muteGain);
    muteGain.connect(this.captureCtx.destination);
    this.sourceNode = source;
    this.processorNode = processor;
  }

  private schedulePcm24Playback(base64Data: string): void {
    const ctx = this.playbackCtx;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const floatSamples = base64PcmToFloat32(base64Data);
    if (floatSamples.length === 0) return;

    const buffer = ctx.createBuffer(1, floatSamples.length, 24000);
    buffer.copyToChannel(new Float32Array(floatSamples), 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);

    const startTime = Math.max(ctx.currentTime + 0.02, this.nextPlaybackTime);
    src.start(startTime);
    this.nextPlaybackTime = startTime + buffer.duration;
    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
    };
  }

  private clearPlaybackQueue(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    if (this.playbackCtx) {
      this.nextPlaybackTime = this.playbackCtx.currentTime;
    }
  }

  private stopCleanupOnly(): void {
    this.state.active = false;
    this.state.connecting = false;
    this.clearPlaybackQueue();
    if (this.processorNode) {
      try {
        this.processorNode.disconnect();
      } catch {
        // ignore
      }
      this.processorNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.captureCtx) {
      void this.captureCtx.close().catch(() => {});
      this.captureCtx = null;
    }
    if (this.playbackCtx) {
      void this.playbackCtx.close().catch(() => {});
      this.playbackCtx = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'stop' }));
        }
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  stop(): void {
    this.stopCleanupOnly();
    this.state.status = 'Standby';
    this.emit();
  }

  dispose(): void {
    this.stopCleanupOnly();
  }
}
