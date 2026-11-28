import { MAX_IMAGE_BYTES, MAX_TEXT_LENGTH } from "@curious-minds/shared";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { config, getModelForStage } from "./config.js";

const DEFAULT_RETAKE_THRESHOLD = 0.45;
const MAX_ESPRESSO_PROMPT_LENGTH = 160;
const MAX_VISIBLE_OBJECTS = 5;
const MAX_IMAGE_BASE64_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const STANDARD_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

const LEADING_CONVERSATIONAL_PREFIX =
  /^(?:please\s+draw\s+me|please\s+draw|draw\s+me|draw|please\s+show\s+me|show\s+me|a\s+picture\s+of|an\s+illustration\s+of|please\s+tell\s+me\s+about|tell\s+me\s+about)(?:\s*[:,-]\s*|\s+|$)/i;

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

const AnalyzeInputSchema = z.object({
  imageBase64: ImageBase64Schema,
  mimeType: SupportedImageMimeTypeSchema,
  context: ContextInputSchema,
  retakeThreshold: z.number().min(0).max(1).default(DEFAULT_RETAKE_THRESHOLD),
});

const QuickReactionInputSchema = z.object({
  imageBase64: ImageBase64Schema,
  mimeType: SupportedImageMimeTypeSchema,
});

const REAL_WORLD_ANALYSIS_JSON_SCHEMA = {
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

const RawRealWorldAnalysisSchema = z.object({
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

const QUICK_REACTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["roughTopic", "spokenReaction"],
  properties: {
    roughTopic: { type: "string" },
    spokenReaction: { type: "string" },
  },
} as const;

const QuickPhotoReactionSchema = z.object({
  roughTopic: z.string().trim().min(1),
  spokenReaction: z.string().trim().min(1),
});

const DEFAULT_RETAKE_MESSAGES: Record<RetakeReason, string> = {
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

// ============================================================================
// Helpers
// ============================================================================

function stripSurroundingQuotes(text: string): string {
  let current = text.trim();
  while (current.length >= 2) {
    const first = current[0];
    const last = current[current.length - 1];
    const isMatchingPair =
      (first === '"' && last === '"') ||
      (first === "'" && last === "'") ||
      (first === "`" && last === "`") ||
      (first === "\u201c" && last === "\u201d") ||
      (first === "\u2018" && last === "\u2019");
    if (!isMatchingPair) {
      break;
    }
    current = current.slice(1, -1).trim();
  }
  return current;
}

function sanitizeSinglePrompt(raw: string): string {
  let text = raw.replace(/\s+/g, " ").trim();
  if (!text) {
    return "";
  }

  let previous = "";
  while (text !== previous) {
    previous = text;
    text = stripSurroundingQuotes(text);
    text = text.replace(LEADING_CONVERSATIONAL_PREFIX, "").trim();
    text = stripSurroundingQuotes(text);
    text = text.replace(/[.!?]+$/g, "").trim();
  }

  text = text.replace(/\s+/g, " ").trim();
  if (text.length > MAX_ESPRESSO_PROMPT_LENGTH) {
    text = text
      .slice(0, MAX_ESPRESSO_PROMPT_LENGTH)
      .replace(/[.!?]+$/g, "")
      .trim();
  }

  return text;
}

function normalizeVisibleObjects(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) {
      continue;
    }
    const dedupeKey = trimmed.toLowerCase();
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    normalized.push(trimmed);
    if (normalized.length >= MAX_VISIBLE_OBJECTS) {
      break;
    }
  }

  return normalized;
}

function resolveModel(deps?: ImageAnalyzerDeps): string {
  const override = deps?.model?.trim();
  return override && override.length > 0 ? override : getModelForStage("vision");
}

function resolveGenerateContent(
  deps?: ImageAnalyzerDeps,
): NonNullable<ImageAnalyzerDeps["generateContent"]> {
  if (deps?.generateContent) {
    return deps.generateContent;
  }
  if (!config.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured on the server.");
  }
  const ai = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
  return (params) =>
    ai.models.generateContent({
      model: params.model,
      contents: params.contents as Parameters<
        typeof ai.models.generateContent
      >[0]["contents"],
      config: params.config as Parameters<
        typeof ai.models.generateContent
      >[0]["config"],
    });
}

function parseJsonResponse(
  rawText: string | undefined,
  stageName: string,
): unknown {
  const text = rawText?.trim();
  if (!text) {
    throw new Error(`${stageName} returned an empty response.`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (err) {
    const detail = err instanceof Error ? err.message : "invalid JSON";
    throw new Error(`${stageName} returned malformed JSON: ${detail}`);
  }
}

// ============================================================================
// Public Pure Helpers & Prompt Builders
// ============================================================================

export function supportsThinkingConfig(model: string): boolean {
  return !/-lite/i.test(model);
}

export function sanitizeEspressoPrompt(
  raw: string,
  fallbackSubject?: string,
): string {
  const cleaned = sanitizeSinglePrompt(raw);
  if (cleaned.length > 0) {
    return cleaned;
  }
  if (fallbackSubject !== undefined) {
    return sanitizeSinglePrompt(fallbackSubject);
  }
  return "";
}

export function buildRealWorldObjectPrompt(context?: string): string {
  const trimmedContext = context?.trim();
  const hasContext = Boolean(trimmedContext && trimmedContext.length > 0);

  const contextSection = hasContext
    ? [
        `Child's context: "${trimmedContext}"`,
        "Context disambiguation rules:",
        '- If the child\'s context directly names a visible real-world object in the photo, select that object and set contextMatch to "exact_match".',
        '- If the child\'s context loosely describes a visible real-world object (for example, "that shiny wheel thing"), select the closest visible matching object and set contextMatch to "closest_match".',
        '- If the child\'s context refers to something not visible in the photo, ignore the unmatched item, select the main prominent foreground real-world object instead, and set contextMatch to "fallback_to_main".',
      ]
    : [
        "No child context was provided.",
        'Select the single most prominent foreground real-world physical object and set contextMatch to "not_provided".',
      ];

  return [
    "You are Curious Minds' real-world photo analyzer for curious children ages 5 to 10.",
    "Respond strictly in English JSON matching the provided schema.",
    "",
    "Scope: Identify ONE concrete real-world physical object (everyday item, machine, vehicle, animal, plant, food, tool, or toy).",
    "Do NOT describe a multi-object scene, background clutter, or human hands holding the item.",
    "",
    "Step 1 (Cluttered-scene grounding):",
    "First list up to 5 prominent visible objects in `visibleObjects` to ground your choice before picking the single target subject.",
    "",
    "Step 2 (Target selection):",
    ...contextSection,
    "",
    "Step 3 (Unreadable photo check):",
    "If the photo is too blurry, too dark, occluded (blocked lens or finger), has no recognizable real-world object, or is otherwise unrecognizable:",
    '- Set `isReadable` to false and `confidence` to a low number (below 0.45).',
    '- Set `subjectNoun`, `description`, `espressoPrompt`, `fallbackEspressoPrompt`, and `tavilyQuery` to empty strings "".',
    '- Set `retakeReason` to one of: "blurry", "too_dark", "occluded", "no_object", "unrecognizable".',
    "- Write a warm, encouraging 1-sentence `retakeMessage` telling a 5-10 year old how to snap a clearer photo.",
    "",
    "Step 4 (Readable photo fields — when `isReadable` is true):",
    '- Set `retakeReason` to "" and `retakeMessage` to "".',
    '- `subjectNoun`: clean canonical English real-world noun (e.g. "red bicycle", "espresso machine", "blue running shoe").',
    "- `description`: brief factual visual description covering color, shape, view/pose, and 2-4 visible parts.",
    '- `espressoPrompt`: ONE concrete drawable noun phrase in English with optional color, pose, or view (e.g. "a red bicycle, side view", "an espresso machine", "a blue running shoe"). No conversational words ("please draw", "show me"), no multi-object scenes, no hands or backgrounds.',
    '- `fallbackEspressoPrompt`: a simpler stripped-down 2-4 word concrete noun phrase (e.g. "a bicycle", "a coffee machine", "a running shoe") for automatic retry if a detailed prompt is rejected.',
    "- `tavilyQuery`: a concise kid-friendly English search query to find fun facts about the chosen object.",
    "- `confidence`: calibrated number from 0.0 to 1.0 reflecting how clearly the target object is visible and identified.",
  ].join("\n");
}

export function buildQuickReactionPrompt(): string {
  return [
    "You are Curious Buddy reacting immediately to a photo snapped by a curious child (ages 5-10).",
    "Respond strictly in English JSON matching the provided schema.",
    "- Keep `roughTopic` to 1-3 broad words (e.g. 'cool machine', 'neat animal', 'fun vehicle', 'mystery find').",
    "- Keep `spokenReaction` to 1 short, playful, warm, child-safe English sentence (16 words or fewer) ready for immediate voice playback.",
    "- Use broad, low-commitment phrasing rather than guessing specific exact models or risky details.",
    "- If the photo looks dark, blurry, or ambiguous, stay playful and curious (e.g. 'Ooh, a mystery photo! Let me squint really closely at that!').",
  ].join("\n");
}

// ============================================================================
// Core Async Functions
// ============================================================================

export async function analyzeRealWorldImage(
  input: AnalyzeRealWorldImageInput,
  deps?: ImageAnalyzerDeps,
): Promise<AnalyzeRealWorldImageResult> {
  const startedAt = Date.now();
  const validated = AnalyzeInputSchema.parse({
    imageBase64: input.imageBase64,
    mimeType: input.mimeType,
    context: input.context,
    retakeThreshold: input.retakeThreshold,
  });

  const model = resolveModel(deps);
  const generateContent = resolveGenerateContent(deps);
  const prompt = buildRealWorldObjectPrompt(validated.context);

  const response = await generateContent({
    model,
    contents: [
      {
        inlineData: {
          mimeType: validated.mimeType,
          data: validated.imageBase64,
        },
      },
      prompt,
    ],
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: REAL_WORLD_ANALYSIS_JSON_SCHEMA,
      ...(supportsThinkingConfig(model)
        ? { thinkingConfig: { thinkingBudget: 0 } }
        : {}),
      temperature: 0.2,
      abortSignal: input.signal,
    },
  });

  const parsedJson = parseJsonResponse(
    response.text,
    "Gemini real-world image analyzer",
  );
  const raw = RawRealWorldAnalysisSchema.parse(parsedJson);
  const visibleObjects = normalizeVisibleObjects(raw.visibleObjects);

  const cleanedSubject = raw.subjectNoun.trim();
  const sanitizedPrompt = sanitizeEspressoPrompt(
    raw.espressoPrompt,
    cleanedSubject,
  );

  const needsRetake =
    !raw.isReadable ||
    raw.confidence < validated.retakeThreshold ||
    sanitizedPrompt.length === 0;

  if (needsRetake) {
    const retakeReason: RetakeReason =
      raw.retakeReason && raw.retakeReason.length > 0
        ? raw.retakeReason
        : "unrecognizable";
    const trimmedMessage = raw.retakeMessage?.trim() ?? "";
    const retakeMessage =
      trimmedMessage.length > 0
        ? trimmedMessage
        : DEFAULT_RETAKE_MESSAGES[retakeReason];

    return {
      data: {
        status: "retake_needed",
        retakeReason,
        retakeMessage,
        confidence: raw.confidence,
        visibleObjects,
      },
      model,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  const subjectNoun = cleanedSubject || sanitizedPrompt;
  const fallbackEspressoPrompt =
    sanitizeEspressoPrompt(raw.fallbackEspressoPrompt, subjectNoun) ||
    sanitizedPrompt;
  const description =
    raw.description.trim() || `A real-world ${subjectNoun}.`;
  const tavilyQuery =
    raw.tavilyQuery.trim() || `fun facts about ${subjectNoun} for kids`;
  const contextMatch: ContextMatch = validated.context
    ? raw.contextMatch && raw.contextMatch !== "not_provided"
      ? raw.contextMatch
      : "fallback_to_main"
    : "not_provided";

  return {
    data: {
      status: "ok",
      subjectNoun,
      description,
      espressoPrompt: sanitizedPrompt,
      fallbackEspressoPrompt,
      contextMatch,
      confidence: raw.confidence,
      visibleObjects,
      tavilyQuery,
      espressoRequest: {
        prompt: sanitizedPrompt,
        fallbackPrompt: fallbackEspressoPrompt,
        labels: true,
        photo: true,
        language: "en",
      },
    },
    model,
    latencyMs: Math.max(0, Date.now() - startedAt),
  };
}

export async function generateQuickPhotoReaction(
  input: QuickPhotoReactionInput,
  deps?: ImageAnalyzerDeps,
): Promise<QuickPhotoReactionResult> {
  const startedAt = Date.now();
  const validated = QuickReactionInputSchema.parse({
    imageBase64: input.imageBase64,
    mimeType: input.mimeType,
  });

  const model = resolveModel(deps);
  const generateContent = resolveGenerateContent(deps);
  const prompt = buildQuickReactionPrompt();

  const response = await generateContent({
    model,
    contents: [
      {
        inlineData: {
          mimeType: validated.mimeType,
          data: validated.imageBase64,
        },
      },
      prompt,
    ],
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: QUICK_REACTION_JSON_SCHEMA,
      ...(supportsThinkingConfig(model)
        ? { thinkingConfig: { thinkingBudget: 0 } }
        : {}),
      temperature: 0.6,
      abortSignal: input.signal,
    },
  });

  const parsedJson = parseJsonResponse(
    response.text,
    "Gemini quick photo reaction",
  );
  const data = QuickPhotoReactionSchema.parse(parsedJson);

  return {
    data,
    model,
    latencyMs: Math.max(0, Date.now() - startedAt),
  };
}
