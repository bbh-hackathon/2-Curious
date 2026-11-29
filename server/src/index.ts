import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import {
  ClientMessageSchema,
  ExperienceModeSchema,
  LanguageCodeSchema,
  MAX_IMAGE_BASE64_LENGTH,
  MAX_IMAGE_BYTES,
  MAX_TEXT_LENGTH,
  MAX_WS_PAYLOAD_BYTES,
  type ClientMessage,
  type MetricsResponse,
  type ServerMessage,
  type StageRenderResponse,
} from "@curious-minds/shared";
import Fastify, { type FastifyInstance } from "fastify";
import type { RawData, WebSocket } from "ws";
import { z } from "zod";
import {
  closeClickHouse,
  getMetricsSnapshot,
  initClickHouse,
  recordPipelineEvent,
} from "./clients/clickhouse.js";
import { generateEspressoIllustration } from "./clients/espresso.js";
import {
  analyzePhotoWithVision,
  answerPartTapFollowup,
  planCuriosityTurn,
  simplifyEspressoPrompt,
  type VisionAnalysis,
} from "./clients/gemini.js";
import {
  createGradiumAsrSession,
  getGradiumAsrModelLabel,
  getGradiumTtsModelLabel,
  isGradiumConfigured,
  streamGradiumTts,
  type GradiumAsrSession,
} from "./clients/gradium.js";
import { config, getActiveModels, getModelForStage } from "./config.js";
import {
  getDevSampleById,
  getDevSamples,
  toCachedStageRenderResponse,
} from "./dev-samples.js";
import { generateStageBlueprint } from "./stage-blueprint.js";
import { inspectSvgReadOnly } from "./svg-inspector.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST_DIR = path.resolve(__dirname, "../../client/dist");

interface ActiveAsrState {
  turnId: string;
  language: string;
  session: GradiumAsrSession;
  controller: AbortController;
}

interface ConnectionState {
  sessionId: string;
  preferredLanguage: string;
  lastVision?: VisionAnalysis;
  lastSubject?: string;
  activeTtsController?: AbortController;
  activeAsr?: ActiveAsrState;
  controllers: Set<AbortController>;
  timers: Set<ReturnType<typeof setTimeout>>;
}

function sendFrame(socket: WebSocket, frame: ServerMessage): void {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(frame));
  }
}

function rawDataToString(data: RawData): string {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  return Buffer.from(data).toString("utf8");
}

function cleanupConnection(state: ConnectionState): void {
  if (state.activeAsr) {
    state.activeAsr.session.abort();
    state.activeAsr.controller.abort();
    state.activeAsr = undefined;
  }

  if (state.activeTtsController) {
    state.activeTtsController.abort();
    state.activeTtsController = undefined;
  }

  for (const controller of state.controllers) {
    controller.abort();
  }
  state.controllers.clear();

  for (const timer of state.timers) {
    clearTimeout(timer);
  }
  state.timers.clear();
}

async function synthesizeSpeechForTurn(params: {
  socket: WebSocket;
  state: ConnectionState;
  turnId: string;
  text: string;
  language: string;
  mode: "xray" | "doodle" | "diagram" | "map";
  log: FastifyInstance["log"];
}): Promise<void> {
  const { socket, state, turnId, text, language, mode, log } = params;

  // Interrupt any currently streaming speech so Buddy immediately responds to the latest tap
  if (state.activeTtsController) {
    state.activeTtsController.abort();
    state.activeTtsController = undefined;
  }

  if (!isGradiumConfigured()) {
    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId,
      stage: "tts",
      provider: "gradium",
      model: getGradiumTtsModelLabel(),
      mode,
      language,
      latencyMs: 1,
      payloadBytes: 0,
      status: "skipped",
    });
    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "tts",
      state: "skipped",
    });
    sendFrame(socket, { type: "tts.done", turnId });
    return;
  }

  const controller = trackController(state);
  state.activeTtsController = controller;

  try {
    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "tts",
      state: "running",
    });

    const result = await streamGradiumTts({
      text,
      language,
      signal: controller.signal,
      onAudioChunk: (chunk) => {
        if (controller.signal.aborted) return;
        sendFrame(socket, {
          type: "tts.audio",
          turnId,
          seq: chunk.seq,
          audioBase64: chunk.audioBase64,
          format: chunk.format,
        });
      },
      onWord: (word) => {
        if (controller.signal.aborted) return;
        sendFrame(socket, {
          type: "tts.word",
          turnId,
          word: word.word,
          startS: word.startS,
          stopS: word.stopS,
        });
      },
    });

    if (controller.signal.aborted) {
      return;
    }

    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId,
      stage: "tts",
      provider: "gradium",
      model: result.model,
      mode,
      language,
      latencyMs: result.latencyMs,
      payloadBytes: result.audioBytes,
      status: "completed",
    });

    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "tts",
      state: "completed",
      latencyMs: result.latencyMs,
    });

    sendFrame(socket, { type: "tts.done", turnId });
  } catch (err) {
    if (controller.signal.aborted) {
      return;
    }
    log.warn(
      { err, sessionId: state.sessionId, turnId },
      "Gradium TTS synthesis failed",
    );
    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId,
      stage: "tts",
      provider: "gradium",
      model: getGradiumTtsModelLabel(),
      mode,
      language,
      latencyMs: 1,
      payloadBytes: 0,
      status: "failed",
      errorCode: err instanceof Error ? err.name : "TTS_FAILED",
    });
    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "tts",
      state: "failed",
    });
    sendFrame(socket, { type: "tts.done", turnId });
  } finally {
    if (state.activeTtsController === controller) {
      state.activeTtsController = undefined;
    }
    releaseController(state, controller);
  }
}

function trackController(state: ConnectionState): AbortController {
  const controller = new AbortController();
  state.controllers.add(controller);
  return controller;
}

function releaseController(
  state: ConnectionState,
  controller: AbortController,
): void {
  state.controllers.delete(controller);
}

async function runPlanEspressoBlueprintPipeline(params: {
  socket: WebSocket;
  state: ConnectionState;
  turnId: string;
  question?: string;
  vision?: VisionAnalysis;
  language: string;
  log: FastifyInstance["log"];
}): Promise<void> {
  const { socket, state, turnId, question, vision, language, log } = params;
  const controller = trackController(state);

  try {
    if (!config.GEMINI_API_KEY || !config.ESPRESSO_API_KEY) {
      sendFrame(socket, {
        type: "error",
        turnId,
        stage: "planner",
        message:
          "Add GEMINI_API_KEY and ESPRESSO_API_KEY to .env to run live AI generation (or test the built-in worlds above!).",
        recoverable: true,
      });
      return;
    }

    // Step 1: Gemini Planner -> F13 Espresso prompt + mode + voiceIntro
    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "planner",
      state: "running",
    });

    const planned = await planCuriosityTurn({
      question,
      vision,
      language,
      signal: controller.signal,
    });
    const plan = planned.data;
    state.lastSubject = plan.subject;

    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId,
      stage: "planner",
      provider: "gemini",
      model: planned.model,
      mode: plan.mode,
      language: plan.language,
      latencyMs: planned.latencyMs,
      payloadBytes: Buffer.byteLength(plan.espressoPrompt, "utf8"),
      status: "completed",
    });

    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "planner",
      state: "completed",
      latencyMs: planned.latencyMs,
    });

    sendFrame(socket, {
      type: "plan.ready",
      turnId,
      mode: plan.mode,
      espressoPrompt: plan.espressoPrompt,
      language: plan.language,
      voiceIntro: plan.voiceIntro,
    });

    // Fan-out Gradium TTS voice intro in parallel with F13 Espresso (zero dead air!)
    void synthesizeSpeechForTurn({
      socket,
      state,
      turnId,
      text: plan.voiceIntro,
      language: plan.language,
      mode: plan.mode,
      log,
    });

    // Step 2: Real F13 Espresso SVG (+ aligned X-Ray PNG when photo=true)
    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "espresso",
      state: "running",
    });

    const espressoResult = await generateEspressoIllustration({
      prompt: plan.espressoPrompt,
      labels: plan.labels,
      language: plan.language,
      photo: plan.photo,
      signal: controller.signal,
      simplifyPrompt: (failed) =>
        simplifyEspressoPrompt(failed, controller.signal),
    });

    const inspection = inspectSvgReadOnly(espressoResult.svg, {
      hasPhoto: Boolean(espressoResult.photoBase64),
    });

    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId,
      stage: "espresso",
      provider: "espresso",
      model: "espresso",
      mode: plan.mode,
      language: plan.language,
      latencyMs: espressoResult.latencyMs,
      payloadBytes: inspection.byteLength,
      status: "completed",
    });

    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "espresso",
      state: "completed",
      latencyMs: espressoResult.latencyMs,
    });

    // Emit untouched F13 SVG + PNG immediately so the stage renders right away!
    sendFrame(socket, {
      type: "svg.raw",
      turnId,
      svg: espressoResult.svg,
      photoBase64: espressoResult.photoBase64,
      labels: inspection.labels.map((l) => l.text),
    });

    // Step 3: Post-F13 Gemini Non-Destructive Gamified Stage Blueprint
    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "blueprint",
      state: "running",
    });

    const blueprintResult = await generateStageBlueprint({
      svg: espressoResult.svg,
      photoBase64: espressoResult.photoBase64,
      mode: plan.mode,
      subject: plan.subject,
      question: question ?? vision?.suggestedQuestion,
      language: plan.language,
      signal: controller.signal,
    });

    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId,
      stage: "html5",
      provider: "gemini",
      model: blueprintResult.model,
      mode: plan.mode,
      language: plan.language,
      latencyMs: blueprintResult.latencyMs,
      payloadBytes: Buffer.byteLength(
        JSON.stringify(blueprintResult.blueprint),
        "utf8",
      ),
      status: "completed",
    });

    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "blueprint",
      state: "completed",
      latencyMs: blueprintResult.latencyMs,
    });

    sendFrame(socket, {
      type: "stage.blueprint",
      turnId,
      blueprint: blueprintResult.blueprint,
      source: blueprintResult.source,
      model: blueprintResult.model,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      return;
    }
    log.error(
      { err, sessionId: state.sessionId, turnId },
      "Live turn pipeline error",
    );
    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId,
      stage: "pipeline",
      provider: "server",
      model: getModelForStage("html5"),
      mode: vision?.mode ?? "xray",
      language,
      latencyMs: 1,
      payloadBytes: 0,
      status: "failed",
      errorCode: err instanceof Error ? err.name : "PIPELINE_ERROR",
    });
    sendFrame(socket, {
      type: "stage.status",
      turnId,
      stage: "pipeline",
      state: "failed",
    });
    sendFrame(socket, {
      type: "error",
      turnId,
      stage: "pipeline",
      message:
        err instanceof Error
          ? `Oops! ${err.message}`
          : "Something went wrong generating your interactive toy. Try again!",
      recoverable: true,
    });
  } finally {
    releaseController(state, controller);
  }
}

async function handleImageCapture(
  socket: WebSocket,
  state: ConnectionState,
  message: Extract<ClientMessage, { type: "image.capture" }>,
  log: FastifyInstance["log"],
): Promise<void> {
  const decodedBytes = Buffer.byteLength(message.imageBase64, "base64");
  if (decodedBytes > MAX_IMAGE_BYTES) {
    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId: message.turnId,
      stage: "vision",
      provider: "gemini",
      model: getModelForStage("vision"),
      mode: "xray",
      language: state.preferredLanguage,
      latencyMs: 1,
      payloadBytes: decodedBytes,
      status: "failed",
      errorCode: "PAYLOAD_TOO_LARGE",
    });
    sendFrame(socket, {
      type: "error",
      turnId: message.turnId,
      stage: "vision",
      message: "Image exceeds the 6 MB limit. Try a smaller photo!",
      recoverable: true,
    });
    return;
  }

  if (!config.GEMINI_API_KEY) {
    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "vision",
      state: "completed",
      latencyMs: 1,
    });
    sendFrame(socket, {
      type: "vision.ready",
      turnId: message.turnId,
      mode: "xray",
      subject: "Photo received",
      summary:
        "Configure GEMINI_API_KEY & ESPRESSO_API_KEY to analyze live photos.",
    });
    return;
  }

  const controller = trackController(state);
  try {
    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "vision",
      state: "running",
    });

    const visionRes = await analyzePhotoWithVision({
      imageBase64: message.imageBase64,
      mimeType: message.mimeType,
      language: state.preferredLanguage,
      signal: controller.signal,
    });

    state.lastVision = visionRes.data;
    state.lastSubject = visionRes.data.subject;

    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId: message.turnId,
      stage: "vision",
      provider: "gemini",
      model: visionRes.model,
      mode: visionRes.data.mode,
      language: state.preferredLanguage,
      latencyMs: visionRes.latencyMs,
      payloadBytes: decodedBytes,
      status: "completed",
    });

    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "vision",
      state: "completed",
      latencyMs: visionRes.latencyMs,
    });

    sendFrame(socket, {
      type: "vision.ready",
      turnId: message.turnId,
      mode: visionRes.data.mode,
      subject: visionRes.data.subject,
      summary: visionRes.data.summary,
    });

    releaseController(state, controller);

    await runPlanEspressoBlueprintPipeline({
      socket,
      state,
      turnId: message.turnId,
      vision: visionRes.data,
      question: visionRes.data.suggestedQuestion,
      language: state.preferredLanguage,
      log,
    });
  } catch (err) {
    releaseController(state, controller);
    if (controller.signal.aborted) {
      return;
    }
    log.error({ err, sessionId: state.sessionId }, "Gemini Vision failed");
    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId: message.turnId,
      stage: "vision",
      provider: "gemini",
      model: getModelForStage("vision"),
      mode: "xray",
      language: state.preferredLanguage,
      latencyMs: 1,
      payloadBytes: decodedBytes,
      status: "failed",
      errorCode: "VISION_FAILED",
    });
    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "vision",
      state: "failed",
    });
    sendFrame(socket, {
      type: "error",
      turnId: message.turnId,
      stage: "vision",
      message:
        err instanceof Error
          ? `Vision hiccup: ${err.message}`
          : "Could not recognize that photo — try another shot!",
      recoverable: true,
    });
  }
}

async function handlePartTap(
  socket: WebSocket,
  state: ConnectionState,
  message: Extract<ClientMessage, { type: "part.tap" }>,
  log: FastifyInstance["log"],
): Promise<void> {
  const mode = state.lastVision?.mode ?? "xray";
  const trimmedContext = message.context?.trim();

  // When the stage already has a rich kid-friendly explanation (e.g. "Speak It!",
  // hydrated hotspot tap, or Story Tour narration), stream Gradium TTS immediately
  // for sub-second voice feedback instead of waiting several seconds for a rewrite.
  if (trimmedContext && trimmedContext.length >= 10) {
    const labelPrefix = trimmedContext
      .toLowerCase()
      .startsWith(message.label.toLowerCase())
      ? ""
      : `${message.label}! `;

    await synthesizeSpeechForTurn({
      socket,
      state,
      turnId: message.turnId,
      text: `${labelPrefix}${trimmedContext}`,
      language: state.preferredLanguage,
      mode,
      log,
    });
    return;
  }

  if (!config.GEMINI_API_KEY) {
    const fallbackText = trimmedContext
      ? `${message.label}! ${trimmedContext}`
      : `Let's explore ${message.label}!`;

    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId: message.turnId,
      stage: "followup",
      provider: "gemini",
      model: getModelForStage("followup"),
      mode,
      language: state.preferredLanguage,
      latencyMs: 1,
      payloadBytes: Buffer.byteLength(message.label, "utf8"),
      status: "completed",
    });
    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "followup",
      state: "completed",
      latencyMs: 1,
    });
    await synthesizeSpeechForTurn({
      socket,
      state,
      turnId: message.turnId,
      text: fallbackText,
      language: state.preferredLanguage,
      mode,
      log,
    });
    return;
  }

  const controller = trackController(state);
  try {
    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "followup",
      state: "running",
    });

    const followup = await answerPartTapFollowup({
      label: message.label,
      context: message.context,
      subject: state.lastSubject,
      language: state.preferredLanguage,
      signal: controller.signal,
    });

    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId: message.turnId,
      stage: "followup",
      provider: "gemini",
      model: followup.model,
      mode,
      language: state.preferredLanguage,
      latencyMs: followup.latencyMs,
      payloadBytes: Buffer.byteLength(followup.text, "utf8"),
      status: "completed",
    });

    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "followup",
      state: "completed",
      latencyMs: followup.latencyMs,
    });

    sendFrame(socket, {
      type: "plan.ready",
      turnId: message.turnId,
      mode,
      espressoPrompt: message.label,
      language: state.preferredLanguage,
      voiceIntro: followup.text,
    });

    releaseController(state, controller);

    await synthesizeSpeechForTurn({
      socket,
      state,
      turnId: message.turnId,
      text: followup.text,
      language: state.preferredLanguage,
      mode,
      log,
    });
  } catch (err) {
    releaseController(state, controller);
    if (!controller.signal.aborted) {
      log.warn({ err, label: message.label }, "Follow-up failed");
      sendFrame(socket, {
        type: "tts.done",
        turnId: message.turnId,
      });
    }
  }
}

async function handleAudioEnd(
  socket: WebSocket,
  state: ConnectionState,
  message: Extract<ClientMessage, { type: "audio.end" }>,
  log: FastifyInstance["log"],
): Promise<void> {
  const active = state.activeAsr;
  if (!active || active.turnId !== message.turnId) {
    return;
  }
  state.activeAsr = undefined;

  const mode = state.lastVision?.mode ?? "xray";

  try {
    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "asr",
      state: "running",
    });

    const asrResult = await active.session.end();
    releaseController(state, active.controller);

    if (active.controller.signal.aborted) {
      return;
    }

    const transcript = asrResult.transcript.trim();

    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId: message.turnId,
      stage: "asr",
      provider: "gradium",
      model: asrResult.model,
      mode,
      language: active.language,
      latencyMs: asrResult.latencyMs,
      payloadBytes: asrResult.audioBytes,
      status: "completed",
    });

    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "asr",
      state: "completed",
      latencyMs: asrResult.latencyMs,
    });

    sendFrame(socket, {
      type: "asr.final",
      turnId: message.turnId,
      text: transcript,
    });

    if (!transcript) {
      sendFrame(socket, {
        type: "error",
        turnId: message.turnId,
        stage: "asr",
        message:
          "I didn't catch that! Tap or hold the Mic button and ask your question clearly.",
        recoverable: true,
      });
      return;
    }

    await runPlanEspressoBlueprintPipeline({
      socket,
      state,
      turnId: message.turnId,
      question: transcript,
      vision: state.lastVision,
      language: active.language,
      log,
    });
  } catch (err) {
    releaseController(state, active.controller);
    if (active.controller.signal.aborted) {
      return;
    }
    log.warn(
      { err, sessionId: state.sessionId, turnId: message.turnId },
      "Gradium ASR failed",
    );
    recordPipelineEvent({
      sessionId: state.sessionId,
      turnId: message.turnId,
      stage: "asr",
      provider: "gradium",
      model: getGradiumAsrModelLabel(),
      mode,
      language: active.language,
      latencyMs: 1,
      payloadBytes: 0,
      status: "failed",
      errorCode: err instanceof Error ? err.name : "ASR_FAILED",
    });
    sendFrame(socket, {
      type: "stage.status",
      turnId: message.turnId,
      stage: "asr",
      state: "failed",
    });
    sendFrame(socket, {
      type: "error",
      turnId: message.turnId,
      stage: "asr",
      message:
        err instanceof Error
          ? `Voice hiccup: ${err.message}`
          : "Could not hear that clearly — try again or type your question!",
      recoverable: true,
    });
  }
}

function handleClientMessage(
  socket: WebSocket,
  state: ConnectionState,
  message: ClientMessage,
  log: FastifyInstance["log"],
): void {
  switch (message.type) {
    case "session.init": {
      if (message.sessionId) {
        state.sessionId = message.sessionId;
      }
      if (message.preferredLanguage) {
        state.preferredLanguage = message.preferredLanguage;
      }
      sendFrame(socket, {
        type: "session.ready",
        sessionId: state.sessionId,
        models: getActiveModels(),
      });
      return;
    }

    case "image.capture": {
      void handleImageCapture(socket, state, message, log);
      return;
    }

    case "text.query": {
      const language = message.language ?? state.preferredLanguage;
      void runPlanEspressoBlueprintPipeline({
        socket,
        state,
        turnId: message.turnId,
        question: message.text,
        vision: state.lastVision,
        language,
        log,
      });
      return;
    }

    case "audio.start": {
      if (state.activeAsr) {
        state.activeAsr.session.abort();
        releaseController(state, state.activeAsr.controller);
        state.activeAsr = undefined;
      }

      // Stop any ongoing TTS so Buddy listens quietly while the child speaks
      if (state.activeTtsController) {
        state.activeTtsController.abort();
        state.activeTtsController = undefined;
      }

      if (!isGradiumConfigured()) {
        recordPipelineEvent({
          sessionId: state.sessionId,
          turnId: message.turnId,
          stage: "asr",
          provider: "gradium",
          model: getGradiumAsrModelLabel(),
          mode: state.lastVision?.mode ?? "xray",
          language: state.preferredLanguage,
          latencyMs: 1,
          payloadBytes: 0,
          status: "skipped",
        });
        sendFrame(socket, {
          type: "stage.status",
          turnId: message.turnId,
          stage: "asr",
          state: "skipped",
        });
        sendFrame(socket, {
          type: "error",
          turnId: message.turnId,
          stage: "asr",
          message:
            "Configure GRADIUM_API_KEY to enable live voice input — or type your question in the Ask bar!",
          recoverable: true,
        });
        return;
      }

      const controller = trackController(state);
      const language = state.preferredLanguage;

      try {
        const session = createGradiumAsrSession({
          language,
          inputSampleRate: message.sampleRate,
          signal: controller.signal,
          onPartial: (text) => {
            if (controller.signal.aborted) return;
            sendFrame(socket, {
              type: "asr.partial",
              turnId: message.turnId,
              text,
            });
          },
          onError: (err) => {
            if (controller.signal.aborted) return;
            log.warn(
              { err, sessionId: state.sessionId, turnId: message.turnId },
              "Gradium ASR stream error",
            );
          },
        });

        state.activeAsr = {
          turnId: message.turnId,
          language,
          session,
          controller,
        };

        sendFrame(socket, {
          type: "stage.status",
          turnId: message.turnId,
          stage: "asr",
          state: "started",
        });
      } catch (err) {
        releaseController(state, controller);
        log.warn(
          { err, sessionId: state.sessionId, turnId: message.turnId },
          "Failed to start Gradium ASR",
        );
        sendFrame(socket, {
          type: "error",
          turnId: message.turnId,
          stage: "asr",
          message: "Could not start live voice recognition. Try again!",
          recoverable: true,
        });
      }
      return;
    }

    case "audio.chunk": {
      if (state.activeAsr && state.activeAsr.turnId === message.turnId) {
        state.activeAsr.session.pushAudioBase64(message.audioBase64);
      }
      return;
    }

    case "audio.end": {
      void handleAudioEnd(socket, state, message, log);
      return;
    }

    case "part.tap": {
      void handlePartTap(socket, state, message, log);
      return;
    }

    case "language.change": {
      state.preferredLanguage = message.language;
      sendFrame(socket, {
        type: "stage.status",
        turnId: message.turnId,
        stage: "language",
        state: "completed",
        latencyMs: 1,
      });
      return;
    }
  }
}

const StageRenderRequestSchema = z.object({
  sampleId: z.string().trim().min(1).max(128).optional(),
  svg: z.string().min(10).max(2 * 1024 * 1024).optional(),
  photoBase64: z.string().max(MAX_IMAGE_BASE64_LENGTH).optional(),
  mode: ExperienceModeSchema.optional(),
  subject: z.string().trim().min(1).max(200).optional(),
  question: z.string().trim().max(MAX_TEXT_LENGTH).optional(),
  language: LanguageCodeSchema.optional(),
});

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: MAX_WS_PAYLOAD_BYTES,
    logger: {
      level: config.NODE_ENV === "production" ? "info" : "debug",
    },
  });

  await initClickHouse(app.log);

  // Register @fastify/websocket BEFORE declaring routes
  await app.register(fastifyWebsocket, {
    options: {
      maxPayload: MAX_WS_PAYLOAD_BYTES,
    },
  });

  const healthHandler = async () => ({
    status: "ok",
    service: "curious-minds",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    models: getActiveModels(),
    partners: {
      gemini: Boolean(config.GEMINI_API_KEY),
      espresso: Boolean(config.ESPRESSO_API_KEY),
      gradium: Boolean(config.GRADIUM_API_KEY),
      tavily: Boolean(config.TAVILY_API_KEY),
      clickhouse: Boolean(config.CLICKHOUSE_URL),
    },
  });

  app.get("/healthz", healthHandler);
  app.get("/api/health", healthHandler);

  app.get("/api/metrics", async (): Promise<MetricsResponse> => {
    return getMetricsSnapshot();
  });

  app.get("/api/stage/samples", async (_req, reply) => {
    reply.header("Cache-Control", "public, max-age=3600");
    return {
      samples: getDevSamples().map((sample) => sample.meta),
      geminiConfigured: Boolean(config.GEMINI_API_KEY),
      espressoConfigured: Boolean(config.ESPRESSO_API_KEY),
      html5Model: getActiveModels().html5,
    };
  });

  app.get<{ Params: { id: string } }>(
    "/api/stage/samples/:id",
    async (req, reply) => {
      const sample = getDevSampleById(req.params.id);
      if (!sample) {
        return reply
          .code(404)
          .send({ error: `Unknown sampleId: ${req.params.id}` });
      }
      reply.header("Cache-Control", "public, max-age=3600");
      return toCachedStageRenderResponse(sample);
    },
  );

  app.post("/api/stage/render", async (req, reply) => {
    const parsed = StageRenderRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? "Invalid stage render payload",
      });
    }

    const body = parsed.data;
    const sample = body.sampleId ? getDevSampleById(body.sampleId) : undefined;
    if (body.sampleId && !sample) {
      return reply
        .code(404)
        .send({ error: `Unknown sampleId: ${body.sampleId}` });
    }

    // Serve pre-baked cached SVG, labels, and full game blueprint instantly with zero AI latency.
    const isUsingCachedPreset =
      Boolean(sample) &&
      !body.svg &&
      !body.photoBase64 &&
      (!body.question || body.question.trim() === sample!.meta.defaultQuestion) &&
      (!body.language || body.language === sample!.blueprint.language);

    if (sample && isUsingCachedPreset) {
      reply.header("Cache-Control", "public, max-age=3600");
      return toCachedStageRenderResponse(sample);
    }

    const svg = body.svg ?? sample?.svg;
    if (!svg) {
      return reply.code(400).send({
        error: "Provide either `sampleId` or raw F13 `svg` content.",
      });
    }

    const photoBase64 = body.photoBase64 ?? sample?.photoBase64;
    const mode = body.mode ?? sample?.meta.mode ?? "xray";
    const subject = body.subject ?? sample?.subject ?? "Curious Object";
    const question = body.question ?? sample?.meta.defaultQuestion;
    const language = body.language ?? "en";

    const result = await generateStageBlueprint({
      svg,
      photoBase64,
      mode,
      subject,
      question,
      language,
    });

    recordPipelineEvent({
      sessionId: "stage-lab",
      turnId: randomUUID(),
      stage: "html5",
      provider: "gemini",
      model: result.model,
      mode,
      language,
      latencyMs: result.latencyMs,
      payloadBytes: result.inspection.byteLength,
      status: "completed",
    });

    const responsePayload: StageRenderResponse = {
      svg,
      photoBase64,
      inspection: result.inspection,
      blueprint: result.blueprint,
      source: result.source,
      model: result.model,
      latencyMs: result.latencyMs,
    };

    return responsePayload;
  });

  app.get("/ws", { websocket: true }, (socket, req) => {
    const state: ConnectionState = {
      sessionId: randomUUID(),
      preferredLanguage: "en",
      controllers: new Set(),
      timers: new Set(),
    };

    app.log.info(
      { sessionId: state.sessionId, remoteAddress: req.ip },
      "WebSocket client connected",
    );

    socket.on("message", (rawData: RawData) => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawDataToString(rawData));
      } catch {
        sendFrame(socket, {
          type: "error",
          stage: "protocol",
          message: "Invalid JSON payload.",
          recoverable: true,
        });
        return;
      }

      const validation = ClientMessageSchema.safeParse(parsedJson);
      if (!validation.success) {
        const firstIssue = validation.error.issues[0];
        sendFrame(socket, {
          type: "error",
          stage: "protocol",
          message: firstIssue
            ? `Invalid message (${firstIssue.path.join(".") || "payload"}): ${firstIssue.message}`
            : "Invalid WebSocket message.",
          recoverable: true,
        });
        return;
      }

      try {
        handleClientMessage(socket, state, validation.data, app.log);
      } catch (err) {
        app.log.error(
          { err, sessionId: state.sessionId },
          "Unhandled error processing WebSocket frame",
        );
        sendFrame(socket, {
          type: "error",
          stage: "server",
          message:
            "Something went wrong handling your request. Please try again!",
          recoverable: true,
        });
      }
    });

    socket.on("close", () => {
      cleanupConnection(state);
      app.log.info(
        { sessionId: state.sessionId },
        "WebSocket client disconnected",
      );
    });

    socket.on("error", (err) => {
      cleanupConnection(state);
      app.log.warn(
        { err, sessionId: state.sessionId },
        "WebSocket connection error",
      );
    });
  });

  // Serve built Vite SPA in production (or whenever client/dist exists)
  if (existsSync(CLIENT_DIST_DIR)) {
    await app.register(fastifyStatic, {
      root: CLIENT_DIST_DIR,
      prefix: "/",
    });

    app.setNotFoundHandler(async (req, reply) => {
      if (
        req.method === "GET" &&
        !req.url.startsWith("/api/") &&
        !req.url.startsWith("/ws") &&
        req.url !== "/healthz"
      ) {
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({ error: "Not Found" });
    });
  }

  return app;
}

async function start(): Promise<void> {
  const app = await buildServer();

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, "Shutting down server");
    await app.close();
    await closeClickHouse();
    process.exit(0);
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  await app.listen({
    host: "0.0.0.0",
    port: config.PORT,
  });
}

start().catch((err: unknown) => {
  console.error("Failed to start Curious Minds server:", err);
  process.exit(1);
});
