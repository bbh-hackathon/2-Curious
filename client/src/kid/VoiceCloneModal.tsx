// Parent voice: a grown-up records ~20 s, Gradium makes an Instant Voice Clone,
// and the buddy then explains every part in that voice.
import { useEffect, useRef, useState } from "react";
import { api, setParentVoice, speak, stopSpeaking, WavRecorder, type ParentVoice } from "./lib";

const SCRIPTS: Record<string, string> = {
  en: "Hello, my little explorer! Today we are going to find out how things really work. Look closely at every part. Can you see the wheels turning, the lights shining and the engine humming? I love learning new things with you. Let's be curious together!",
  de: "Hallo, mein kleiner Entdecker! Heute finden wir heraus, wie Dinge wirklich funktionieren. Schau dir jedes Teil genau an. Siehst du, wie sich die Räder drehen, die Lichter leuchten und der Motor brummt? Ich lerne so gern neue Dinge mit dir. Lass uns zusammen neugierig sein!",
  es: "¡Hola, mi pequeño explorador! Hoy vamos a descubrir cómo funcionan las cosas de verdad. Mira con atención cada parte. ¿Ves cómo giran las ruedas, brillan las luces y ruge el motor? Me encanta aprender cosas nuevas contigo. ¡Seamos curiosos juntos!",
  fr: "Bonjour, mon petit explorateur ! Aujourd'hui, nous allons découvrir comment les choses fonctionnent vraiment. Regarde bien chaque partie. Tu vois les roues tourner, les lumières briller et le moteur ronronner ? J'adore apprendre de nouvelles choses avec toi. Soyons curieux ensemble !",
};
const TEST: Record<string, string> = {
  en: "Hi sweetheart! This is the boiler. It heats water into steam, and the steam pushes the train forward. Isn't that amazing?",
  de: "Hallo Schatz! Das ist der Kessel. Er macht aus Wasser Dampf, und der Dampf schiebt den Zug nach vorne. Ist das nicht toll?",
  es: "¡Hola, cariño! Esta es la caldera. Calienta el agua hasta hacer vapor, y el vapor empuja el tren. ¿No es increíble?",
  fr: "Coucou mon cœur ! Voici la chaudière. Elle chauffe l'eau en vapeur, et la vapeur fait avancer le train. C'est génial, non ?",
};
const MIN_S = 12;
const MAX_S = 40;

type Step = "intro" | "rec" | "review" | "making" | "done" | "error";

export function VoiceCloneModal({
  language,
  current,
  onClose,
  onSaved,
}: {
  language: string;
  current: ParentVoice | null;
  onClose: () => void;
  onSaved: (v: ParentVoice | null) => void;
}) {
  const lang = SCRIPTS[language] ? language : "en";
  const [step, setStep] = useState<Step>("intro");
  const [consent, setConsent] = useState(false);
  const [name, setName] = useState(current?.name ?? "Mum");
  const [secs, setSecs] = useState(0);
  const [level, setLevel] = useState(0);
  const [clip, setClip] = useState<{ base64: string; url: string; seconds: number } | null>(null);
  const [err, setErr] = useState("");
  const [voice, setVoice] = useState<ParentVoice | null>(null);
  const recRef = useRef<WavRecorder | null>(null);
  const t0 = useRef(0);

  // Timer + auto stop
  useEffect(() => {
    if (step !== "rec") return;
    const iv = setInterval(() => {
      const s = (performance.now() - t0.current) / 1000;
      setSecs(s);
      if (s >= MAX_S) void stopRec();
    }, 200);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && step !== "making" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const close = () => {
    void recRef.current?.stop().catch(() => undefined);
    recRef.current = null;
    stopSpeaking();
    onClose();
  };

  const startRec = async () => {
    stopSpeaking();
    setErr("");
    try {
      const rec = new WavRecorder();
      rec.onLevel = setLevel;
      await rec.start();
      recRef.current = rec;
      t0.current = performance.now();
      setSecs(0);
      setStep("rec");
    } catch {
      setErr("Please allow the microphone, then try again.");
      setStep("error");
    }
  };

  const stopRec = async () => {
    const rec = recRef.current;
    recRef.current = null;
    if (!rec) return;
    const { base64, seconds } = await rec.stop();
    setLevel(0);
    if (seconds < MIN_S) {
      setErr(`That was ${Math.round(seconds)} seconds. Read the whole text: I need at least ${MIN_S} seconds.`);
      setStep("error");
      return;
    }
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    setClip({ base64, url, seconds });
    setStep("review");
  };

  const create = async () => {
    if (!clip) return;
    setStep("making");
    try {
      const r = await api.cloneVoice(clip.base64, lang === "en" || lang === "de" || lang === "es" || lang === "fr" ? lang : "en", name.trim() || "Parent");
      const v: ParentVoice = { id: r.voiceId, name: r.name, language: r.language, on: true };
      setParentVoice(v);
      // The old voice is deleted only after the new one works.
      if (current && current.id !== v.id) void api.deleteVoice(current.id).catch(() => undefined);
      setVoice(v);
      onSaved(v);
      setStep("done");
      void speak(TEST[language] ?? TEST.en!, language);
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : "Could not make the voice. Try a quieter room.");
      setStep("error");
    }
  };

  const remove = async () => {
    if (!current) return;
    await api.deleteVoice(current.id).catch(() => false);
    setParentVoice(null);
    onSaved(null);
    close();
  };

  return (
    <div className="cam-backdrop" role="dialog" aria-modal="true" aria-label="Your voice" onClick={(e) => e.target === e.currentTarget && step !== "making" && close()}>
      <div className="vc glass">
        <div className="vc-head">
          <span className="vc-ico" aria-hidden="true">
            🎙️
          </span>
          <div>
            <h3>Explain in your voice</h3>
            <p>Your child hears every explanation in your voice. Made with Gradium voice cloning.</p>
          </div>
          <button className="vc-x" onClick={close} aria-label="Close" disabled={step === "making"}>
            ✕
          </button>
        </div>

        {step === "intro" ? (
          <>
            {current ? (
              <div className="vc-current">
                <span>
                  Current voice: <b>{current.name}</b>
                </span>
                <button className="chip-btn" onClick={() => void remove()}>
                  🗑️ Delete my voice
                </button>
              </div>
            ) : null}
            <label className="vc-field">
              <span>What does your child call you?</span>
              <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Mum, Dad, Grandma…" />
            </label>
            <ul className="vc-tips">
              <li>Find a quiet room and hold the phone or laptop close.</li>
              <li>Read the short text out loud in a warm, normal voice (about 20 seconds).</li>
              <li>The voice is stored with Gradium and only this device uses it. You can delete it at any time.</li>
            </ul>
            <label className="vc-consent">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>This is my own voice, and I agree to make a digital copy of it for my child's explanations.</span>
            </label>
            <div className="vc-actions">
              <button className="btn btn-ghost" onClick={close}>
                Cancel
              </button>
              <button className="btn btn-go" onClick={() => void startRec()} disabled={!consent || !name.trim()}>
                🎤 Start recording
              </button>
            </div>
          </>
        ) : null}

        {step === "rec" ? (
          <>
            <p className="vc-script">{SCRIPTS[lang]}</p>
            <div className="vc-meter" aria-hidden="true">
              <span style={{ transform: `scaleX(${Math.max(0.04, level)})` }} />
            </div>
            <div className="vc-progress">
              <span style={{ width: `${Math.min(100, (secs / 25) * 100)}%` }} className={secs >= MIN_S ? "ok" : ""} />
            </div>
            <p className="vc-time" aria-live="polite">
              {secs < MIN_S ? `Keep reading… ${Math.ceil(MIN_S - secs)} s more` : `Great! Stop when you finish the text (${Math.round(secs)} s)`}
            </p>
            <div className="vc-actions">
              <button className="btn btn-ghost" onClick={close}>
                Cancel
              </button>
              <button className="btn btn-go" onClick={() => void stopRec()} disabled={secs < MIN_S}>
                ⏹ Done
              </button>
            </div>
          </>
        ) : null}

        {step === "review" && clip ? (
          <>
            <p className="vc-lead">Listen to your recording. Is it clear, without noise in the background?</p>
            <audio className="vc-audio" controls src={clip.url} />
            <div className="vc-actions">
              <button className="btn btn-ghost" onClick={() => void startRec()}>
                🔁 Record again
              </button>
              <button className="btn btn-go" onClick={() => void create()}>
                ✨ Make my voice
              </button>
            </div>
          </>
        ) : null}

        {step === "making" ? (
          <div className="vc-making">
            <i className="spin" />
            <p>Gradium is learning your voice… this takes a few seconds.</p>
          </div>
        ) : null}

        {step === "done" && voice ? (
          <>
            <div className="vc-done">
              <span aria-hidden="true">💛</span>
              <p>
                Done! From now on, the buddy explains in <b>{voice.name}</b>'s voice. You can switch it off in the grown-ups menu.
              </p>
            </div>
            <div className="vc-actions">
              <button className="btn btn-blue" onClick={() => void speak(TEST[language] ?? TEST.en!, language)}>
                🔊 Hear a test
              </button>
              <button className="btn btn-go" onClick={close}>
                Finish
              </button>
            </div>
          </>
        ) : null}

        {step === "error" ? (
          <>
            <p className="vc-err">{err}</p>
            <div className="vc-actions">
              <button className="btn btn-ghost" onClick={close}>
                Close
              </button>
              <button className="btn btn-go" onClick={() => void startRec()}>
                🎤 Try again
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
