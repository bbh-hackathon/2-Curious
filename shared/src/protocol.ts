import { z } from "zod";

export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
export const MAX_IMAGE_BASE64_LENGTH = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4;
export const MAX_AUDIO_CHUNK_BASE64_LENGTH = 512 * 1024;
export const MAX_TEXT_LENGTH = 1000;
export const MAX_WS_PAYLOAD_BYTES = 10 * 1024 * 1024;

export const GeminiStageSchema = z.enum([
  "vision",
  "planner",
  "html5",
  "followup",
]);
export type GeminiStage = z.infer<typeof GeminiStageSchema>;

export const StageModelsSchema = z.object({
  vision: z.string().min(1),
  planner: z.string().min(1),
  html5: z.string().min(1),
  followup: z.string().min(1),
});
export type StageModels = z.infer<typeof StageModelsSchema>;

export const ExperienceModeSchema = z.enum([
  "xray",
  "doodle",
  "diagram",
  "map",
]);
export type ExperienceMode = z.infer<typeof ExperienceModeSchema>;

export const StageStateSchema = z.enum([
  "started",
  "running",
  "completed",
  "failed",
  "skipped",
]);
export type StageState = z.infer<typeof StageStateSchema>;

export const LanguageCodeSchema = z
  .string()
  .trim()
  .min(2)
  .max(16)
  .regex(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/, "Invalid language code");
export type LanguageCode = z.infer<typeof LanguageCodeSchema>;

export const DidYouKnowCardSchema = z.object({
  title: z.string().min(1),
  snippet: z.string(),
  url: z.string().url(),
  favicon: z.string().url().optional(),
});
export type DidYouKnowCard = z.infer<typeof DidYouKnowCardSchema>;

// ============================================================================
// Client -> Server WebSocket Protocol
// ============================================================================

const SessionInitMessageSchema = z.object({
  type: z.literal("session.init"),
  sessionId: z.string().min(1).max(128).optional(),
  preferredLanguage: LanguageCodeSchema.optional(),
});

const ImageCaptureMessageSchema = z.object({
  type: z.literal("image.capture"),
  turnId: z.string().min(1).max(128),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  imageBase64: z
    .string()
    .min(1)
    .max(MAX_IMAGE_BASE64_LENGTH, "Image exceeds 6 MB maximum size"),
});

const AudioStartMessageSchema = z.object({
  type: z.literal("audio.start"),
  turnId: z.string().min(1).max(128),
  sampleRate: z.number().int().min(8000).max(48000),
  mimeType: z.string().min(1).max(64),
});

const AudioChunkMessageSchema = z.object({
  type: z.literal("audio.chunk"),
  turnId: z.string().min(1).max(128),
  audioBase64: z.string().min(1).max(MAX_AUDIO_CHUNK_BASE64_LENGTH),
});

const AudioEndMessageSchema = z.object({
  type: z.literal("audio.end"),
  turnId: z.string().min(1).max(128),
});

const TextQueryMessageSchema = z.object({
  type: z.literal("text.query"),
  turnId: z.string().min(1).max(128),
  text: z
    .string()
    .trim()
    .min(1, "Question cannot be empty")
    .max(MAX_TEXT_LENGTH, `Question must be ${MAX_TEXT_LENGTH} characters or fewer`),
  language: LanguageCodeSchema.optional(),
});

const PartTapMessageSchema = z.object({
  type: z.literal("part.tap"),
  turnId: z.string().min(1).max(128),
  label: z.string().trim().min(1).max(200),
  context: z.string().max(MAX_TEXT_LENGTH).optional(),
});

const LanguageChangeMessageSchema = z.object({
  type: z.literal("language.change"),
  turnId: z.string().min(1).max(128),
  language: LanguageCodeSchema,
});

export const ClientMessageSchema = z.discriminatedUnion("type", [
  SessionInitMessageSchema,
  ImageCaptureMessageSchema,
  AudioStartMessageSchema,
  AudioChunkMessageSchema,
  AudioEndMessageSchema,
  TextQueryMessageSchema,
  PartTapMessageSchema,
  LanguageChangeMessageSchema,
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

// ============================================================================
// Server -> Client WebSocket Protocol
// ============================================================================

const SessionReadyMessageSchema = z.object({
  type: z.literal("session.ready"),
  sessionId: z.string().min(1),
  models: StageModelsSchema,
});

const StageStatusMessageSchema = z.object({
  type: z.literal("stage.status"),
  turnId: z.string().min(1),
  stage: z.string().min(1),
  state: StageStateSchema,
  latencyMs: z.number().nonnegative().optional(),
});

const VisionReadyMessageSchema = z.object({
  type: z.literal("vision.ready"),
  turnId: z.string().min(1),
  mode: ExperienceModeSchema,
  summary: z.string(),
  subject: z.string(),
});

const AsrPartialMessageSchema = z.object({
  type: z.literal("asr.partial"),
  turnId: z.string().min(1),
  text: z.string(),
});

const AsrFinalMessageSchema = z.object({
  type: z.literal("asr.final"),
  turnId: z.string().min(1),
  text: z.string(),
});

const PlanReadyMessageSchema = z.object({
  type: z.literal("plan.ready"),
  turnId: z.string().min(1),
  mode: ExperienceModeSchema,
  espressoPrompt: z.string(),
  language: LanguageCodeSchema,
  voiceIntro: z.string(),
});

const TtsAudioMessageSchema = z.object({
  type: z.literal("tts.audio"),
  turnId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  audioBase64: z.string(),
  format: z.string().min(1),
});

const TtsWordMessageSchema = z.object({
  type: z.literal("tts.word"),
  turnId: z.string().min(1),
  word: z.string(),
  startS: z.number().nonnegative(),
  stopS: z.number().nonnegative(),
});

const TtsDoneMessageSchema = z.object({
  type: z.literal("tts.done"),
  turnId: z.string().min(1),
});

const TavilyFactsMessageSchema = z.object({
  type: z.literal("tavily.facts"),
  turnId: z.string().min(1),
  answer: z.string().optional(),
  cards: z.array(DidYouKnowCardSchema),
});

const SvgRawMessageSchema = z.object({
  type: z.literal("svg.raw"),
  turnId: z.string().min(1),
  svg: z.string(),
  photoBase64: z.string().optional(),
  labels: z.array(z.string()),
});

const Html5ReadyMessageSchema = z.object({
  type: z.literal("html5.ready"),
  turnId: z.string().min(1),
  html: z.string(),
  fallbackLabels: z.array(z.string()),
});

const ErrorMessageSchema = z.object({
  type: z.literal("error"),
  turnId: z.string().optional(),
  stage: z.string().min(1),
  message: z.string().min(1),
  recoverable: z.boolean(),
});

export const ServerMessageSchema = z.discriminatedUnion("type", [
  SessionReadyMessageSchema,
  StageStatusMessageSchema,
  VisionReadyMessageSchema,
  AsrPartialMessageSchema,
  AsrFinalMessageSchema,
  PlanReadyMessageSchema,
  TtsAudioMessageSchema,
  TtsWordMessageSchema,
  TtsDoneMessageSchema,
  TavilyFactsMessageSchema,
  SvgRawMessageSchema,
  Html5ReadyMessageSchema,
  ErrorMessageSchema,
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

// ============================================================================
// Sandboxed Stage iframe -> Parent postMessage Contract
// ============================================================================

export const STAGE_POST_MESSAGE_SOURCE = "curious-minds-stage" as const;

const StageSpeakPostMessageSchema = z.object({
  source: z.literal(STAGE_POST_MESSAGE_SOURCE),
  type: z.literal("speak"),
  label: z.string().trim().min(1).max(200),
  text: z.string().max(MAX_TEXT_LENGTH).optional(),
});

const StageQuizScorePostMessageSchema = z.object({
  source: z.literal(STAGE_POST_MESSAGE_SOURCE),
  type: z.literal("quiz_score"),
  score: z.number().int().nonnegative(),
  total: z.number().int().positive(),
});

export const StagePostMessageSchema = z.discriminatedUnion("type", [
  StageSpeakPostMessageSchema,
  StageQuizScorePostMessageSchema,
]);
export type StagePostMessage = z.infer<typeof StagePostMessageSchema>;

// ============================================================================
// Observability /api/metrics Contract
// ============================================================================

export const StageLatencyMetricSchema = z.object({
  stage: z.string(),
  provider: z.string(),
  model: z.string(),
  count: z.number().int().nonnegative(),
  p50Ms: z.number().nonnegative(),
  p95Ms: z.number().nonnegative(),
  errorRate: z.number().min(0).max(1),
});
export type StageLatencyMetric = z.infer<typeof StageLatencyMetricSchema>;

export const TurnWaterfallSpanSchema = z.object({
  stage: z.string(),
  provider: z.string(),
  model: z.string(),
  latencyMs: z.number().nonnegative(),
  status: z.string(),
  createdAt: z.string(),
});
export type TurnWaterfallSpan = z.infer<typeof TurnWaterfallSpanSchema>;

export const TurnWaterfallSchema = z.object({
  turnId: z.string(),
  sessionId: z.string(),
  mode: z.string(),
  language: z.string(),
  startedAt: z.string(),
  spans: z.array(TurnWaterfallSpanSchema),
});
export type TurnWaterfall = z.infer<typeof TurnWaterfallSchema>;

export const MetricsResponseSchema = z.object({
  configured: z.boolean(),
  totalExplorations: z.number().int().nonnegative(),
  errorRate: z.number().min(0).max(1),
  modeBreakdown: z.record(z.string(), z.number().int().nonnegative()),
  stageLatencies: z.array(StageLatencyMetricSchema),
  recentTurns: z.array(TurnWaterfallSchema),
  models: StageModelsSchema,
});
export type MetricsResponse = z.infer<typeof MetricsResponseSchema>;
