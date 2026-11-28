import WebSocket from "ws";
import { z } from "zod";
import { config } from "../config.js";

const DEFAULT_TTS_TIMEOUT_MS = 25_000;
const MAX_TTS_TEXT_LENGTH = 700;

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
