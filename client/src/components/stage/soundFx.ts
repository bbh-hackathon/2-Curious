import type { StageSoundCue } from "@curious-minds/shared";

export type ExtendedSoundCue = StageSoundCue | "fanfare" | "wrong" | "stamp";

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    return null;
  }
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

function playTone(
  ctx: AudioContext,
  options: {
    freqStart: number;
    freqEnd?: number;
    duration: number;
    delay?: number;
    type?: OscillatorType;
    gain?: number;
  },
): void {
  const now = ctx.currentTime + (options.delay ?? 0);
  const osc = ctx.createOscillator();
  const gainNode = ctx.createGain();

  osc.type = options.type ?? "sine";
  osc.frequency.setValueAtTime(options.freqStart, now);
  if (options.freqEnd !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, options.freqEnd),
      now + options.duration,
    );
  }

  const peak = options.gain ?? 0.14;
  gainNode.gain.setValueAtTime(0.001, now);
  gainNode.gain.linearRampToValueAtTime(peak, now + 0.015);
  gainNode.gain.exponentialRampToValueAtTime(0.0008, now + options.duration);

  osc.connect(gainNode);
  gainNode.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + options.duration + 0.02);
}

/**
 * Lightweight, zero-asset procedural Web Audio sound synthesizer
 * for playful kid-friendly feedback without shipping audio bundles.
 */
export function playStageSound(cue: ExtendedSoundCue, muted: boolean): void {
  if (muted) {
    return;
  }
  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }

  switch (cue) {
    case "pop":
      playTone(ctx, {
        freqStart: 360,
        freqEnd: 740,
        duration: 0.11,
        type: "sine",
        gain: 0.16,
      });
      break;

    case "sparkle":
      playTone(ctx, { freqStart: 660, freqEnd: 880, duration: 0.1, type: "triangle", gain: 0.12 });
      playTone(ctx, { freqStart: 990, freqEnd: 1320, duration: 0.14, delay: 0.06, type: "sine", gain: 0.12 });
      playTone(ctx, { freqStart: 1320, freqEnd: 1760, duration: 0.16, delay: 0.12, type: "sine", gain: 0.1 });
      break;

    case "chime":
      playTone(ctx, { freqStart: 523.25, duration: 0.18, type: "triangle", gain: 0.14 });
      playTone(ctx, { freqStart: 783.99, duration: 0.24, delay: 0.08, type: "sine", gain: 0.13 });
      break;

    case "whoosh":
      playTone(ctx, {
        freqStart: 240,
        freqEnd: 580,
        duration: 0.2,
        type: "triangle",
        gain: 0.11,
      });
      break;

    case "boing":
      playTone(ctx, {
        freqStart: 220,
        freqEnd: 540,
        duration: 0.12,
        type: "sine",
        gain: 0.15,
      });
      playTone(ctx, {
        freqStart: 540,
        freqEnd: 310,
        duration: 0.14,
        delay: 0.1,
        type: "sine",
        gain: 0.11,
      });
      break;

    case "fanfare":
      playTone(ctx, { freqStart: 523.25, duration: 0.13, type: "triangle", gain: 0.14 });
      playTone(ctx, { freqStart: 659.25, duration: 0.13, delay: 0.1, type: "triangle", gain: 0.14 });
      playTone(ctx, { freqStart: 783.99, duration: 0.15, delay: 0.2, type: "triangle", gain: 0.15 });
      playTone(ctx, { freqStart: 1046.5, duration: 0.32, delay: 0.3, type: "sine", gain: 0.16 });
      break;

    case "wrong":
      playTone(ctx, {
        freqStart: 260,
        freqEnd: 175,
        duration: 0.2,
        type: "sawtooth",
        gain: 0.07,
      });
      break;

    case "stamp":
      playTone(ctx, {
        freqStart: 440,
        freqEnd: 660,
        duration: 0.09,
        type: "triangle",
        gain: 0.12,
      });
      break;
  }
}
