import WebSocket from "ws";
import { z } from "zod";
import { config } from "../config.js";

const DEFAULT_TTS_TIMEOUT_MS = 25_000;
const DEFAULT_ASR_FINISH_TIMEOUT_MS = 8_000;
const MAX_TTS_TEXT_LENGTH = 700;
const ASR_TARGET_SAMPLE_RATE = 24_000;
const ASR_DEFAULT_FRAME_SIZE = 1_920;

const SUPPORTED_ASR_LANGUAGES = new Set([
  "en",
  "fr",
  "de",
  "es",
  "pt",
  "ar",
  "hi",
  "ko",
  "ja",
  "pl",
  "sv",
  "fi",
  "no",
  "it",
  "nl",
  "any",
]);

/**
 * Verified Gradium EU/US catalog voice IDs selected for warm, upbeat kid-friendly narration.
 * Overridden when GRADIUM_VOICE_ID is configured in the environment.
 */
const DEFAULT_VOICE_BY_LANGUAGE: Record<string, string> = {
  en: "NbpkqMVS3CJeq2j8", // Zoey — playful, upbeat American English
  de: "KTGOT2zKx4qk7BbF", // Carlotta — lively German with springy phrasing
  fr: "rqqeErpASHVQXHDd", // Baptiste — lively, expressive French
  es: "EQcQFGkYfMn5YJgx", // Nerea — warm, light Spanish
  pt: "GTvrC7KoMrh0b4aH", // Salvador — energetic Portuguese
};

const GradiumReadyMessageSchema = z.object({
  type: z.literal("ready"),
  model_name: z.string().optional(),
  sample_rate: z.number().int().positive().optional(),
  frame_size: z.number().int().positive().optional(),
});

const GradiumAudioMessageSchema = z.object({
  type: z.literal("audio"),
  audio: z.string(),
});

const GradiumTextMessageSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
  start_s: z.number().nonnegative().optional(),
  stop_s: z.number().nonnegative().optional(),
});

const GradiumEndMessageSchema = z.object({
  type: z.literal("end_of_stream"),
});

const GradiumErrorMessageSchema = z.object({
  type: z.literal("error"),
  message: z.string().optional(),
  code: z.union([z.string(), z.number()]).optional(),
});

const GradiumServerMessageSchema = z.discriminatedUnion("type", [
  GradiumReadyMessageSchema,
  GradiumAudioMessageSchema,
  GradiumTextMessageSchema,
  GradiumEndMessageSchema,
  GradiumErrorMessageSchema,
]);

export interface GradiumTtsChunk {
  seq: number;
  audioBase64: string;
  format: string;
}

export interface GradiumTtsWord {
  word: string;
  startS: number;
  stopS: number;
}

export interface GradiumTtsOptions {
  text: string;
  language?: string;
  voiceId?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  onAudioChunk: (chunk: GradiumTtsChunk) => void;
  onWord?: (word: GradiumTtsWord) => void;
}

export interface GradiumTtsResult {
  model: string;
  voiceId: string;
  format: string;
  sampleRate: number;
  chunkCount: number;
  audioBytes: number;
  latencyMs: number;
  firstAudioLatencyMs?: number;
}

export function isGradiumConfigured(): boolean {
  return Boolean(config.GRADIUM_API_KEY);
}

export function getGradiumTtsModelLabel(): string {
  return `gradium-${config.GRADIUM_REGION}-tts`;
}

export function getGradiumAsrModelLabel(): string {
  return `gradium-${config.GRADIUM_REGION}-asr`;
}

export function resolveGradiumVoiceId(language?: string): string {
  if (config.GRADIUM_VOICE_ID) {
    return config.GRADIUM_VOICE_ID;
  }
  const baseLang = (language ?? "en").toLowerCase().split("-")[0] ?? "en";
  return DEFAULT_VOICE_BY_LANGUAGE[baseLang] ?? DEFAULT_VOICE_BY_LANGUAGE.en!;
}

/**
 * Cleans emoji / markdown clutter so TTS speaks naturally and smoothly.
 */
export function sanitizeTextForSpeech(rawText: string): string {
  const withoutEmojis = rawText
    .replace(/\p{Extended_Pictographic}/gu, " ")
    .replace(/[\u200d\ufe0f]/g, " ")
    .replace(/[*_`#~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (withoutEmojis.length <= MAX_TTS_TEXT_LENGTH) {
    return withoutEmojis;
  }
  return `${withoutEmojis.slice(0, MAX_TTS_TEXT_LENGTH - 1).trimEnd()}…`;
}

function getTtsEndpointUrl(): string {
  return `wss://${config.GRADIUM_REGION}.api.gradium.ai/api/speech/tts`;
}

function getAsrEndpointUrl(): string {
  return `wss://${config.GRADIUM_REGION}.api.gradium.ai/api/speech/asr`;
}

function resolveAsrLanguage(language?: string): string {
  const base = (language ?? "en").toLowerCase().split("-")[0] ?? "en";
  return SUPPORTED_ASR_LANGUAGES.has(base) ? base : "any";
}

function resamplePcm16Le(
  input: Buffer,
  fromRate: number,
  toRate: number,
): Buffer {
  if (fromRate === toRate || input.byteLength < 4) {
    return input;
  }
  const inSamples = Math.floor(input.byteLength / 2);
  const ratio = fromRate / toRate;
  const outSamples = Math.max(1, Math.floor(inSamples / ratio));
  const out = Buffer.allocUnsafe(outSamples * 2);

  for (let i = 0; i < outSamples; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input.readInt16LE(Math.min(idx, inSamples - 1) * 2);
    const s1 = input.readInt16LE(Math.min(idx + 1, inSamples - 1) * 2);
    const sample = Math.max(
      -32768,
      Math.min(32767, Math.round(s0 + (s1 - s0) * frac)),
    );
    out.writeInt16LE(sample, i * 2);
  }
  return out;
}

export interface GradiumAsrResult {
  transcript: string;
  model: string;
  latencyMs: number;
  audioBytes: number;
}

export interface GradiumAsrSession {
  pushAudioBase64: (audioBase64: string) => void;
  end: () => Promise<GradiumAsrResult>;
  abort: () => void;
}

export interface GradiumAsrOptions {
  language?: string;
  inputSampleRate?: number;
  signal?: AbortSignal;
  onPartial: (transcript: string) => void;
  onError?: (err: Error) => void;
}

const GradiumAsrReadySchema = z.object({
  type: z.literal("ready"),
  model_name: z.string().optional(),
  sample_rate: z.number().int().positive().optional(),
  frame_size: z.number().int().positive().optional(),
});

const GradiumAsrTextSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
  start_s: z.number().nonnegative().optional(),
});

const GradiumAsrEndTextSchema = z.object({
  type: z.literal("end_text"),
  stop_s: z.number().nonnegative().optional(),
});

const GradiumAsrStepSchema = z.object({
  type: z.literal("step"),
});

const GradiumAsrEndStreamSchema = z.object({
  type: z.literal("end_of_stream"),
});

const GradiumAsrErrorSchema = z.object({
  type: z.literal("error"),
  message: z.string().optional(),
  code: z.union([z.string(), z.number()]).optional(),
});

const GradiumAsrMessageSchema = z.discriminatedUnion("type", [
  GradiumAsrReadySchema,
  GradiumAsrTextSchema,
  GradiumAsrEndTextSchema,
  GradiumAsrStepSchema,
  GradiumAsrEndStreamSchema,
  GradiumAsrErrorSchema,
]);

export function createGradiumAsrSession(
  options: GradiumAsrOptions,
): GradiumAsrSession {
  const apiKey = config.GRADIUM_API_KEY;
  if (!apiKey) {
    throw new Error("GRADIUM_API_KEY is not configured.");
  }

  const startedAt = Date.now();
  const inputSampleRate = options.inputSampleRate ?? ASR_TARGET_SAMPLE_RATE;
  const language = resolveAsrLanguage(options.language);
  const endpointUrl = getAsrEndpointUrl();

  let targetSampleRate = ASR_TARGET_SAMPLE_RATE;
  let frameBytes = ASR_DEFAULT_FRAME_SIZE * 2;
  let resolvedModel = getGradiumAsrModelLabel();
  let isReady = false;
  let endRequested = false;
  let endStreamSent = false;
  let aborted = false;
  let settled = false;
  let audioBytes = 0;

  let pendingPcm: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  const words: string[] = [];

  let finishTimer: ReturnType<typeof setTimeout> | null = null;
  let resolveEnd: ((result: GradiumAsrResult) => void) | null = null;
  let rejectEnd: ((err: Error) => void) | null = null;
  let terminalError: Error | null = null;

  const ws = new WebSocket(endpointUrl, {
    headers: {
      "x-api-key": apiKey,
    },
    handshakeTimeout: 10_000,
  });

  const getCurrentTranscript = (): string =>
    words
      .join(" ")
      .replace(/\s+([.,!?;:])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();

  const cleanup = (): void => {
    if (finishTimer) {
      clearTimeout(finishTimer);
      finishTimer = null;
    }
    if (options.signal) {
      options.signal.removeEventListener("abort", onAbort);
    }
  };

  const safeCloseWs = (terminate = false): void => {
    try {
      if (terminate || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      } else if (ws.readyState === WebSocket.OPEN) {
        ws.close(1000, "done");
      }
    } catch {
      // Ignore close errors
    }
  };

  const finishSuccess = (): void => {
    if (settled) return;
    settled = true;
    cleanup();
    safeCloseWs(false);
    const result: GradiumAsrResult = {
      transcript: getCurrentTranscript(),
      model: resolvedModel,
      latencyMs: Math.max(1, Date.now() - startedAt),
      audioBytes,
    };
    resolveEnd?.(result);
  };

  const finishError = (err: Error): void => {
    if (settled) return;
    settled = true;
    terminalError = err;
    cleanup();
    safeCloseWs(true);
    if (rejectEnd) {
      rejectEnd(err);
    } else if (!aborted) {
      options.onError?.(err);
    }
  };

  const flushFrames = (flushRemainder: boolean): void => {
    if (!isReady || ws.readyState !== WebSocket.OPEN || endStreamSent) {
      return;
    }

    while (pendingPcm.byteLength >= frameBytes) {
      const frame = pendingPcm.subarray(0, frameBytes);
      pendingPcm = pendingPcm.subarray(frameBytes);
      ws.send(
        JSON.stringify({
          type: "audio",
          audio: frame.toString("base64"),
        }),
      );
    }

    if (flushRemainder) {
      if (pendingPcm.byteLength > 0) {
        const padded = Buffer.alloc(frameBytes);
        pendingPcm.copy(padded);
        pendingPcm = Buffer.alloc(0);
        ws.send(
          JSON.stringify({
            type: "audio",
            audio: padded.toString("base64"),
          }),
        );
      }

      // Append ~560ms of trailing silence so Gradium flushes the final spoken word
      const silenceFrames = Math.ceil((targetSampleRate * 0.56) / (frameBytes / 2));
      const zeroFrameBase64 = Buffer.alloc(frameBytes).toString("base64");
      for (let i = 0; i < silenceFrames; i += 1) {
        ws.send(JSON.stringify({ type: "audio", audio: zeroFrameBase64 }));
      }

      ws.send(JSON.stringify({ type: "end_of_stream" }));
      endStreamSent = true;
    }
  };

  const onAbort = (): void => {
    aborted = true;
    finishError(new Error("Gradium ASR aborted"));
  };

  if (options.signal) {
    options.signal.addEventListener("abort", onAbort, { once: true });
  }

  ws.on("open", () => {
    if (settled || aborted) return;
    ws.send(
      JSON.stringify({
        type: "setup",
        model_name: "default",
        input_format: "pcm",
        json_config: {
          language,
        },
      }),
    );
  });

  ws.on("message", (raw) => {
    if (settled || aborted) return;
    let parsedJson: unknown;
    try {
      const str =
        typeof raw === "string"
          ? raw
          : Buffer.isBuffer(raw)
            ? raw.toString("utf8")
            : Array.isArray(raw)
              ? Buffer.concat(raw).toString("utf8")
              : Buffer.from(raw).toString("utf8");
      parsedJson = JSON.parse(str);
    } catch {
      return;
    }

    const parsed = GradiumAsrMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return;
    }

    const msg = parsed.data;
    switch (msg.type) {
      case "ready": {
        isReady = true;
        if (msg.sample_rate) {
          targetSampleRate = msg.sample_rate;
        }
        if (msg.frame_size) {
          frameBytes = msg.frame_size * 2;
        }
        if (msg.model_name) {
          resolvedModel = `${getGradiumAsrModelLabel()}:${msg.model_name}`;
        }
        flushFrames(endRequested);
        return;
      }

      case "text": {
        const piece = msg.text.trim();
        if (piece.length > 0) {
          words.push(piece);
          options.onPartial(getCurrentTranscript());
        }
        return;
      }

      case "end_of_stream": {
        finishSuccess();
        return;
      }

      case "error": {
        const detail = msg.message ?? `code ${msg.code ?? "unknown"}`;
        finishError(new Error(`Gradium ASR error: ${detail}`));
        return;
      }

      case "end_text":
      case "step":
        return;
    }
  });

  ws.on("error", (err) => {
    finishError(
      err instanceof Error
        ? new Error(`Gradium ASR WebSocket error: ${err.message}`)
        : new Error("Gradium ASR WebSocket error"),
    );
  });

  ws.on("close", (code, reason) => {
    if (settled) return;
    if (endRequested || words.length > 0) {
      finishSuccess();
    } else {
      const reasonStr = reason.toString("utf8");
      finishError(
        new Error(
          `Gradium ASR closed unexpectedly (code ${code}${reasonStr ? `: ${reasonStr}` : ""})`,
        ),
      );
    }
  });

  return {
    pushAudioBase64(audioBase64: string): void {
      if (settled || aborted || endRequested || !audioBase64) {
        return;
      }
      const rawBuf = Buffer.from(audioBase64, "base64");
      if (rawBuf.byteLength === 0) {
        return;
      }
      const resampled = resamplePcm16Le(
        rawBuf,
        inputSampleRate,
        targetSampleRate,
      );
      audioBytes += resampled.byteLength;
      pendingPcm =
        pendingPcm.byteLength === 0
          ? resampled
          : Buffer.concat([pendingPcm, resampled]);
      flushFrames(false);
    },

    end(): Promise<GradiumAsrResult> {
      if (settled) {
        if (terminalError) {
          return Promise.reject(terminalError);
        }
        return Promise.resolve({
          transcript: getCurrentTranscript(),
          model: resolvedModel,
          latencyMs: Math.max(1, Date.now() - startedAt),
          audioBytes,
        });
      }

      endRequested = true;
      return new Promise<GradiumAsrResult>((resolve, reject) => {
        resolveEnd = resolve;
        rejectEnd = reject;

        finishTimer = setTimeout(() => {
          // If Gradium already gave us words, resolve gracefully instead of dropping speech
          if (words.length > 0) {
            finishSuccess();
          } else {
            finishError(new Error("Gradium ASR timed out waiting for final transcript"));
          }
        }, DEFAULT_ASR_FINISH_TIMEOUT_MS);

        flushFrames(true);
      });
    },

    abort(): void {
      aborted = true;
      finishError(new Error("Gradium ASR aborted"));
    },
  };
}

export async function streamGradiumTts(
  options: GradiumTtsOptions,
): Promise<GradiumTtsResult> {
  const apiKey = config.GRADIUM_API_KEY;
  if (!apiKey) {
    throw new Error("GRADIUM_API_KEY is not configured.");
  }

  const cleanedText = sanitizeTextForSpeech(options.text);
  if (!cleanedText) {
    return {
      model: getGradiumTtsModelLabel(),
      voiceId: options.voiceId ?? resolveGradiumVoiceId(options.language),
      format: "pcm_24000",
      sampleRate: 24_000,
      chunkCount: 0,
      audioBytes: 0,
      latencyMs: 0,
    };
  }

  if (options.signal?.aborted) {
    throw new Error("Gradium TTS aborted");
  }

  const startedAt = Date.now();
  const voiceId = options.voiceId ?? resolveGradiumVoiceId(options.language);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TTS_TIMEOUT_MS;
  const endpointUrl = getTtsEndpointUrl();

  return new Promise<GradiumTtsResult>((resolve, reject) => {
    let settled = false;
    let seq = 0;
    let audioBytes = 0;
    let sampleRate = 24_000;
    let format = "pcm_24000";
    let firstAudioLatencyMs: number | undefined;
    let resolvedModel = getGradiumTtsModelLabel();

    const ws = new WebSocket(endpointUrl, {
      headers: {
        "x-api-key": apiKey,
      },
      handshakeTimeout: 10_000,
    });

    const cleanup = (): void => {
      clearTimeout(timeoutId);
      if (options.signal) {
        options.signal.removeEventListener("abort", onAbort);
      }
    };

    const safeCloseWs = (): void => {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1000, "done");
        } else if (ws.readyState === WebSocket.CONNECTING) {
          ws.terminate();
        }
      } catch {
        // Ignore close errors
      }
    };

    const finishSuccess = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      safeCloseWs();
      resolve({
        model: resolvedModel,
        voiceId,
        format,
        sampleRate,
        chunkCount: seq,
        audioBytes,
        latencyMs: Math.max(1, Date.now() - startedAt),
        firstAudioLatencyMs,
      });
    };

    const finishError = (err: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      safeCloseWs();
      reject(err);
    };

    const onAbort = (): void => {
      finishError(new Error("Gradium TTS aborted"));
    };

    if (options.signal) {
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    const timeoutId = setTimeout(() => {
      finishError(new Error(`Gradium TTS timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    ws.on("open", () => {
      if (settled) return;
      ws.send(
        JSON.stringify({
          type: "setup",
          voice_id: voiceId,
          model_name: "default",
          output_format: "pcm_24000",
        }),
      );
    });

    ws.on("message", (raw) => {
      if (settled) return;
      let parsedJson: unknown;
      try {
        const text =
          typeof raw === "string"
            ? raw
            : Buffer.isBuffer(raw)
              ? raw.toString("utf8")
              : Array.isArray(raw)
                ? Buffer.concat(raw).toString("utf8")
                : Buffer.from(raw).toString("utf8");
        parsedJson = JSON.parse(text);
      } catch {
        return;
      }

      const parsed = GradiumServerMessageSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return;
      }

      const msg = parsed.data;
      switch (msg.type) {
        case "ready": {
          if (msg.sample_rate) {
            sampleRate = msg.sample_rate;
            format = `pcm_${sampleRate}`;
          }
          if (msg.model_name) {
            resolvedModel = `${getGradiumTtsModelLabel()}:${msg.model_name}`;
          }
          ws.send(JSON.stringify({ type: "text", text: cleanedText }));
          ws.send(JSON.stringify({ type: "end_of_stream" }));
          return;
        }

        case "audio": {
          if (msg.audio.length === 0) return;
          if (firstAudioLatencyMs === undefined) {
            firstAudioLatencyMs = Math.max(1, Date.now() - startedAt);
          }
          audioBytes += Buffer.byteLength(msg.audio, "base64");
          options.onAudioChunk({
            seq,
            audioBase64: msg.audio,
            format,
          });
          seq += 1;
          return;
        }

        case "text": {
          if (options.onWord && msg.text.trim().length > 0) {
            options.onWord({
              word: msg.text,
              startS: msg.start_s ?? 0,
              stopS: msg.stop_s ?? msg.start_s ?? 0,
            });
          }
          return;
        }

        case "end_of_stream": {
          finishSuccess();
          return;
        }

        case "error": {
          const detail = msg.message ?? `code ${msg.code ?? "unknown"}`;
          finishError(new Error(`Gradium TTS error: ${detail}`));
          return;
        }
      }
    });

    ws.on("error", (err) => {
      finishError(
        err instanceof Error
          ? new Error(`Gradium TTS WebSocket error: ${err.message}`)
          : new Error("Gradium TTS WebSocket error"),
      );
    });

    ws.on("close", (code, reason) => {
      if (settled) return;
      if (seq > 0 && code === 1000) {
        finishSuccess();
      } else {
        const reasonStr = reason.toString("utf8");
        finishError(
          new Error(
            `Gradium TTS closed unexpectedly (code ${code}${reasonStr ? `: ${reasonStr}` : ""})`,
          ),
        );
      }
    });
  });
}
