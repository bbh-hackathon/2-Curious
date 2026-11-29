import { sayLive, stopLiveSpeech } from "./live";
// Shared helpers for the Kid Explorer UI: API calls, voice recording (WAV),
// speech playback (Gradium TTS with browser fallback), progress (XP) and sfx.

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

async function post<T>(path: string, body: unknown, timeoutMs = 120_000): Promise<T> {
  const res = await fetch(`/api/kid/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export interface Understanding {
  subject: string;
  kidTitle: string;
  emoji: string;
  espressoPrompt: string;
  intro: string;
  searchQuery: string;
  category: string;
  isChildDrawing?: boolean;
}

export interface Drawing {
  svg: string;
  photoBase64?: string;
  labels: string[];
  fromImage?: boolean;
  promptUsed: string;
  latencyMs: number;
}

export interface FunFact {
  emoji: string;
  fact: string;
  source?: string;
  url?: string;
}

export interface PartExplanation {
  title: string;
  emoji: string;
  explanation: string;
  analogy: string;
  wow: string;
}

export interface QuizClue {
  part: string;
  clue: string;
  afterFact: string;
}

export type PicKind = "drawing" | "diagram" | "chart" | "map";

export interface DirectorPlan {
  understood: string;
  title: string;
  emoji: string;
  subject: string;
  question: { needed: boolean; text: string; options: { label: string; emoji: string; meaning: string }[] };
  pictures: { kind: PicKind; title: string; request: string; why: string }[];
  added: string[];
}

export interface Invention {
  name: string;
  emoji: string;
  tagline: string;
  request: string;
  story: string;
  parts: { name: string; job: string }[];
}

export const api = {
  direct: (wish: string, language: string, answer?: string) =>
    post<DirectorPlan>("direct", { wish, language, answer }, 60_000),
  remix: (request: string, kind: PicKind, change: string, language: string) =>
    post<{ request: string; summary: string; emoji: string }>("remix", { request, kind, change, language }, 60_000),
  invent: (a: string, b: string, language: string) => post<Invention>("invent", { a, b, language }, 60_000),
  drawKind: (prompt: string, language: string, kind: PicKind, drafts = 1, photo = kind === "drawing" || kind === "diagram") =>
    post<Drawing>("draw", { prompt, language, kind, drafts, photo }, 310_000),
  inventPlan: (a: string, b: string) => post<{ request: string }>("invent-plan", { a, b }, 30_000),
  inventCard: (a: string, b: string, request: string, language: string) =>
    post<Invention>("invent-card", { a, b, request, language }, 45_000),
  transcribe: (audioBase64: string, language: string) =>
    post<{ text: string; provider: string }>("transcribe", { audioBase64, language }, 45_000),
  understand: (b: { imageBase64?: string; mimeType?: string; text?: string; language: string }) =>
    post<Understanding>("understand", b, 60_000),
  draw: (prompt: string, language: string, imageBase64?: string) =>
    post<Drawing>("draw", { prompt, language, photo: true, imageBase64 }, 310_000),
  facts: (subject: string, query: string, language: string, fast = false) =>
    post<{ facts: FunFact[]; provider: string }>("facts", { subject, query, language, fast }, 45_000),
  explain: (subject: string, part: string, depth: "basic" | "deep", language: string) =>
    post<PartExplanation>("explain", { subject, part, depth, language }, 45_000),
  tts: (text: string, language = "en", voiceId?: string) =>
    post<{ audioBase64: string; mimeType: string }>("tts", { text, language, voiceId }, 40_000),
  cloneVoice: (audioBase64: string, language: string, name: string) =>
    post<{ voiceId: string; name: string; language: string }>("voice-clone", { audioBase64, language, name, consent: true }, 60_000),
  deleteVoice: (id: string) => fetch(`/api/kid/voice-clone/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => r.ok),
  quiz: (subject: string, labels: string[], language: string) =>
    post<{ questions: QuizClue[] }>("quiz", { subject, labels, language }, 45_000),
  partPicture: (subject: string, part: string) =>
    post<{ svg: string }>("part-picture", { subject, part }, 310_000),
};

// ---------------------------------------------------------------------------
// Image: downscale to JPEG for fast upload
// ---------------------------------------------------------------------------

export async function fileToJpegBase64(
  file: Blob,
  maxSide = 1024,
): Promise<{ base64: string; dataUrl: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Could not read that image"));
      i.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not supported");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    return { dataUrl, base64: dataUrl.split(",")[1] ?? "" };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------------------------------------------------------------------------
// Voice recorder -> 16-bit mono WAV (24 kHz) — accepted by Gradium ASR
// ---------------------------------------------------------------------------

export class WavRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private rate = 48000;
  onLevel?: (level: number) => void;

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.ctx = new AudioContext();
    this.rate = this.ctx.sampleRate;
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = this.ctx.createScriptProcessor(4096, 1, 1);
    this.chunks = [];
    this.node.onaudioprocess = (e) => {
      const data = e.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(data));
      let sum = 0;
      for (let i = 0; i < data.length; i += 16) sum += Math.abs(data[i] ?? 0);
      this.onLevel?.(Math.min(1, (sum / (data.length / 16)) * 6));
    };
    src.connect(this.node);
    this.node.connect(this.ctx.destination);
  }

  async stop(): Promise<{ base64: string; seconds: number }> {
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close();
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const merged = new Float32Array(total);
    let off = 0;
    for (const c of this.chunks) {
      merged.set(c, off);
      off += c.length;
    }
    const target = 24000;
    const ratio = this.rate / target;
    const outLen = Math.floor(merged.length / ratio);
    const pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const s = Math.max(-1, Math.min(1, merged[Math.floor(i * ratio)] ?? 0));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const buf = new ArrayBuffer(44 + pcm.length * 2);
    const v = new DataView(buf);
    const w = (o: number, s: string) => {
      for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
    };
    w(0, "RIFF");
    v.setUint32(4, 36 + pcm.length * 2, true);
    w(8, "WAVE");
    w(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, target, true);
    v.setUint32(28, target * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    w(36, "data");
    v.setUint32(40, pcm.length * 2, true);
    new Int16Array(buf, 44).set(pcm);
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return { base64: btoa(bin), seconds: outLen / target };
  }
}

// ---------------------------------------------------------------------------
// Speech: Gradium TTS, cached, with browser speechSynthesis fallback
// ---------------------------------------------------------------------------

const ttsCache = new Map<string, string>();

// ---------------------------------------------------------------------------
// Parent voice (Gradium Instant Voice Clone), kept on this device only
// ---------------------------------------------------------------------------

export interface ParentVoice {
  id: string;
  name: string;
  language: string;
  on: boolean;
}
const PV_KEY = "kid-parent-voice";
export function getParentVoice(): ParentVoice | null {
  try {
    const v = JSON.parse(localStorage.getItem(PV_KEY) ?? "null") as ParentVoice | null;
    return v && typeof v.id === "string" ? v : null;
  } catch {
    return null;
  }
}
export function setParentVoice(v: ParentVoice | null): void {
  try {
    if (v) localStorage.setItem(PV_KEY, JSON.stringify(v));
    else localStorage.removeItem(PV_KEY);
  } catch {
    /* private mode */
  }
  ttsCache.clear();
}
function activeVoiceId(): string | undefined {
  const v = getParentVoice();
  return v?.on ? v.id : undefined;
}
let currentAudio: HTMLAudioElement | null = null;
type SpeakListener = (speaking: boolean) => void;
const speakListeners = new Set<SpeakListener>();
export function onSpeaking(fn: SpeakListener): () => void {
  speakListeners.add(fn);
  return () => speakListeners.delete(fn);
}
const emitSpeaking = (s: boolean) => speakListeners.forEach((fn) => fn(s));

export function stopSpeaking(): void {
  speakToken++;
  stopLiveSpeech();
  currentAudio?.pause();
  currentAudio = null;
  window.speechSynthesis?.cancel();
  emitSpeaking(false);
}

let speakToken = 0;

export async function speak(text: string, lang = "en"): Promise<"gradium" | "browser" | "none"> {
  stopSpeaking();
  const token = ++speakToken;
  if (!text.trim()) return "none";
  emitSpeaking(true);
  try {
    const voiceId = activeVoiceId();
    const key = `${voiceId ?? ""}|${lang}|${text}`;
    let src = ttsCache.get(key);
    // Fastest path: Gradium streaming voice over the live socket (first sound in ~0.5 s).
    if (!src) {
      const live = await sayLive(
        text,
        lang,
        () => {
          if (token === speakToken) emitSpeaking(false);
        },
        voiceId,
      );
      if (token !== speakToken) return "none";
      if (live === "started") return "gradium";
    }
    if (!src) {
      // A deleted or broken parent voice falls back to the normal Gradium voice.
      const r = await api.tts(text, lang, voiceId).catch((e) => (voiceId ? api.tts(text, lang) : Promise.reject(e)));
      src = `data:${r.mimeType};base64,${r.audioBase64}`;
      ttsCache.set(key, src);
    }
    // A newer speak() or stop happened while we waited: stay silent.
    if (token !== speakToken) return "none";
    const audio = new Audio(src);
    currentAudio = audio;
    audio.onended = () => emitSpeaking(false);
    audio.onerror = () => emitSpeaking(false);
    await audio.play();
    return "gradium";
  } catch {
    if (token !== speakToken) return "none";
    if ("speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      u.rate = 1.02;
      u.pitch = 1.15;
      u.onend = () => emitSpeaking(false);
      u.onerror = () => emitSpeaking(false);
      window.speechSynthesis.speak(u);
      return "browser";
    }
    emitSpeaking(false);
    return "none";
  }
}

// ---------------------------------------------------------------------------
// Progress (XP, level, badges) in localStorage
// ---------------------------------------------------------------------------

export interface Progress {
  xp: number;
  explored: string[];
  partsFound: number;
  quizzes: number;
  perfectQuizzes: number;
  streak: number;
  lastDay?: string;
}

const KEY = "kid-explorer-progress-v1";

export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaultProgress(), ...(JSON.parse(raw) as Partial<Progress>) };
  } catch {
    /* ignore */
  }
  return defaultProgress();
}

function defaultProgress(): Progress {
  return { xp: 0, explored: [], partsFound: 0, quizzes: 0, perfectQuizzes: 0, streak: 0 };
}

export function saveProgress(p: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

export function levelInfo(xp: number): { level: number; into: number; need: number; title: string } {
  let level = 1;
  let need = 100;
  let rest = xp;
  while (rest >= need) {
    rest -= need;
    level += 1;
    need = Math.round(need * 1.25);
  }
  const titles = ["Curious Cub", "Little Explorer", "Junior Scientist", "Gadget Guru", "Mega Inventor", "Galaxy Genius"];
  return { level, into: rest, need, title: titles[Math.min(titles.length - 1, level - 1)] ?? "Explorer" };
}

export const BADGES: { id: string; emoji: string; name: string; test: (p: Progress) => boolean }[] = [
  { id: "first", emoji: "🌱", name: "First Discovery", test: (p) => p.explored.length >= 1 },
  { id: "parts10", emoji: "🔍", name: "Part Detective", test: (p) => p.partsFound >= 10 },
  { id: "quiz1", emoji: "🧩", name: "Quiz Rookie", test: (p) => p.quizzes >= 1 },
  { id: "perfect", emoji: "🏆", name: "Perfect Score", test: (p) => p.perfectQuizzes >= 1 },
  { id: "explore5", emoji: "🚀", name: "World Traveler", test: (p) => p.explored.length >= 5 },
];

// ---------------------------------------------------------------------------
// Tiny procedural sound effects
// ---------------------------------------------------------------------------

let sfxCtx: AudioContext | null = null;
export type Sfx = "pop" | "ding" | "wrong" | "whoosh" | "fanfare" | "tick";

export function sfx(kind: Sfx): void {
  try {
    sfxCtx ??= new AudioContext();
    const ctx = sfxCtx;
    if (ctx.state === "suspended") void ctx.resume();
    const notes: Record<Sfx, [number, number, number][]> = {
      pop: [[660, 0, 0.08], [990, 0.05, 0.08]],
      ding: [[784, 0, 0.12], [1046, 0.1, 0.12], [1318, 0.2, 0.2]],
      wrong: [[300, 0, 0.15], [220, 0.12, 0.22]],
      whoosh: [[200, 0, 0.25], [800, 0.05, 0.2]],
      fanfare: [[523, 0, 0.15], [659, 0.15, 0.15], [784, 0.3, 0.15], [1046, 0.45, 0.4]],
      tick: [[1200, 0, 0.03]],
    };
    for (const [f, t, d] of notes[kind]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = kind === "wrong" ? "sawtooth" : "triangle";
      o.frequency.value = f;
      const start = ctx.currentTime + t;
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(kind === "wrong" ? 0.06 : 0.14, start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, start + d);
      o.connect(g).connect(ctx.destination);
      o.start(start);
      o.stop(start + d + 0.02);
    }
  } catch {
    /* audio not available */
  }
}

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}

// ---------------------------------------------------------------------------
// Instant "fact of the day" bank: shown from the first second, before any AI.
// ---------------------------------------------------------------------------

export const DAILY_FACTS: FunFact[] = [
  { emoji: "🐙", fact: "An octopus has three hearts and blue blood!" },
  { emoji: "🍯", fact: "Honey never goes bad. People found 3000-year-old honey in Egypt that was still OK to eat!" },
  { emoji: "⚡", fact: "A bolt of lightning is about five times hotter than the surface of the Sun!" },
  { emoji: "🦒", fact: "A giraffe's tongue is so long it can clean its own ears!" },
  { emoji: "🌍", fact: "The Earth spins so fast that you travel about 1600 km every hour without feeling it!" },
  { emoji: "🐝", fact: "A bee flaps its wings about 200 times every second. That makes the buzz!" },
  { emoji: "🦴", fact: "Babies have about 300 bones, but grown-ups have only 206. Some bones join together!" },
  { emoji: "🌙", fact: "Footprints on the Moon can stay for millions of years, because there is no wind to blow them away!" },
  { emoji: "🐌", fact: "Some snails can sleep for up to three years!" },
  { emoji: "✈️", fact: "The first aeroplane flight by the Wright brothers lasted only 12 seconds!" },
  { emoji: "💧", fact: "The water you drink today may once have been drunk by a dinosaur!" },
  { emoji: "🧠", fact: "Your brain uses about as much power as a small light bulb!" },
  { emoji: "🌳", fact: "The tallest tree in the world is taller than a 30-storey building!" },
  { emoji: "🚂", fact: "Some of the fastest trains can go faster than 400 km per hour!" },
  { emoji: "💻", fact: "The first computers were so big that one filled a whole room!" },
  { emoji: "🐳", fact: "A blue whale's heart is as big as a small car!" },
];

export function shuffledDailyFacts(): FunFact[] {
  return shuffle(DAILY_FACTS).slice(0, 6);
}

// ---------------------------------------------------------------------------
// Picture helpers
// ---------------------------------------------------------------------------

/** Render an SVG string to a white-backed canvas image (for downloads). */
export async function svgToImage(svg: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  return img;
}

export async function downloadSvgAsPng(svg: string, name: string): Promise<void> {
  const img = await svgToImage(svg);
  const scale = Math.min(2400 / img.width, 2400 / img.height, 3);
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale) + 80;
  c.height = Math.round(img.height * scale) + 80;
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 40, 40, img.width * scale, img.height * scale);
  const a = document.createElement("a");
  a.href = c.toDataURL("image/png");
  a.download = `${name.replace(/[^\w-]+/g, "-").toLowerCase() || "picture"}.png`;
  a.click();
}

/** Voice note -> text with the shared recorder (Gradium, Gemini fallback). */
export class VoiceInput {
  private rec: WavRecorder | null = null;
  get active(): boolean {
    return this.rec !== null;
  }
  async start(onLevel?: (l: number) => void): Promise<void> {
    const r = new WavRecorder();
    r.onLevel = onLevel;
    await r.start();
    this.rec = r;
  }
  async stop(language: string): Promise<string> {
    const r = this.rec;
    this.rec = null;
    if (!r) return "";
    const { base64, seconds } = await r.stop();
    if (seconds < 0.4) return "";
    const out = await api.transcribe(base64, language);
    return out.text;
  }
}
