import confetti from "canvas-confetti";
import DOMPurify from "dompurify";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  downloadSvgAsPng,
  sfx,
  shuffle,
  shuffledDailyFacts,
  speak,
  stopSpeaking,
  svgToImage,
  VoiceInput,
  type DirectorPlan,
  type Drawing,
  type FunFact,
  type Invention,
  type PicKind,
} from "./lib";
import { SvgStage } from "./SvgStage";
import "./imagine.css";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Version {
  request: string;
  summary?: string;
  status: "drawing" | "done" | "fail";
  drawing?: Drawing;
}

interface Sheet {
  kind: PicKind;
  title: string;
  why: string;
  versions: Version[];
  active: number;
}

export interface OpenPicture {
  subject: string;
  title: string;
  emoji: string;
  intro: string;
  request: string;
  drawing: Drawing;
}

interface Props {
  language: string;
  autoSpeak: boolean;
  onXp: (n: number, why: string) => void;
  onToast: (t: string) => void;
  onExplore: (p: OpenPicture) => void;
  onPaint: (svg: string, title: string) => void;
}

const KIND_LABEL: Record<PicKind, { emoji: string; name: string }> = {
  drawing: { emoji: "✏️", name: "Drawing" },
  diagram: { emoji: "🔬", name: "Diagram" },
  chart: { emoji: "📊", name: "Chart" },
  map: { emoji: "🗺️", name: "Map" },
};

const WISHES = [
  { emoji: "🐉", text: "a dragon that is also a fire truck" },
  { emoji: "🌋", text: "why do volcanoes go boom" },
  { emoji: "🫀", text: "what is inside my body" },
  { emoji: "🪐", text: "how big are the planets" },
  { emoji: "🦕", text: "where did dinosaurs live" },
  { emoji: "🚀", text: "how a rocket gets to space" },
];

const REMIXES: Record<PicKind, { emoji: string; text: string }[]> = {
  drawing: [
    { emoji: "🌊", text: "put it underwater" },
    { emoji: "🌙", text: "make it night time" },
    { emoji: "🚀", text: "send it to space" },
    { emoji: "🔍", text: "show the inside" },
    { emoji: "🌈", text: "make it rainbow coloured" },
    { emoji: "🦖", text: "add a dinosaur" },
  ],
  diagram: [
    { emoji: "🏷️", text: "label more parts" },
    { emoji: "🧒", text: "make it simpler" },
    { emoji: "🔍", text: "zoom into the middle part" },
    { emoji: "🔄", text: "show it from the side" },
  ],
  chart: [
    { emoji: "🥧", text: "show it as a pie chart" },
    { emoji: "📊", text: "show it as a bar chart" },
    { emoji: "➕", text: "add more items" },
    { emoji: "⏳", text: "make it a timeline" },
  ],
  map: [
    { emoji: "🏙️", text: "mark the capital cities" },
    { emoji: "🌍", text: "show the whole world" },
    { emoji: "🏞️", text: "add the big rivers" },
    { emoji: "🔍", text: "zoom in closer" },
  ],
};

const THINGS = [
  "🚲 a bicycle", "✈️ an aeroplane", "☂️ an umbrella", "🤖 a robot", "🚁 a helicopter", "🛹 a skateboard",
  "🐙 an octopus", "🚜 a tractor", "🎈 a hot air balloon", "🚀 a rocket", "👟 a sneaker", "🐢 a turtle",
];
const thingText = (t: string) => t.replace(/^\S+\s/, "");
const thingEmoji = (t: string) => t.split(" ")[0] ?? "✨";

const clean = (svg: string) => DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } });

/** Split text into plain / highlighted pieces for the translation card. */
function highlight(text: string, added: string[]): { t: string; mark: boolean }[] {
  const words = added.map((a) => a.trim()).filter((a) => a.length > 2);
  if (!words.length) return [{ t: text, mark: false }];
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(re).filter(Boolean).map((t) => ({ t, mark: words.some((w) => w.toLowerCase() === t.toLowerCase()) }));
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

function MicButton({ language, onText, onToast, small }: { language: string; onText: (t: string) => void; onToast: (t: string) => void; small?: boolean }) {
  const voice = useRef(new VoiceInput());
  const [state, setState] = useState<"idle" | "rec" | "busy">("idle");
  const [level, setLevel] = useState(0);
  const toggle = async () => {
    if (state === "busy") return;
    if (state === "idle") {
      try {
        stopSpeaking();
        await voice.current.start(setLevel);
        setState("rec");
        sfx("tick");
      } catch {
        onToast("Allow the microphone to talk to me 🎤");
      }
      return;
    }
    setState("busy");
    try {
      const t = await voice.current.stop(language);
      if (t) onText(t);
      else onToast("I did not hear any words. Try again?");
    } catch {
      onToast("I could not hear that. Try again?");
    } finally {
      setState("idle");
      setLevel(0);
    }
  };
  return (
    <button
      type="button"
      className={`mic ${small ? "mic-sm" : ""} ${state === "rec" ? "rec" : ""}`}
      onClick={() => void toggle()}
      style={{ ["--lvl" as string]: String(level) }}
      aria-label={state === "rec" ? "Stop recording" : "Speak"}
      title={state === "rec" ? "Tap to stop" : "Speak"}
    >
      {state === "busy" ? <i className="spin" /> : state === "rec" ? "■" : "🎤"}
    </button>
  );
}

function SheetThumb({ sheet, index, onOpen }: { sheet: Sheet; index: number; onOpen: () => void }) {
  const v = sheet.versions[sheet.active];
  const k = KIND_LABEL[sheet.kind];
  return (
    <button className={`sheet sheet-${v?.status ?? "drawing"}`} style={{ ["--tilt" as string]: `${[-1.2, 0.8, -0.5][index % 3]}deg` }} onClick={onOpen} disabled={v?.status !== "done"}>
      <span className="sheet-kind">
        {k.emoji} {k.name}
      </span>
      <div className="sheet-pic">
        {v?.status === "done" && v.drawing ? (
          <div className="sheet-svg" dangerouslySetInnerHTML={{ __html: clean(v.drawing.svg) }} />
        ) : v?.status === "fail" ? (
          <div className="sheet-wait">
            <span>🙈</span>
            <small>This one did not work</small>
          </div>
        ) : (
          <div className="sheet-wait">
            <span className="pencil">✏️</span>
            <small>Drawing…</small>
          </div>
        )}
      </div>
      <strong>{sheet.title}</strong>
      <small className="sheet-why">{sheet.why}</small>
      {sheet.versions.length > 1 ? <span className="sheet-ver">{sheet.versions.length} versions</span> : null}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ImagineStudio({ language, autoSpeak, onXp, onToast, onExplore, onPaint }: Props) {
  const [mode, setMode] = useState<"wish" | "invent">("wish");

  // Wish flow
  const [wish, setWish] = useState("");
  const [stage, setStage] = useState<"input" | "thinking" | "choose" | "board">("input");
  const [plan, setPlan] = useState<DirectorPlan | null>(null);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [remixText, setRemixText] = useState("");
  const [remixing, setRemixing] = useState(false);
  const [facts, setFacts] = useState<FunFact[]>(shuffledDailyFacts);
  const [factIdx, setFactIdx] = useState(0);
  const [typed, setTyped] = useState(0);
  const runRef = useRef(0);

  // Invent flow
  const [thingA, setThingA] = useState(THINGS[0] as string);
  const [thingB, setThingB] = useState(THINGS[1] as string);
  const [inv, setInv] = useState<Invention | null>(null);
  const [invDrawing, setInvDrawing] = useState<Drawing | null>(null);
  const [invState, setInvState] = useState<"idle" | "thinking" | "drawing" | "done" | "fail">("idle");
  const [inventor, setInventor] = useState("");
  const invNo = useMemo(() => String(Math.floor(1000 + Math.random() * 9000)), [inv]);

  const anyDrawing =
    stage === "thinking" || sheets.some((s) => s.versions[s.active]?.status === "drawing") || invState === "drawing" || invState === "thinking";

  useEffect(() => {
    if (!anyDrawing || facts.length < 2) return;
    const t = setInterval(() => setFactIdx((i) => (i + 1) % facts.length), 5000);
    return () => clearInterval(t);
  }, [anyDrawing, facts]);

  // Typewriter for the translation card
  const totalChars = useMemo(() => (plan ? plan.pictures.reduce((n, p) => n + p.request.length, 0) : 0), [plan]);
  useEffect(() => {
    if (stage !== "board" || !plan) return;
    setTyped(0);
    const t = setInterval(() => setTyped((n) => (n >= totalChars ? n : n + 3)), 16);
    return () => clearInterval(t);
  }, [stage, plan, totalChars]);

  // ------------------------------------------------------------ wish
  const loadFacts = (subject: string, id: number) => {
    api
      .facts(subject, "", language, true)
      .then((r) => id === runRef.current && r.facts.length && (setFacts(r.facts), setFactIdx(0)))
      .catch(() => undefined);
  };

  const drawSheet = async (i: number, versionIdx: number, request: string, kind: PicKind, id: number, delay: number) => {
    await new Promise((r) => setTimeout(r, delay));
    try {
      const d = await api.drawKind(request, language, kind, i === 0 && kind === "drawing" && versionIdx === 0 ? 2 : 1);
      if (id !== runRef.current) return;
      setSheets((ss) =>
        ss.map((s, j) =>
          j === i ? { ...s, versions: s.versions.map((v, k) => (k === versionIdx ? { ...v, status: "done", drawing: d } : v)) } : s,
        ),
      );
      sfx("pop");
      onXp(5, `New picture: ${KIND_LABEL[kind].name.toLowerCase()}`);
    } catch {
      if (id !== runRef.current) return;
      setSheets((ss) =>
        ss.map((s, j) => (j === i ? { ...s, versions: s.versions.map((v, k) => (k === versionIdx ? { ...v, status: "fail" } : v)) } : s)),
      );
    }
  };

  const buildBoard = (p: DirectorPlan, id: number) => {
    setPlan(p);
    setStage("board");
    const ss: Sheet[] = p.pictures.map((pic) => ({
      kind: pic.kind,
      title: pic.title,
      why: pic.why,
      versions: [{ request: pic.request, status: "drawing" }],
      active: 0,
    }));
    setSheets(ss);
    p.pictures.forEach((pic, i) => void drawSheet(i, 0, pic.request, pic.kind, id, i * 700));
    if (autoSpeak) void speak(p.understood, language);
    loadFacts(p.subject, id);
  };

  const makeWish = async (text?: string) => {
    const w = (text ?? wish).trim();
    if (!w) {
      onToast("Tell me your idea first ✨");
      return;
    }
    setWish(w);
    const id = ++runRef.current;
    stopSpeaking();
    sfx("whoosh");
    setStage("thinking");
    setPlan(null);
    setSheets([]);
    setOpenIdx(null);
    setFacts(shuffledDailyFacts());
    setFactIdx(0);
    try {
      const p = await api.direct(w, language);
      if (id !== runRef.current) return;
      onXp(10, "Big idea!");
      if (p.question.needed && p.question.options.length >= 2) {
        setPlan(p);
        setStage("choose");
        if (autoSpeak) void speak(p.question.text, language);
        loadFacts(p.subject, id);
        return;
      }
      buildBoard(p, id);
    } catch {
      if (id !== runRef.current) return;
      setStage("input");
      onToast("Hmm, I could not understand that idea. Try other words?");
    }
  };

  const choose = async (meaning: string | null) => {
    if (!plan) return;
    const id = ++runRef.current;
    stopSpeaking();
    sfx("pop");
    if (!meaning) {
      buildBoard(plan, id);
      return;
    }
    setStage("thinking");
    try {
      const p = await api.direct(wish, language, meaning);
      if (id !== runRef.current) return;
      buildBoard(p, id);
    } catch {
      buildBoard(plan, id);
    }
  };

  const remix = async (change: string) => {
    if (openIdx === null) return;
    const sheet = sheets[openIdx];
    const cur = sheet?.versions[sheet.active];
    if (!sheet || !cur || !change.trim()) return;
    setRemixing(true);
    stopSpeaking();
    const id = runRef.current;
    try {
      const r = await api.remix(cur.request, sheet.kind, change.trim(), language);
      const vIdx = sheet.versions.length;
      const i = openIdx;
      setSheets((ss) =>
        ss.map((s, j) => (j === i ? { ...s, versions: [...s.versions, { request: r.request, summary: `${r.emoji} ${r.summary}`, status: "drawing" }], active: vIdx } : s)),
      );
      setRemixText("");
      onXp(10, "Remix!");
      if (autoSpeak) void speak(r.summary, language);
      await drawSheet(i, vIdx, r.request, sheet.kind, id, 0);
    } catch {
      onToast("That change did not work. Try other words?");
    } finally {
      setRemixing(false);
    }
  };

  const newWish = () => {
    runRef.current++;
    stopSpeaking();
    setStage("input");
    setPlan(null);
    setSheets([]);
    setOpenIdx(null);
    setWish("");
  };

  // ------------------------------------------------------------ invent
  // Start designing + drawing as soon as two things are picked, so the
  // picture is often ready (or nearly) when the kid taps "Invent it".
  type InventJob = { started: number; plan: Promise<{ request: string }>; draw: Promise<Drawing> };
  const jobs = useRef(new Map<string, InventJob>());
  const [jobStart, setJobStart] = useState(0);
  const [blueprint, setBlueprint] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const startJob = (A: string, B: string): InventJob => {
    const key = `${A}|${B}|${language}`;
    const old = jobs.current.get(key);
    if (old) return old;
    const plan = api.inventPlan(A, B);
    const draw = plan.then((p) => api.drawKind(p.request, language, "drawing", 1, false));
    const job: InventJob = { started: Date.now(), plan, draw };
    draw.catch(() => jobs.current.delete(key));
    jobs.current.set(key, job);
    return job;
  };

  useEffect(() => {
    if (mode !== "invent" || thingA === thingB || invState === "thinking" || invState === "drawing") return;
    const t = setTimeout(() => startJob(thingText(thingA), thingText(thingB)), 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, thingA, thingB, language]);

  useEffect(() => {
    if (invState !== "drawing") return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [invState]);

  const invent = async () => {
    if (thingA === thingB) {
      onToast("Pick two different things to mix!");
      return;
    }
    const id = ++runRef.current;
    stopSpeaking();
    sfx("whoosh");
    setInv(null);
    setInvDrawing(null);
    setBlueprint(null);
    setInvState("thinking");
    setFacts(shuffledDailyFacts());
    const A = thingText(thingA);
    const B = thingText(thingB);
    try {
      const job = startJob(A, B);
      setJobStart(job.started);
      const plan = await job.plan;
      if (id !== runRef.current) return;
      setInv({ name: "", emoji: "🛠️", tagline: "", request: plan.request, story: "", parts: [] });
      setInvState("drawing");
      // The card text is written while F13 finishes the drawing.
      api
        .inventCard(A, B, plan.request, language)
        .then((card) => {
          if (id !== runRef.current) return;
          setInv(card);
          if (autoSpeak) void speak(`${card.name}! ${card.tagline}`, language);
          // F13 draws diagrams in ~2 s: show a blueprint while the full drawing is made.
          api
            .drawKind(`mind map of the ${card.name} invention: ${card.parts.map((x) => x.name).join(", ")}`, language, "chart", 1, false)
            .then((bp) => id === runRef.current && setBlueprint(bp.svg))
            .catch(() => undefined);
        })
        .catch(() => undefined);
      const d = await job.draw;
      if (id !== runRef.current) return;
      setInvDrawing(d);
      setInvState("done");
      sfx("fanfare");
      confetti({ particleCount: 160, spread: 110, origin: { y: 0.4 } });
      onXp(30, `Invented: ${A} + ${B}`);
    } catch {
      if (id !== runRef.current) return;
      jobs.current.delete(`${A}|${B}|${language}`);
      setInvState("fail");
    }
  };

  const surprise = () => {
    const [a, b] = shuffle(THINGS);
    setThingA(a as string);
    setThingB(b as string);
    sfx("tick");
  };

  const downloadCard = async () => {
    if (!inv || !invDrawing) return;
    const W = 1200;
    const H = 1600;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const ink = "#18233d";
    ctx.fillStyle = "#fff3cf";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 8;
    ctx.strokeRect(30, 30, W - 60, H - 60);
    ctx.fillStyle = ink;
    ctx.font = "700 30px 'Bricolage Grotesque', sans-serif";
    ctx.fillText(`INVENTION No. ${invNo}`, 80, 110);
    ctx.font = "800 76px 'Bricolage Grotesque', sans-serif";
    ctx.fillText(`${inv.name}`, 80, 200);
    ctx.font = "400 34px 'Atkinson Hyperlegible', sans-serif";
    ctx.fillStyle = "#4a5674";
    ctx.fillText(inv.tagline.slice(0, 70), 80, 255);
    ctx.fillStyle = "#fff";
    ctx.fillRect(80, 300, W - 160, 700);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    ctx.strokeRect(80, 300, W - 160, 700);
    try {
      const img = await svgToImage(clean(invDrawing.svg));
      const s = Math.min((W - 220) / img.width, 640 / img.height);
      ctx.drawImage(img, (W - img.width * s) / 2, 330 + (640 - img.height * s) / 2, img.width * s, img.height * s);
    } catch {
      /* picture optional */
    }
    const wrap = (text: string, maxW: number): string[] => {
      const words = text.split(/\s+/);
      const lines: string[] = [];
      let line = "";
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width > maxW && line) {
          lines.push(line);
          line = w;
        } else line = test;
      }
      if (line) lines.push(line);
      return lines.slice(0, 2);
    };
    ctx.fillStyle = ink;
    ctx.font = "800 40px 'Bricolage Grotesque', sans-serif";
    ctx.fillText("How it works", 80, 1070);
    const colW = (W - 160 - 40) / 2;
    inv.parts.slice(0, 6).forEach((p, i) => {
      const x = 80 + (i % 2) * (colW + 40);
      const y = 1130 + Math.floor(i / 2) * 120;
      ctx.fillStyle = ink;
      ctx.font = "700 28px 'Bricolage Grotesque', sans-serif";
      ctx.fillText(wrap(p.name, colW)[0] ?? p.name, x, y);
      ctx.font = "400 24px 'Atkinson Hyperlegible', sans-serif";
      ctx.fillStyle = "#4a5674";
      wrap(p.job, colW).forEach((l, k) => ctx.fillText(l, x, y + 34 + k * 30));
    });
    ctx.fillStyle = ink;
    ctx.font = "700 30px 'Bricolage Grotesque', sans-serif";
    ctx.fillText(`Inventor: ${inventor || "________"}`, 80, H - 80);
    ctx.textAlign = "right";
    ctx.fillText(new Date().toLocaleDateString(), W - 80, H - 80);
    const a = document.createElement("a");
    a.href = c.toDataURL("image/png");
    a.download = `${inv.name.replace(/[^\w-]+/g, "-").toLowerCase()}-invention.png`;
    a.click();
    sfx("ding");
  };

  // ------------------------------------------------------------ render helpers
  const fact = facts[factIdx];
  const openSheet = openIdx !== null ? sheets[openIdx] : undefined;
  const openVer = openSheet?.versions[openSheet.active];

  const toExplore = (sheet: Sheet, v: Version) => {
    if (!plan || !v.drawing) return;
    onExplore({ subject: plan.subject, title: sheet.title, emoji: plan.emoji, intro: plan.understood, request: v.request, drawing: v.drawing });
  };

  const typedSlices = useMemo(() => {
    if (!plan) return [] as { t: string; mark: boolean }[][];
    let left = typed;
    return plan.pictures.map((p) => {
      const parts = highlight(p.request, plan.added);
      const out: { t: string; mark: boolean }[] = [];
      for (const part of parts) {
        if (left <= 0) break;
        out.push({ t: part.t.slice(0, left), mark: part.mark });
        left -= part.t.length;
      }
      return out;
    });
  }, [plan, typed]);

  return (
    <div className="imagine">
      <div className="im-head">
        <div>
          <h2>{mode === "wish" ? "Imagine anything" : "Invention lab"}</h2>
          <p>
            {mode === "wish"
              ? "Say it in your own words. I make your idea clear and draw it as pictures you can explore."
              : "Mix two things into a brand-new invention. I design it, draw it and give it a name."}
          </p>
        </div>
        <div className="im-switch" role="tablist" aria-label="Imagine mode">
          <button role="tab" aria-selected={mode === "wish"} className={mode === "wish" ? "on" : ""} onClick={() => setMode("wish")}>
            🪄 Wish
          </button>
          <button role="tab" aria-selected={mode === "invent"} className={mode === "invent" ? "on" : ""} onClick={() => setMode("invent")}>
            🛠️ Invent
          </button>
        </div>
      </div>

      {/* ====================================================== WISH */}
      {mode === "wish" ? (
        <>
          {stage === "input" || stage === "thinking" ? (
            <section className="wish-box glass">
              <div className="wish-row">
                <MicButton language={language} onText={(t) => setWish((w) => (w ? `${w} ${t}` : t))} onToast={onToast} />
                <textarea
                  className="wish-input"
                  value={wish}
                  onChange={(e) => setWish(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void makeWish();
                    }
                  }}
                  placeholder="I wish I could see…"
                  rows={2}
                  maxLength={300}
                  disabled={stage === "thinking"}
                />
                <button className="btn btn-go" onClick={() => void makeWish()} disabled={stage === "thinking"}>
                  {stage === "thinking" ? <i className="spin" /> : "Make it"}
                </button>
              </div>
              {stage === "thinking" ? (
                <p className="wish-thinking">Turning your words into a clear plan…</p>
              ) : (
                <div className="wish-ideas">
                  {WISHES.map((w) => (
                    <button key={w.text} className="idea" onClick={() => void makeWish(w.text)}>
                      <span>{w.emoji}</span>
                      {w.text}
                    </button>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {stage === "choose" && plan ? (
            <section className="choose glass">
              <p className="you-said">“{wish}”</p>
              <h3>{plan.question.text}</h3>
              <div className="choose-row">
                {plan.question.options.map((o, i) => (
                  <button key={o.label} className={`choice c-${i}`} onClick={() => void choose(o.meaning)}>
                    <span>{o.emoji}</span>
                    {o.label}
                  </button>
                ))}
              </div>
              <button className="btn btn-ghost" onClick={() => void choose(null)}>
                Surprise me
              </button>
            </section>
          ) : null}

          {stage === "board" && plan ? (
            <>
              <section className="translate glass">
                <div className="tr-kid">
                  <span className="tr-label">You said</span>
                  <p>“{wish}”</p>
                </div>
                <div className="tr-arrow" aria-hidden="true">
                  <span>✨</span>
                </div>
                <div className="tr-f13">
                  <span className="tr-label">
                    {plan.emoji} {plan.title}
                  </span>
                  <p className="tr-understood">{plan.understood}</p>
                  <ol className="tr-requests">
                    {plan.pictures.map((p, i) => (
                      <li key={i}>
                        <span className="tr-kind">{KIND_LABEL[p.kind].emoji}</span>
                        <code>
                          {typedSlices[i]?.map((seg, k) => (seg.mark ? <mark key={k}>{seg.t}</mark> : <span key={k}>{seg.t}</span>))}
                          {typed < totalChars ? <i className="caret" /> : null}
                        </code>
                      </li>
                    ))}
                  </ol>
                </div>
              </section>

              {openSheet && openVer ? (
                <section className="detail">
                  <div className="detail-main">
                    <div className="detail-top">
                      <button className="chip-btn" onClick={() => setOpenIdx(null)}>
                        ← All pictures
                      </button>
                      <h3>
                        {KIND_LABEL[openSheet.kind].emoji} {openSheet.title}
                      </h3>
                    </div>
                    {openVer.status === "done" && openVer.drawing ? (
                      <SvgStage
                        svg={openVer.drawing.svg}
                        photoBase64={undefined}
                        labels={openVer.drawing.labels}
                        selected={null}
                        discovered={new Set()}
                        xray={0}
                        exploded={false}
                      />
                    ) : (
                      <div className="detail-wait glass">
                        <span className="pencil big">✏️</span>
                        <p>{openVer.status === "fail" ? "This version did not work. Try another change." : openVer.summary ?? "Drawing your new version…"}</p>
                      </div>
                    )}
                    {openSheet.versions.length > 1 ? (
                      <div className="versions" aria-label="Versions">
                        {openSheet.versions.map((v, k) => (
                          <button
                            key={k}
                            className={`ver ${k === openSheet.active ? "on" : ""}`}
                            onClick={() => setSheets((ss) => ss.map((s, j) => (j === openIdx ? { ...s, active: k } : s)))}
                            title={v.summary ?? "First version"}
                          >
                            {v.status === "done" && v.drawing ? <div dangerouslySetInnerHTML={{ __html: clean(v.drawing.svg) }} /> : <i className="spin" />}
                            <small>{k === 0 ? "First" : `v${k + 1}`}</small>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <aside className="detail-side">
                    <div className="remix glass">
                      <h4>Change it</h4>
                      <p>Tell me what to change. I redraw it as a new version.</p>
                      <div className="remix-row">
                        <MicButton small language={language} onText={(t) => void remix(t)} onToast={onToast} />
                        <input
                          className="ask-input"
                          value={remixText}
                          onChange={(e) => setRemixText(e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && void remix(remixText)}
                          placeholder="make it bigger…"
                          disabled={remixing}
                          maxLength={160}
                        />
                      </div>
                      <div className="remix-chips">
                        {REMIXES[openSheet.kind].map((r) => (
                          <button key={r.text} className="idea" disabled={remixing} onClick={() => void remix(r.text)}>
                            <span>{r.emoji}</span>
                            {r.text}
                          </button>
                        ))}
                      </div>
                      {openVer.summary ? <p className="remix-sum">{openVer.summary}</p> : null}
                    </div>
                    <div className="detail-actions">
                      {openVer.status === "done" && openVer.drawing && openVer.drawing.labels.length >= 2 && openSheet.kind !== "chart" ? (
                        <button className="btn btn-go" onClick={() => toExplore(openSheet, openVer)}>
                          🔍 Explore its parts
                        </button>
                      ) : null}
                      {openVer.status === "done" && openVer.drawing && openSheet.kind !== "chart" ? (
                        <button className="btn" onClick={() => openVer.drawing && onPaint(openVer.drawing.svg, openSheet.title)}>
                          🎨 Colour it in
                        </button>
                      ) : null}
                      {openVer.status === "done" && openVer.drawing ? (
                        <button className="btn" onClick={() => openVer.drawing && void downloadSvgAsPng(clean(openVer.drawing.svg), openSheet.title)}>
                          ⬇️ Save picture
                        </button>
                      ) : null}
                    </div>
                  </aside>
                </section>
              ) : (
                <section className="board">
                  {sheets.map((s, i) => (
                    <SheetThumb key={i} sheet={s} index={i} onOpen={() => (setOpenIdx(i), sfx("pop"))} />
                  ))}
                </section>
              )}

              <div className="board-foot">
                <button className="btn btn-ghost" onClick={newWish}>
                  ✨ New wish
                </button>
              </div>
            </>
          ) : null}
        </>
      ) : null}

      {/* ====================================================== INVENT */}
      {mode === "invent" ? (
        <section className="lab">
          <div className="lab-mix glass">
            <div className="mix-col">
              <span className="mix-big">{thingEmoji(thingA)}</span>
              <select value={thingA} onChange={(e) => setThingA(e.target.value)} aria-label="First thing">
                {THINGS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <span className="mix-plus" aria-hidden="true">
              +
            </span>
            <div className="mix-col">
              <span className="mix-big">{thingEmoji(thingB)}</span>
              <select value={thingB} onChange={(e) => setThingB(e.target.value)} aria-label="Second thing">
                {THINGS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="mix-actions">
              <button className="btn" onClick={surprise} disabled={invState === "thinking" || invState === "drawing"}>
                🎲 Surprise me
              </button>
              <button className="btn btn-go" onClick={() => void invent()} disabled={invState === "thinking" || invState === "drawing"}>
                {invState === "thinking" || invState === "drawing" ? <i className="spin" /> : "Invent it"}
              </button>
            </div>
          </div>

          {invState === "fail" ? (
            <div className="err glass">
              <strong>That invention got stuck.</strong>
              <p>Try again, or pick two other things.</p>
            </div>
          ) : null}

          {inv && invState !== "idle" ? (
            <article className="inv-card">
              <div className="inv-top">
                <span className="inv-no">Invention No. {invNo}</span>
                <h3>
                  {inv.emoji} {inv.name || <span className="skel skel-title" />}
                </h3>
                <p className="inv-tag">{inv.tagline || <span className="skel" />}</p>
              </div>
              <div className="inv-pic">
                {invDrawing ? (
                  <div className="inv-svg" dangerouslySetInnerHTML={{ __html: clean(invDrawing.svg) }} />
                ) : blueprint ? (
                  <div className="inv-blueprint">
                    <span className="bp-tag">📐 Blueprint</span>
                    <div className="inv-svg" dangerouslySetInnerHTML={{ __html: clean(blueprint) }} />
                    <span className="bp-status">
                      <i className="spin" /> {Math.min(95, Math.round(((now - (jobStart || now)) / 28000) * 100)) < 70 ? "Sketching it…" : "Naming every part…"}
                    </span>
                  </div>
                ) : (
                  <div className="sheet-wait inv-wait">
                    <span className="pencil big">✏️</span>
                    {(() => {
                      const pct = Math.min(95, ((now - (jobStart || now)) / 28000) * 100);
                      const stage = pct < 25 ? "Designing your invention…" : pct < 70 ? "Sketching it…" : "Naming every part…";
                      return (
                        <>
                          <small>{stage}</small>
                          <span className="inv-bar">
                            <i style={{ width: `${Math.max(6, pct)}%` }} />
                          </span>
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
              {inv.story ? <p className="inv-story">{inv.story}</p> : <p className="inv-story"><span className="skel" /><span className="skel short" /></p>}
              <ul className="inv-parts">
                {inv.parts.map((p) => (
                  <li key={p.name}>
                    <strong>{p.name}</strong>
                    <span>{p.job}</span>
                  </li>
                ))}
              </ul>
              <label className="inv-sign">
                <span>Inventor</span>
                <input value={inventor} onChange={(e) => setInventor(e.target.value)} placeholder="Your name" maxLength={30} />
              </label>
              {invDrawing ? (
                <div className="inv-actions">
                  <button className="btn btn-go" onClick={() => void downloadCard()}>
                    ⬇️ Save my card
                  </button>
                  {invDrawing.labels.length >= 2 ? (
                    <button
                      className="btn btn-blue"
                      onClick={() =>
                        onExplore({ subject: inv.name, title: inv.name, emoji: inv.emoji, intro: inv.story, request: inv.request, drawing: invDrawing })
                      }
                    >
                      🔍 Explore its parts
                    </button>
                  ) : null}
                  <button className="btn" onClick={() => onPaint(invDrawing.svg, inv.name)}>
                    🎨 Colour it in
                  </button>
                </div>
              ) : null}
            </article>
          ) : null}
        </section>
      ) : null}

      {/* Fun facts while F13 draws */}
      {anyDrawing && fact ? (
        <div className="im-fact" key={factIdx} role="status">
          <span className="im-fact-emoji">{fact.emoji}</span>
          <p>{fact.fact}</p>
        </div>
      ) : null}
    </div>
  );
}
