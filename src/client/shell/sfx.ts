/**
 * Sound effects synthesised with Web Audio: no audio files. The context is created on the
 * first user gesture (`unlock`), as browsers require.
 */

import type { SoundCue } from "../engine/contract";

export interface Sfx {
  /** Call from a user gesture. */
  unlock(): void;
  readonly muted: boolean;
  setMuted(muted: boolean): void;
  cue(cue: SoundCue, intensity: number, pitch?: number): void;
  countdown(final: boolean): void;
  fanfare(): void;
}

/** A pentatonic scale, so peg hits chime instead of clashing: 14 notes, one for each row of the plinko board. */
const PENTATONIC = [392, 440, 523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093, 2349.32];

export function createSfx(initiallyMuted: boolean): Sfx {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let muted = initiallyMuted;

  function tone(frequency: number, duration: number, volume: number, type: OscillatorType = "sine", delay = 0, glideTo?: number) {
    if (!context || !master || muted) return;
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    if (glideTo) oscillator.frequency.exponentialRampToValueAtTime(glideTo, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  function thud(volume: number, duration: number, cutoff: number) {
    if (!context || !master || !noise || muted) return;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noise;
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    gain.gain.setValueAtTime(volume, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
    source.connect(filter).connect(gain).connect(master);
    source.start();
    source.stop(context.currentTime + duration + 0.02);
  }

  return {
    unlock() {
      if (context) {
        void context.resume();
        return;
      }
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      context = new Ctor();
      master = context.createGain();
      master.gain.value = 0.5;
      master.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate * 0.3, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    },
    get muted() {
      return muted;
    },
    setMuted(next) {
      muted = next;
    },
    cue(cue, intensity, pitch = 0.5) {
      const level = Math.max(0, Math.min(1, intensity));
      switch (cue) {
        case "peg":
          tone(PENTATONIC[Math.min(PENTATONIC.length - 1, Math.floor(pitch * PENTATONIC.length))]!, 0.16, 0.05 + level * 0.07, "triangle");
          break;
        case "bell": {
          // A struck bell: a fundamental with an inharmonic partial ringing on above it.
          const fundamental = pitch < 0.5 ? 1046.5 : 1318.51;
          tone(fundamental, 0.7, 0.07 + level * 0.07, "sine");
          tone(fundamental * 2.76, 0.45, 0.02 + level * 0.03, "sine");
          break;
        }
        case "crack":
          thud(0.05 + level * 0.12, 0.05, 5200);
          tone(1800 + pitch * 1400, 0.09, 0.02 + level * 0.04, "square", 0.01, 600);
          break;
        case "impact":
          thud(0.06 + level * 0.16, 0.07, 500 + level * 1400);
          break;
        case "splash":
          thud(0.1 + level * 0.15, 0.25, 2400);
          break;
        case "whoosh":
          tone(220, 0.35, 0.05 + level * 0.06, "sawtooth", 0, 880);
          break;
        case "slowmo":
          tone(520, 0.9, 0.12, "sine", 0, 110);
          break;
        case "finish":
          tone(880 + (1 - pitch) * 440, 0.3, 0.1 + level * 0.1, "triangle");
          tone(1320 + (1 - pitch) * 660, 0.4, 0.06 + level * 0.06, "sine", 0.07);
          break;
      }
    },
    countdown(final) {
      if (final) {
        tone(1046.5, 0.5, 0.22, "square");
        tone(1568, 0.5, 0.12, "triangle", 0.02);
      } else {
        tone(523.25, 0.14, 0.16, "square");
      }
    },
    fanfare() {
      [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((frequency, i) => tone(frequency, 0.38, 0.16, "triangle", i * 0.11));
      tone(1046.5, 0.9, 0.1, "sine", 0.6);
    },
  };
}
