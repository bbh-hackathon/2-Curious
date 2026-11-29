// /workflow: animated map of the live pipeline, for demos.
// "Tour" plays the 8 steps. "Run it live" sends a real request over /ws/kid
// and lights each node when its real message arrives, with real timings.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { connectLive, explainLive, newTurnId, onLive, sayLive, sendLive, stopLiveSpeech } from "./live";
import "./workflow.css";

type NodeId =
  | "app"
  | "mic"
  | "ws"
  | "routes"
  | "cache"
  | "gemini"
  | "gradium"
  | "f13"
  | "tavily"
  | "clickhouse"
  | "dash";

interface NodeDef {
  id: NodeId;
  col: 0 | 1 | 2 | 3;
  icon: string;
  title: string;
  file: string;
  lines: string[];
}

const COLS = ["Client", "Fastify server", "AI, voice and drawing", "Telemetry"];

const NODES: NodeDef[] = [
  { id: "app", col: 0, icon: "📱", title: "Kid app", file: "client/src/kid/KidApp.tsx", lines: ["React 19 + Vite", "Explore, Imagine, Paint", "SvgStage: tap any part", "5 mini-games + quiz"] },
  { id: "mic", col: 0, icon: "🎧", title: "Live audio", file: "client/src/kid/live.ts", lines: ["Mic → 24 kHz PCM, 80 ms chunks", "WebAudio PCM player", "One socket, auto reconnect"] },
  { id: "ws", col: 1, icon: "⚡", title: "Live gateway /ws/kid", file: "server/src/live-ws.ts", lines: ["Zod message union", "Turn orchestration + cancel", "Explain cache per session"] },
  { id: "routes", col: 1, icon: "🧩", title: "Kid API", file: "server/src/kids-api.ts", lines: ["understand · facts · draw", "explain · quiz · part-picture", "Model chain + JSON repair"] },
  { id: "cache", col: 1, icon: "💾", title: "F13 picture cache", file: "server/.cache/f13", lines: ["Memory + disk", "Repeat pictures in 0 s"] },
  { id: "gemini", col: 2, icon: "🧠", title: "Google Gemini", file: "@google/genai", lines: ["gemini-3.8-flash first", "Vision, intro, explain, quiz", "Games blueprint"] },
  { id: "gradium", col: 2, icon: "🎙️", title: "Gradium EU voice", file: "WS /api/speech/tts · asr", lines: ["Streaming TTS (PCM)", "Streaming speech-to-text", "45+ voices per language"] },
  { id: "f13", col: 2, icon: "🎨", title: "F13 Espresso", file: "server/src/clients/espresso.ts", lines: ["Labelled SVG + aligned photo", "Reads the kid's photo", "422 simplify · 429 backoff"] },
  { id: "tavily", col: 2, icon: "🌍", title: "Tavily search", file: "kids-api.ts · tavilySearch", lines: ["Real facts with sources", "Shown while F13 draws"] },
  { id: "clickhouse", col: 3, icon: "📊", title: "ClickHouse", file: "server/src/clients/clickhouse.ts", lines: ["pipeline_events per step", "In-memory fallback"] },
  { id: "dash", col: 3, icon: "📈", title: "Live dashboard", file: "/observability · /api/metrics", lines: ["p50 / p95 per provider", "Turn waterfalls"] },
];

type Edge = [NodeId, NodeId, string];

interface Frame {
  dir: "→" | "←" | "⚡";
  who: string;
  text: string;
}

interface StepDef {
  short: string;
  title: string;
  where: string;
  nodes: NodeId[];
  edges: Edge[];
  frames: Frame[];
}

const STEPS: StepDef[] = [
  {
    short: "Socket",
    title: "One live socket for the whole app",
    where: "live.ts · live-ws.ts",
    nodes: ["app", "ws"],
    edges: [
      ["app", "ws", "connect"],
      ["ws", "app", "ready"],
    ],
    frames: [
      { dir: "→", who: "WS /ws/kid", text: "open (auto reconnect with backoff)" },
      { dir: "←", who: "WS /ws/kid", text: '{ "type": "ready", "sessionId": "…" }' },
      { dir: "⚡", who: "fallback", text: "Socket down? Every feature uses the HTTP routes" },
    ],
  },
  {
    short: "Voice in",
    title: "The kid talks: words appear while they speak",
    where: "LiveMic → Gradium ASR WS",
    nodes: ["mic", "ws", "gradium", "app"],
    edges: [
      ["mic", "ws", "PCM 24 kHz"],
      ["ws", "gradium", "audio chunks"],
      ["gradium", "ws", "text"],
      ["ws", "app", "heard"],
    ],
    frames: [
      { dir: "→", who: "WS /ws/kid", text: '{ "type": "listen.chunk", "audio": "<80 ms PCM>" }' },
      { dir: "⚡", who: "Gradium", text: "ASR streams words back while the kid speaks" },
      { dir: "←", who: "WS /ws/kid", text: '{ "type": "heard", "final": false, "text": "how does a…" }' },
    ],
  },
  {
    short: "Understand",
    title: "Gemini understands, Gradium speaks the intro at once",
    where: "kids-api.ts /understand · live-ws.ts streamSpeech",
    nodes: ["app", "ws", "routes", "gemini", "gradium"],
    edges: [
      ["app", "ws", "explore"],
      ["ws", "routes", "understand"],
      ["routes", "gemini", "photo + words"],
      ["gemini", "routes", "JSON"],
      ["ws", "gradium", "intro text"],
      ["gradium", "app", "first sound"],
    ],
    frames: [
      { dir: "→", who: "WS /ws/kid", text: '{ "type": "explore", "text": "a steam train", "imageBase64"?: … }' },
      { dir: "←", who: "Gemini", text: "{ subject, kidTitle, espressoPrompt, intro, searchQuery }" },
      { dir: "⚡", who: "Gradium", text: "TTS streams PCM: the buddy talks in ~0.5 s" },
    ],
  },
  {
    short: "Fan-out",
    title: "No dead air: facts arrive while F13 draws",
    where: "live-ws.ts runExplore",
    nodes: ["app", "ws", "routes", "tavily", "gemini", "f13", "cache"],
    edges: [
      ["routes", "tavily", "search"],
      ["routes", "gemini", "quick facts"],
      ["routes", "cache", "lookup"],
      ["cache", "f13", "miss → draw"],
      ["ws", "app", "facts"],
    ],
    frames: [
      { dir: "⚡", who: "parallel", text: "quick facts (Gemini) ∥ web facts (Tavily) ∥ F13 drawing" },
      { dir: "→", who: "F13", text: 'model "espresso", labels: true, photo: true, image_url: kid photo' },
      { dir: "⚡", who: "guards", text: "422 → simpler prompt · 429 → backoff · 2 drafts race" },
    ],
  },
  {
    short: "Picture",
    title: "The labelled F13 picture becomes tappable",
    where: "SvgStage.tsx",
    nodes: ["f13", "routes", "ws", "app"],
    edges: [
      ["f13", "routes", "SVG + photo"],
      ["routes", "cache", "save"],
      ["ws", "app", "drawing"],
    ],
    frames: [
      { dir: "←", who: "WS /ws/kid", text: '{ "type": "drawing", "data": { svg, labels[], photoBase64 } }' },
      { dir: "⚡", who: "client", text: "<!--part name--> → data-part, DOMPurify, hotspots" },
      { dir: "⚡", who: "client", text: "Drawing ↔ real photo slider, 3D layers, zoom" },
    ],
  },
  {
    short: "Prefetch",
    title: "Before the kid taps, the answers are ready",
    where: "live-ws.ts · explain cache",
    nodes: ["ws", "routes", "gemini", "f13"],
    edges: [
      ["routes", "gemini", "explain ×5 · quiz · games"],
      ["routes", "f13", "2 part pictures"],
      ["ws", "app", "explained · quiz · games"],
    ],
    frames: [
      { dir: "⚡", who: "parallel", text: "explain first 5 parts ∥ quiz clues ∥ games blueprint" },
      { dir: "→", who: "F13", text: "draw 2 parts alone → picture rounds in the quiz" },
      { dir: "←", who: "WS /ws/kid", text: '{ "type": "games", "blueprint": { hotspots, tour, quiz } }' },
    ],
  },
  {
    short: "Tap",
    title: "Tap a part: answer from cache, voice streams",
    where: "explainLive · sayLive",
    nodes: ["app", "ws", "gradium"],
    edges: [
      ["app", "ws", "explain"],
      ["ws", "app", "cached answer"],
      ["ws", "gradium", "say"],
      ["gradium", "app", "PCM"],
    ],
    frames: [
      { dir: "→", who: "WS /ws/kid", text: '{ "type": "explain", "part": "boiler", "depth": "basic" }' },
      { dir: "←", who: "cache", text: "answer in ~50 ms (no model call)" },
      { dir: "⚡", who: "Gradium", text: "streamed voice: first sound in ~0.5 s" },
    ],
  },
  {
    short: "Telemetry",
    title: "Every step is measured, without blocking",
    where: "onResponse hook · recordPipelineEvent",
    nodes: ["ws", "routes", "clickhouse", "dash"],
    edges: [
      ["routes", "clickhouse", "span"],
      ["ws", "clickhouse", "voice spans"],
      ["clickhouse", "dash", "/api/metrics"],
    ],
    frames: [
      { dir: "⚡", who: "async", text: "recordPipelineEvent(stage, provider, model, latencyMs)" },
      { dir: "→", who: "ClickHouse", text: "pipeline_events (memory fallback when offline)" },
      { dir: "←", who: "REST", text: "GET /api/metrics → p50 / p95 + waterfalls on /observability" },
    ],
  },
];

// Waterfall rows (real timings in live mode)
const ROWS: { key: string; label: string; who: string }[] = [
  { key: "understand", label: "understand", who: "gemini" },
  { key: "voice", label: "intro voice · first sound", who: "gradium" },
  { key: "quick", label: "quick facts", who: "gemini" },
  { key: "web", label: "web facts", who: "tavily" },
  { key: "draw", label: "labelled picture", who: "f13" },
  { key: "explain", label: "explain 5 parts", who: "gemini" },
  { key: "quiz", label: "quiz clues", who: "gemini" },
  { key: "pics", label: "part pictures", who: "f13" },
  { key: "tap", label: "tap → answer", who: "cache" },
  { key: "tapvoice", label: "tap → first sound", who: "gradium" },
  { key: "games", label: "games blueprint", who: "gemini" },
];

type Mark = { start: number; end?: number; note?: string };

// Which step each live message belongs to
const STEP_OF: Record<string, number> = { understand: 2, voice: 2, quick: 3, web: 3, draw: 4, explain: 5, quiz: 5, pics: 5, games: 5, tap: 6, tapvoice: 6 };

function fmt(ms?: number): string {
  if (ms === undefined) return "";
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

interface Metric {
  stage: string;
  provider: string;
  count: number;
  p50Ms: number;
  p95Ms: number;
}

export function Workflow() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [subject, setSubject] = useState("a steam train");
  const [running, setRunning] = useState(false);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [now, setNow] = useState(0);
  const [svg, setSvg] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [tapPart, setTapPart] = useState("");
  const [heard, setHeard] = useState("");
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [live, setLive] = useState(false);
  const t0 = useRef(0);
  const offRef = useRef<(() => void) | null>(null);

  // ------------------------------------------------------------ tour mode
  useEffect(() => {
    if (!playing || running) return;
    const t = setTimeout(() => setStep((s) => (s + 1) % STEPS.length), 4200);
    return () => clearTimeout(t);
  }, [playing, running, step]);

  useEffect(() => {
    void connectLive().then(setLive);
    const off = onLive((m) => {
      if (m.type === "ready") setLive(true);
      if (m.type === "closed") setLive(false);
    });
    const load = () =>
      fetch("/api/metrics")
        .then((r) => r.json())
        .then((j: { stageLatencies?: Metric[] }) => setMetrics(j.stageLatencies ?? []))
        .catch(() => undefined);
    void load();
    const iv = setInterval(load, 10000);
    return () => {
      off();
      clearInterval(iv);
      offRef.current?.();
      stopLiveSpeech();
    };
  }, []);

  // Clock for running bars
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => setNow(performance.now() - t0.current), 100);
    return () => clearInterval(iv);
  }, [running]);

  // ------------------------------------------------------------ live mode
  const runLive = useCallback(async () => {
    offRef.current?.();
    stopLiveSpeech();
    setPlaying(false);
    setRunning(true);
    setMarks({});
    setSvg(null);
    setTitle("");
    setTapPart("");
    setHeard("");
    setStep(0);
    t0.current = performance.now();
    const at = () => performance.now() - t0.current;
    const begin = (k: string, note?: string) => setMarks((m) => (m[k] ? m : { ...m, [k]: { start: at(), note } }));
    const end = (k: string, note?: string) =>
      setMarks((m) => ({ ...m, [k]: { start: m[k]?.start ?? at(), end: at(), note: note ?? m[k]?.note } }));
    const go = (s: number) => setStep((cur) => Math.max(cur, s));

    const ok = await connectLive(3000);
    if (!ok) {
      setRunning(false);
      setHeard("The live socket is not open. Start the server and try again.");
      return;
    }
    go(1);
    setHeard(`"${subject}"`);
    await new Promise((r) => setTimeout(r, 700));
    go(2);

    const turnId = newTurnId();
    let explained = 0;
    let pics = 0;
    let labels: string[] = [];
    let tapped = false;
    let gamesDone = false;
    let tapDone = false;
    let subj = subject;
    const finish = () => {
      if (!gamesDone || !tapDone) return;
      go(7);
      setRunning(false);
      setNow(at());
      void fetch("/api/metrics")
        .then((r) => r.json())
        .then((j: { stageLatencies?: Metric[] }) => setMetrics(j.stageLatencies ?? []))
        .catch(() => undefined);
    };
    const doTap = async () => {
      if (tapped || !labels.length) return;
      tapped = true;
      const part = labels[0]!;
      setTapPart(part);
      go(6);
      begin("tap");
      try {
        const ex = await explainLive<{ title: string; explanation: string; analogy: string }>(turnId, subj, part, "basic", "en");
        end("tap", part);
        begin("tapvoice");
        await sayLive(`${ex.title}. ${ex.explanation}`, "en", () => undefined).then((r) => end("tapvoice", r === "started" ? "streaming" : "failed"));
      } catch {
        end("tap", "failed");
      }
      tapDone = true;
      finish();
    };

    const off = onLive((m) => {
      if (m.turnId !== turnId) return;
      switch (m.type) {
        case "understood": {
          const u = m.data as { kidTitle: string; intro: string; subject: string };
          end("understand");
          subj = u.subject;
          begin("web");
          setTitle(u.kidTitle);
          begin("voice");
          void sayLive(u.intro, "en", () => undefined).then((r) => end("voice", r === "started" ? "streaming" : "failed"));
          break;
        }
        case "step":
          if (m.stage === "draw" && m.state === "run") {
            begin("draw");
            go(3);
          }
          break;
        case "facts":
          if (m.kind === "quick") end("quick");
          else end("web");
          break;
        case "drawing": {
          const d = m.data as { svg: string; labels: string[] };
          end("draw", `${d.labels.length} parts`);
          labels = d.labels;
          setSvg(d.svg);
          go(4);
          begin("explain");
          begin("quiz");
          begin("pics");
          begin("games");
          setTimeout(() => go(5), 1800);
          break;
        }
        case "explained":
          explained++;
          if (explained >= Math.min(5, labels.length)) {
            end("explain", `${explained} ready`);
            setTimeout(() => void doTap(), 1500);
          }
          break;
        case "quiz":
          end("quiz");
          break;
        case "picture":
          pics++;
          if (pics >= 2) end("pics", "2 drawings");
          break;
        case "games":
          end("games");
          gamesDone = true;
          finish();
          break;
        case "error":
          if (m.stage === "understand" || m.stage === "draw") {
            end(m.stage === "draw" ? "draw" : "understand", "failed");
            setRunning(false);
          }
          break;
      }
    });
    offRef.current = off;
    begin("understand");
    begin("quick");
    sendLive({ type: "explore", turnId, text: subject, language: "en" });
    // Games are optional; stop waiting after 90 s
    setTimeout(() => {
      gamesDone = true;
      finish();
    }, 90000);
  }, [subject]);

  // ------------------------------------------------------------ edges
  const wrapRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Partial<Record<NodeId, HTMLDivElement | null>>>({});
  const [geo, setGeo] = useState<{ w: number; h: number; rects: Partial<Record<NodeId, DOMRect>> }>({ w: 0, h: 0, rects: {} });

  const measure = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const base = wrap.getBoundingClientRect();
    const rects: Partial<Record<NodeId, DOMRect>> = {};
    for (const n of NODES) {
      const el = nodeRefs.current[n.id];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      rects[n.id] = new DOMRect(r.x - base.x, r.y - base.y, r.width, r.height);
    }
    setGeo({ w: base.width, h: base.height, rects });
  }, []);

  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (wrapRef.current) ro.observe(wrapRef.current);
    for (const el of Object.values(nodeRefs.current)) if (el) ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  // Re-measure when the step changes and after web fonts load (cards change size).
  useEffect(() => {
    const t = setTimeout(measure, 60);
    return () => clearTimeout(t);
  }, [step, svg, measure]);
  useEffect(() => {
    void document.fonts?.ready.then(measure);
  }, [measure]);

  const colOf = useMemo(() => Object.fromEntries(NODES.map((n) => [n.id, n.col])) as Record<NodeId, number>, []);

  const pathFor = useCallback(
    (a: NodeId, b: NodeId): { d: string; mx: number; my: number } | null => {
      const ra = geo.rects[a];
      const rb = geo.rects[b];
      if (!ra || !rb) return null;
      let x1: number, y1: number, x2: number, y2: number, d: string;
      if (colOf[a] === colOf[b]) {
        const down = ra.y < rb.y;
        x1 = ra.x + ra.width * (down ? 0.62 : 0.38);
        y1 = down ? ra.bottom : ra.y;
        x2 = rb.x + rb.width * (down ? 0.62 : 0.38);
        y2 = down ? rb.y : rb.bottom;
        d = `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`;
      } else {
        const right = colOf[a] < colOf[b];
        x1 = right ? ra.right : ra.x;
        y1 = ra.y + ra.height / 2;
        x2 = right ? rb.x : rb.right;
        y2 = rb.y + rb.height / 2;
        const dx = Math.max(40, Math.abs(x2 - x1) / 2);
        d = `M${x1},${y1} C${x1 + (right ? dx : -dx)},${y1} ${x2 + (right ? -dx : dx)},${y2} ${x2},${y2}`;
      }
      return { d, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
    },
    [geo, colOf],
  );

  const allEdges = useMemo(() => {
    const seen = new Set<string>();
    const out: [NodeId, NodeId][] = [];
    for (const s of STEPS)
      for (const [a, b] of s.edges) {
        const k = [a, b].sort().join("-");
        if (!seen.has(k)) {
          seen.add(k);
          out.push([a, b]);
        }
      }
    return out;
  }, []);

  const cur = STEPS[step]!;
  const span = Math.max(now, ...Object.values(marks).map((m) => m.end ?? 0), 1000);
  const stepMs = (k: string) => {
    const m = marks[k];
    if (!m) return undefined;
    return (m.end ?? now) - m.start;
  };
  const stepsDone = new Set(Object.entries(marks).filter(([, m]) => m.end !== undefined).map(([k]) => STEP_OF[k] ?? -1));

  return (
    <div className="wf">
      <header className="wf-top">
        <a className="wf-brand" href="/">
          <span className="wf-logo">🔭</span> Curious Minds
          <span className={`wf-dot ${live ? "on" : ""}`} title={live ? "Live socket open" : "Live socket closed"} />
        </a>
        <nav className="wf-nav">
          <a href="/">Play</a>
          <a href="/workflow" className="on">
            Workflow
          </a>
          <a href="/observability">Metrics</a>
        </nav>
      </header>

      <main className="wf-main">
        <section className="wf-panel">
          <div className="wf-head">
            <h1>
              <span className="wf-bolt">⚡</span> Curious Minds: <em>live pipeline</em>
            </h1>
            <div className="wf-controls">
              <button onClick={() => setStep((s) => (s + STEPS.length - 1) % STEPS.length)} aria-label="Previous step" disabled={running}>
                ‹
              </button>
              <button onClick={() => setPlaying((p) => !p)} disabled={running}>
                {playing && !running ? "❚❚ Pause" : "▶ Tour"}
              </button>
              <button onClick={() => setStep((s) => (s + 1) % STEPS.length)} aria-label="Next step" disabled={running}>
                ›
              </button>
              <form
                className="wf-run"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!running) void runLive();
                }}
              >
                <input value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="What to explore" disabled={running} />
                <button type="submit" className="wf-go" disabled={running || !subject.trim()}>
                  {running ? <i className="wf-spin" /> : "●"} {running ? `Live ${fmt(now)}` : "Run it live"}
                </button>
              </form>
            </div>
          </div>

          <div className="wf-tabs" role="tablist">
            {STEPS.map((s, i) => (
              <button
                key={s.short}
                role="tab"
                aria-selected={i === step}
                className={`${i === step ? "on" : ""} ${stepsDone.has(i) ? "done" : ""}`}
                onClick={() => {
                  setPlaying(false);
                  setStep(i);
                }}
              >
                <b>{String(i + 1).padStart(2, "0")}</b> {s.short}
              </button>
            ))}
          </div>

          <div className="wf-map" ref={wrapRef}>
            <svg className="wf-edges" width={geo.w} height={geo.h} aria-hidden="true">
              <defs>
                <marker id="wf-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill="#7dd3fc" />
                </marker>
              </defs>
              {allEdges.map(([a, b]) => {
                const p = pathFor(a, b);
                return p ? <path key={`${a}-${b}`} d={p.d} className="wf-edge-bg" /> : null;
              })}
              {cur.edges.map(([a, b], i) => {
                const p = pathFor(a, b);
                if (!p) return null;
                return (
                  <g key={`${step}-${a}-${b}`}>
                    <path id={`wf-p-${step}-${i}`} d={p.d} className="wf-edge-on" markerEnd="url(#wf-arrow)" style={{ animationDelay: `${i * 0.18}s` }} />
                    <circle r="4.5" className="wf-pulse">
                      <animateMotion dur="1.6s" repeatCount="indefinite" begin={`${i * 0.18}s`}>
                        <mpath href={`#wf-p-${step}-${i}`} />
                      </animateMotion>
                    </circle>
                  </g>
                );
              })}
            </svg>
            {COLS.map((c, ci) => (
              <div className={`wf-col c${ci}`} key={c}>
                <h2>{c}</h2>
                {NODES.filter((n) => n.col === ci).map((n) => (
                  <div
                    key={n.id}
                    ref={(el) => {
                      nodeRefs.current[n.id] = el;
                    }}
                    className={`wf-node n-${n.id} ${cur.nodes.includes(n.id) ? "on" : ""}`}
                  >
                    <div className="wf-node-t">
                      <span>{n.icon}</span> {n.title}
                    </div>
                    <code>{n.file}</code>
                    <ul>
                      {n.lines.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ))}
            {cur.edges.map(([a, b, label], i) => {
              const p = pathFor(a, b);
              return p ? (
                <span key={`${step}-l-${i}`} className="wf-chip" style={{ left: p.mx, top: p.my, animationDelay: `${i * 0.18}s` }}>
                  {label}
                </span>
              ) : null;
            })}
          </div>

          <div className="wf-bottom">
            <div className="wf-box wf-frames">
              <div className="wf-box-h">
                <span>Wire frames</span>
                <code>{cur.where}</code>
              </div>
              <h3 key={step}>
                {step + 1}. {cur.title}
              </h3>
              <div className="wf-lines">
                {cur.frames.map((f, i) => (
                  <div key={`${step}-${i}`} className={`wf-line d-${f.dir === "⚡" ? "par" : f.dir === "→" ? "out" : "in"}`} style={{ animationDelay: `${i * 0.25}s` }}>
                    <span className="wf-dir">{f.dir}</span>
                    <span className="wf-who">{f.who}</span>
                    <span className="wf-txt">{f.text}</span>
                  </div>
                ))}
              </div>
              {svg || heard ? (
                <div className="wf-result">
                  {svg ? <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={`F13 picture of ${title || subject}`} /> : <div className="wf-ph">F13 is drawing…</div>}
                  <div>
                    <strong>{title || heard}</strong>
                    {tapPart ? <p>Tapped part: {tapPart}</p> : null}
                    <p className="wf-muted">Real result from this run</p>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="wf-box wf-fall">
              <div className="wf-box-h">
                <span>Turn waterfall</span>
                <span className="wf-tag">{running ? "Live run" : Object.keys(marks).length ? "Last live run" : "Run it live to measure"}</span>
              </div>
              {ROWS.map((r) => {
                const m = marks[r.key];
                const ms = stepMs(r.key);
                const left = m ? (m.start / span) * 100 : 0;
                const width = m ? Math.max(0.8, (((m.end ?? now) - m.start) / span) * 100) : 0;
                return (
                  <div className={`wf-row ${m && m.end === undefined ? "run" : ""} ${m?.note === "failed" ? "fail" : ""}`} key={r.key}>
                    <span className="wf-row-l">
                      {r.label} <i>({r.who})</i>
                    </span>
                    <span className="wf-track">{m ? <span className={`wf-bar w-${r.who}`} style={{ left: `${left}%`, width: `${width}%` }} /> : null}</span>
                    <span className="wf-ms">{m ? (m.end === undefined ? "running" : fmt(ms)) : "—"}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="wf-metrics">
            <span>Measured on this server (p50):</span>
            {metrics.length ? (
              metrics.slice(0, 10).map((m) => (
                <code key={`${m.stage}-${m.provider}`}>
                  {m.stage} · {m.provider}: {fmt(m.p50Ms)}
                </code>
              ))
            ) : (
              <code>no data yet</code>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
