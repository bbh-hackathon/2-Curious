import { MAX_IMAGE_BYTES, MAX_TEXT_LENGTH } from "@curious-minds/shared";
import { z } from "zod";

const DEFAULT_RETAKE_THRESHOLD = 0.45;
const MAX_IMAGE_BASE64_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const STANDARD_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

// ============================================================================
// Public Schemas & Types
// ============================================================================

export const RetakeReasonSchema = z.enum([
  "blurry",
  "too_dark",
  "occluded",
  "no_object",
  "unrecognizable",
]);
export type RetakeReason = z.infer<typeof RetakeReasonSchema>;

export const ContextMatchSchema = z.enum([
  "not_provided",
  "exact_match",
  "closest_match",
  "fallback_to_main",
]);
export type ContextMatch = z.infer<typeof ContextMatchSchema>;

export interface ImageAnalyzerDeps {
  /** Structural subset of GoogleGenAI["models"]["generateContent"] for offline mocking */
  generateContent?: (params: {
    model: string;
    contents: unknown;
    config?: Record<string, unknown>;
  }) => Promise<{ text?: string }>;
  /** Explicit model override for A/B latency benchmarking (defaults to getModelForStage("vision")) */
  model?: string;
}

export interface AnalyzeRealWorldImageInput {
  imageBase64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  context?: string;
  retakeThreshold?: number;
  signal?: AbortSignal;
}

export interface QuickPhotoReactionInput {
  imageBase64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  signal?: AbortSignal;
}

export interface EspressoIllustrationRequest {
  prompt: string;
  fallbackPrompt: string;
  labels: true;
  photo: true;
  language: "en";
}

export type RealWorldSubjectAnalysis =
  | {
      status: "retake_needed";
      retakeReason: z.infer<typeof RetakeReasonSchema>;
      retakeMessage: string;
      confidence: number;
      visibleObjects: string[];
    }
  | {
      status: "ok";
      subjectNoun: string;
      description: string;
      espressoPrompt: string;
      fallbackEspressoPrompt: string;
      contextMatch: z.infer<typeof ContextMatchSchema>;
      confidence: number;
      visibleObjects: string[];
      tavilyQuery: string;
      espressoRequest: EspressoIllustrationRequest;
    };

export interface AnalyzeRealWorldImageResult {
  data: RealWorldSubjectAnalysis;
  model: string;
  latencyMs: number;
}

export interface QuickPhotoReaction {
  roughTopic: string;
  spokenReaction: string;
}

export interface QuickPhotoReactionResult {
  data: QuickPhotoReaction;
  model: string;
  latencyMs: number;
}

// ============================================================================
// Internal Validation & Gemini JSON Schemas
// ============================================================================

const SupportedImageMimeTypeSchema = z.enum([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function decodedBase64ByteLength(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return (base64.length * 3) / 4 - padding;
}

const ImageBase64Schema = z.string().superRefine((value, ctx) => {
  if (value.length === 0) {
    ctx.addIssue({
      code: "custom",
      message: "imageBase64 must not be empty",
    });
    return;
  }

  if (value.length > MAX_IMAGE_BASE64_CHARS) {
    ctx.addIssue({
      code: "custom",
      message: `Image exceeds ${MAX_IMAGE_BYTES} bytes maximum size`,
    });
    return;
  }

  if (value.length % 4 !== 0 || !STANDARD_BASE64_PATTERN.test(value)) {
    ctx.addIssue({
      code: "custom",
      message: "imageBase64 must be a valid base64-encoded string",
    });
    return;
  }

  const byteLength = decodedBase64ByteLength(value);
  if (byteLength <= 0 || byteLength > MAX_IMAGE_BYTES) {
    ctx.addIssue({
      code: "custom",
      message: `Image exceeds ${MAX_IMAGE_BYTES} bytes maximum size`,
    });
  }
});

const ContextInputSchema = z.preprocess(
  (value: unknown) => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed.length === 0 ? undefined : trimmed;
    }
    return value;
  },
  z
    .string()
    .max(
      MAX_TEXT_LENGTH,
      `Context must be ${MAX_TEXT_LENGTH} characters or fewer`,
    )
    .optional(),
);

export const AnalyzeInputSchema = z.object({
  imageBase64: ImageBase64Schema,
  mimeType: SupportedImageMimeTypeSchema,
  context: ContextInputSchema,
  retakeThreshold: z.number().min(0).max(1).default(DEFAULT_RETAKE_THRESHOLD),
});

export const QuickReactionInputSchema = z.object({
  imageBase64: ImageBase64Schema,
  mimeType: SupportedImageMimeTypeSchema,
});

export const REAL_WORLD_ANALYSIS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "isReadable",
    "visibleObjects",
    "subjectNoun",
    "description",
    "espressoPrompt",
    "fallbackEspressoPrompt",
    "contextMatch",
    "confidence",
    "tavilyQuery",
    "retakeReason",
    "retakeMessage",
  ],
  properties: {
    isReadable: { type: "boolean" },
    visibleObjects: {
      type: "array",
      items: { type: "string" },
    },
    subjectNoun: { type: "string" },
    description: { type: "string" },
    espressoPrompt: { type: "string" },
    fallbackEspressoPrompt: { type: "string" },
    contextMatch: {
      type: "string",
      enum: ["not_provided", "exact_match", "closest_match", "fallback_to_main"],
    },
    confidence: { type: "number" },
    tavilyQuery: { type: "string" },
    retakeReason: {
      type: "string",
      enum: ["", "blurry", "too_dark", "occluded", "no_object", "unrecognizable"],
    },
    retakeMessage: { type: "string" },
  },
} as const;

export const RawRealWorldAnalysisSchema = z.object({
  isReadable: z.boolean(),
  visibleObjects: z.array(z.string()).default([]),
  subjectNoun: z.string().default(""),
  description: z.string().default(""),
  espressoPrompt: z.string().default(""),
  fallbackEspressoPrompt: z.string().default(""),
  contextMatch: ContextMatchSchema.optional(),
  confidence: z.number().min(0).max(1),
  tavilyQuery: z.string().default(""),
  retakeReason: RetakeReasonSchema.or(z.literal("")).nullable().optional(),
  retakeMessage: z.string().nullable().optional(),
});

export const QUICK_REACTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["roughTopic", "spokenReaction"],
  properties: {
    roughTopic: { type: "string" },
    spokenReaction: { type: "string" },
  },
} as const;

export const QuickPhotoReactionSchema = z.object({
  roughTopic: z.string().trim().min(1),
  spokenReaction: z.string().trim().min(1),
});

export const DEFAULT_RETAKE_MESSAGES: Record<RetakeReason, string> = {
  blurry:
    "Whoa, that photo got a little wobbly! Hold steady and snap another picture so we can see it clearly!",
  too_dark:
    "Ooh, it's a little too dark to see your discovery! Try turning on a light and taking another photo!",
  occluded:
    "Oops, something is covering the camera lens! Move anything out of the way and snap a fresh picture!",
  no_object:
    "Hmm, I can't spot the object yet! Point the camera right at the cool thing you want to explore and try again!",
  unrecognizable:
    "Hmm, that picture is a tricky mystery! Move a little closer in good light and snap one more photo!",
};
