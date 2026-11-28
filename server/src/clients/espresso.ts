import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import OpenAI from "openai";
import { config } from "../config.js";

// ---------------------------------------------------------------------------
// F13 result cache (memory + disk). The same request is instant the second
// time: great for demos, and it saves the 2 requests/second rate limit.
// ---------------------------------------------------------------------------
const CACHE_DIR = fileURLToPath(new URL("../../.cache/f13/", import.meta.url));
const memCache = new Map<string, EspressoGenerateResult>();
try {
  mkdirSync(CACHE_DIR, { recursive: true });
} catch {
  /* read-only disk: memory cache only */
}

function cacheKey(input: EspressoGenerateInput): string {
  const img = input.imageBase64 ? createHash("sha1").update(input.imageBase64).digest("hex") : "";
  return createHash("sha1")
    .update(JSON.stringify([input.prompt.trim().toLowerCase(), input.labels ?? null, input.language ?? "", input.photo ?? null, img]))
    .digest("hex");
}

function readCache(key: string): EspressoGenerateResult | undefined {
  const hit = memCache.get(key);
  if (hit) return hit;
  const file = `${CACHE_DIR}${key}.json`;
  try {
    if (existsSync(file)) {
      const val = JSON.parse(readFileSync(file, "utf8")) as EspressoGenerateResult;
      memCache.set(key, val);
      return val;
    }
  } catch {
    /* ignore broken cache file */
  }
  return undefined;
}

function writeCache(key: string, val: EspressoGenerateResult): void {
  memCache.set(key, val);
  try {
    writeFileSync(`${CACHE_DIR}${key}.json`, JSON.stringify(val));
  } catch {
    /* ignore */
  }
}

/** Cached F13 call. Same signature as the raw call. */
export async function generateEspressoIllustration(
  input: EspressoGenerateInput,
): Promise<EspressoGenerateResult> {
  const key = cacheKey(input);
  const hit = readCache(key);
  if (hit) return { ...hit, latencyMs: 1, cached: true };
  const result = await generateEspressoIllustrationRaw(input);
  writeCache(key, result);
  return result;
}

const ESPRESSO_BASE_URL = "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1";

export interface EspressoGenerateInput {
  prompt: string;
  labels?: boolean;
  language?: string;
  photo?: boolean;
  signal?: AbortSignal;
  simplifyPrompt?: (failedPrompt: string) => Promise<string>;
  /** JPEG base64. F13 Espresso now accepts an image beside the words. */
  imageBase64?: string;
}

export interface EspressoGenerateResult {
  svg: string;
  cached?: boolean;
  usedImage?: boolean;
  photoBase64?: string;
  promptUsed: string;
  latencyMs: number;
}

interface EspressoGeneratedImageField {
  generated_image?: {
    svg?: string;
    image?: {
      format?: string;
      width?: number;
      height?: number;
      b64_json?: string;
    };
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("Aborted"));
      },
      { once: true },
    );
  });
}

function getRetryAfterMs(error: unknown): number {
  if (error instanceof OpenAI.APIError) {
    const retryHeader = error.headers?.get("retry-after");
    if (retryHeader) {
      const secs = Number(retryHeader);
      if (Number.isFinite(secs) && secs > 0) {
        return Math.min(secs * 1000, 10_000);
      }
    }
  }
  return 1500;
}

/**
 * F13 Espresso API client (OpenAI-compatible endpoint).
 * Strictly enforces timeout=300_000, maxRetries=0, and graceful single retries
 * for 422 unsupported_request and 429 rate_limit_exceeded per doc/f13-espresso-api.pdf.
 */
async function generateEspressoIllustrationRaw(
  input: EspressoGenerateInput,
): Promise<EspressoGenerateResult> {
  if (!config.ESPRESSO_API_KEY) {
    throw new Error("ESPRESSO_API_KEY is not configured on the server.");
  }

  const client = new OpenAI({
    baseURL: ESPRESSO_BASE_URL,
    apiKey: config.ESPRESSO_API_KEY,
    timeout: 300_000,
    maxRetries: 0,
  });

  const startedAt = Date.now();
  let promptToUse = input.prompt.trim().slice(0, 8000);
  let did422Retry = false;
  let did429Retry = false;
  let useImage = Boolean(input.imageBase64);
  let usedImage = false;

  const callOnce = async (
    prompt: string,
  ): Promise<{ svg: string; photoBase64?: string }> => {
    const extraFields: Record<string, unknown> = {};
    if (input.labels !== undefined) {
      extraFields.labels = input.labels;
    }
    if (input.language) {
      extraFields.language = input.language;
    }
    if (input.photo !== undefined) {
      extraFields.photo = input.photo;
    }

    const completion = await client.chat.completions.create(
      {
        model: "espresso",
        messages: [
          {
            role: "user",
            content: useImage
              ? [
                  { type: "text", text: prompt },
                  { type: "image_url", image_url: { url: `data:image/jpeg;base64,${input.imageBase64}` } },
                ]
              : prompt,
          },
        ],
        ...(extraFields as object),
      },
      {
        signal: input.signal,
      },
    );

    const svg = completion.choices[0]?.message?.content?.trim() ?? "";
    usedImage = useImage;
    if (!svg || !svg.includes("<svg")) {
      throw new Error("F13 Espresso returned an empty or non-SVG response.");
    }

    const withGeneratedImage = completion as unknown as EspressoGeneratedImageField;
    const photoBase64 = withGeneratedImage.generated_image?.image?.b64_json;

    return {
      svg,
      photoBase64:
        typeof photoBase64 === "string" && photoBase64.length > 0
          ? photoBase64
          : undefined,
    };
  };

  while (true) {
    try {
      const result = await callOnce(promptToUse);
      return {
        svg: result.svg,
        photoBase64: result.photoBase64,
        usedImage,
        promptUsed: promptToUse,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      // If the image was the problem, try once more with words only.
      if (useImage && !(err instanceof OpenAI.APIError && err.status === 429)) {
        useImage = false;
        continue;
      }
      if (
        err instanceof OpenAI.APIError &&
        (err.status === 422 || err.code === "unsupported_request") &&
        !did422Retry &&
        input.simplifyPrompt
      ) {
        did422Retry = true;
        promptToUse = (await input.simplifyPrompt(promptToUse)).trim();
        continue;
      }

      if (
        err instanceof OpenAI.APIError &&
        (err.status === 429 || err.code === "rate_limit_exceeded") &&
        !did429Retry
      ) {
        did429Retry = true;
        await sleep(getRetryAfterMs(err), input.signal);
        continue;
      }

      throw err;
    }
  }
}
