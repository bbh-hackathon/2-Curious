/**
 * Kid Explorer REST API (v2 flow).
 *
 * Flow: image (+ optional voice note / text)
 *   -> Gradium ASR (voice note -> text, Gemini fallback)
 *   -> Gemini Vision "understand + enrich" (clean F13 prompt + kid intro)
 *   -> in parallel: F13 Espresso labelled SVG (+ aligned photo) and Tavily fun facts
 *   -> kid taps a part -> Gemini explanation (+ "explore more") -> Gradium TTS
 *   -> quiz: Gemini clue questions + F13 single-part "picture round"
 *
 * Every step has a fallback so the demo never dead-ends.
 */
import { GoogleGenAI } from "@google/genai";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { generateEspressoIllustration } from "./clients/espresso.js";
import { inspectSvgReadOnly } from "./svg-inspector.js";
import { config, getModelForStage } from "./config.js";
import { registerLiveWs } from "./live-ws.js";

// ---------------------------------------------------------------------------
// Gemini helpers (with model fallback chain)
// ---------------------------------------------------------------------------

function gemini(): GoogleGenAI {
  if (!config.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not set in .env");
  }
  return new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
}

function modelChain(stage: "vision" | "planner" | "followup"): string[] {
  const primary = getModelForStage(stage);
  return [...new Set(["gemini-3.8-flash", primary, "gemini-2.5-flash"])];
}

type GeminiPart =
  | string
  | { inlineData: { mimeType: string; data: string } };

async function geminiJson<T>(opts: {
  stage: "vision" | "planner" | "followup";
  contents: GeminiPart[];
  schema: Record<string, unknown>;
  zod: z.ZodType<T>;
  temperature?: number;
}): Promise<T> {
  const ai = gemini();
  let lastErr: unknown;
  const errors: string[] = [];
  for (const model of modelChain(opts.stage)) {
    try {
      const thinking =
        /2\.5|3\./.test(model) && !/pro/.test(model)
          ? { thinkingConfig: { thinkingBudget: 0 } }
          : {};
      const res = await ai.models.generateContent({
        model,
        contents: opts.contents,
        config: {
          responseMimeType: "application/json",
          responseJsonSchema: opts.schema,
          temperature: opts.temperature ?? 0.5,
          ...thinking,
        },
      });
      const text = res.text?.trim();
      if (!text) throw new Error("empty Gemini response");
      return opts.zod.parse(JSON.parse(text));
    } catch (err) {
      lastErr = err;
      errors.push(`${model}: ${err instanceof Error ? err.message.slice(0, 300) : String(err)}`);
    }
  }
  console.error("[gemini] all models failed:\n" + errors.join("\n"));
  throw new Error(errors.join(" | ") || (lastErr instanceof Error ? lastErr.message : "Gemini failed"));
}

async function geminiText(
  contents: GeminiPart[],
  stage: "vision" | "planner" | "followup" = "followup",
): Promise<string> {
  const ai = gemini();
  let lastErr: unknown;
  for (const model of modelChain(stage)) {
    try {
      const res = await ai.models.generateContent({
        model,
        contents,
        config: { temperature: 0.2 },
      });
      return res.text?.trim() ?? "";
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Gemini failed");
}

// ---------------------------------------------------------------------------
// Gradium (REST) helpers
// ---------------------------------------------------------------------------

export function gradiumHosts(): string[] {
  const region = config.GRADIUM_REGION ?? "eu";
  return [`https://${region}.api.gradium.ai/api`, "https://api.gradium.ai/api"];
}

const DEFAULT_VOICE = "Bla6SbVMczYnOhfK";

async function gradiumTranscribe(
  wav: Buffer,
  language: string,
): Promise<string> {
  if (!config.GRADIUM_API_KEY) throw new Error("GRADIUM_API_KEY not set");
  const jsonConfig = encodeURIComponent(
    JSON.stringify({ language: language || "en" }),
  );
  let lastErr: unknown;
  for (const host of gradiumHosts()) {
    for (const path of ["/post/speech/asr", "/speech/asr"]) {
      try {
        const res = await fetch(`${host}${path}?json_config=${jsonConfig}`, {
          method: "POST",
          headers: {
            "x-api-key": config.GRADIUM_API_KEY,
            "Content-Type": "audio/wav",
          },
          body: new Uint8Array(wav),
          signal: AbortSignal.timeout(30_000),
        });
        if (!res.ok) {
          lastErr = new Error(`Gradium ASR ${res.status}: ${await res.text()}`);
          continue;
        }
        const body = await res.text();
        const words: string[] = [];
        for (const line of body.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const msg = JSON.parse(trimmed) as { type?: string; text?: string };
            if (msg.type === "text" && msg.text) words.push(msg.text);
          } catch {
            /* ignore non-JSON line */
          }
        }
        return words.join(" ").replace(/\s+/g, " ").trim();
      } catch (err) {
        lastErr = err;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Gradium ASR failed");
}

interface GradiumVoice {
  uid: string;
  name: string;
  language?: string | null;
  rank?: number | null;
  is_catalog?: boolean;
  tags?: unknown;
}
let voiceCatalog: GradiumVoice[] | null = null;

async function loadVoices(): Promise<GradiumVoice[]> {
  if (voiceCatalog) return voiceCatalog;
  if (!config.GRADIUM_API_KEY) return [];
  for (const host of gradiumHosts()) {
    try {
      const res = await fetch(`${host}/voices/?include_catalog=true&limit=500`, {
        headers: { "x-api-key": config.GRADIUM_API_KEY },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const list = (await res.json()) as GradiumVoice[];
      if (Array.isArray(list) && list.length) {
        voiceCatalog = list;
        return list;
      }
    } catch {
      /* try next host */
    }
  }
  return [];
}

/** Pick a Gradium voice that speaks this language (best rank first). */
export async function voiceFor(language: string): Promise<string> {
  const lang = (language || "en").toLowerCase().split("-")[0] ?? "en";
  if (lang === "en") return config.GRADIUM_VOICE_ID ?? DEFAULT_VOICE;
  const voices = await loadVoices();
  const match = voices
    .filter((v) => (v.language ?? "").toLowerCase().split(/[-_]/)[0] === lang)
    .sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
  return match[0]?.uid ?? config.GRADIUM_VOICE_ID ?? DEFAULT_VOICE;
}

/** A Gradium voice id (catalog voice or a parent's cloned voice). */
export const VoiceId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{4,64}$/)
  .optional();

async function gradiumTts(text: string, language = "en", voiceId?: string): Promise<Buffer> {
  if (!config.GRADIUM_API_KEY) throw new Error("GRADIUM_API_KEY not set");
  const body = JSON.stringify({
    text: text.slice(0, 1200),
    voice_id: voiceId || (await voiceFor(language)),
    output_format: "wav",
    only_audio: true,
  });
  let lastErr: unknown;
  for (const host of gradiumHosts()) {
    for (const path of ["/post/speech/tts", "/speech/tts"]) {
      try {
        const res = await fetch(`${host}${path}`, {
          method: "POST",
          headers: {
            "x-api-key": config.GRADIUM_API_KEY,
            "Content-Type": "application/json",
          },
          body,
          signal: AbortSignal.timeout(30_000),
        });
        if (!res.ok) {
          lastErr = new Error(`Gradium TTS ${res.status}: ${await res.text()}`);
          continue;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 100) {
          lastErr = new Error("Gradium TTS returned empty audio");
          continue;
        }
        return buf;
      } catch (err) {
        lastErr = err;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Gradium TTS failed");
}

// ---------------------------------------------------------------------------
// Tavily
// ---------------------------------------------------------------------------

interface TavilyResult {
  title: string;
  url: string;
  content: string;
}

async function tavilySearch(
  query: string,
): Promise<{ answer?: string; results: TavilyResult[] }> {
  if (!config.TAVILY_API_KEY) throw new Error("TAVILY_API_KEY not set");
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.TAVILY_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query,
      search_depth: "basic",
      max_results: 6,
      include_answer: true,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}`);
  const data = (await res.json()) as {
    answer?: string;
    results?: TavilyResult[];
  };
  return { answer: data.answer, results: data.results ?? [] };
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const Lang = z.string().trim().min(2).max(10).default("en");

const UnderstandBody = z.object({
  imageBase64: z.string().max(9_000_000).optional(),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]).optional(),
  text: z.string().max(1000).optional(),
  language: Lang,
});

const UnderstandOut = z.object({
  subject: z.string(),
  kidTitle: z.string(),
  emoji: z.string(),
  espressoPrompt: z.string(),
  intro: z.string(),
  searchQuery: z.string(),
  category: z.string(),
  isChildDrawing: z.boolean().default(false),
});
type Understand = z.infer<typeof UnderstandOut>;

const UNDERSTAND_SCHEMA = {
  type: "object",
  required: [
    "subject",
    "kidTitle",
    "emoji",
    "espressoPrompt",
    "intro",
    "searchQuery",
    "category",
    "isChildDrawing",
  ],
  properties: {
    isChildDrawing: { type: "boolean" },
    subject: { type: "string" },
    kidTitle: { type: "string" },
    emoji: { type: "string" },
    espressoPrompt: { type: "string" },
    intro: { type: "string" },
    searchQuery: { type: "string" },
    category: {
      type: "string",
      enum: ["machine", "vehicle", "animal", "plant", "body", "space", "food", "building", "nature", "toy", "other"],
    },
  },
} as const;

const FactsOut = z.object({
  facts: z
    .array(
      z.object({
        emoji: z.string(),
        fact: z.string(),
        sourceIndex: z.number().int().optional(),
      }),
    )
    .min(1),
});

const ExplainOut = z.object({
  title: z.string(),
  emoji: z.string(),
  explanation: z.string(),
  analogy: z.string(),
  wow: z.string(),
});

const QuizOut = z.object({
  questions: z.array(
    z.object({
      part: z.string(),
      clue: z.string(),
      afterFact: z.string(),
    }),
  ),
});

// ---------------------------------------------------------------------------
// Pipeline pieces
// ---------------------------------------------------------------------------

async function understand(
  input: z.infer<typeof UnderstandBody>,
): Promise<Understand> {
  const parts: GeminiPart[] = [];
  if (input.imageBase64 && input.mimeType) {
    parts.push({
      inlineData: { mimeType: input.mimeType, data: input.imageBase64 },
    });
  }
  parts.push(
    [
      "You are the brain of a kids learning app (ages 5-12). A kid shared a photo and/or a question.",
      input.text ? `The kid said: "${input.text}"` : "The kid gave no words, only a photo.",
      "",
      "Find the ONE main thing to explore (the thing in the photo, or what the question asks about).",
      "If the photo is a child's drawing or painting, find the real thing the child drew (e.g. a house, a cat, a rocket) and explore that real thing. Praise the drawing in the intro.",
      "Return:",
      "- subject: short English noun phrase of the thing, e.g. 'a laptop', 'a passenger aeroplane', 'a steam train'.",
      "- kidTitle: fun 2-4 word title in the kid's language, e.g. 'The Mighty Laptop'.",
      "- emoji: one emoji for it.",
      "- espressoPrompt: an ENGLISH request for a drawing API that draws ONE picture with its parts named.",
      "  Rules: only visual noun phrases, no sentences, no questions. Name the thing with colour/view so the parts are visible.",
      "  View rules: gadgets, machines, furniture and buildings -> 'three-quarter view'. Vehicles, animals and dinosaurs -> 'side view'. Plants -> no view.",
      "  Good: 'a laptop computer, open, three-quarter view', 'a passenger aeroplane, side view', 'a red steam locomotive, side view', 'an espresso machine, three-quarter view', 'a sunflower', 'the human heart, labelled', 'cross-section of a volcano'.",
      "  If the kid asks about the inside of something, use a textbook diagram phrase like 'cross-section of ...'.",
      `- intro: 1-2 excited sentences in language '${input.language}' for the kid while the picture is drawn.`,
      "- searchQuery: an English web search query for surprising kid-friendly fun facts about the subject.",
      "- category: one of the enum values.",
      "- isChildDrawing: true if the photo is a hand-made drawing, doodle or painting; false for a real photo or no photo.",
    ].join("\n"),
  );

  return geminiJson({
    stage: "vision",
    contents: parts,
    schema: UNDERSTAND_SCHEMA,
    zod: UnderstandOut,
    temperature: 0.4,
  });
}

/** F13 said "can't draw this": ask Gemini (with model fallback) for simpler words. */
async function simplifyForF13(failed: string, kind = "drawing"): Promise<string> {
  try {
    const t = await geminiText(
      [
        `The drawing API F13 Espresso rejected this request: "${failed}". Rewrite it as a shorter ${kind} request it surely can draw, keeping the same topic and the same kind of picture (${kind}). Drawing: one concrete thing with view. Diagram: textbook name. Chart: chart type plus its data. Map: 'world map with ... marked' or 'map of <country> with <cities> marked' using only real countries, cities or rivers. Reply with only the new request, no quotes.`,
      ],
      "planner",
    );
    return t.replace(/^["']|["']$/g, "").trim() || failed.split(",")[0] || failed;
  } catch {
    return failed.split(",")[0] || failed;
  }
}

function svgLabels(svg: string): string[] {
  const inspection = inspectSvgReadOnly(svg, {});
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of inspection.labels) {
    const key = l.text.toLowerCase().trim();
    if (!key || seen.has(key) || key.length > 40 || key.length < 2) continue;
    if (/^[\d\s.,%°′″+\-–:/()]+$/.test(key)) continue; // numbers, axis ticks
    seen.add(key);
    out.push(l.text.trim());
  }
  return out;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

function fail(reply: FastifyReply, err: unknown, code = 502) {
  const message = err instanceof Error ? err.message : String(err);
  return reply.code(code).send({ error: message });
}

export async function registerKidApi(app: FastifyInstance): Promise<void> {
  app.get("/api/kid/voices", async () => {
    const v = await loadVoices();
    const langs: Record<string, number> = {};
    for (const x of v) langs[x.language ?? "?"] = (langs[x.language ?? "?"] ?? 0) + 1;
    return {
      count: v.length,
      langs,
      picked: { de: await voiceFor("de"), es: await voiceFor("es"), fr: await voiceFor("fr") },
      sample: v.slice(0, 5).map((x) => ({ uid: x.uid, name: x.name, language: x.language, rank: x.rank })),
    };
  });

  app.get("/api/kid/health", async () => ({
    gemini: Boolean(config.GEMINI_API_KEY),
    espresso: Boolean(config.ESPRESSO_API_KEY),
    gradium: Boolean(config.GRADIUM_API_KEY),
    tavily: Boolean(config.TAVILY_API_KEY),
  }));

  // 1) Voice note -> text (Gradium, then Gemini as fallback)
  app.post("/api/kid/transcribe", async (req, reply) => {
    const body = z
      .object({ audioBase64: z.string().min(10).max(9_000_000), language: Lang })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad audio" });
    const wav = Buffer.from(body.data.audioBase64, "base64");
    try {
      const text = await gradiumTranscribe(wav, body.data.language);
      if (text) return { text, provider: "gradium" };
      throw new Error("Gradium returned no words");
    } catch (gradErr) {
      req.log.warn({ err: gradErr }, "Gradium ASR failed, trying Gemini");
      try {
        const text = await geminiText([
          { inlineData: { mimeType: "audio/wav", data: body.data.audioBase64 } },
          "Transcribe this short voice note from a child. Reply with only the words, nothing else.",
        ]);
        return { text, provider: "gemini" };
      } catch (err) {
        return fail(reply, err);
      }
    }
  });

  // 2) Understand + enrich
  app.post("/api/kid/understand", async (req, reply) => {
    const body = UnderstandBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad input" });
    if (!body.data.imageBase64 && !body.data.text) {
      return reply.code(400).send({ error: "Send a photo or some words" });
    }
    try {
      return await understand(body.data);
    } catch (err) {
      req.log.error({ err }, "understand failed");
      if (body.data.text) {
        const t = body.data.text.slice(0, 60);
        const fallback: Understand = {
          subject: t,
          kidTitle: t,
          emoji: "✨",
          espressoPrompt: t,
          intro: "Let's discover this together!",
          searchQuery: `fun facts for kids about ${t}`,
          category: "other",
          isChildDrawing: false,
        };
        return fallback;
      }
      return fail(reply, err);
    }
  });

  // 3) F13 Espresso picture. Drawings get labels + an aligned photo.
  //    drafts=2 asks for two wordings at once and keeps the richer one.
  app.post("/api/kid/draw", async (req, reply) => {
    const body = z
      .object({
        prompt: z.string().min(2).max(600),
        language: Lang,
        photo: z.boolean().default(true),
        imageBase64: z.string().max(9_000_000).optional(),
        kind: z.enum(["drawing", "diagram", "chart", "map"]).default("drawing"),
        drafts: z.number().int().min(1).max(2).default(1),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad prompt" });
    const { prompt, language, imageBase64, kind, drafts } = body.data;
    const photo = body.data.photo && (kind === "drawing" || kind === "diagram");
    const simplify = (failed: string) => simplifyForF13(failed, kind);
    const run = (p: string) =>
      generateEspressoIllustration({ prompt: p, labels: true, language, photo, imageBase64, simplifyPrompt: simplify });
    try {
      const wordings = drafts === 2 && kind === "drawing" ? [prompt, `${prompt}, with all its main parts`] : [prompt];
      // Start every wording; finish as soon as one comes back with enough labels.
      type Got = { result: Awaited<ReturnType<typeof run>>; labels: string[] };
      const ok: Got[] = [];
      let lastErr: unknown;
      await new Promise<void>((resolve) => {
        let pending = wordings.length;
        wordings.forEach((w, i) => {
          new Promise((r) => setTimeout(r, i * 600))
            .then(() => run(w))
            .then((result) => {
              const got = { result, labels: svgLabels(result.svg) };
              ok.push(got);
              if (got.labels.length >= 5 || kind !== "drawing") resolve();
            })
            .catch((err) => {
              lastErr = err;
            })
            .finally(() => {
              pending -= 1;
              if (pending === 0) resolve();
            });
        });
      });
      if (!ok.length) throw lastErr instanceof Error ? lastErr : new Error("F13 could not draw this");
      let best = ok.reduce((a2, b2) => (b2.labels.length > a2.labels.length ? b2 : a2));
      if (kind === "drawing" && best.labels.length < 2 && wordings.length === 1) {
        // Labels are best effort: ask once more, more explicitly.
        try {
          const retry = await run(`${prompt}, with its main parts`);
          const retryLabels = svgLabels(retry.svg);
          if (retryLabels.length > best.labels.length) best = { result: retry, labels: retryLabels };
        } catch {
          /* keep first result */
        }
      }
      return {
        svg: best.result.svg,
        photoBase64: best.result.photoBase64,
        labels: best.labels,
        fromImage: Boolean(best.result.usedImage),
        promptUsed: best.result.promptUsed,
        latencyMs: best.result.latencyMs,
        drafts: ok.length,
      };
    } catch (err) {
      req.log.error({ err }, "F13 draw failed");
      return fail(reply, err);
    }
  });

  // 4) Tavily fun facts, made kid-friendly by Gemini
  app.post("/api/kid/facts", async (req, reply) => {
    const body = z
      .object({ subject: z.string().min(1).max(200), query: z.string().max(300).optional(), language: Lang, fast: z.boolean().default(false) })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad input" });
    const { subject, language } = body.data;
    const query = body.data.query || `amazing fun facts for kids about ${subject}`;
    let results: TavilyResult[] = [];
    let answer: string | undefined;
    try {
      if (body.data.fast) throw new Error("fast mode: skip web search");
      const r = await tavilySearch(query);
      results = r.results;
      answer = r.answer;
    } catch (err) {
      if (!body.data.fast) req.log.warn({ err }, "Tavily failed; Gemini-only facts");
    }
    const sourceText = results
      .slice(0, 6)
      .map((r, i) => `[${i}] ${r.title}: ${r.content.slice(0, 500)}`)
      .join("\n");
    try {
      const out = await geminiJson({
        stage: "followup",
        contents: [
          [
            `Write ${body.data.fast ? 3 : 5} short, surprising, TRUE fun facts about ${subject} for a 7-year-old, in language '${language}'.`,
            "Each fact max 25 words, start with a hook like 'Did you know' or 'Whoa'.",
            results.length
              ? `Use these web results (set sourceIndex to the result you used):\n${answer ? `Summary: ${answer}\n` : ""}${sourceText}`
              : "No web results; use well-known facts and leave sourceIndex out.",
          ].join("\n"),
        ],
        schema: {
          type: "object",
          required: ["facts"],
          properties: {
            facts: {
              type: "array",
              items: {
                type: "object",
                required: ["emoji", "fact"],
                properties: {
                  emoji: { type: "string" },
                  fact: { type: "string" },
                  sourceIndex: { type: "integer" },
                },
              },
            },
          },
        },
        zod: FactsOut,
        temperature: 0.7,
      });
      return {
        facts: out.facts.slice(0, 6).map((f) => {
          const src =
            f.sourceIndex !== undefined ? results[f.sourceIndex] : undefined;
          return {
            emoji: f.emoji,
            fact: f.fact,
            source: src ? new URL(src.url).hostname.replace(/^www\./, "") : undefined,
            url: src?.url,
          };
        }),
        provider: results.length ? "tavily" : "gemini",
      };
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 5) Explain a part (basic or "explore more")
  app.post("/api/kid/explain", async (req, reply) => {
    const body = z
      .object({
        subject: z.string().min(1).max(200),
        part: z.string().min(1).max(120),
        depth: z.enum(["basic", "deep"]).default("basic"),
        language: Lang,
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad input" });
    const { subject, part, depth, language } = body.data;
    try {
      return await geminiJson({
        stage: "followup",
        contents: [
          [
            `A curious kid (age 5-12) tapped the part "${part}" on ${subject}.`,
            `Answer in language '${language}'. Be accurate, warm, and exciting.`,
            depth === "basic"
              ? "explanation: 2 short sentences: what this part is and what it does (max 40 words)."
              : "explanation: go deeper: how it works inside, what it is made of, and one surprising detail (max 80 words, simple words).",
            "analogy: one sentence comparing it to something from a kid's life ('It is like...').",
            "wow: one short surprising fact about this part.",
            "title: the part name, nicely written. emoji: one fitting emoji.",
          ].join("\n"),
        ],
        schema: {
          type: "object",
          required: ["title", "emoji", "explanation", "analogy", "wow"],
          properties: {
            title: { type: "string" },
            emoji: { type: "string" },
            explanation: { type: "string" },
            analogy: { type: "string" },
            wow: { type: "string" },
          },
        },
        zod: ExplainOut,
        temperature: 0.6,
      });
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 6) Gradium TTS -> wav (base64 JSON so the client can cache it)
  app.post("/api/kid/tts", async (req, reply) => {
    const body = z.object({ text: z.string().min(1).max(1500), language: Lang, voiceId: VoiceId }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad text" });
    try {
      const wav = await gradiumTts(body.data.text, body.data.language, body.data.voiceId);
      return { audioBase64: wav.toString("base64"), mimeType: "audio/wav" };
    } catch (err) {
      req.log.warn({ err }, "Gradium TTS failed");
      return fail(reply, err);
    }
  });

  // 6b) Parent voice: Gradium Instant Voice Clone from ~10-30 s of speech.
  //     The grown-up must confirm it is their own voice (consent: true).
  app.post("/api/kid/voice-clone", async (req, reply) => {
    const body = z
      .object({
        audioBase64: z.string().min(1000).max(9_000_000),
        language: z.enum(["en", "fr", "de", "es", "pt"]).default("en"),
        name: z.string().trim().min(1).max(40).default("Parent voice"),
        consent: z.literal(true),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Record at least 10 seconds and confirm it is your own voice." });
    if (!config.GRADIUM_API_KEY) return reply.code(503).send({ error: "Voice service is not set up." });
    const wav = Buffer.from(body.data.audioBase64, "base64");
    let lastErr = "";
    for (const host of gradiumHosts()) {
      try {
        const form = new FormData();
        form.append("audio_file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "parent-voice.wav");
        form.append("name", `Curious Minds · ${body.data.name}`);
        form.append("description", "Parent voice for Curious Minds explanations");
        form.append("language", body.data.language);
        const res = await fetch(`${host}/voices/`, {
          method: "POST",
          headers: { "x-api-key": config.GRADIUM_API_KEY },
          body: form,
          signal: AbortSignal.timeout(30_000),
        });
        const text = await res.text();
        if (!res.ok) {
          lastErr = `${res.status} ${text.slice(0, 200)}`;
          continue;
        }
        const j = JSON.parse(text) as { uid?: string; voice_uid?: string; id?: string; name?: string };
        const voiceId = j.uid ?? j.voice_uid ?? j.id;
        if (!voiceId) {
          lastErr = "no voice id in response";
          continue;
        }
        return { voiceId, name: body.data.name, language: body.data.language };
      } catch (err) {
        lastErr = String(err);
      }
    }
    req.log.warn({ lastErr }, "Gradium voice clone failed");
    return reply.code(502).send({ error: "Could not create the voice. Try a clearer, longer recording.", detail: lastErr });
  });

  app.delete("/api/kid/voice-clone/:id", async (req, reply) => {
    const id = VoiceId.safeParse((req.params as { id?: string }).id);
    if (!id.success || !id.data) return reply.code(400).send({ error: "bad voice id" });
    for (const host of gradiumHosts()) {
      try {
        const res = await fetch(`${host}/voices/${id.data}`, {
          method: "DELETE",
          headers: { "x-api-key": config.GRADIUM_API_KEY ?? "" },
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok || res.status === 404) return { deleted: true };
      } catch {
        /* try next host */
      }
    }
    return reply.code(502).send({ error: "Could not delete the voice" });
  });

  // 7) Quiz clues for parts
  app.post("/api/kid/quiz", async (req, reply) => {
    const body = z
      .object({
        subject: z.string().min(1).max(200),
        labels: z.array(z.string().max(60)).min(1).max(40),
        language: Lang,
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad input" });
    const { subject, labels, language } = body.data;
    try {
      const out = await geminiJson({
        stage: "followup",
        contents: [
          [
            `Make a kids quiz about the parts of ${subject}. Language '${language}'.`,
            `Parts (use these exact strings for "part"): ${JSON.stringify(labels)}`,
            "For up to 6 parts: clue = a riddle-like question that describes what the part DOES without saying its name (max 20 words).",
            "afterFact = one short fun fact shown after the answer.",
          ].join("\n"),
        ],
        schema: {
          type: "object",
          required: ["questions"],
          properties: {
            questions: {
              type: "array",
              items: {
                type: "object",
                required: ["part", "clue", "afterFact"],
                properties: {
                  part: { type: "string" },
                  clue: { type: "string" },
                  afterFact: { type: "string" },
                },
              },
            },
          },
        },
        zod: QuizOut,
        temperature: 0.7,
      });
      const valid = new Set(labels);
      return { questions: out.questions.filter((q) => valid.has(q.part)) };
    } catch (err) {
      return fail(reply, err);
    }
  });

  // 8) F13 single-part picture for the quiz "picture round"
  app.post("/api/kid/part-picture", async (req, reply) => {
    const body = z
      .object({ subject: z.string().min(1).max(200), part: z.string().min(1).max(120) })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad input" });
    try {
      const result = await generateEspressoIllustration({
        prompt: `the ${body.data.part} of ${body.data.subject}, on its own`,
        labels: false,
        photo: false,
        simplifyPrompt: async () => `a ${body.data.part}`,
      });
      return { svg: result.svg };
    } catch (err) {
      return fail(reply, err);
    }
  });
  registerImagineRoutes(app);
  registerLiveWs(app);
}

// ===========================================================================
// Imagine studio: vague wish -> Gemini "director" -> several F13 pictures
// ===========================================================================

const F13_PATTERNS = [
  "Drawings of real things: 'a red bicycle', 'the Brandenburg Gate', 'a golden retriever puppy, sitting', 'an espresso machine', 'a running shoe', 'a quadcopter drone', 'a hot air balloon', 'a friendly toy robot', 'a brown bear standing on its hind legs'.",
  "Textbook diagrams: 'Bohr model of sodium', 'a labelled plant cell', 'the human heart, labelled', 'the DNA double helix, labelled', 'parts of a flower', 'the water cycle', 'cross-section of a volcano', 'the layers of the Earth', 'the solar system', 'the phases of the Moon', 'series circuit with two bulbs and a switch'.",
  "Charts (put the data in the request): 'bar chart of votes: Yes 412, No 288, Abstain 37', 'pie chart of ...', 'line chart of ...: Jan 1200, Feb 1350', 'timeline of the Berlin Wall: built 1961, fell 1989', 'flowchart of how ...', 'cycle diagram: build, measure, learn', 'Venn diagram of ...', 'mind map of ...', 'bar chart of the GDP of the G7 countries' (real figures you leave out are looked up).",
  "Maps (name the place, then what to mark): 'map of Germany with Berlin, Hamburg and Munich marked', 'world map with Brazil, India and Japan', 'map of Japan with its four main islands labelled', 'the Rhine with Basel, Cologne and Rotterdam'.",
].join("\n");

const KIND = z.enum(["drawing", "diagram", "chart", "map"]);

const DirectOut = z.object({
  understood: z.string(),
  title: z.string(),
  emoji: z.string(),
  subject: z.string(),
  question: z.object({
    needed: z.boolean(),
    text: z.string(),
    options: z.array(z.object({ label: z.string(), emoji: z.string(), meaning: z.string() })).max(4),
  }),
  pictures: z
    .array(z.object({ kind: KIND, title: z.string(), request: z.string(), why: z.string() }))
    .min(1)
    .max(3),
  added: z.array(z.string()).max(8),
});

const DIRECT_SCHEMA = {
  type: "object",
  required: ["understood", "title", "emoji", "subject", "question", "pictures", "added"],
  properties: {
    understood: { type: "string" },
    title: { type: "string" },
    emoji: { type: "string" },
    subject: { type: "string" },
    question: {
      type: "object",
      required: ["needed", "text", "options"],
      properties: {
        needed: { type: "boolean" },
        text: { type: "string" },
        options: {
          type: "array",
          items: {
            type: "object",
            required: ["label", "emoji", "meaning"],
            properties: { label: { type: "string" }, emoji: { type: "string" }, meaning: { type: "string" } },
          },
        },
      },
    },
    pictures: {
      type: "array",
      items: {
        type: "object",
        required: ["kind", "title", "request", "why"],
        properties: {
          kind: { type: "string", enum: ["drawing", "diagram", "chart", "map"] },
          title: { type: "string" },
          request: { type: "string" },
          why: { type: "string" },
        },
      },
    },
    added: { type: "array", items: { type: "string" } },
  },
} as const;

const RemixOut = z.object({ request: z.string(), summary: z.string(), emoji: z.string() });
const InventOut = z.object({
  name: z.string(),
  emoji: z.string(),
  tagline: z.string(),
  request: z.string(),
  story: z.string(),
  parts: z.array(z.object({ name: z.string(), job: z.string() })).min(2).max(6),
});

function registerImagineRoutes(app: FastifyInstance): void {
  // Vague wish -> clear plan of up to 3 F13 pictures of different kinds.
  app.post("/api/kid/direct", async (req, reply) => {
    const body = z
      .object({ wish: z.string().min(1).max(400), answer: z.string().max(200).optional(), language: Lang })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Tell me your idea in a few words." });
    const { wish, answer, language } = body.data;
    try {
      const out = await geminiJson({
        stage: "planner",
        contents: [
          [
            "You are the art director of a kids' learning app (ages 5-12). A kid made a wish in vague kid words.",
            "Your job: understand what they really want to see, then write precise requests for F13 Espresso, a drawing API that turns ONE request in words into ONE labelled SVG picture.",
            "",
            "F13 can draw four kinds of picture. These requests are known to work:",
            F13_PATTERNS,
            "",
            "F13 rules: one picture per request; only visual words (no questions, no sentences to a person, no 'please'); English; nothing is remembered between requests, so each request must be complete.",
            "Name drawings with colour and view (e.g. 'side view', 'three-quarter view'); invented things are fine if described as one concrete object (e.g. 'a red fire truck shaped like a dragon, with wings and a ladder, side view').",
            "Name diagrams the way a textbook does. For charts, write the data with real, correct numbers. For maps, use ONLY real countries, continents, cities or rivers (e.g. 'world map with Japan, Indonesia, Chile and Iceland marked'), never regions that are not on a normal map.",
            "",
            `The kid's wish: "${wish}"`,
            answer ? `The kid chose this when asked: "${answer}". Do NOT ask a question again (question.needed=false).` : "",
            "",
            "Return:",
            `- understood: one warm sentence in language '${language}' that starts like 'You want to see ...'.`,
            `- title: 2-4 word fun title in '${language}'. emoji: one emoji. subject: English noun phrase of the main thing.`,
            "- question: set needed=true ONLY if the wish could mean very different pictures (e.g. 'a cell' -> animal or plant cell?; 'how a car works' -> outside or engine inside?). Then a short fun question in the kid's language with 3 options (label in kid language, emoji, meaning in English). Otherwise needed=false, text='', options=[].",
            "- pictures: 1 to 3 requests, each a DIFFERENT kind, best first. The first one answers the wish directly (usually a labelled drawing or a textbook diagram). Add a map only if a place matters, a chart only if numbers or steps make it more interesting (e.g. sizes, speeds, a timeline, a cycle). title: 2-4 words in the kid's language. why: one short phrase in the kid's language (e.g. 'to see every part').",
            "- added: the 2-6 short English phrases you added to make the requests precise (e.g. 'side view', 'cross-section', 'labelled').",
          ]
            .filter(Boolean)
            .join("\n"),
        ],
        schema: DIRECT_SCHEMA,
        zod: DirectOut,
        temperature: 0.6,
      });
      if (answer) out.question = { needed: false, text: "", options: [] };
      return out;
    } catch (err) {
      req.log.error({ err }, "director failed");
      // Fallback: draw the wish as it is.
      return {
        understood: wish,
        title: wish.slice(0, 40),
        emoji: "✨",
        subject: wish,
        question: { needed: false, text: "", options: [] },
        pictures: [{ kind: "drawing", title: wish.slice(0, 40), request: wish, why: "" }],
        added: [],
      };
    }
  });

  // Change a picture: F13 has no memory, so rewrite the whole request.
  app.post("/api/kid/remix", async (req, reply) => {
    const body = z
      .object({ request: z.string().min(2).max(600), kind: KIND, change: z.string().min(1).max(200), language: Lang })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Tell me what to change." });
    const { request, kind, change, language } = body.data;
    try {
      return await geminiJson({
        stage: "planner",
        contents: [
          [
            `This F13 Espresso request (a ${kind}) made a picture: "${request}"`,
            `A kid wants this change: "${change}"`,
            "Write the COMPLETE new request in English (F13 remembers nothing), keeping everything that still fits and adding the change as concrete visual words. Stay a single picture of the same kind if possible. Only visual words, no sentences to a person.",
            F13_PATTERNS,
            `summary: one short happy sentence in language '${language}' saying what changed. emoji: one emoji.`,
          ].join("\n"),
        ],
        schema: {
          type: "object",
          required: ["request", "summary", "emoji"],
          properties: { request: { type: "string" }, summary: { type: "string" }, emoji: { type: "string" } },
        },
        zod: RemixOut,
        temperature: 0.6,
      });
    } catch (err) {
      return { request: `${request}, ${change}`, summary: change, emoji: "✨" };
    }
  });

  // Inventor mode, fast path: (1) a short drawing request in ~1-2 s so F13 can
  // start at once, (2) the card text is written while F13 draws.
  app.post("/api/kid/invent-plan", async (req, reply) => {
    const body = z.object({ a: z.string().min(1).max(80), b: z.string().min(1).max(80) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Pick two things to mix." });
    const { a, b } = body.data;
    try {
      const out = await geminiJson({
        stage: "planner",
        contents: [
          [
            `Invent ONE fun, physically sensible object that really combines "${a}" and "${b}".`,
            "request: an English drawing request for it, at most 18 words, one concrete object, main colour, 2-3 visible special parts, and 'side view'. Only visual words. Example: 'a red bicycle with small aeroplane wings and a front propeller, side view'.",
          ].join("\n"),
        ],
        schema: { type: "object", required: ["request"], properties: { request: { type: "string" } } },
        zod: z.object({ request: z.string().min(3) }),
        temperature: 0.9,
      });
      return out;
    } catch (err) {
      return { request: `a ${b.replace(/^(a|an) /i, "")} mixed with ${a}, side view` };
    }
  });

  app.post("/api/kid/invent-card", async (req, reply) => {
    const body = z
      .object({ a: z.string().min(1).max(80), b: z.string().min(1).max(80), request: z.string().min(3).max(400), language: Lang })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad input" });
    const { a, b, request, language } = body.data;
    try {
      const out = await geminiJson({
        stage: "planner",
        contents: [
          [
            `A kid invented this by mixing "${a}" and "${b}": "${request}".`,
            `name: a catchy invention name in language '${language}' (2-3 words). emoji: one emoji. tagline: one short sentence in '${language}'.`,
            `parts: 3-6 visible parts of THIS object, name in '${language}' and job = what it does (max 12 words, '${language}').`,
            `story: two short exciting sentences in '${language}' about what it can do.`,
          ].join("\n"),
        ],
        schema: {
          type: "object",
          required: ["name", "emoji", "tagline", "story", "parts"],
          properties: {
            name: { type: "string" },
            emoji: { type: "string" },
            tagline: { type: "string" },
            story: { type: "string" },
            parts: {
              type: "array",
              items: { type: "object", required: ["name", "job"], properties: { name: { type: "string" }, job: { type: "string" } } },
            },
          },
        },
        zod: InventOut.omit({ request: true }),
        temperature: 0.8,
      });
      return { ...out, request };
    } catch (err) {
      return fail(reply, err);
    }
  });

  // Inventor mode: mix two things into one new invention.
  app.post("/api/kid/invent", async (req, reply) => {
    const body = z
      .object({ a: z.string().min(1).max(80), b: z.string().min(1).max(80), language: Lang })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Pick two things to mix." });
    const { a, b, language } = body.data;
    try {
      return await geminiJson({
        stage: "planner",
        contents: [
          [
            `A kid wants to invent something by mixing "${a}" and "${b}".`,
            "Design ONE clever, fun, physically sensible invention that really combines both.",
            `name: a catchy invention name in language '${language}' (2-3 words). emoji: one emoji. tagline: one short sentence in '${language}'.`,
            "request: an English F13 Espresso drawing request for ONE concrete object, with colours and 'side view' or 'three-quarter view', describing its visible parts (e.g. 'a blue bicycle with small aeroplane wings, a propeller on the front and a tail fin, side view'). Only visual words.",
            `parts: 3-6 visible parts, name in '${language}' and job = what it does (max 12 words, '${language}').`,
            `story: two short exciting sentences in '${language}' about what the invention can do.`,
          ].join("\n"),
        ],
        schema: {
          type: "object",
          required: ["name", "emoji", "tagline", "request", "story", "parts"],
          properties: {
            name: { type: "string" },
            emoji: { type: "string" },
            tagline: { type: "string" },
            request: { type: "string" },
            story: { type: "string" },
            parts: {
              type: "array",
              items: {
                type: "object",
                required: ["name", "job"],
                properties: { name: { type: "string" }, job: { type: "string" } },
              },
            },
          },
        },
        zod: InventOut,
        temperature: 0.9,
      });
    } catch (err) {
      return fail(reply, err);
    }
  });
}
