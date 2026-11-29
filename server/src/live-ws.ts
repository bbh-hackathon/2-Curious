/**
 * Live pipeline over one WebSocket per kid (/ws/kid).
 *
 * The server runs the whole turn and pushes each result the moment it is ready:
 *   understand → (intro voice ∥ quick facts ∥ web facts ∥ F13 drawing)
 *              → (quiz clues ∥ explanations for the main parts ∥ part pictures ∥ game blueprint)
 * Voice is streamed both ways with Gradium (TTS chunks out, live speech-to-text in).
 * The HTTP routes in kids-api.ts do the actual work (called in-process with
 * app.inject), so both paths share one implementation and one telemetry hook.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import WebSocket, { type RawData } from "ws";
import { z } from "zod";
import { recordPipelineEvent } from "./clients/clickhouse.js";
import { config } from "./config.js";
import { gradiumHosts, voiceFor } from "./kids-api.js";
import { generateStageBlueprint } from "./stage-blueprint.js";

// ---------------------------------------------------------------------------
// Protocol
// ---------------------------------------------------------------------------

const Lang = z.string().trim().min(2).max(10).default("en");
// Same rule as kids-api.ts VoiceId (kept here: kids-api imports this file).
const VoiceId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{4,64}$/)
  .optional();
const ClientMsg = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), language: Lang }),
  z.object({
    type: z.literal("explore"),
    turnId: z.string().min(1).max(80),
    imageBase64: z.string().max(9_000_000).optional(),
    text: z.string().max(1000).optional(),
    language: Lang,
  }),
  z.object({
    type: z.literal("explain"),
    turnId: z.string().min(1).max(80),
    subject: z.string().min(1).max(200),
    part: z.string().min(1).max(120),
    depth: z.enum(["basic", "deep"]).default("basic"),
    language: Lang,
  }),
  z.object({
    type: z.literal("say"),
    id: z.string().min(1).max(80),
    text: z.string().min(1).max(1500),
    language: Lang,
    voiceId: VoiceId,
  }),
  z.object({ type: z.literal("say.stop") }),
  z.object({ type: z.literal("listen.start"), language: Lang }),
  z.object({ type: z.literal("listen.chunk"), audio: z.string().max(400_000) }),
  z.object({ type: z.literal("listen.end") }),
  z.object({ type: z.literal("cancel") }),
]);
type ClientMsg = z.infer<typeof ClientMsg>;

interface Session {
  id: string;
  socket: WebSocket;
  turn: string;
  explained: Map<string, unknown>;
  pendingExplain: Map<string, Promise<unknown>>;
  tts: WebSocket | null;
  ttsId: string;
  asr: WebSocket | null;
  asrText: string[];
  asrStarted: number;
  asrLang: string;
  asrQueue: string[];
  asrEnd: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function send(s: Session, msg: Record<string, unknown>): void {
  if (s.socket.readyState === WebSocket.OPEN) s.socket.send(JSON.stringify(msg));
}

async function call<T>(app: FastifyInstance, s: Session, turnId: string, route: string, payload: unknown): Promise<T> {
  const res = await app.inject({
    method: "POST",
    url: `/api/kid/${route}`,
    payload: payload as Record<string, unknown>,
    headers: { "x-session-id": s.id, "x-turn-id": turnId },
  });
  const body = res.json() as T & { error?: string };
  if (res.statusCode >= 400) throw new Error(body.error || `${route} failed (${res.statusCode})`);
  return body;
}

function gradiumWsUrl(kind: "tts" | "asr"): string {
  const host = gradiumHosts()[0] ?? "https://api.gradium.ai/api";
  return `${host.replace(/^https:/, "wss:")}/speech/${kind}`;
}

// ---------------------------------------------------------------------------
// Gradium streaming TTS: audio chunks are forwarded as soon as they arrive.
// ---------------------------------------------------------------------------

async function streamSpeech(s: Session, id: string, text: string, language: string, voiceId?: string): Promise<void> {
  stopSpeech(s);
  if (!config.GRADIUM_API_KEY) {
    send(s, { type: "audio.fail", id });
    return;
  }
  const started = Date.now();
  const voice = voiceId || (await voiceFor(language));
  if (s.ttsId && s.ttsId !== id && s.tts) return;
  const ws = new WebSocket(gradiumWsUrl("tts"), { headers: { "x-api-key": config.GRADIUM_API_KEY } });
  s.tts = ws;
  s.ttsId = id;
  let rate = 48000;
  let seq = 0;
  let first = 0;
  let bytes = 0;
  let reason = "";
  let finished = false;
  const guard = setTimeout(() => {
    if (!first) {
      reason = reason || "timeout";
      ws.terminate();
    }
  }, 9000);
  const done = (status: "completed" | "failed") => {
    if (finished) return;
    finished = true;
    clearTimeout(guard);
    if (s.tts === ws) s.tts = null;
    send(s, status === "completed" ? { type: "audio.end", id } : { type: "audio.fail", id, reason });
    recordPipelineEvent({
      sessionId: s.id,
      turnId: s.turn || id,
      stage: "tts-stream",
      provider: "gradium",
      model: `gradium-tts-ws:${voice}`,
      language,
      latencyMs: first ? first - started : Date.now() - started,
      payloadBytes: bytes,
      status,
    });
  };
  ws.on("open", () => {
    ws.send(JSON.stringify({ type: "setup", model_name: "default", voice_id: voice, output_format: "pcm" }));
    ws.send(JSON.stringify({ type: "text", text }));
    ws.send(JSON.stringify({ type: "end_of_stream" }));
  });
  ws.on("message", (raw: RawData) => {
    let msg: { type?: string; audio?: string; sample_rate?: number; message?: string };
    try {
      msg = JSON.parse(raw.toString()) as typeof msg;
    } catch {
      return;
    }
    if (msg.type === "ready" && msg.sample_rate) rate = msg.sample_rate;
    else if (msg.type === "audio" && msg.audio) {
      if (!first) first = Date.now();
      bytes += msg.audio.length;
      send(s, { type: "audio", id, seq: seq++, rate, pcm: msg.audio });
    } else if (msg.type === "end_of_stream") {
      ws.close();
    } else if (msg.type === "error") {
      reason = msg.message || "gradium error";
      ws.close();
    }
  });
  ws.on("unexpected-response", (_req, res) => {
    reason = `http ${res.statusCode}`;
    ws.terminate();
  });
  ws.on("close", () => done(seq > 0 ? "completed" : "failed"));
  ws.on("error", (e: Error) => {
    reason = reason || e.message;
  });
}

function stopSpeech(s: Session): void {
  const ws = s.tts;
  s.tts = null;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    try {
      ws.terminate();
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Gradium streaming speech-to-text: words appear while the kid talks.
// ---------------------------------------------------------------------------

function startListening(s: Session, language: string): void {
  stopListening(s, false);
  if (!config.GRADIUM_API_KEY) {
    send(s, { type: "heard", final: true, text: "", failed: true });
    return;
  }
  s.asrText = [];
  s.asrQueue = [];
  s.asrEnd = false;
  s.asrStarted = Date.now();
  s.asrLang = language;
  const ws = new WebSocket(gradiumWsUrl("asr"), { headers: { "x-api-key": config.GRADIUM_API_KEY } });
  s.asr = ws;
  ws.on("open", () => {
    ws.send(JSON.stringify({ type: "setup", model_name: "default", input_format: "pcm", json_config: { language: language || "en" } }));
    // Audio that arrived while connecting
    for (const a of s.asrQueue) ws.send(JSON.stringify({ type: "audio", audio: a }));
    s.asrQueue = [];
    if (s.asrEnd) {
      ws.send(JSON.stringify({ type: "end_of_stream" }));
      setTimeout(() => ws.readyState !== WebSocket.CLOSED && ws.terminate(), 4000);
    }
  });
  ws.on("message", (raw: RawData) => {
    let msg: { type?: string; text?: string };
    try {
      msg = JSON.parse(raw.toString()) as typeof msg;
    } catch {
      return;
    }
    if (msg.type === "text" && msg.text) {
      s.asrText.push(msg.text);
      send(s, { type: "heard", final: false, text: s.asrText.join(" ").replace(/\s+/g, " ").trim() });
    } else if (msg.type === "end_of_stream" || msg.type === "error") {
      ws.close();
    }
  });
  ws.on("close", () => {
    if (s.asr === ws) s.asr = null;
    const text = s.asrText.join(" ").replace(/\s+/g, " ").trim();
    send(s, { type: "heard", final: true, text });
    recordPipelineEvent({
      sessionId: s.id,
      turnId: s.turn || "listen",
      stage: "asr-stream",
      provider: "gradium",
      model: "gradium-asr-ws",
      language: s.asrLang,
      latencyMs: Date.now() - s.asrStarted,
      payloadBytes: text.length,
      status: text ? "completed" : "skipped",
    });
  });
  ws.on("error", () => {
    /* close handler reports */
  });
}

function stopListening(s: Session, graceful: boolean): void {
  const ws = s.asr;
  if (!ws) return;
  if (graceful && ws.readyState === WebSocket.CONNECTING) {
    s.asrEnd = true; // sent right after the connection opens
    return;
  }
  if (graceful && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "end_of_stream" }));
    // Gradium closes the socket after the last words; force it after 4 s.
    setTimeout(() => ws.readyState !== WebSocket.CLOSED && ws.terminate(), 4000);
  } else {
    s.asr = null;
    try {
      ws.terminate();
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Explore turn orchestration
// ---------------------------------------------------------------------------

interface Understanding {
  subject: string;
  kidTitle: string;
  emoji: string;
  espressoPrompt: string;
  intro: string;
  searchQuery: string;
  isChildDrawing?: boolean;
}
interface Drawing {
  svg: string;
  photoBase64?: string;
  labels: string[];
}

async function explain(app: FastifyInstance, s: Session, turnId: string, subject: string, part: string, depth: string, language: string) {
  const key = `${language}|${depth}|${subject}|${part}`;
  const hit = s.explained.get(key);
  if (hit) return hit;
  const pending = s.pendingExplain.get(key);
  if (pending) return pending;
  const p = call(app, s, turnId, "explain", { subject, part, depth, language }).then((r) => {
    s.explained.set(key, r);
    s.pendingExplain.delete(key);
    return r;
  });
  p.catch(() => s.pendingExplain.delete(key));
  s.pendingExplain.set(key, p);
  return p;
}

async function runExplore(app: FastifyInstance, s: Session, m: Extract<ClientMsg, { type: "explore" }>): Promise<void> {
  const { turnId, language } = m;
  s.turn = turnId;
  const live = () => s.turn === turnId;
  const step = (stage: string, state: string, ms?: number) => live() && send(s, { type: "step", turnId, stage, state, ms });
  const words = (m.text ?? "").trim();

  step("listen", words ? "done" : "skip");
  step("think", "run");

  // Quick facts start at once when there are words (parallel with understanding).
  if (words) {
    call<{ facts: unknown[] }>(app, s, turnId, "facts", { subject: words, language, fast: true })
      .then((r) => live() && send(s, { type: "facts", turnId, kind: "quick", facts: r.facts }))
      .catch(() => undefined);
  }

  let u: Understanding;
  const t0 = Date.now();
  try {
    u = await call<Understanding>(app, s, turnId, "understand", {
      imageBase64: m.imageBase64,
      mimeType: m.imageBase64 ? "image/jpeg" : undefined,
      text: words || undefined,
      language,
    });
  } catch (err) {
    step("think", "fail");
    if (live()) send(s, { type: "error", turnId, stage: "understand", message: String(err) });
    return;
  }
  if (!live()) return;
  step("think", "done", Date.now() - t0);
  send(s, { type: "understood", turnId, data: u });
  step("draw", "run");
  step("facts", "run");

  if (!words) {
    call<{ facts: unknown[] }>(app, s, turnId, "facts", { subject: u.subject, language, fast: true })
      .then((r) => live() && send(s, { type: "facts", turnId, kind: "quick", facts: r.facts }))
      .catch(() => undefined);
  }
  call<{ facts: unknown[] }>(app, s, turnId, "facts", { subject: u.subject, query: u.searchQuery, language })
    .then((r) => {
      if (!live()) return;
      send(s, { type: "facts", turnId, kind: "web", facts: r.facts });
      step("facts", "done");
    })
    .catch(() => step("facts", "fail"));

  const t1 = Date.now();
  let d: Drawing;
  try {
    d = await call<Drawing>(app, s, turnId, "draw", {
      prompt: u.espressoPrompt,
      language,
      photo: true,
      imageBase64: m.imageBase64 && !u.isChildDrawing ? m.imageBase64 : undefined,
    });
  } catch (err) {
    step("draw", "fail");
    if (live()) send(s, { type: "error", turnId, stage: "draw", message: String(err) });
    return;
  }
  if (!live()) return;
  step("draw", "done", Date.now() - t1);
  send(s, { type: "drawing", turnId, data: d });

  // --- Everything below runs in the background while the kid looks at the picture.
  const labels = d.labels;
  if (labels.length >= 2) {
    call<{ questions: unknown[] }>(app, s, turnId, "quiz", { subject: u.subject, labels, language })
      .then((r) => live() && send(s, { type: "quiz", turnId, clues: r.questions }))
      .catch(() => undefined);
  }
  // Explanations for the first parts, so the first taps answer instantly.
  for (const part of labels.slice(0, 5)) {
    explain(app, s, turnId, u.subject, part, "basic", language)
      .then((data) => live() && send(s, { type: "explained", turnId, part, depth: "basic", data }))
      .catch(() => undefined);
  }
  // Mini-game blueprint (the 5 games from the stage).
  const tb = Date.now();
  generateStageBlueprint({ svg: d.svg, photoBase64: d.photoBase64, mode: "xray", subject: u.subject, language })
    .then((r) => {
      recordPipelineEvent({
        sessionId: s.id,
        turnId,
        stage: "games",
        provider: "gemini",
        model: r.model,
        language,
        latencyMs: Date.now() - tb,
        status: "completed",
      });
      if (live()) send(s, { type: "games", turnId, blueprint: r.blueprint, source: r.source, model: r.model });
    })
    .catch(() => undefined);
  // Two F13 "picture round" drawings, one after the other.
  void (async () => {
    for (const part of [...labels].sort(() => Math.random() - 0.5).slice(0, 2)) {
      if (!live()) return;
      try {
        const pic = await call<{ svg: string }>(app, s, turnId, "part-picture", { subject: u.subject, part });
        if (live()) send(s, { type: "picture", turnId, part, svg: pic.svg });
      } catch {
        /* optional */
      }
    }
  })();
}

// ---------------------------------------------------------------------------
// Route + telemetry hook
// ---------------------------------------------------------------------------

const PROVIDER: Record<string, string> = {
  transcribe: "gradium",
  tts: "gradium",
  "voice-clone": "gradium",
  draw: "espresso",
  "part-picture": "espresso",
  facts: "tavily",
};

export function registerLiveWs(app: FastifyInstance): void {
  // Every /api/kid/* call (HTTP or in-process from the socket) is one dashboard event.
  app.addHook("onResponse", async (req, reply) => {
    const url = req.url.split("?")[0] ?? "";
    if (!url.startsWith("/api/kid/") || req.method !== "POST") return;
    const route = url.slice("/api/kid/".length);
    const body = (req.body ?? {}) as { language?: string };
    recordPipelineEvent({
      sessionId: String(req.headers["x-session-id"] ?? "http"),
      turnId: String(req.headers["x-turn-id"] ?? req.id),
      stage: route,
      provider: PROVIDER[route] ?? "gemini",
      model: PROVIDER[route] === "espresso" ? "espresso" : PROVIDER[route] === "gradium" ? "gradium" : route === "facts" ? "tavily+gemini" : "gemini",
      mode: "kid",
      language: typeof body.language === "string" ? body.language : "en",
      latencyMs: reply.elapsedTime,
      status: reply.statusCode < 400 ? "completed" : "failed",
      errorCode: reply.statusCode < 400 ? undefined : String(reply.statusCode),
    });
  });

  app.get("/ws/kid", { websocket: true }, (socket) => {
    const s: Session = {
      id: randomUUID(),
      socket: socket as unknown as WebSocket,
      turn: "",
      explained: new Map(),
      pendingExplain: new Map(),
      tts: null,
      ttsId: "",
      asr: null,
      asrText: [],
      asrStarted: 0,
      asrLang: "en",
      asrQueue: [],
      asrEnd: false,
    };
    send(s, { type: "ready", sessionId: s.id });

    socket.on("message", (raw: RawData) => {
      let parsed: ClientMsg;
      try {
        parsed = ClientMsg.parse(JSON.parse(raw.toString()));
      } catch {
        send(s, { type: "error", stage: "protocol", message: "Invalid message" });
        return;
      }
      switch (parsed.type) {
        case "hello":
          return;
        case "explore":
          void runExplore(app, s, parsed);
          return;
        case "explain": {
          const m = parsed;
          explain(app, s, m.turnId, m.subject, m.part, m.depth, m.language)
            .then((data) => send(s, { type: "explained", turnId: m.turnId, part: m.part, depth: m.depth, data }))
            .catch((err) => send(s, { type: "error", turnId: m.turnId, stage: "explain", part: m.part, message: String(err) }));
          return;
        }
        case "say":
          void streamSpeech(s, parsed.id, parsed.text, parsed.language, parsed.voiceId);
          return;
        case "say.stop":
          stopSpeech(s);
          return;
        case "listen.start":
          startListening(s, parsed.language);
          return;
        case "listen.chunk":
          if (s.asr?.readyState === WebSocket.OPEN) s.asr.send(JSON.stringify({ type: "audio", audio: parsed.audio }));
          else if (s.asr?.readyState === WebSocket.CONNECTING) s.asrQueue.push(parsed.audio);
          return;
        case "listen.end":
          stopListening(s, true);
          return;
        case "cancel":
          s.turn = "";
          stopSpeech(s);
          return;
      }
    });
    socket.on("close", () => {
      s.turn = "";
      stopSpeech(s);
      stopListening(s, false);
    });
  });
}
