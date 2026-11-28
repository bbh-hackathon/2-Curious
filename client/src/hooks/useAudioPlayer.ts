import { useCallback, useEffect, useRef, useState } from "react";

export interface TtsAudioChunkInput {
  turnId: string;
  seq: number;
  audioBase64: string;
  format: string;
}

export interface UseAudioPlayerOptions {
  muted: boolean;
}

export interface UseAudioPlayerResult {
  isSpeaking: boolean;
  unlock: () => void;
  prepareTurn: (turnId: string, fallbackText?: string) => void;
  enqueueChunk: (chunk: TtsAudioChunkInput) => void;
  markTurnDone: (turnId: string) => void;
  stop: () => void;
}

function parsePcmSampleRate(format: string): number | null {
  const lower = format.toLowerCase().trim();
  if (lower === "pcm") {
    return 48_000;
  }
  const match = /^pcm[_-]?(\d+)$/.exec(lower);
  if (!match) {
    return null;
  }
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 8_000 && parsed <= 96_000
    ? parsed
    : 24_000;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function pcm16LeToFloat32(bytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const floats = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i += 1) {
    floats[i] = view.getInt16(i * 2, true) / 32_768;
  }
  return floats;
}

export function useAudioPlayer({
  muted,
}: UseAudioPlayerOptions): UseAudioPlayerResult {
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);

  const activeTurnIdRef = useRef<string | null>(null);
  const cancelledTurnsRef = useRef<Set<string>>(new Set());
  const chunksReceivedRef = useRef<number>(0);
  const turnDoneRef = useRef<boolean>(true);
  const fallbackTextByTurnRef = useRef<Map<string, string>>(new Map());
  const mutedRef = useRef<boolean>(muted);

  const ensureAudioGraph = useCallback((): {
    ctx: AudioContext;
    gain: GainNode;
  } | null => {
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

    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      const ctx = new AudioCtx();
      const gain = ctx.createGain();
      gain.gain.value = mutedRef.current ? 0 : 1;
      gain.connect(ctx.destination);
      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
    }

    const ctx = audioCtxRef.current;
    const gain = gainNodeRef.current!;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {
        // Browser may require a user gesture; next gesture will resume
      });
    }
    return { ctx, gain };
  }, []);

  const stopActiveSources = useCallback((): void => {
    for (const source of activeSourcesRef.current) {
      source.onended = null;
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speechSynthesis cancel errors
      }
    }
  }, []);

  const rememberCancelledTurn = useCallback((turnId: string | null): void => {
    if (!turnId) return;
    const set = cancelledTurnsRef.current;
    set.add(turnId);
    if (set.size > 60) {
      const oldest = set.values().next().value;
      if (oldest) {
        set.delete(oldest);
      }
    }
  }, []);

  const stop = useCallback((): void => {
    rememberCancelledTurn(activeTurnIdRef.current);
    activeTurnIdRef.current = null;
    turnDoneRef.current = true;
    chunksReceivedRef.current = 0;
    stopActiveSources();
    setIsSpeaking(false);
  }, [rememberCancelledTurn, stopActiveSources]);

  const unlock = useCallback((): void => {
    ensureAudioGraph();
  }, [ensureAudioGraph]);

  const prepareTurn = useCallback(
    (turnId: string, fallbackText?: string): void => {
      if (fallbackText) {
        fallbackTextByTurnRef.current.set(turnId, fallbackText);
        if (fallbackTextByTurnRef.current.size > 30) {
          const oldest = fallbackTextByTurnRef.current.keys().next().value;
          if (oldest) {
            fallbackTextByTurnRef.current.delete(oldest);
          }
        }
      }

      if (activeTurnIdRef.current && activeTurnIdRef.current !== turnId) {
        rememberCancelledTurn(activeTurnIdRef.current);
        stopActiveSources();
      }
      cancelledTurnsRef.current.delete(turnId);
      activeTurnIdRef.current = turnId;
      chunksReceivedRef.current = 0;
      turnDoneRef.current = false;
    },
    [rememberCancelledTurn, stopActiveSources],
  );

  const scheduleBuffer = useCallback(
    (ctx: AudioContext, gain: GainNode, buffer: AudioBuffer, turnId: string) => {
      if (mutedRef.current || activeTurnIdRef.current !== turnId) {
        return;
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);

      const minStart = ctx.currentTime + 0.03;
      const startAt =
        nextStartTimeRef.current > ctx.currentTime + 0.005
          ? nextStartTimeRef.current
          : minStart;

      activeSourcesRef.current.add(source);
      setIsSpeaking(true);

      source.onended = () => {
        activeSourcesRef.current.delete(source);
        source.disconnect();
        if (activeSourcesRef.current.size === 0 && turnDoneRef.current) {
          setIsSpeaking(false);
        }
      };

      source.start(startAt);
      nextStartTimeRef.current = startAt + buffer.duration;
    },
    [],
  );

  const enqueueChunk = useCallback(
    (chunk: TtsAudioChunkInput): void => {
      if (cancelledTurnsRef.current.has(chunk.turnId)) {
        return;
      }

      if (activeTurnIdRef.current !== chunk.turnId) {
        rememberCancelledTurn(activeTurnIdRef.current);
        stopActiveSources();
        activeTurnIdRef.current = chunk.turnId;
        chunksReceivedRef.current = 0;
        turnDoneRef.current = false;
      }

      chunksReceivedRef.current += 1;

      if (mutedRef.current) {
        return;
      }

      const graph = ensureAudioGraph();
      if (!graph) {
        return;
      }

      const { ctx, gain } = graph;
      const bytes = base64ToUint8Array(chunk.audioBase64);
      if (bytes.byteLength === 0) {
        return;
      }

      const sampleRate = parsePcmSampleRate(chunk.format);
      if (sampleRate !== null) {
        const floats = pcm16LeToFloat32(bytes);
        if (floats.length === 0) {
          return;
        }
        const buffer = ctx.createBuffer(1, floats.length, sampleRate);
        buffer.getChannelData(0).set(floats);
        scheduleBuffer(ctx, gain, buffer, chunk.turnId);
        return;
      }

      // Fallback for encoded formats such as WAV
      const copy = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(copy).set(bytes);
      void ctx
        .decodeAudioData(copy)
        .then((decoded) => {
          scheduleBuffer(ctx, gain, decoded, chunk.turnId);
        })
        .catch(() => {
          // Ignore malformed chunk
        });
    },
    [ensureAudioGraph, rememberCancelledTurn, scheduleBuffer, stopActiveSources],
  );

  const speakWithBrowserFallback = useCallback((text: string): void => {
    if (
      mutedRef.current ||
      typeof window === "undefined" ||
      !("speechSynthesis" in window)
    ) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.02;
      utterance.pitch = 1.08;
      utterance.onstart = () => setIsSpeaking(true);
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utterance);
    } catch {
      setIsSpeaking(false);
    }
  }, []);

  const markTurnDone = useCallback(
    (turnId: string): void => {
      if (cancelledTurnsRef.current.has(turnId)) {
        fallbackTextByTurnRef.current.delete(turnId);
        return;
      }

      const fallbackText = fallbackTextByTurnRef.current.get(turnId);
      fallbackTextByTurnRef.current.delete(turnId);

      if (activeTurnIdRef.current === turnId) {
        turnDoneRef.current = true;
        if (chunksReceivedRef.current === 0 && fallbackText && !mutedRef.current) {
          speakWithBrowserFallback(fallbackText);
          return;
        }
        if (activeSourcesRef.current.size === 0) {
          setIsSpeaking(false);
        }
      }
    },
    [speakWithBrowserFallback],
  );

  // Sync mute state immediately
  useEffect(() => {
    mutedRef.current = muted;
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = muted ? 0 : 1;
    }
    if (muted) {
      stop();
    }
  }, [muted, stop]);

  // Unlock Web Audio on the first user gesture so mobile/Safari autoplay works smoothly
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleGesture = (): void => {
      ensureAudioGraph();
    };
    window.addEventListener("pointerdown", handleGesture, { passive: true });
    window.addEventListener("keydown", handleGesture, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", handleGesture);
      window.removeEventListener("keydown", handleGesture);
    };
  }, [ensureAudioGraph]);

  // Full cleanup on unmount
  useEffect(() => {
    return () => {
      stopActiveSources();
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        void audioCtxRef.current.close().catch(() => {
          // Ignore close error
        });
      }
      audioCtxRef.current = null;
      gainNodeRef.current = null;
    };
  }, [stopActiveSources]);

  return {
    isSpeaking,
    unlock,
    prepareTurn,
    enqueueChunk,
    markTurnDone,
    stop,
  };
}
