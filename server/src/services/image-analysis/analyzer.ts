import { GoogleGenAI } from "@google/genai";
import {
  config,
  getModelForStage,
  getQuickVisionModel,
} from "../../config.js";
import {
  buildQuickReactionPrompt,
  buildRealWorldObjectPrompt,
  normalizeVisibleObjects,
  sanitizeEspressoPrompt,
} from "./prompts.js";
import {
  AnalyzeInputSchema,
  DEFAULT_RETAKE_MESSAGES,
  QUICK_REACTION_JSON_SCHEMA,
  QuickPhotoReactionSchema,
  QuickReactionInputSchema,
  REAL_WORLD_ANALYSIS_JSON_SCHEMA,
  RawRealWorldAnalysisSchema,
  type AnalyzeRealWorldImageInput,
  type AnalyzeRealWorldImageResult,
  type ContextMatch,
  type ImageAnalyzerDeps,
  type QuickPhotoReactionInput,
  type QuickPhotoReactionResult,
  type RetakeReason,
} from "./schemas.js";

function resolvePrecisionModel(deps?: ImageAnalyzerDeps): string {
  const override = deps?.model?.trim();
  return override && override.length > 0 ? override : getModelForStage("vision");
}

function resolveQuickModel(deps?: ImageAnalyzerDeps): string {
  const override = deps?.model?.trim();
  return override && override.length > 0 ? override : getQuickVisionModel();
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

export function supportsThinkingConfig(model: string): boolean {
  return !/-lite/i.test(model);
}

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

  const model = resolvePrecisionModel(deps);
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

  const model = resolveQuickModel(deps);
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
