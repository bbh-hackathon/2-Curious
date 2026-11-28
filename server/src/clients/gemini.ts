import {
  ExperienceModeSchema,
  LanguageCodeSchema,
  type ExperienceMode,
} from "@curious-minds/shared";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { config, getModelForStage } from "../config.js";

const VisionAnalysisSchema = z.object({
  mode: ExperienceModeSchema,
  subject: z.string().min(1),
  summary: z.string().min(1),
  suggestedQuestion: z.string().min(1),
});
export type VisionAnalysis = z.infer<typeof VisionAnalysisSchema>;

const CuriosityPlanSchema = z.object({
  mode: ExperienceModeSchema,
  subject: z.string().min(1),
  espressoPrompt: z.string().min(1),
  labels: z.boolean(),
  photo: z.boolean(),
  language: LanguageCodeSchema,
  voiceIntro: z.string().min(1),
});
export type CuriosityPlan = z.infer<typeof CuriosityPlanSchema>;

const VISION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["mode", "subject", "summary", "suggestedQuestion"],
  properties: {
    mode: { type: "string", enum: ["xray", "doodle", "diagram", "map"] },
    subject: { type: "string" },
    summary: { type: "string" },
    suggestedQuestion: { type: "string" },
  },
} as const;

const PLAN_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "mode",
    "subject",
    "espressoPrompt",
    "labels",
    "photo",
    "language",
    "voiceIntro",
  ],
  properties: {
    mode: { type: "string", enum: ["xray", "doodle", "diagram", "map"] },
    subject: { type: "string" },
    espressoPrompt: { type: "string" },
    labels: { type: "boolean" },
    photo: { type: "boolean" },
    language: { type: "string" },
    voiceIntro: { type: "string" },
  },
} as const;

function getGeminiClient(): GoogleGenAI {
  if (!config.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured on the server.");
  }
  return new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
}

export async function analyzePhotoWithVision(input: {
  imageBase64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  language: string;
  signal?: AbortSignal;
}): Promise<{ data: VisionAnalysis; model: string; latencyMs: number }> {
  const startedAt = Date.now();
  const model = getModelForStage("vision");
  const ai = getGeminiClient();

  const prompt = [
    "You are Curious Buddy's vision engine for kids ages 5 to 10.",
    "Inspect this photo and classify what kind of experience mode fits best:",
    '- "xray": a real-world photo of an everyday object, animal, vehicle, machine, food, or plant.',
    '- "doodle": a photo of a kid\'s paper drawing, sketch, or hand-drawn art.',
    '- "diagram": a textbook page, science diagram, anatomy/biology/physics graphic, or chart.',
    '- "map": a map, globe, or geographical place.',
    "",
    `Respond in language code "${input.language}" for summary and suggestedQuestion.`,
    "Keep `subject` a clean concrete drawable noun phrase in English (e.g. 'a red bicycle', 'a yellow rubber duck', 'a hand-drawn space rocket').",
    "Keep `summary` warm, excited, and 1 sentence for a 7-year-old.",
  ].join("\n");

  const response = await ai.models.generateContent({
    model,
    contents: [
      {
        inlineData: {
          mimeType: input.mimeType,
          data: input.imageBase64,
        },
      },
      prompt,
    ],
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: VISION_JSON_SCHEMA,
      thinkingConfig: { thinkingBudget: 0 },
      temperature: 0.4,
      abortSignal: input.signal,
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error("Gemini Vision returned an empty response.");
  }

  const parsed = VisionAnalysisSchema.parse(JSON.parse(text));
  return {
    data: parsed,
    model,
    latencyMs: Date.now() - startedAt,
  };
}

export async function planCuriosityTurn(input: {
  question?: string;
  vision?: VisionAnalysis;
  language: string;
  signal?: AbortSignal;
}): Promise<{ data: CuriosityPlan; model: string; latencyMs: number }> {
  const startedAt = Date.now();
  const model = getModelForStage("planner");
  const ai = getGeminiClient();

  const prompt = [
    "You are Curious Minds' Planner turning a child's photo and/or question into an F13 Espresso SVG request.",
    "",
    "F13 ESPRESSO RULES (CRITICAL — follow strictly so Espresso draws an amazing SVG):",
    "1. Espresso draws ONE picture per request: a drawing of a real thing, a textbook diagram, a chart, or a map.",
    "2. Never write conversational sentences in `espressoPrompt`! Only clean visual nouns/phrases:",
    "   - Drawing of a real thing: 'a red bicycle', 'an espresso machine', 'a running shoe', 'a friendly toy robot', 'a golden retriever puppy, sitting'.",
    "   - Textbook diagram: 'a labelled plant cell', 'parts of a flower', 'the water cycle', 'cross-section of a volcano', 'the human heart, labelled', 'the solar system'.",
    "   - Map: 'map of Germany with Berlin, Hamburg and Munich marked', 'map of Japan with its four main islands labelled'.",
    "3. Set `labels: true` for drawings of real things and doodles so kids get clickable labeled parts!",
    "4. Set `photo: true` for `xray` and `diagram` modes so Espresso returns a pixel-aligned photorealistic PNG for our Spy X-Ray Scanner! Set `photo: false` for `doodle` and `map`.",
    `5. Set \`language\` to "${input.language}" (supported ISO code).`,
    `6. Write \`voiceIntro\` in language "${input.language}": 1–2 super enthusiastic sentences for a 5–10 year old while F13 draws!`,
    "",
    input.vision
      ? `Vision detected: mode=${input.vision.mode}, subject="${input.vision.subject}", summary="${input.vision.summary}"`
      : "No photo uploaded (text-only curiosity question).",
    input.question
      ? `Child's question: "${input.question}"`
      : "Child snapped a photo and wants to explore how it works!",
  ].join("\n");

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: PLAN_JSON_SCHEMA,
      thinkingConfig: { thinkingBudget: 0 },
      temperature: 0.4,
      abortSignal: input.signal,
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error("Gemini Planner returned an empty response.");
  }

  const parsed = CuriosityPlanSchema.parse(JSON.parse(text));
  return {
    data: parsed,
    model,
    latencyMs: Date.now() - startedAt,
  };
}

export async function simplifyEspressoPrompt(
  failedPrompt: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!config.GEMINI_API_KEY) {
    return "a red bicycle";
  }
  const model = getModelForStage("planner");
  const ai = getGeminiClient();
  const res = await ai.models.generateContent({
    model,
    contents: `The drawing API rejected this prompt with 422 unsupported_request: "${failedPrompt}". Reply with ONLY a short 2–5 word concrete drawable physical object or textbook diagram noun phrase (like "a red bicycle" or "cross-section of a volcano"), no quotes or punctuation.`,
    config: {
      temperature: 0.2,
      abortSignal: signal,
    },
  });
  return res.text?.trim().replace(/^["']|["']$/g, "") || "a friendly toy robot";
}

export async function answerPartTapFollowup(input: {
  label: string;
  context?: string;
  subject?: string;
  language: string;
  signal?: AbortSignal;
}): Promise<{ text: string; model: string; latencyMs: number }> {
  const startedAt = Date.now();
  const model = getModelForStage("followup");
  const ai = getGeminiClient();

  const prompt = [
    `You are Curious Buddy talking to a curious kid (ages 5–10) in language "${input.language}".`,
    `The kid tapped the labeled part "${input.label}"${input.subject ? ` on "${input.subject}"` : ""}.`,
    input.context ? `Existing hint: ${input.context}` : "",
    "Respond in 1–2 joyful, super clear, scientifically accurate sentences that make them go 'WHOA!' (under 40 words).",
  ]
    .filter(Boolean)
    .join("\n");

  const res = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      thinkingConfig: { thinkingBudget: 0 },
      temperature: 0.7,
      abortSignal: input.signal,
    },
  });

  return {
    text:
      res.text?.trim() ||
      input.context ||
      `${input.label} is a super cool part that helps everything work!`,
    model,
    latencyMs: Date.now() - startedAt,
  };
}
