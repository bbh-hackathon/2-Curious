import OpenAI from "openai";
import { config } from "../config.js";

const ESPRESSO_BASE_URL = "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1";

export interface EspressoGenerateInput {
  prompt: string;
  labels?: boolean;
  language?: string;
  photo?: boolean;
  signal?: AbortSignal;
  simplifyPrompt?: (failedPrompt: string) => Promise<string>;
}

export interface EspressoGenerateResult {
  svg: string;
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
export async function generateEspressoIllustration(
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
        messages: [{ role: "user", content: prompt }],
        ...(extraFields as object),
      },
      {
        signal: input.signal,
      },
    );

    const svg = completion.choices[0]?.message?.content?.trim() ?? "";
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
        promptUsed: promptToUse,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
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
