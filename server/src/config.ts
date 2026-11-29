import type { GeminiStage, StageModels } from "@curious-minds/shared";
import { z } from "zod";

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }
  return value;
};

const optionalString = z.preprocess(
  emptyToUndefined,
  z.string().trim().min(1).optional(),
);

const EnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),

  // Partner API keys (optional during Milestone 1 skeleton / degraded modes)
  ESPRESSO_API_KEY: optionalString,
  GRADIUM_API_KEY: optionalString,
  GRADIUM_REGION: z.preprocess(
    emptyToUndefined,
    z.enum(["eu", "us"]).default("eu"),
  ),
  GRADIUM_VOICE_ID: optionalString,

  // Google Gemini per-stage model configuration
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL_DEFAULT: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default("gemini-3.8-flash"),
  ),
  GEMINI_MODEL_VISION: optionalString,
  GEMINI_MODEL_VISION_QUICK: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default("gemini-3.5-flash-lite"),
  ),
  GEMINI_MODEL_PLANNER: optionalString,
  GEMINI_MODEL_HTML5: optionalString,
  GEMINI_MODEL_FOLLOWUP: optionalString,

  // Tavily
  TAVILY_API_KEY: optionalString,

  // ClickHouse Cloud (optional)
  CLICKHOUSE_URL: optionalString,
  CLICKHOUSE_USERNAME: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default("default"),
  ),
  CLICKHOUSE_PASSWORD: optionalString,
  CLICKHOUSE_DATABASE: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default("default"),
  ),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export const config: AppConfig = EnvSchema.parse(process.env);

export function getModelForStage(stage: GeminiStage): string {
  switch (stage) {
    case "vision":
      return config.GEMINI_MODEL_VISION ?? config.GEMINI_MODEL_DEFAULT;
    case "planner":
      return config.GEMINI_MODEL_PLANNER ?? config.GEMINI_MODEL_DEFAULT;
    case "html5":
      return config.GEMINI_MODEL_HTML5 ?? config.GEMINI_MODEL_DEFAULT;
    case "followup":
      return config.GEMINI_MODEL_FOLLOWUP ?? config.GEMINI_MODEL_DEFAULT;
  }
}

export function getQuickVisionModel(): string {
  return config.GEMINI_MODEL_VISION_QUICK;
}

export function getActiveModels(): StageModels {
  return {
    vision: getModelForStage("vision"),
    planner: getModelForStage("planner"),
    html5: getModelForStage("html5"),
    followup: getModelForStage("followup"),
  };
}
