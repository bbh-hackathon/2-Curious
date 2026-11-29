import type { StageModels } from "@curious-minds/shared";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Pause,
  Play,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export interface BackendWorkflowProps {
  models: StageModels | null;
  captureMode?: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface CubicEdge {
  p0: Point;
  p1: Point;
  p2: Point;
  p3: Point;
  dashed?: boolean;
}

interface NodeDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  icon: string;
  title: string;
  sub: string;
  lines: readonly string[];
}

interface PacketDef {
  edge: keyof typeof EDGES;
  color: string;
  label: string;
  t0: number;
  t1: number;
  labelBelow?: boolean;
}

interface WireLine {
  dir: string;
  dirKind: "in" | "out" | "par";
  text: string;
}

interface PhaseDef {
  num: string;
  short: string;
  color: string;
  headline: string;
  file: string;
  wfStatus: string;
  wireLines: readonly WireLine[];
  activeNodes: readonly string[];
  packets: readonly PacketDef[];
}

declare global {
  interface Window {
    __setWorkflowFrame?: (phaseIdx: number, progress: number) => void;
  }
}

const NODES: readonly NodeDef[] = [
  {
    id: "frontend",
    x: 24,
    y: 108,
    w: 184,
    h: 174,
    color: "#38bdf8",
    icon: "📱",
    title: "Frontend WebApp",
    sub: "React 19 · Vite 6",
    lines: [
      "useWebSocket (/ws)",
      "CameraCapture + Mic PCM",
      "5-Layer GamifiedStage",
      "/workflow & /observability",
    ],
  },
  {
    id: "fastify",
    x: 268,
    y: 38,
    w: 224,
    h: 144,
    color: "#60a5fa",
    icon: "🚀",
    title: "Fastify + WS Gateway",
    sub: "server/src/index.ts",
    lines: [
      "Zod ClientMessageSchema",
      "10 MB maxPayload · 6 MB img",
      "AbortController lifecycle",
      "GET /healthz · /api/metrics",
    ],
  },
  {
    id: "presets",
    x: 268,
    y: 200,
    w: 224,
    h: 78,
    color: "#34d399",
    icon: "⚡",
    title: "Cached Preset Worlds",
    sub: "dev-samples.ts · preset-worlds/",
    lines: [
      "GET /api/stage/samples/:id",
      "0ms pre-baked F13 + Blueprint",
    ],
  },
  {
    id: "inspector",
    x: 268,
    y: 296,
    w: 224,
    h: 92,
    color: "#2dd4bf",
    icon: "🔍",
    title: "Read-Only SVG Inspector",
    sub: "server/src/svg-inspector.ts",
    lines: [
      "fast-xml-parser (0 bytes mutated)",
      "~1–2 KB SvgInspectionSummary",
      "viewBox + <text>/<tspan> coords",
    ],
  },
  {
    id: "gemini",
    x: 562,
    y: 34,
    w: 238,
    h: 86,
    color: "#818cf8",
    icon: "🧠",
    title: "Google Gemini (@google/genai)",
    sub: "server/src/clients/gemini.ts",
    lines: [
      "Vision · Planner · Follow-up",
      "getModelForStage(stage) + Zod JSON",
    ],
  },
  {
    id: "gradium",
    x: 562,
    y: 132,
    w: 238,
    h: 78,
    color: "#10b981",
    icon: "🎙️",
    title: "Gradium EU Realtime Voice",
    sub: "server/src/clients/gradium.ts",
    lines: [
      "WS ASR (PCM -> asr.partial/final)",
      "WS TTS (tts.audio + tts.word)",
    ],
  },
  {
    id: "espresso",
    x: 562,
    y: 222,
    w: 238,
    h: 78,
    color: "#fb923c",
    icon: "🎨",
    title: "F13 Espresso API",
    sub: "server/src/clients/espresso.ts",
    lines: [
      "openai SDK · model: 'espresso'",
      "422 simplify retry · 429 backoff",
    ],
  },
  {
    id: "blueprint",
    x: 562,
    y: 312,
    w: 238,
    h: 78,
    color: "#f472b6",
    icon: "🎮",
    title: "StageBlueprint Generator",
    sub: "server/src/stage-blueprint.ts",
    lines: [
      "GEMINI_MODEL_HTML5 -> JSON",
      "Hotspots, Quiz, Tour + Fallback",
    ],
  },
  {
    id: "clickhouse",
    x: 860,
    y: 126,
    w: 196,
    h: 158,
    color: "#facc15",
    icon: "📊",
    title: "ClickHouse Cloud",
    sub: "clients/clickhouse.ts",
    lines: [
      "Async pipeline_events",
      "Exact resolved model IDs",
      "p50/p95 & Turn Waterfalls",
      "In-memory fallback buffer",
    ],
  },
];

const EDGES = {
  fe_to_fast: {
    p0: { x: 208, y: 150 },
    p1: { x: 236, y: 150 },
    p2: { x: 240, y: 96 },
    p3: { x: 268, y: 96 },
  },
  fast_to_fe: {
    p0: { x: 268, y: 128 },
    p1: { x: 240, y: 128 },
    p2: { x: 236, y: 180 },
    p3: { x: 208, y: 180 },
  },
  fe_to_pre: {
    p0: { x: 208, y: 232 },
    p1: { x: 236, y: 232 },
    p2: { x: 240, y: 232 },
    p3: { x: 268, y: 232 },
  },
  pre_to_fe: {
    p0: { x: 268, y: 258 },
    p1: { x: 240, y: 258 },
    p2: { x: 236, y: 258 },
    p3: { x: 208, y: 258 },
  },
  fast_to_gem: {
    p0: { x: 492, y: 74 },
    p1: { x: 524, y: 74 },
    p2: { x: 530, y: 68 },
    p3: { x: 562, y: 68 },
  },
  gem_to_fast: {
    p0: { x: 562, y: 94 },
    p1: { x: 530, y: 94 },
    p2: { x: 524, y: 100 },
    p3: { x: 492, y: 100 },
  },
  fast_to_grad: {
    p0: { x: 492, y: 122 },
    p1: { x: 526, y: 122 },
    p2: { x: 528, y: 160 },
    p3: { x: 562, y: 160 },
  },
  grad_to_fast: {
    p0: { x: 562, y: 184 },
    p1: { x: 528, y: 184 },
    p2: { x: 524, y: 144 },
    p3: { x: 492, y: 144 },
  },
  fast_to_f13: {
    p0: { x: 492, y: 156 },
    p1: { x: 526, y: 184 },
    p2: { x: 526, y: 254 },
    p3: { x: 562, y: 254 },
  },
  f13_to_insp: {
    p0: { x: 562, y: 280 },
    p1: { x: 528, y: 294 },
    p2: { x: 524, y: 328 },
    p3: { x: 492, y: 328 },
  },
  insp_to_bp: {
    p0: { x: 492, y: 356 },
    p1: { x: 524, y: 356 },
    p2: { x: 530, y: 356 },
    p3: { x: 562, y: 356 },
  },
  bp_to_fast: {
    p0: { x: 562, y: 332 },
    p1: { x: 522, y: 302 },
    p2: { x: 522, y: 166 },
    p3: { x: 492, y: 166 },
  },
  gem_to_ch: {
    p0: { x: 800, y: 78 },
    p1: { x: 832, y: 78 },
    p2: { x: 832, y: 162 },
    p3: { x: 860, y: 162 },
    dashed: true,
  },
  grad_to_ch: {
    p0: { x: 800, y: 172 },
    p1: { x: 830, y: 172 },
    p2: { x: 830, y: 192 },
    p3: { x: 860, y: 192 },
    dashed: true,
  },
  f13_to_ch: {
    p0: { x: 800, y: 260 },
    p1: { x: 830, y: 260 },
    p2: { x: 830, y: 226 },
    p3: { x: 860, y: 226 },
    dashed: true,
  },
  bp_to_ch: {
    p0: { x: 800, y: 352 },
    p1: { x: 834, y: 352 },
    p2: { x: 834, y: 256 },
    p3: { x: 860, y: 256 },
    dashed: true,
  },
  ch_to_fast: {
    p0: { x: 860, y: 138 },
    p1: { x: 818, y: 14 },
    p2: { x: 526, y: 10 },
    p3: { x: 492, y: 52 },
    dashed: true,
  },
} satisfies Record<string, CubicEdge>;

const ZONES = [
  { x: 18, y: 8, w: 196, h: 394, label: "CLIENT" },
  { x: 260, y: 8, w: 240, h: 394, label: "FASTIFY BACKEND CORE" },
  { x: 554, y: 8, w: 254, h: 394, label: "AI, VOICE & VECTOR PIPELINE" },
  { x: 852, y: 8, w: 212, h: 394, label: "TELEMETRY" },
] as const;

const PHASES: readonly PhaseDef[] = [
  {
    num: "01",
    short: "WS Init",
    color: "#38bdf8",
    headline: "1. Client Handshake (WS /ws) + Instant 0ms Preset World Load",
    file: "server/src/index.ts · dev-samples.ts",
    wfStatus: "Session Ready",
    wireLines: [
      { dir: "→ WS /ws", dirKind: "in", text: '{ "type": "session.init", "preferredLanguage": "en" }' },
      { dir: "← WS /ws", dirKind: "out", text: '{ "type": "session.ready", "models": { vision, planner, html5 } }' },
      { dir: "→ REST", dirKind: "in", text: "GET /api/stage/samples/space-rocket → 0ms cached SVG + JSON" },
    ],
    activeNodes: ["frontend", "fastify", "presets"],
    packets: [
      { edge: "fe_to_fast", color: "#38bdf8", label: "session.init", t0: 0.0, t1: 0.42 },
      { edge: "fast_to_fe", color: "#34d399", label: "session.ready", t0: 0.48, t1: 0.96 },
      { edge: "fe_to_pre", color: "#34d399", label: "GET /samples", t0: 0.05, t1: 0.45 },
      { edge: "pre_to_fe", color: "#34d399", label: "0ms JSON", t0: 0.55, t1: 0.96, labelBelow: true },
    ],
  },
  {
    num: "02",
    short: "Vision+ASR",
    color: "#818cf8",
    headline: "2. Parallel Capture: Photo → Gemini Vision  ⚡  Voice PCM → Gradium EU ASR",
    file: "clients/gemini.ts · gradium.ts",
    wfStatus: "Parallel Capture ⚡",
    wireLines: [
      { dir: "→ WS /ws", dirKind: "in", text: "image.capture (<=6MB base64) + audio.start/chunk*/end (24kHz PCM)" },
      { dir: "⚡ PARALLEL", dirKind: "par", text: "Gemini Vision (GEMINI_MODEL_VISION) + Gradium EU ASR WS" },
      { dir: "← WS /ws", dirKind: "out", text: 'asr.partial → asr.final ("How does this work?") + vision.ready' },
    ],
    activeNodes: ["frontend", "fastify", "gemini", "gradium"],
    packets: [
      { edge: "fe_to_fast", color: "#38bdf8", label: "photo + PCM", t0: 0.0, t1: 0.3 },
      { edge: "fast_to_gem", color: "#818cf8", label: "Vision", t0: 0.25, t1: 0.6 },
      { edge: "fast_to_grad", color: "#10b981", label: "PCM ASR", t0: 0.25, t1: 0.6 },
      { edge: "gem_to_fast", color: "#818cf8", label: "vision.ready", t0: 0.58, t1: 0.85 },
      { edge: "grad_to_fast", color: "#10b981", label: "asr.final", t0: 0.58, t1: 0.85 },
      { edge: "fast_to_fe", color: "#34d399", label: "vision+asr", t0: 0.78, t1: 1.0 },
    ],
  },
  {
    num: "03",
    short: "Planner",
    color: "#a78bfa",
    headline: "3. Structured Turn Planning: Merge Photo + Question → Espresso Prompt & Intro",
    file: "clients/gemini.ts (planCuriosityTurn)",
    wfStatus: "Planning JSON",
    wireLines: [
      { dir: "→ Gemini", dirKind: "in", text: "planCuriosityTurn (GEMINI_MODEL_PLANNER, responseJsonSchema)" },
      { dir: "← Plan", dirKind: "out", text: '{ mode: "xray", espressoPrompt, labels: true, photo: true, voiceIntro }' },
      { dir: "← WS /ws", dirKind: "out", text: '{ "type": "plan.ready", ... } + async ClickHouse span' },
    ],
    activeNodes: ["fastify", "gemini", "frontend"],
    packets: [
      { edge: "fast_to_gem", color: "#a78bfa", label: "Plan JSON", t0: 0.0, t1: 0.45 },
      { edge: "gem_to_fast", color: "#a78bfa", label: "CuriosityPlan", t0: 0.45, t1: 0.82 },
      { edge: "fast_to_fe", color: "#34d399", label: "plan.ready", t0: 0.68, t1: 1.0 },
      { edge: "gem_to_ch", color: "#facc15", label: "span", t0: 0.55, t1: 0.95 },
    ],
  },
  {
    num: "04",
    short: "TTS ⚡ F13",
    color: "#fb923c",
    headline: "4. Zero Dead Air Fan-Out: Gradium EU TTS Speaks Intro  ⚡  F13 Espresso Draws",
    file: "clients/gradium.ts · espresso.ts",
    wfStatus: "Zero Dead Air ⚡",
    wireLines: [
      { dir: "⚡ BRANCH A", dirKind: "par", text: "Gradium EU TTS streams tts.audio + tts.word captions immediately" },
      { dir: "⚡ BRANCH B", dirKind: "par", text: 'F13 Espresso (model: "espresso", labels: true, photo: true)' },
      { dir: "→ Guards", dirKind: "in", text: "422 → auto simplifyPrompt retry · 429 → Retry-After backoff" },
    ],
    activeNodes: ["fastify", "gradium", "espresso", "frontend"],
    packets: [
      { edge: "fast_to_grad", color: "#10b981", label: "voiceIntro", t0: 0.0, t1: 0.34 },
      { edge: "grad_to_fast", color: "#10b981", label: "tts.audio+word", t0: 0.38, t1: 0.72 },
      { edge: "fast_to_fe", color: "#10b981", label: "Live Audio", t0: 0.62, t1: 0.98 },
      { edge: "fast_to_f13", color: "#fb923c", label: "espresso API", t0: 0.06, t1: 0.68, labelBelow: true },
      { edge: "grad_to_ch", color: "#facc15", label: "tts span", t0: 0.64, t1: 1.0 },
    ],
  },
  {
    num: "05",
    short: "SVG Inspect",
    color: "#2dd4bf",
    headline: "5. Read-Only SVG Inspection (~1–2 KB Summary) + Immediate svg.raw Delivery",
    file: "server/src/svg-inspector.ts",
    wfStatus: "0 Bytes Mutated",
    wireLines: [
      { dir: "→ Inspect", dirKind: "in", text: "F13 SVG (~300 KB) + aligned PNG → inspectSvgReadOnly() (0 mutation)" },
      { dir: "← Summary", dirKind: "out", text: "~1.4 KB JSON: { viewBox, labels: [{text, x, y}], groupIds, hasPhoto }" },
      { dir: "← WS /ws", dirKind: "out", text: "svg.raw sent immediately → Frontend renders untouched art + X-Ray!" },
    ],
    activeNodes: ["espresso", "inspector", "fastify", "frontend"],
    packets: [
      { edge: "f13_to_insp", color: "#fb923c", label: "SVG + PNG", t0: 0.0, t1: 0.45 },
      { edge: "f13_to_ch", color: "#facc15", label: "f13 span", t0: 0.15, t1: 0.65 },
      { edge: "fast_to_fe", color: "#2dd4bf", label: "svg.raw", t0: 0.48, t1: 0.96 },
    ],
  },
  {
    num: "06",
    short: "Blueprint",
    color: "#f472b6",
    headline: "6. StageBlueprint Hydration: Compact Summary → Gemini JSON (+ Fallback)",
    file: "server/src/stage-blueprint.ts",
    wfStatus: "Hydrating Stage",
    wireLines: [
      { dir: "→ Gemini", dirKind: "in", text: "Only ~1.4 KB summary (GEMINI_MODEL_HTML5) — avoids 1 MB token trap" },
      { dir: "← Zod JSON", dirKind: "out", text: "StageBlueprint { hotspots, tourSteps, quizQuestions, toyActions }" },
      { dir: "← WS /ws", dirKind: "out", text: "stage.blueprint hydrates 5-Layer Gamified Stage (+ instant fallback)" },
    ],
    activeNodes: ["inspector", "blueprint", "fastify", "frontend"],
    packets: [
      { edge: "insp_to_bp", color: "#2dd4bf", label: "1.4 KB summary", t0: 0.0, t1: 0.36 },
      { edge: "bp_to_fast", color: "#f472b6", label: "StageBlueprint", t0: 0.34, t1: 0.72 },
      { edge: "fast_to_fe", color: "#f472b6", label: "stage.blueprint", t0: 0.64, t1: 1.0 },
      { edge: "bp_to_ch", color: "#facc15", label: "html5 span", t0: 0.45, t1: 0.92 },
    ],
  },
  {
    num: "07",
    short: "Part Tap",
    color: "#34d399",
    headline: "7. Continuous Curiosity Loop: Tap Any F13 Label → Follow-up → Gradium Voice",
    file: "index.ts · gemini.ts · gradium.ts",
    wfStatus: "Interactive Loop",
    wireLines: [
      { dir: "→ WS /ws", dirKind: "in", text: '{ "type": "part.tap", "label": "Thruster", "context": "Rocket" }' },
      { dir: "→ Gemini", dirKind: "in", text: "answerPartTapFollowup (GEMINI_MODEL_FOLLOWUP) → 1-2 sentences" },
      { dir: "← Gradium", dirKind: "out", text: "Streams tts.audio + tts.word back to Buddy + synced captions" },
    ],
    activeNodes: ["frontend", "fastify", "gemini", "gradium"],
    packets: [
      { edge: "fe_to_fast", color: "#34d399", label: "part.tap", t0: 0.0, t1: 0.25 },
      { edge: "fast_to_gem", color: "#818cf8", label: "Follow-up", t0: 0.22, t1: 0.48 },
      { edge: "gem_to_fast", color: "#818cf8", label: "Answer text", t0: 0.46, t1: 0.65 },
      { edge: "fast_to_grad", color: "#10b981", label: "TTS WS", t0: 0.56, t1: 0.78 },
      { edge: "grad_to_fast", color: "#10b981", label: "tts.audio", t0: 0.72, t1: 0.88 },
      { edge: "fast_to_fe", color: "#34d399", label: "Voice Reply", t0: 0.8, t1: 1.0 },
    ],
  },
  {
    num: "08",
    short: "ClickHouse",
    color: "#facc15",
    headline: "8. Non-Blocking Observability: Async ClickHouse Spans → GET /api/metrics",
    file: "clients/clickhouse.ts · /api/metrics",
    wfStatus: "Live Telemetry ✓",
    wireLines: [
      { dir: "⚡ ASYNC", dirKind: "par", text: "Every stage fires recordPipelineEvent() with exact resolved model" },
      { dir: "→ Storage", dirKind: "in", text: "ClickHouse Cloud pipeline_events (+ auto in-memory fallback)" },
      { dir: "← REST", dirKind: "out", text: "GET /api/metrics → p50/p95 latencies & waterfalls on /observability" },
    ],
    activeNodes: [
      "clickhouse",
      "fastify",
      "frontend",
      "gemini",
      "gradium",
      "espresso",
      "blueprint",
    ],
    packets: [
      { edge: "gem_to_ch", color: "#facc15", label: "vision/plan", t0: 0.0, t1: 0.42 },
      { edge: "grad_to_ch", color: "#facc15", label: "asr/tts", t0: 0.05, t1: 0.46 },
      { edge: "f13_to_ch", color: "#facc15", label: "espresso", t0: 0.1, t1: 0.5 },
      { edge: "bp_to_ch", color: "#facc15", label: "blueprint", t0: 0.14, t1: 0.54 },
      { edge: "ch_to_fast", color: "#facc15", label: "/api/metrics", t0: 0.45, t1: 0.8 },
      { edge: "fast_to_fe", color: "#facc15", label: "Dashboard", t0: 0.72, t1: 1.0 },
    ],
  },
];

const WATERFALL = [
  { label: "vision (gemini)", start: 2, width: 14, color: "#818cf8", ms: "420ms", minPhase: 1 },
  { label: "asr (gradium eu)", start: 2, width: 16, color: "#0ea5e9", ms: "480ms", minPhase: 1 },
  { label: "planner (gemini)", start: 18, width: 12, color: "#a78bfa", ms: "360ms", minPhase: 2 },
  { label: "tts (gradium eu)", start: 30, width: 18, color: "#10b981", ms: "540ms", minPhase: 3 },
  { label: "espresso (f13)", start: 30, width: 38, color: "#fb923c", ms: "6.4s", minPhase: 3 },
  { label: "blueprint (gemini)", start: 68, width: 14, color: "#f472b6", ms: "780ms", minPhase: 5 },
  { label: "part.tap → tts", start: 84, width: 14, color: "#34d399", ms: "610ms", minPhase: 6 },
] as const;

function edgeToSvgPath(e: CubicEdge): string {
  return `M ${e.p0.x} ${e.p0.y} C ${e.p1.x} ${e.p1.y}, ${e.p2.x} ${e.p2.y}, ${e.p3.x} ${e.p3.y}`;
}

function evalCubicBezier(e: CubicEdge, t: number): Point {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x:
      uuu * e.p0.x +
      3 * uu * t * e.p1.x +
      3 * u * tt * e.p2.x +
      ttt * e.p3.x,
    y:
      uuu * e.p0.y +
      3 * uu * t * e.p1.y +
      3 * u * tt * e.p2.y +
      ttt * e.p3.y,
  };
}

export function BackendWorkflow({
  models,
  captureMode = false,
}: BackendWorkflowProps) {
  const [phaseIdx, setPhaseIdx] = useState<number>(0);
  const [progress, setProgress] = useState<number>(0.15);
  const [playing, setPlaying] = useState<boolean>(!captureMode);

  useEffect(() => {
    if (!captureMode) return;
    window.__setWorkflowFrame = (nextPhase: number, nextProgress: number) => {
      setPlaying(false);
      setPhaseIdx(Math.max(0, Math.min(PHASES.length - 1, nextPhase)));
      setProgress(Math.max(0, Math.min(1, nextProgress)));
    };
    return () => {
      delete window.__setWorkflowFrame;
    };
  }, [captureMode]);

  useEffect(() => {
    if (!playing || captureMode) return;

    let rafId = 0;
    let lastTs = performance.now();
    // 2.6s total per phase: 1.7s packet motion + 0.9s readable dwell
    const PHASE_DURATION_MS = 2600;
    const MOTION_RATIO = 0.66;
    let elapsedInPhase = progress * PHASE_DURATION_MS * MOTION_RATIO;

    const tick = (now: number): void => {
      const dt = Math.min(80, now - lastTs);
      lastTs = now;
      elapsedInPhase += dt;

      if (elapsedInPhase >= PHASE_DURATION_MS) {
        elapsedInPhase = 0;
        setPhaseIdx((prev) => (prev + 1) % PHASES.length);
        setProgress(0.02);
      } else {
        const motionProgress = Math.min(
          0.99,
          elapsedInPhase / (PHASE_DURATION_MS * MOTION_RATIO),
        );
        setProgress(motionProgress);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, captureMode]);

  const phase = PHASES[phaseIdx] ?? PHASES[0]!;
  const activeNodeSet = useMemo(
    () => new Set(phase.activeNodes),
    [phase.activeNodes],
  );

  const jumpToPhase = (nextIdx: number): void => {
    const normalized = (nextIdx + PHASES.length) % PHASES.length;
    setPhaseIdx(normalized);
    setProgress(0.12);
  };

  return (
    <main
      className={`workflow-page ${captureMode ? "workflow-capture-mode" : ""}`}
      aria-label="Backend Request and Pipeline Workflow"
    >
      <div className="workflow-canvas-card">
        {/* Header Bar */}
        <div className="wf-header">
          <div className="wf-header-left">
            <div className="wf-logo-dot" aria-hidden="true">
              ⚡
            </div>
            <div className="wf-title">
              Curious Minds — <span>End-to-End Backend Pipeline</span>
            </div>
          </div>

          {captureMode ? (
            <div className="wf-header-pills">
              <span className="wf-pill">Node 22 · Fastify 5</span>
              <span className="wf-pill">WS /ws + Zod 4</span>
              <span className="wf-pill">F13 Espresso · Gemini · Gradium EU</span>
              <span className="wf-pill">ClickHouse Cloud</span>
            </div>
          ) : (
            <div className="wf-toolbar">
              <button
                type="button"
                className="wf-ctrl-btn"
                onClick={() => jumpToPhase(phaseIdx - 1)}
                aria-label="Previous phase"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                className="wf-ctrl-btn wf-ctrl-primary"
                onClick={() => setPlaying((p) => !p)}
              >
                {playing ? <Pause size={14} /> : <Play size={14} />}
                <span>{playing ? "Pause" : "Play"}</span>
              </button>
              <button
                type="button"
                className="wf-ctrl-btn"
                onClick={() => jumpToPhase(phaseIdx + 1)}
                aria-label="Next phase"
              >
                <ChevronRight size={15} />
              </button>
              <a
                className="wf-ctrl-btn wf-ctrl-gif"
                href="/backend-architecture.gif"
                download="curious-minds-backend-workflow.gif"
              >
                <Download size={14} />
                <span>GIF</span>
              </a>
            </div>
          )}
        </div>

        {/* 8-Phase Interactive Stepper */}
        <div className="wf-stepper" role="tablist" aria-label="Backend pipeline phases">
          {PHASES.map((step, idx) => {
            const isActive = idx === phaseIdx;
            const isDone = idx < phaseIdx;
            return (
              <button
                key={step.num}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`wf-step-chip ${isActive ? "active" : isDone ? "done" : ""}`}
                style={{ "--step-color": step.color } as React.CSSProperties}
                onClick={() => jumpToPhase(idx)}
              >
                <span className="wf-step-num">{step.num}</span>
                <span>{step.short}</span>
              </button>
            );
          })}
        </div>

        {/* Main SVG Architecture Diagram */}
        <div className="wf-svg-scroll">
          <svg
            className="wf-diagram-svg"
            viewBox="0 0 1080 410"
            xmlns="http://www.w3.org/2000/svg"
            role="img"
            aria-label={phase.headline}
          >
            <defs>
              <filter id="wf-glow" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <marker
                id="wf-arrow-muted"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(148,163,184,0.35)" />
              </marker>
            </defs>

            {/* Column Zones */}
            {ZONES.map((z) => (
              <g key={z.label}>
                <rect
                  x={z.x}
                  y={z.y}
                  width={z.w}
                  height={z.h}
                  rx="12"
                  fill="rgba(15, 23, 42, 0.28)"
                  stroke="rgba(148, 163, 184, 0.09)"
                  strokeDasharray="4 4"
                />
                <text
                  x={z.x + z.w / 2}
                  y={z.y + 16}
                  textAnchor="middle"
                  fill="rgba(148, 163, 184, 0.55)"
                  fontSize="9"
                  fontWeight="800"
                  letterSpacing="1.4"
                >
                  {z.label}
                </text>
              </g>
            ))}

            {/* Base Muted Edges */}
            {(Object.entries(EDGES) as [keyof typeof EDGES, CubicEdge][]).map(
              ([id, edge]) => (
                <path
                  key={id}
                  d={edgeToSvgPath(edge)}
                  fill="none"
                  stroke="rgba(148, 163, 184, 0.20)"
                  strokeWidth="1.6"
                  strokeDasharray={edge.dashed ? "4 4" : undefined}
                  markerEnd="url(#wf-arrow-muted)"
                />
              ),
            )}

            {/* Highlighted Active Edges */}
            {phase.packets.map((pkt, idx) => {
              const edge: CubicEdge = EDGES[pkt.edge];
              return (
                <path
                  key={`${pkt.edge}-${idx}`}
                  d={edgeToSvgPath(edge)}
                  fill="none"
                  stroke={pkt.color}
                  strokeWidth="2.6"
                  opacity="0.78"
                  strokeDasharray={edge.dashed ? "5 4" : undefined}
                />
              );
            })}

            {/* Architecture Nodes */}
            {NODES.map((n) => {
              const isActive = activeNodeSet.has(n.id);
              return (
                <g key={n.id} opacity={isActive ? 1 : 0.62}>
                  <rect
                    x={n.x}
                    y={n.y}
                    width={n.w}
                    height={n.h}
                    rx="10"
                    fill={
                      isActive
                        ? "rgba(18, 30, 54, 0.98)"
                        : "rgba(15, 23, 42, 0.72)"
                    }
                    stroke={isActive ? n.color : "rgba(148, 163, 184, 0.20)"}
                    strokeWidth={isActive ? 2.4 : 1.3}
                  />
                  <rect
                    x={n.x}
                    y={n.y}
                    width={n.w}
                    height="4"
                    rx="2"
                    fill={n.color}
                    opacity={isActive ? 1 : 0.3}
                  />
                  <text
                    x={n.x + 11}
                    y={n.y + 23}
                    fill="#f8fafc"
                    fontSize="12"
                    fontWeight="800"
                  >
                    {`${n.icon} ${n.title}`}
                  </text>
                  <text
                    x={n.x + 11}
                    y={n.y + 38}
                    fill={n.color}
                    fontSize="9.5"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontWeight="700"
                  >
                    {n.sub}
                  </text>
                  {n.lines.map((line, i) => (
                    <text
                      key={line}
                      x={n.x + 11}
                      y={n.y + 56 + i * 16}
                      fill="#cbd5e1"
                      fontSize="10"
                    >
                      {`• ${line}`}
                    </text>
                  ))}
                </g>
              );
            })}

            {/* Animated Glowing Data Packets */}
            {phase.packets.map((pkt, idx) => {
              if (progress < pkt.t0 || progress > pkt.t1 + 0.08) {
                return null;
              }
              const localT = Math.max(
                0,
                Math.min(1, (progress - pkt.t0) / (pkt.t1 - pkt.t0)),
              );
              const pt = evalCubicBezier(EDGES[pkt.edge], localT);
              const textW = Math.max(54, pkt.label.length * 6.2 + 14);
              const pillX = Math.max(
                6,
                Math.min(1074 - textW, pt.x - textW / 2),
              );
              const pillY = pkt.labelBelow
                ? Math.min(388, pt.y + 10)
                : Math.max(6, pt.y - 24);

              return (
                <g key={`${pkt.edge}-${pkt.label}-${idx}`}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r="9"
                    fill={pkt.color}
                    opacity="0.35"
                    filter="url(#wf-glow)"
                  />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r="5"
                    fill="#ffffff"
                    stroke={pkt.color}
                    strokeWidth="2.5"
                  />
                  <rect
                    x={pillX}
                    y={pillY}
                    width={textW}
                    height="17"
                    rx="8.5"
                    fill="#020617"
                    stroke={pkt.color}
                    strokeWidth="1.3"
                  />
                  <text
                    x={pillX + textW / 2}
                    y={pillY + 11.5}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="9.2"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontWeight="700"
                  >
                    {pkt.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Bottom Live Inspector + Turn Waterfall */}
        <div className="wf-bottom-dock">
          <div className="wf-panel">
            <div className="wf-panel-head">
              <span>Active Backend Execution &amp; Wire Frames</span>
              <span className="wf-panel-badge">{phase.file}</span>
            </div>
            <div className="wf-phase-headline">{phase.headline}</div>
            <div className="wf-wire-box">
              {phase.wireLines.map((line, i) => (
                <div key={i} className="wf-wire-line">
                  <span className={`wf-wire-dir wf-dir-${line.dirKind}`}>
                    {line.dir.padEnd(10, " ")}
                  </span>
                  <span>{line.text}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="wf-panel">
            <div className="wf-panel-head">
              <span>Turn Waterfall (ClickHouse)</span>
              <span className="wf-panel-badge">{phase.wfStatus}</span>
            </div>
            <div className="wf-rows">
              {WATERFALL.map((w) => {
                const completed = phaseIdx > w.minPhase;
                const active = phaseIdx === w.minPhase;
                const widthPct = completed
                  ? w.width
                  : active
                    ? Number((w.width * Math.max(0.15, Math.min(1, progress))).toFixed(1))
                    : 0;
                const msText = completed
                  ? w.ms
                  : active
                    ? progress > 0.7
                      ? w.ms
                      : "running"
                    : "—";

                return (
                  <div key={w.label} className="wf-row">
                    <div className="wf-label">{w.label}</div>
                    <div className="wf-track">
                      <div
                        className="wf-bar"
                        style={{
                          left: `${w.start}%`,
                          width: `${widthPct}%`,
                          background: w.color,
                          opacity: completed || active ? 1 : 0.25,
                        }}
                      />
                    </div>
                    <div
                      className="wf-ms"
                      style={{
                        color: completed
                          ? "#e2e8f0"
                          : active
                            ? w.color
                            : "#64748b",
                      }}
                    >
                      {msText}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Live Resolved Models Footer (shown in interactive browser view, hidden in GIF capture) */}
      {!captureMode && models ? (
        <div className="wf-models-strip" aria-label="Active backend stage models">
          <span>Active Server Models:</span>
          <code>vision: {models.vision}</code>
          <code>planner: {models.planner}</code>
          <code>html5/blueprint: {models.html5}</code>
          <code>followup: {models.followup}</code>
        </div>
      ) : null}
    </main>
  );
}
