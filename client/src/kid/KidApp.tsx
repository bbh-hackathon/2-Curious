import confetti from "canvas-confetti";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  api,
  BADGES,
  fileToJpegBase64,
  levelInfo,
  loadProgress,
  onSpeaking,
  saveProgress,
  sfx,
  speak,
  stopSpeaking,
  WavRecorder,
  getParentVoice,
  setParentVoice,
  type ParentVoice,
  type Drawing,
  type FunFact,
  type PartExplanation,
  type Progress,
  type QuizClue,
  type Understanding,
  shuffledDailyFacts,
} from "./lib";
import { CameraModal } from "./CameraModal";
import { VoiceCloneModal } from "./VoiceCloneModal";
import { connectLive, explainLive, LiveMic, liveOpen, newTurnId, onLive, sendLive } from "./live";
import { ImagineStudio, type OpenPicture } from "./ImagineStudio";
import { startTranslator } from "./i18n";
import { PaintStudio } from "./PaintStudio";
import { buildQuiz, Quiz, type QuizQuestion } from "./Quiz";
import { SvgStage, type StagePart } from "./SvgStage";
import "./kid.css";

type Phase = "home" | "loading" | "explore" | "quiz" | "results";
type StepState = "wait" | "run" | "done" | "fail" | "skip";

const IDEAS = [
  { emoji: "✈️", text: "an aeroplane" },
  { emoji: "💻", text: "a laptop" },
  { emoji: "🚂", text: "a steam train" },
  { emoji: "🚗", text: "a racing car" },
  { emoji: "🌻", text: "a sunflower" },
  { emoji: "❤️", text: "the human heart" },
  { emoji: "🚀", text: "a space rocket" },
  { emoji: "🦖", text: "a T-rex skeleton" },
];

const LANGS = [
  { code: "en", name: "English" },
  { code: "de", name: "Deutsch" },
  { code: "es", name: "Español" },
  { code: "fr", name: "Français" },
];

function Buddy({ speaking, mood }: { speaking: boolean; mood: "happy" | "think" | "party" }) {
  return (
    <div className={`buddy mood-${mood} ${speaking ? "is-speaking" : ""}`} aria-hidden="true">
      <div className="buddy-body">
        <div className="buddy-antenna" />
        <div className="buddy-face">
          <span className="eye" />
          <span className="eye" />
          <span className="mouth" />
        </div>
        <span className="cheek l" />
        <span className="cheek r" />
      </div>
    </div>
  );
}

function Toasts({ items }: { items: { id: number; text: string }[] }) {
  return (
    <div className="toasts">
      {items.map((t) => (
        <div key={t.id} className="toast">
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function KidApp() {
  const [phase, setPhase] = useState<Phase>("home");
  const [tab, setTab] = useState<"explore" | "imagine" | "paint">("explore");
  const [menuOpen, setMenuOpen] = useState(false);
  const [resetArmed, setResetArmed] = useState(false);
  const [showTech, setShowTech] = useState<boolean>(() => {
    try {
      return localStorage.getItem("kid-explorer-tech") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("kid-explorer-tech", showTech ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [showTech]);
  // The page on the easel. It changes only when the kid asks for a new page,
  // so a painting is never lost by switching tabs or exploring something new.
  const [paintPage, setPaintPage] = useState<{ svg: string; title: string; key: number } | null>(null);
  const painted = useRef(false);
  const setPaintOverride = (p: { svg: string; title: string } | null) => {
    if (!p) return; // new explores never wipe the easel
    painted.current = false;
    setPaintPage({ ...p, key: Date.now() });
  };
  const [language, setLanguage] = useState<string>(() => {
    try {
      return localStorage.getItem("kid-explorer-lang") || "en";
    } catch {
      return "en";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("kid-explorer-lang", language);
    } catch {
      /* ignore */
    }
  }, [language]);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!rootRef.current) return;
    return startTranslator(rootRef.current, language);
  }, [language]);
  const [progress, setProgress] = useState<Progress>(loadProgress);
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);

  // Inputs
  const [photo, setPhoto] = useState<{ base64: string; dataUrl: string } | null>(null);
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const recRef = useRef<WavRecorder | null>(null);
  const micRef = useRef<LiveMic | null>(null);
  const micBase = useRef("");
  const liveTurn = useRef("");
  const liveOff = useRef<(() => void) | null>(null);
  const [games, setGames] = useState<{ blueprint: unknown; source?: "gemini" | "fallback"; model?: string } | null>(null);
  const [playOpen, setPlayOpen] = useState(false);
  const [liveOn, setLiveOn] = useState(false);
  useEffect(() => {
    void connectLive().then(setLiveOn);
    return onLive((m) => {
      if (m.type === "ready") setLiveOn(true);
      else if (m.type === "closed") setLiveOn(false);
    });
  }, []);
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const [camOpen, setCamOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [parentVoice, setParentVoiceState] = useState<ParentVoice | null>(getParentVoice);
  // Phones: the native camera screen (input capture). Laptops: a live webcam window.
  const openCamera = () => {
    const touch = window.matchMedia?.("(pointer: coarse)").matches;
    if (touch || !navigator.mediaDevices?.getUserMedia) {
      camRef.current?.click();
      return;
    }
    setCamOpen(true);
  };
  const [dragOver, setDragOver] = useState(false);

  // Pipeline
  const [steps, setSteps] = useState<Record<string, StepState>>({});
  const [understanding, setUnderstanding] = useState<Understanding | null>(null);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [facts, setFacts] = useState<FunFact[]>([]);
  const [factsKind, setFactsKind] = useState<"daily" | "quick" | "web">("daily");
  const [factIdx, setFactIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const runId = useRef(0);

  // Explore
  const [parts, setParts] = useState<StagePart[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;
  const [discovered, setDiscovered] = useState<Set<string>>(new Set());
  const [explanations, setExplanations] = useState<Record<string, PartExplanation>>({});
  const [deep, setDeep] = useState<Record<string, PartExplanation>>({});
  const [explaining, setExplaining] = useState(false);
  const [xray, setXray] = useState(0);
  const [exploded, setExploded] = useState(false);

  // Quiz
  const [clues, setClues] = useState<QuizClue[]>([]);
  const [pictures, setPictures] = useState<Record<string, string>>({});
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [quizTarget, setQuizTarget] = useState<string | null>(null);
  const [result, setResult] = useState<{ score: number; total: number } | null>(null);

  useEffect(() => onSpeaking(setSpeaking), []);

  // Close the settings menu on an outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && !t.closest(".menu") && !t.closest(".gear")) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);
  useEffect(() => saveProgress(progress), [progress]);

  const toast = useCallback((t: string) => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x, { id, text: t }]);
    setTimeout(() => setToasts((x) => x.filter((i) => i.id !== id)), 2600);
  }, []);

  const progressRef = useRef(progress);
  progressRef.current = progress;
  const addXp = useCallback(
    (n: number, why: string, patch?: (p: Progress) => Partial<Progress>) => {
      const p = progressRef.current;
      const before = levelInfo(p.xp).level;
      const next = { ...p, ...(patch ? patch(p) : {}), xp: p.xp + n };
      progressRef.current = next;
      setProgress(next);
      const after = levelInfo(next.xp).level;
      toast(`+${n} XP · ${why}`);
      if (after > before) {
        sfx("fanfare");
        confetti({ particleCount: 160, spread: 100, origin: { y: 0.3 } });
        toast(`⬆️ Level ${after}! You are a ${levelInfo(next.xp).title}!`);
      }
      BADGES.filter((b) => !b.test(p) && b.test(next)).forEach((b) => toast(`${b.emoji} New badge: ${b.name}`));
    },
    [toast],
  );

  // Rotate fun facts during loading/explore
  useEffect(() => {
    if (facts.length < 2) return;
    const t = setInterval(() => setFactIdx((i) => (i + 1) % facts.length), phase === "loading" ? 4000 : 7000);
    return () => clearInterval(t);
  }, [facts, phase]);

  useEffect(() => {
    if (phase !== "loading") return;
    const start = Date.now();
    const t = setInterval(() => setElapsed(Math.round((Date.now() - start) / 1000)), 500);
    return () => clearInterval(t);
  }, [phase]);

  // ---------------------------------------------------------------- inputs
  const takeFile = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) {
      toast("Please pick a picture 🖼️");
      return;
    }
    try {
      setPhoto(await fileToJpegBase64(f));
      sfx("pop");
    } catch {
      toast("Hmm, I could not open that picture.");
    }
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    void takeFile(e.target.files?.[0]);
    e.target.value = "";
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    void takeFile(e.dataTransfer.files?.[0]);
  };

  const toggleRecord = async () => {
    if (recording && micRef.current) {
      // Live Gradium speech-to-text: words appeared while the kid talked.
      setRecording(false);
      const mic = micRef.current;
      micRef.current = null;
      setTranscribing(true);
      try {
        const { text: heard, seconds } = await mic.stop();
        if (seconds < 0.4) toast("Hold on longer and talk 🎤");
        else if (heard) {
          setText(micBase.current ? `${micBase.current} ${heard}` : heard);
          toast("🎧 Got it!");
        } else toast("I did not hear words. Try again?");
      } finally {
        setTranscribing(false);
        setLevel(0);
      }
      return;
    }
    if (!recording && liveOpen()) {
      try {
        const mic = new LiveMic();
        micBase.current = text.trim();
        mic.onLevel = setLevel;
        mic.onText = (t) => t && setText(micBase.current ? `${micBase.current} ${t}` : t);
        await mic.start(language);
        micRef.current = mic;
        setRecording(true);
        sfx("tick");
        return;
      } catch (e) {
        console.warn("live mic failed, using recorder", e);
      }
    }
    if (recording) {
      setRecording(false);
      const rec = recRef.current;
      recRef.current = null;
      if (!rec) return;
      const { base64, seconds } = await rec.stop();
      if (seconds < 0.4) {
        toast("Hold on longer and talk 🎤");
        return;
      }
      setTranscribing(true);
      try {
        const r = await api.transcribe(base64, language);
        if (r.text) {
          setText((t) => (t ? `${t} ${r.text}` : r.text));
          toast("🎧 Got it!");
        } else toast("I did not hear words. Try again?");
      } catch (e) {
        console.warn("voice note failed", e);
        toast("I could not hear that. Try again?");
      } finally {
        setTranscribing(false);
      }
      return;
    }
    try {
      const rec = new WavRecorder();
      rec.onLevel = setLevel;
      await rec.start();
      recRef.current = rec;
      setRecording(true);
      sfx("tick");
    } catch {
      toast("I need microphone permission 🎤");
    }
  };

  // ---------------------------------------------------------------- pipeline
  const prefetchQuiz = useCallback(async (u: Understanding, labels: string[], id: number) => {
    if (labels.length < 2) return;
    api
      .quiz(u.subject, labels, language)
      .then((r) => id === runId.current && setClues(r.questions))
      .catch(() => undefined);
    // F13 picture round: draw two parts alone (sequential, polite to rate limit)
    for (const part of labels.slice(0, 6).sort(() => Math.random() - 0.5).slice(0, 2)) {
      try {
        const pic = await api.partPicture(u.subject, part);
        if (id !== runId.current) return;
        setPictures((p) => ({ ...p, [part]: pic.svg }));
      } catch {
        /* optional */
      }
    }
  }, [language]);

  const start = async (override?: string, photoOverride?: { base64: string; dataUrl: string }) => {
    const words = (override ?? text).trim();
    const pic = photoOverride ?? photo;
    if (!pic && !words) {
      toast("Add a picture or tell me what to explore ✨");
      return;
    }
    const id = ++runId.current;
    stopSpeaking();
    sfx("whoosh");
    setPaintOverride(null);
    setPhase("loading");
    setError(null);
    setUnderstanding(null);
    setDrawing(null);
    setFacts(shuffledDailyFacts());
    setFactsKind("daily");
    setFactIdx(0);
    setParts([]);
    setSelected(null);
    setDiscovered(new Set());
    setExplanations({});
    setDeep({});
    setClues([]);
    setPictures({});
    setXray(0);
    setExploded(false);
    setGames(null);
    setPlayOpen(false);
    setSteps({ listen: words ? "done" : "skip", think: "run", draw: "wait", facts: "wait" });
    liveOff.current?.();
    liveOff.current = null;
    liveTurn.current = "";

    // ---- Live pipeline: one socket, every result is pushed the moment it is ready.
    if (await connectLive(1500)) {
      if (id !== runId.current) return;
      const turnId = newTurnId();
      liveTurn.current = turnId;
      let gotWeb = false;
      let drawn = false;
      let lu: Understanding | null = null;
      const off = onLive((m) => {
        if (id !== runId.current) {
          off();
          return;
        }
        if (m.type === "closed") {
          if (!drawn) {
            off();
            setSteps((st) => ({ ...st, draw: st.draw === "run" ? "fail" : st.draw, think: st.think === "run" ? "fail" : st.think }));
            setError("The connection dropped. Tap Try again.");
          }
          return;
        }
        if (m.turnId !== turnId) return;
        switch (m.type) {
          case "step":
            setSteps((st) => ({ ...st, [String(m.stage)]: m.state as StepState }));
            break;
          case "understood": {
            const u = m.data as Understanding;
            lu = u;
            setUnderstanding(u);
            if (autoSpeak) void speak(u.intro, language);
            break;
          }
          case "facts": {
            const list = (m.facts as FunFact[]) ?? [];
            if (!list.length || (m.kind === "quick" && gotWeb)) break;
            if (m.kind === "web") gotWeb = true;
            setFacts(list);
            setFactsKind(m.kind === "web" ? "web" : "quick");
            setFactIdx(0);
            break;
          }
          case "drawing": {
            const d = m.data as Drawing;
            drawn = true;
            setDrawing(d);
            setPhase("explore");
            sfx("fanfare");
            confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
            const u = lu as Understanding | null;
            if (u) {
              const subj = u.subject;
              const first = !progressRef.current.explored.includes(subj);
              addXp(first ? 30 : 10, first ? `New world: ${u.kidTitle}` : "Explored again", (p) => ({
                explored: first ? [...p.explored, subj] : p.explored,
              }));
            }
            break;
          }
          case "explained": {
            const ex = m.data as PartExplanation;
            const part = String(m.part);
            if (m.depth === "deep") setDeep((x) => ({ ...x, [part]: ex }));
            else setExplanations((x) => ({ ...x, [part]: ex }));
            break;
          }
          case "quiz":
            setClues((m.clues as QuizClue[]) ?? []);
            break;
          case "picture":
            setPictures((x) => ({ ...x, [String(m.part)]: String(m.svg) }));
            break;
          case "games":
            setGames({ blueprint: m.blueprint, source: m.source as "gemini" | "fallback", model: String(m.model ?? "") });
            break;
          case "error":
            if (m.stage === "understand") {
              off();
              setError("I could not work out what this is. Try another photo, or tell me in a few words.");
            } else if (m.stage === "draw") {
              off();
              setError("I could not draw this one. Try again, or try something else.");
            }
            break;
        }
      });
      liveOff.current = off;
      sendLive({ type: "explore", turnId, imageBase64: pic?.base64, text: words || undefined, language });
      return;
    }

    let gotWebFacts = false;
    const showQuick = (subject: string) =>
      api
        .facts(subject, "", language, true)
        .then((r) => {
          if (id !== runId.current || gotWebFacts || !r.facts.length) return;
          setFacts(r.facts);
          setFactsKind("quick");
          setFactIdx(0);
        })
        .catch(() => undefined);
    if (words) void showQuick(words);

    let u: Understanding;
    try {
      u = await api.understand({
        imageBase64: pic?.base64,
        mimeType: pic ? "image/jpeg" : undefined,
        text: words || undefined,
        language,
      });
      if (id !== runId.current) return;
      setUnderstanding(u);
      setSteps((s) => ({ ...s, think: "done", draw: "run", facts: "run" }));
      if (autoSpeak) void speak(u.intro, language);
    } catch (e) {
      if (id !== runId.current) return;
      setSteps((s) => ({ ...s, think: "fail" }));
      console.warn("understand failed", e);
      setError("I could not work out what this is. Try another photo, or tell me in a few words.");
      return;
    }

    if (!words) void showQuick(u.subject);
    api
      .facts(u.subject, u.searchQuery, language)
      .then((r) => {
        if (id !== runId.current) return;
        gotWebFacts = true;
        setFacts(r.facts);
        setFactsKind("web");
        setFactIdx(0);
        setSteps((s) => ({ ...s, facts: "done" }));
      })
      .catch(() => id === runId.current && setSteps((s) => ({ ...s, facts: "fail" })));

    try {
      // F13 now reads images too: send the real photo so it draws THIS object.
      const d = await api.draw(u.espressoPrompt, language, pic && !u.isChildDrawing ? pic.base64 : undefined);
      if (id !== runId.current) return;
      setDrawing(d);
      setSteps((s) => ({ ...s, draw: "done" }));
      setPhase("explore");
      sfx("fanfare");
      confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
      const first = !progress.explored.includes(u.subject);
      addXp(first ? 30 : 10, first ? `New world: ${u.kidTitle}` : "Explored again", (p) => ({
        explored: first ? [...p.explored, u.subject] : p.explored,
      }));
      void prefetchQuiz(u, d.labels, id);
    } catch (e) {
      if (id !== runId.current) return;
      setSteps((s) => ({ ...s, draw: "fail" }));
      console.warn("draw failed", e);
      setError("I could not draw this one. Try again, or try something else.");
    }
  };

  // Live socket first (answers from the prefetch cache), HTTP as fallback.
  const explainAny = useCallback(
    (subject: string, part: string, depth: "basic" | "deep"): Promise<PartExplanation> =>
      liveOpen() && liveTurn.current
        ? explainLive<PartExplanation>(liveTurn.current, subject, part, depth, language).catch(() => api.explain(subject, part, depth, language))
        : api.explain(subject, part, depth, language),
    [language],
  );

  // ---------------------------------------------------------------- explore
  const partLabels = useMemo(() => {
    const fromStage = parts.map((p) => p.label);
    return fromStage.length ? fromStage : drawing?.labels ?? [];
  }, [parts, drawing]);

  const selectPart = useCallback(
    async (label: string) => {
      if (!understanding) return;
      setSelected(label);
      selectedRef.current = label;
      stopSpeaking();
      sfx("pop");
      if (!discovered.has(label)) {
        const n = new Set(discovered);
        n.add(label);
        setDiscovered(n);
        if (partLabels.length > 1 && n.size === partLabels.length) {
          setTimeout(() => {
            sfx("fanfare");
            confetti({ particleCount: 200, spread: 120, origin: { y: 0.4 } });
            toast("🏅 You found EVERY part! Try the quiz!");
          }, 400);
        }
        addXp(10, `Found: ${label}`, (p) => ({ partsFound: p.partsFound + 1 }));
      }
      const cached = explanations[label];
      if (cached) {
        setExplaining(false);
        if (autoSpeak) void speak(`${cached.title}. ${cached.explanation} ${cached.analogy}`, language);
        return;
      }
      setExplaining(true);
      try {
        const ex = await explainAny(understanding.subject, label, "basic");
        setExplanations((m) => ({ ...m, [label]: ex }));
        // Only speak if the kid is still looking at this part.
        if (autoSpeak && selectedRef.current === label) void speak(`${ex.title}. ${ex.explanation} ${ex.analogy}`, language);
      } catch {
        toast("Buddy is thinking too hard… tap again!");
      } finally {
        if (selectedRef.current === label) setExplaining(false);
      }
    },
    [understanding, discovered, explanations, autoSpeak, language, addXp, toast, partLabels.length, explainAny],
  );

  const exploreMore = async () => {
    if (!understanding || !selected) return;
    const cached = deep[selected];
    if (cached) {
      void speak(cached.explanation, language);
      return;
    }
    setExplaining(true);
    try {
      const ex = await explainAny(understanding.subject, selected, "deep");
      setDeep((m) => ({ ...m, [selected]: ex }));
      addXp(15, "Deep dive!");
      if (selectedRef.current === selected) void speak(`${ex.explanation} ${ex.wow}`, language);
    } catch {
      toast("Could not dig deeper right now.");
    } finally {
      setExplaining(false);
    }
  };

  const openGames = () => {
    if (!drawing || !games) return;
    stopSpeaking();
    (window as unknown as { __cmPlay?: unknown }).__cmPlay = {
      svg: drawing.svg,
      photoBase64: drawing.photoBase64 ?? null,
      blueprint: games.blueprint,
      source: games.source,
      model: games.model,
      title: understanding?.kidTitle,
    };
    sfx("whoosh");
    setPlayOpen(true);
  };

  const startQuiz = () => {
    if (partLabels.length < 2) {
      toast("This picture needs more parts for a quiz.");
      return;
    }
    stopSpeaking();
    setSelected(null);
    setXray(0);
    setExploded(false);
    setQuestions(buildQuiz(partLabels, clues, pictures));
    setPhase("quiz");
    sfx("whoosh");
  };

  const finishQuiz = (score: number, total: number) => {
    setResult({ score, total });
    setPhase("results");
    const perfect = score === total;
    sfx("fanfare");
    confetti({ particleCount: perfect ? 300 : 120, spread: 140, origin: { y: 0.35 } });
    addXp(perfect ? 50 : 15, perfect ? "PERFECT quiz!" : "Quiz finished", (p) => ({
      quizzes: p.quizzes + 1,
      perfectQuizzes: p.perfectQuizzes + (perfect ? 1 : 0),
    }));
    const said: Record<string, [string, string]> = {
      en: [`Wow! ${score} out of ${total}! You are a real expert!`, `Great job! You got ${score} out of ${total}. Let's explore more and try again!`],
      de: [`Wow! ${score} von ${total}! Du bist ein echter Profi!`, `Gut gemacht! ${score} von ${total}. Entdecke weiter und versuch es nochmal!`],
      es: [`¡Guau! ¡${score} de ${total}! ¡Eres todo un experto!`, `¡Buen trabajo! ${score} de ${total}. ¡Explora más y vuelve a intentarlo!`],
      fr: [`Waouh ! ${score} sur ${total} ! Tu es un vrai expert !`, `Bravo ! ${score} sur ${total}. Explore encore et réessaie !`],
    };
    const lines = said[language] ?? said.en;
    void speak(perfect ? lines?.[0] ?? "" : lines?.[1] ?? "", language);
  };

  // Switching language while exploring: redraw labels + facts in the new language.
  const firstLang = useRef(true);
  const [relabeling, setRelabeling] = useState(false);
  useEffect(() => {
    if (firstLang.current) {
      firstLang.current = false;
      return;
    }
    if (!understanding || !drawing || (phase !== "explore" && phase !== "results")) return;
    const id = ++runId.current;
    const u = understanding;
    stopSpeaking();
    toast("🌍 Switching language…");
    setExplanations({});
    setDeep({});
    setSelected(null);
    setDiscovered(new Set());
    setClues([]);
    setPictures({});
    if (phase === "results") setPhase("explore");
    setRelabeling(true);
    api
      .draw(u.espressoPrompt, language)
      .then((d) => {
        if (id !== runId.current) return;
        setDrawing(d);
        void prefetchQuiz(u, d.labels, id);
      })
      .catch(() => undefined)
      .finally(() => id === runId.current && setRelabeling(false));
    api
      .facts(u.subject, u.searchQuery, language)
      .then((r) => id === runId.current && (setFacts(r.facts), setFactsKind("web")))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  /** A picture from the Imagine studio opens in the explore screen. */
  const openExplore = (p: OpenPicture) => {
    const id = ++runId.current;
    stopSpeaking();
    const u: Understanding = {
      subject: p.subject,
      kidTitle: p.title,
      emoji: p.emoji,
      espressoPrompt: p.request,
      intro: p.intro,
      searchQuery: `fun facts for kids about ${p.subject}`,
      category: "other",
    };
    setUnderstanding(u);
    setDrawing(p.drawing);
    setParts([]);
    setSelected(null);
    setDiscovered(new Set());
    setExplanations({});
    setDeep({});
    setClues([]);
    setPictures({});
    setXray(0);
    setExploded(false);
    setPhoto(null);
    setPaintOverride(null);
    setFacts([]);
    setFactsKind("web");
    setPhase("explore");
    setTab("explore");
    window.scrollTo({ top: 0 });
    sfx("whoosh");
    api
      .facts(u.subject, u.searchQuery, language)
      .then((r) => id === runId.current && (setFacts(r.facts), setFactsKind("web")))
      .catch(() => undefined);
    void prefetchQuiz(u, p.drawing.labels, id);
  };

  const openPaint = (svg: string, title: string) => {
    stopSpeaking();
    setPaintOverride({ svg, title });
    setTab("paint");
    window.scrollTo({ top: 0 });
    sfx("pop");
  };

  const goHome = () => {
    runId.current++;
    stopSpeaking();
    setTab("explore");
    setPhase("home");
    setPhoto(null);
    setText("");
    setError(null);
  };

  // ---------------------------------------------------------------- back navigation
  // Every screen is a browser-history entry. The browser back button, a phone
  // swipe and our ← button all return to the last screen. Nothing is deleted:
  // the picture, paintings and Imagine boards stay in memory.
  const viewKey = tab === "explore" ? `explore:${phase}` : tab;
  const viewKeyRef = useRef(viewKey);
  viewKeyRef.current = viewKey;
  const navFromPop = useRef(false);
  const [canBack, setCanBack] = useState(false);
  const hasPicture = useRef(false);
  hasPicture.current = Boolean(drawing && understanding);
  useEffect(() => {
    const st = window.history.state as { cm?: string; d?: number } | null;
    if (navFromPop.current) {
      navFromPop.current = false;
      return;
    }
    if (!st?.cm) {
      window.history.replaceState({ cm: viewKey, d: 0 }, "");
      setCanBack(false);
      return;
    }
    if (st.cm === viewKey) return;
    // The waiting screen and the quiz are passed through: replace, do not stack.
    const passThrough = st.cm === "explore:loading" || st.cm === "explore:quiz";
    const d = passThrough ? (st.d ?? 0) : (st.d ?? 0) + 1;
    if (passThrough) window.history.replaceState({ cm: viewKey, d }, "");
    else window.history.pushState({ cm: viewKey, d }, "");
    setCanBack(d > 0);
  }, [viewKey]);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const st = e.state as { cm?: string; d?: number } | null;
      setCanBack((st?.d ?? 0) > 0);
      const [t, ph] = (st?.cm ?? "explore:home").split(":");
      let next: string;
      if (t === "imagine" || t === "paint") next = t;
      else if ((ph === "explore" || ph === "quiz" || ph === "results") && hasPicture.current) next = "explore:explore";
      else next = "explore:home";
      if (next === viewKeyRef.current) return;
      navFromPop.current = true;
      stopSpeaking();
      if (next === "imagine" || next === "paint") {
        setTab(next);
      } else {
        setTab("explore");
        if (next === "explore:home") {
          runId.current++; // stop a picture that is still loading
          setPhase("home");
        } else {
          setPhase("explore");
          setSelected(null);
        }
      }
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const goBack = () => {
    if (canBack) window.history.back();
    else if (tab !== "explore" || phase !== "home") goHome();
  };

  const lvl = levelInfo(progress.xp);
  const current = selected ? explanations[selected] : undefined;
  const currentDeep = selected ? deep[selected] : undefined;
  const fact = facts[factIdx];
  const mood = phase === "results" ? "party" : phase === "loading" || explaining ? "think" : "happy";

  return (
    <div className="kid" ref={rootRef}>
      <div className="sky" aria-hidden="true">
        <div className="blob b1" />
        <div className="blob b2" />
        <div className="blob b3" />
        <div className="stars s1" />
        <div className="stars s2" />
        <div className="grid-floor" />
      </div>

      <header className="kbar">
        <div className="kbar-left">
          {canBack || tab !== "explore" || phase !== "home" ? (
            <button className="back-btn" onClick={goBack} aria-label="Back">
              <span aria-hidden="true">←</span>
              <b>Back</b>
            </button>
          ) : null}
          <button className="brand" onClick={goHome}>
            <span className="logo">🔭</span>
            <span>
              Curious<b>Minds</b>
            </span>
          </button>
        </div>
        <nav className="tabs glass">
          <button className={tab === "explore" ? "on" : ""} onClick={() => setTab("explore")}>
            🔍 Explore
          </button>
          <button
            className={tab === "imagine" ? "on" : ""}
            onClick={() => {
              stopSpeaking();
              setTab("imagine");
              sfx("pop");
            }}
          >
            🪄 Imagine
          </button>
          <button
            className={tab === "paint" ? "on" : ""}
            onClick={() => {
              stopSpeaking();
              if (!painted.current && drawing && understanding && (paintPage?.svg ?? "") !== drawing.svg) {
                setPaintPage({ svg: drawing.svg, title: understanding.kidTitle, key: Date.now() });
              }
              setTab("paint");
              sfx("pop");
            }}
          >
            🎨 Paint
          </button>
        </nav>
        <div className="kbar-right">
          <div className="lvl glass">
            <span className="lvl-badge">{lvl.level}</span>
            <div className="lvl-meta">
              <span className="lvl-title">{lvl.title}</span>
              <span className="xpbar">
                <i style={{ width: `${(lvl.into / lvl.need) * 100}%` }} />
              </span>
            </div>
            <span className="xp">⭐ {progress.xp}</span>
          </div>
          <button
            className={`gear ${menuOpen ? "on" : ""}`}
            onClick={() => {
              setMenuOpen((m) => !m);
              setResetArmed(false);
            }}
            aria-expanded={menuOpen}
            aria-label="Settings for grown-ups"
            title="Settings"
          >
            ⚙️
          </button>
          {menuOpen ? (
            <div className="menu glass" role="dialog" aria-label="Settings">
              <h4>For grown-ups</h4>
              <label className="menu-row">
                <span>Language</span>
                <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {LANGS.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="menu-row">
                <span>Buddy reads out loud</span>
                <input
                  type="checkbox"
                  className="switch"
                  checked={autoSpeak}
                  onChange={() => {
                    setAutoSpeak((a) => !a);
                    stopSpeaking();
                  }}
                />
              </label>
              <div className="menu-voice">
                {parentVoice ? (
                  <label className="menu-row">
                    <span>
                      Explain in <b>{parentVoice.name}</b>'s voice
                    </span>
                    <input
                      type="checkbox"
                      className="switch"
                      checked={parentVoice.on}
                      onChange={() => {
                        const v = { ...parentVoice, on: !parentVoice.on };
                        setParentVoice(v);
                        setParentVoiceState(v);
                        stopSpeaking();
                      }}
                    />
                  </label>
                ) : null}
                <button
                  className="menu-link"
                  onClick={() => {
                    setMenuOpen(false);
                    setVoiceOpen(true);
                  }}
                >
                  🎙️ {parentVoice ? "Change or delete my voice" : "Explain in my voice"} <small>voice clone</small>
                </button>
              </div>
              <label className="menu-row">
                <span>Show how it works</span>
                <input type="checkbox" className="switch" checked={showTech} onChange={() => setShowTech((t) => !t)} />
              </label>
              <button
                className={`menu-reset ${resetArmed ? "armed" : ""}`}
                onClick={() => {
                  if (!resetArmed) {
                    setResetArmed(true);
                    return;
                  }
                  const fresh = { xp: 0, explored: [], partsFound: 0, quizzes: 0, perfectQuizzes: 0, streak: 0 };
                  progressRef.current = fresh;
                  setProgress(fresh);
                  setResetArmed(false);
                  toast("Progress reset");
                }}
              >
                {resetArmed ? "Tap again to reset all stars and badges" : "Reset progress"}
              </button>
              <a className="menu-link" href="/workflow" target="_blank" rel="noreferrer">
                🔧 How it works <small>live pipeline</small>
              </a>
              <a className="menu-link" href="/observability" target="_blank" rel="noreferrer">
                📊 Live dashboard <small>{liveOn ? "live link on" : "live link off"}</small>
              </a>
              <p className="menu-credits">Pictures by F13 Espresso. Understanding by Gemini, voice by Gradium, facts by Tavily.</p>
            </div>
          ) : null}
        </div>
      </header>

      {/* ------------------------------------------------------------ HOME */}
      {tab === "explore" && phase === "home" ? (
        <main className="home">
          {drawing && understanding ? (
            <button className="resume glass" onClick={() => setPhase("explore")}>
              <span className="resume-emoji" aria-hidden="true">
                {understanding.emoji}
              </span>
              <span className="resume-txt">
                <b>Back to {understanding.kidTitle}</b>
                <small>
                  {discovered.size} of {partLabels.length} parts found · your picture is kept
                </small>
              </span>
              <span className="resume-go" aria-hidden="true">
                →
              </span>
            </button>
          ) : null}
          <section className="hero">
            <Buddy speaking={speaking} mood="happy" />
            <h1>Snap anything. See how it works.</h1>
            <p className="sub">Take a photo, say a question, or pick an idea. I draw it, name every part, and turn it into a game.</p>
          </section>

          <section className="composer glass">
            <div
              className={`drop ${dragOver ? "over" : ""} ${photo ? "has" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              onClick={() => !photo && fileRef.current?.click()}
            >
              {photo ? (
                <>
                  <img src={photo.dataUrl} alt="Your photo" />
                  <button
                    className="x"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPhoto(null);
                    }}
                  >
                    ✕
                  </button>
                </>
              ) : (
                <div className="drop-empty">
                  <div className="drop-icon">📸</div>
                  <strong>Drop a photo here</strong>
                  <span>or click to choose one</span>
                </div>
              )}
            </div>
            <div className="drop-actions">
              <button className="btn btn-blue" onClick={openCamera}>
                📷 Camera
              </button>
              <button className="btn btn-purple" onClick={() => fileRef.current?.click()}>
                🖼️ Upload
              </button>
            </div>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} />
            <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />

            <div className="ask">
              <button
                className={`mic ${recording ? "rec" : ""}`}
                onClick={() => void toggleRecord()}
                disabled={transcribing}
                style={{ ["--lvl" as string]: String(level) }}
                title="Voice note"
              >
                {transcribing ? "⏳" : recording ? "⏹" : "🎤"}
              </button>
              <input
                className="ask-input"
                placeholder={
                  recording ? "Listening… tap ⏹ when done" : transcribing ? "Gradium is writing your words…" : "Ask something (optional) — or tap 🎤"
                }
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void start()}
                maxLength={300}
              />
            </div>

            <button className="btn btn-go" onClick={() => void start()} disabled={recording || transcribing}>
              Start exploring
            </button>
          </section>

          <section className="ideas">
            <span className="ideas-title">No photo? Start with one of these</span>
            <div className="idea-row">
              {IDEAS.map((i) => (
                <button
                  key={i.text}
                  className="idea"
                  onClick={() => {
                    setPhoto(null);
                    setText(i.text);
                    void start(i.text);
                  }}
                >
                  <span>{i.emoji}</span>
                  {i.text}
                </button>
              ))}
            </div>
          </section>

          <section className="badges">
            {BADGES.map((b) => (
              <div key={b.id} className={`badge ${b.test(progress) ? "got" : ""}`} title={b.name}>
                <span>{b.emoji}</span>
                <small>{b.name}</small>
              </div>
            ))}
          </section>
        </main>
      ) : null}

      {/* ------------------------------------------------------------ LOADING */}
      {tab === "explore" && phase === "loading" ? (
        <main className="loading">
          <div className="scan">
            {photo ? <img src={photo.dataUrl} alt="" /> : <div className="scan-emoji">{understanding?.emoji ?? "✨"}</div>}
            <div className="laser" />
            <div className="ring r1" />
            <div className="ring r2" />
          </div>
          <h2>
            {understanding ? (
              <>
                {understanding.emoji} {understanding.kidTitle}
              </>
            ) : (
              "Looking closely…"
            )}
          </h2>
          {understanding ? <p className="intro">{understanding.intro}</p> : null}

          {fact ? (
            <div className="fact-card glass" key={factIdx}>
              <span className="fact-tag">{factsKind === "daily" ? "🌟 Fact of the day" : `Did you know? ${understanding?.emoji ?? ""}`}</span>
              <div className="fact-emoji">{fact.emoji}</div>
              <p>{fact.fact}</p>
              {fact.source ? (
                <a href={fact.url} target="_blank" rel="noreferrer" className="fact-src">
                  🔎 {fact.source} · via Tavily
                </a>
              ) : null}
              <div className="fact-dots">
                {facts.map((_, i) => (
                  <span key={i} className={i === factIdx ? "on" : ""} />
                ))}
              </div>
            </div>
          ) : null}

          <ol className="steps">
            {[
              ["listen", "🎤", "Listening", "Gradium"],
              ["think", "🧠", "Understanding", "Gemini"],
              ["draw", "🎨", photo && !understanding?.isChildDrawing ? "Drawing your photo" : "Drawing every part", "F13 Espresso"],
              ["facts", "🌍", "Finding fun facts", "Tavily"],
            ].map(([k, e, name, who]) => (
              <li key={k} className={`step st-${steps[k as string] ?? "wait"}`}>
                <span className="step-ico">{e}</span>
                <span className="step-name">{name}</span>
                {showTech ? <span className="step-who">{who}</span> : null}
                <span className="step-state">
                  {steps[k as string] === "done" ? "✔" : steps[k as string] === "run" ? <i className="spin" /> : steps[k as string] === "fail" ? "!" : steps[k as string] === "skip" ? "–" : ""}
                </span>
              </li>
            ))}
          </ol>
          {steps.draw === "run" ? <p className="hint">Drawing every part… {elapsed}s</p> : null}

          {error ? (
            <div className="err glass">
              <strong>Oops! 🙈</strong>
              <p>{error}</p>
              <div className="err-row">
                <button className="btn btn-primary" onClick={() => void start()}>
                  Try again
                </button>
                <button className="btn btn-ghost" onClick={goHome}>
                  Back
                </button>
              </div>
            </div>
          ) : null}
        </main>
      ) : null}

      {/* ------------------------------------------------------------ EXPLORE / QUIZ / RESULTS */}
      <div hidden={tab !== "imagine"}>
        <ImagineStudio
          language={language}
          autoSpeak={autoSpeak}
          onXp={(n, why) => addXp(n, why)}
          onToast={toast}
          onExplore={openExplore}
          onPaint={openPaint}
        />
      </div>

      <div hidden={tab !== "paint"}>
        <PaintStudio
          key={paintPage?.key ?? 0}
          coloringSvg={paintPage?.svg}
          coloringTitle={paintPage?.title}
          onStroke={() => {
            painted.current = true;
          }}
          onReward={(why) => addXp(20, why)}
          onBringToLife={(b64, url) => {
            const pic = { base64: b64, dataUrl: url };
            setTab("explore");
            setPhoto(pic);
            setText("");
            addXp(15, "Artist at work 🎨");
            void start("", pic);
          }}
        />
      </div>

      {tab === "explore" && (phase === "explore" || phase === "quiz" || phase === "results") && drawing && understanding ? (
        <main className="explore">
          <section className="stage-col">
            <div className="stage-head">
              <h2>
                <span className="big-emoji">{understanding.emoji}</span> {understanding.kidTitle}
              </h2>
              {relabeling ? (
                <span className="relabel">
                  <i className="spin" /> Switching language…
                </span>
              ) : null}
              {phase === "explore" ? (
                <div className="found">
                  <span>
                    Parts found <b>{discovered.size}</b>/{partLabels.length}
                  </span>
                  <span className="foundbar">
                    <i style={{ width: `${partLabels.length ? (discovered.size / partLabels.length) * 100 : 0}%` }} />
                  </span>
                </div>
              ) : null}
            </div>

            <SvgStage
              svg={drawing.svg}
              photoBase64={drawing.photoBase64}
              labels={drawing.labels}
              selected={phase === "explore" ? selected : null}
              discovered={discovered}
              quizTarget={phase === "quiz" ? quizTarget : null}
              hideLabels={phase === "quiz"}
              xray={xray}
              exploded={exploded}
              onSelect={phase === "explore" ? (l) => void selectPart(l) : undefined}
              onParts={setParts}
            />

            {phase === "explore" ? (
              <div className="stage-tools glass">
                {drawing.photoBase64 ? (
                  <label className="xray">
                    <span>✏️ Drawing</span>
                    <input type="range" min={0} max={100} value={xray * 100} onChange={(e) => setXray(Number(e.target.value) / 100)} />
                    <span>📷 Real</span>
                  </label>
                ) : null}
                {drawing.photoBase64 ? (
                  <button className={`chip-btn ${exploded ? "on" : ""}`} onClick={() => setExploded((x) => !x)}>
                    🧊 3D layers
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="part-chips">
              {phase === "explore"
                ? partLabels.map((l) => (
                    <button key={l} className={`pchip ${discovered.has(l) ? "found" : ""} ${selected === l ? "sel" : ""}`} onClick={() => void selectPart(l)}>
                      {discovered.has(l) ? "✔ " : "❓ "}
                      {discovered.has(l) ? l : "???"}
                    </button>
                  ))
                : null}
            </div>
          </section>

          <aside className="side-col">
            {phase === "explore" ? (
              <>
                <div className="buddy-row">
                  <Buddy speaking={speaking} mood={mood} />
                  <div className="bubble glass">
                    {selected ? (
                      explaining && !current ? (
                        <p className="thinking">
                          Thinking about <b>{selected}</b>… <i className="spin" />
                        </p>
                      ) : current ? (
                        <p>
                          <b>
                            {current.emoji} {current.title}
                          </b>
                        </p>
                      ) : null
                    ) : (
                      <p>{partLabels.length ? "Tap any glowing dot or name on the picture! 👆" : understanding.intro}</p>
                    )}
                  </div>
                </div>

                {current ? (
                  <div className="part-card glass" key={selected}>
                    <p className="exp">{current.explanation}</p>
                    <div className="analogy">💡 {current.analogy}</div>
                    <div className="wow">🤯 {current.wow}</div>
                    {currentDeep ? (
                      <div className="deep">
                        <span className="deep-tag">🔭 Deep dive</span>
                        <p>{currentDeep.explanation}</p>
                        <p className="wow2">✨ {currentDeep.wow}</p>
                      </div>
                    ) : null}
                    <div className="card-actions">
                      <button className="btn btn-blue" onClick={() => (speaking ? stopSpeaking() : void speak(`${current.title}. ${current.explanation} ${current.analogy}`, language))}>
                        {speaking ? "⏹ Stop" : "🔊 Listen"}
                      </button>
                      <button className="btn btn-purple" onClick={() => void exploreMore()} disabled={explaining}>
                        {explaining ? "…" : currentDeep ? "🔁 Hear again" : "🔭 Explore more"}
                      </button>
                    </div>
                  </div>
                ) : null}

                <button className="btn btn-go quiz-cta" onClick={startQuiz} disabled={partLabels.length < 2}>
                  🧩 Quiz me! <small>{Object.keys(pictures).length ? `with ${Object.keys(pictures).length} picture rounds` : ""}</small>
                </button>
                {liveTurn.current ? (
                  <button className="btn btn-purple games-cta" onClick={openGames} disabled={!games}>
                    🎮 Play 5 games <small>{games ? "X-ray, trace, quests and more" : "getting the games ready…"}</small>
                  </button>
                ) : null}

                {facts.length > 0 && factsKind !== "daily" ? (
                  <div className="facts-list">
                    <h4>🌍 Fun facts from the web</h4>
                    {facts.slice(0, 4).map((f, i) => (
                      <div className="mini-fact glass" key={i}>
                        <span>{f.emoji}</span>
                        <p>
                          {f.fact}
                          {f.source ? (
                            <a href={f.url} target="_blank" rel="noreferrer">
                              {" "}
                              · {f.source}
                            </a>
                          ) : null}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : null}

                <button className="btn btn-ghost" onClick={goHome}>
                  📸 Explore something new
                </button>
              </>
            ) : null}

            {phase === "quiz" ? (
              <Quiz
                questions={questions}
                language={language}
                onTarget={setQuizTarget}
                onAnswer={(ok, streak) => {
                  if (ok) {
                    addXp(20 + (streak >= 3 ? 10 : 0), streak >= 3 ? `Combo x${streak}!` : "Correct!");
                    confetti({ particleCount: 50, spread: 60, origin: { x: 0.75, y: 0.6 } });
                  }
                }}
                onFinish={finishQuiz}
              />
            ) : null}

            {phase === "results" && result ? (
              <div className="results glass">
                <div className="trophy">{result.score === result.total ? "🏆" : result.score >= result.total / 2 ? "🥈" : "🌟"}</div>
                <h2>
                  {result.score} / {result.total}
                </h2>
                <div className="stars-rate">
                  {[1, 2, 3].map((s) => (
                    <span key={s} className={result.score / result.total >= s / 3 - 0.01 ? "lit" : ""}>
                      ★
                    </span>
                  ))}
                </div>
                <p>{result.score === result.total ? "PERFECT! You are an expert!" : "Awesome try! Explore again to get all 3 stars."}</p>
                <div className="card-actions">
                  <button className="btn btn-go" onClick={startQuiz}>
                    🔁 Play again
                  </button>
                  <button className="btn btn-blue" onClick={() => setPhase("explore")}>
                    🔍 Back to exploring
                  </button>
                </div>
                <button className="btn btn-ghost" onClick={goHome}>
                  📸 New adventure
                </button>
              </div>
            ) : null}
          </aside>
        </main>
      ) : null}

      {playOpen ? (
        <div className="play-sheet" role="dialog" aria-modal="true" aria-label="Mini-games">
          <div className="play-bar">
            <strong>🎮 {understanding?.kidTitle ?? "Games"}</strong>
            <button className="btn btn-blue" onClick={() => setPlayOpen(false)}>
              ✕ Back
            </button>
          </div>
          <iframe className="play-frame" src="/play" title="Mini-games" allow="autoplay" />
        </div>
      ) : null}

      {voiceOpen ? (
        <VoiceCloneModal
          language={language}
          current={parentVoice}
          onClose={() => setVoiceOpen(false)}
          onSaved={(v) => {
            setParentVoiceState(v);
            toast(v ? `💛 Explanations now use ${v.name}'s voice` : "Your voice is deleted");
          }}
        />
      ) : null}

      {camOpen ? (
        <CameraModal
          onShot={(f) => {
            setCamOpen(false);
            void takeFile(f);
          }}
          onClose={() => setCamOpen(false)}
          onFail={() => {
            setCamOpen(false);
            toast("I could not open the camera. Choose a photo instead.");
            fileRef.current?.click();
          }}
        />
      ) : null}

      <Toasts items={toasts} />
    </div>
  );
}
