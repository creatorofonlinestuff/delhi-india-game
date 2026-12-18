import {
  ParsedVoiceCommand,
  parseCockpitVoiceCommand,
} from './voiceCommandParser';

export interface VoiceCommandCallbacks {
  onStateChange: (listening: boolean, statusText: string) => void;
  onCommand: (transcript: string, parsed: ParsedVoiceCommand) => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export class CockpitVoiceCommandController {
  private recognition: SpeechRecognition | null = null;
  private listening = false;
  private manualStop = false;

  constructor(private callbacks: VoiceCommandCallbacks) {}

  isSupported(): boolean {
    return getSpeechRecognitionCtor() !== null;
  }

  isListening(): boolean {
    return this.listening;
  }

  toggle(): void {
    if (this.listening) {
      this.stop();
    } else {
      this.start();
    }
  }

  start(): void {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      this.listening = false;
      this.callbacks.onStateChange(
        false,
        'SpeechRecognition unavailable in this browser'
      );
      return;
    }

    if (this.listening && this.recognition) return;

    this.manualStop = false;
    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = 'en-IN';

      rec.onstart = () => {
        this.listening = true;
        this.callbacks.onStateChange(
          true,
          'Listening… Say "Nature", "Traffic", "Toggle HUD", or "Photo"'
        );
      };

      rec.onresult = (event: SpeechRecognitionEvent) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (!res?.isFinal) continue;
          const transcript = res[0]?.transcript?.trim() ?? '';
          if (!transcript) continue;
          const parsed = parseCockpitVoiceCommand(transcript);
          this.callbacks.onCommand(transcript, parsed);
        }
      };

      rec.onerror = (event: SpeechRecognitionErrorEvent) => {
        const err = event.error || 'unknown';
        if (err === 'not-allowed' || err === 'service-not-allowed') {
          this.manualStop = true;
          this.listening = false;
          this.callbacks.onStateChange(false, 'Mic permission denied');
        } else if (err === 'audio-capture') {
          this.manualStop = true;
          this.listening = false;
          this.callbacks.onStateChange(false, 'No microphone detected');
        } else if (err === 'no-speech') {
          this.callbacks.onStateChange(
            this.listening,
            'No speech heard — listening…'
          );
        } else {
          this.listening = false;
          this.callbacks.onStateChange(false, `Voice paused (${err})`);
        }
      };

      rec.onend = () => {
        if (!this.manualStop && this.listening) {
          try {
            rec.start();
            return;
          } catch {
            // Fall through to stopped state
          }
        }
        this.listening = false;
        this.callbacks.onStateChange(false, 'Voice Cmd Ready');
      };

      this.recognition = rec;
      rec.start();
    } catch (err) {
      this.listening = false;
      this.callbacks.onStateChange(
        false,
        err instanceof Error ? err.message : 'Unable to start voice commands'
      );
    }
  }

  stop(): void {
    this.manualStop = true;
    this.listening = false;
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore stop errors when already inactive
      }
      this.recognition = null;
    }
    this.callbacks.onStateChange(false, 'Voice Cmd Off');
  }

  dispose(): void {
    this.stop();
  }
}
