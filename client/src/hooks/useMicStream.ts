import { useCallback, useEffect, useRef, useState } from "react";

const TARGET_SAMPLE_RATE = 24_000;
const CHUNK_SAMPLES = 1_920; // 80ms at 24 kHz (matches Gradium ASR frame_size)
const MAX_RECORDING_MS = 15_000;

const PCM_WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const copy = new Float32Array(input[0].length);
      copy.set(input[0]);
      this.port.postMessage(copy.buffer, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor("curious-pcm-capture", PcmCaptureProcessor);
`;

export interface UseMicStreamOptions {
  onStart: (turnId: string, sampleRate: number, mimeType: string) => void;
  onChunk: (turnId: string, audioBase64: string) => void;
  onEnd: (turnId: string) => void;
  onError?: (message: string) => void;
}

export interface UseMicStreamResult {
  isRecording: boolean;
  isSupported: boolean;
  audioLevel: number;
  startRecording: (turnId: string) => Promise<boolean>;
  stopRecording: () => void;
}

function resampleFloat32(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate || input.length === 0) {
    return input;
  }
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[Math.min(idx, input.length - 1)] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

function float32ToPcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 32_768) : Math.round(clamped * 32_767);
    view.setInt16(i * 2, int16, true);
  }

  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return window.btoa(binary);
}

export function useMicStream({
  onStart,
  onChunk,
  onEnd,
  onError,
}: UseMicStreamOptions): UseMicStreamResult {
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [audioLevel, setAudioLevel] = useState<number>(0);

  const isSupported =
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  const onStartRef = useRef(onStart);
  const onChunkRef = useRef(onChunk);
  const onEndRef = useRef(onEnd);
  const onErrorRef = useRef(onError);
  onStartRef.current = onStart;
  onChunkRef.current = onChunk;
  onEndRef.current = onEnd;
  onErrorRef.current = onError;

  const activeTurnIdRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorNodeRef = useRef<AudioNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const maxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSamplesRef = useRef<number[]>([]);
  const lastLevelUpdateRef = useRef<number>(0);

  const flushBufferedSamples = useCallback((turnId: string, flushAll: boolean): void => {
    const pending = pendingSamplesRef.current;
    while (pending.length >= CHUNK_SAMPLES) {
      const slice = pending.splice(0, CHUNK_SAMPLES);
      const base64 = float32ToPcm16Base64(new Float32Array(slice));
      onChunkRef.current(turnId, base64);
    }
    if (flushAll && pending.length > 0) {
      const rest = pending.splice(0, pending.length);
      const base64 = float32ToPcm16Base64(new Float32Array(rest));
      onChunkRef.current(turnId, base64);
    }
  }, []);

  const teardownAudio = useCallback((): void => {
    if (maxTimerRef.current) {
      clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }

    try {
      processorNodeRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    processorNodeRef.current = null;

    try {
      sourceNodeRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    sourceNodeRef.current = null;

    try {
      silentGainRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    silentGainRef.current = null;

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }

    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx.state !== "closed") {
        void ctx.close().catch(() => {
          // Ignore close errors
        });
      }
    }

    if (workletUrlRef.current) {
      URL.revokeObjectURL(workletUrlRef.current);
      workletUrlRef.current = null;
    }

    pendingSamplesRef.current = [];
    setAudioLevel(0);
  }, []);

  const stopRecording = useCallback((): void => {
    const turnId = activeTurnIdRef.current;
    if (!turnId) {
      teardownAudio();
      setIsRecording(false);
      return;
    }
    activeTurnIdRef.current = null;
    flushBufferedSamples(turnId, true);
    teardownAudio();
    setIsRecording(false);
    onEndRef.current(turnId);
  }, [flushBufferedSamples, teardownAudio]);

  const handleFloatSamples = useCallback(
    (samples: Float32Array, sourceSampleRate: number): void => {
      const turnId = activeTurnIdRef.current;
      if (!turnId || samples.length === 0) {
        return;
      }

      // Compute lightweight RMS level (~15fps) for pulsing mic animation
      const now = performance.now();
      if (now - lastLevelUpdateRef.current > 65) {
        let sumSq = 0;
        for (let i = 0; i < samples.length; i += 4) {
          const s = samples[i] ?? 0;
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, samples.length / 4));
        setAudioLevel(Math.min(1, rms * 4.5));
        lastLevelUpdateRef.current = now;
      }

      const resampled = resampleFloat32(
        samples,
        sourceSampleRate,
        TARGET_SAMPLE_RATE,
      );
      const pending = pendingSamplesRef.current;
      for (let i = 0; i < resampled.length; i += 1) {
        pending.push(resampled[i] ?? 0);
      }
      flushBufferedSamples(turnId, false);
    },
    [flushBufferedSamples],
  );

  const startRecording = useCallback(
    async (turnId: string): Promise<boolean> => {
      if (!isSupported) {
        onErrorRef.current?.(
          "Your browser doesn't support microphone capture. Type your question instead!",
        );
        return false;
      }

      if (activeTurnIdRef.current) {
        stopRecording();
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        streamRef.current = stream;

        const AudioCtx =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) {
          throw new Error("Web Audio API is unavailable in this browser.");
        }

        let ctx: AudioContext;
        try {
          ctx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE });
        } catch {
          ctx = new AudioCtx();
        }
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") {
          await ctx.resume();
        }

        const source = ctx.createMediaStreamSource(stream);
        sourceNodeRef.current = source;

        // Route through a 0-gain node so audio nodes stay active without speaker feedback
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        silentGain.connect(ctx.destination);
        silentGainRef.current = silentGain;

        activeTurnIdRef.current = turnId;
        pendingSamplesRef.current = [];
        onStartRef.current(turnId, TARGET_SAMPLE_RATE, "audio/pcm;rate=24000");

        let attachedWorklet = false;
        if (ctx.audioWorklet) {
          try {
            const blob = new Blob([PCM_WORKLET_CODE], {
              type: "application/javascript",
            });
            const url = URL.createObjectURL(blob);
            workletUrlRef.current = url;
            await ctx.audioWorklet.addModule(url);
            const workletNode = new AudioWorkletNode(ctx, "curious-pcm-capture");
            workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
              if (event.data instanceof ArrayBuffer) {
                handleFloatSamples(new Float32Array(event.data), ctx.sampleRate);
              }
            };
            source.connect(workletNode);
            workletNode.connect(silentGain);
            processorNodeRef.current = workletNode;
            attachedWorklet = true;
          } catch {
            // Fall back to ScriptProcessorNode below
          }
        }

        if (!attachedWorklet) {
          const scriptNode = ctx.createScriptProcessor(2048, 1, 1);
          scriptNode.onaudioprocess = (event) => {
            const inputData = event.inputBuffer.getChannelData(0);
            handleFloatSamples(inputData, ctx.sampleRate);
          };
          source.connect(scriptNode);
          scriptNode.connect(silentGain);
          processorNodeRef.current = scriptNode;
        }

        setIsRecording(true);

        maxTimerRef.current = setTimeout(() => {
          stopRecording();
        }, MAX_RECORDING_MS);

        return true;
      } catch (err) {
        activeTurnIdRef.current = null;
        teardownAudio();
        setIsRecording(false);
        const msg =
          err instanceof DOMException && err.name === "NotAllowedError"
            ? "Microphone permission was blocked. Allow mic access or type your question!"
            : err instanceof Error
              ? `Couldn't access microphone: ${err.message}`
              : "Couldn't access microphone. Type your question instead!";
        onErrorRef.current?.(msg);
        return false;
      }
    },
    [handleFloatSamples, isSupported, stopRecording, teardownAudio],
  );

  useEffect(() => {
    return () => {
      activeTurnIdRef.current = null;
      teardownAudio();
    };
  }, [teardownAudio]);

  return {
    isRecording,
    isSupported,
    audioLevel,
    startRecording,
    stopRecording,
  };
}
