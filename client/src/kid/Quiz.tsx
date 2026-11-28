import DOMPurify from "dompurify";
import { useEffect, useMemo, useState } from "react";
import { tr } from "./i18n";
import { sfx, shuffle, speak, type QuizClue } from "./lib";

export interface QuizQuestion {
  kind: "spot" | "clue" | "picture";
  part: string;
  prompt: string;
  options: string[];
  afterFact?: string;
  pictureSvg?: string;
}

export function buildQuiz(
  labels: string[],
  clues: QuizClue[],
  pictures: Record<string, string>,
): QuizQuestion[] {
  const pool = shuffle(labels).slice(0, 6);
  const clueBy = new Map(clues.map((c) => [c.part, c]));
  let pics = 0;
  return pool.map((part, i) => {
    const others = shuffle(labels.filter((l) => l !== part)).slice(0, 3);
    const options = shuffle([part, ...others]);
    const clue = clueBy.get(part);
    const pic = pictures[part];
    if (pic && pics < 2 && i > 0) {
      pics += 1;
      return { kind: "picture", part, prompt: "Which part is this?", options, pictureSvg: pic, afterFact: clue?.afterFact };
    }
    if (clue && i % 2 === 1) {
      return { kind: "clue", part, prompt: clue.clue, options, afterFact: clue.afterFact };
    }
    return { kind: "spot", part, prompt: "What is the glowing part called?", options, afterFact: clue?.afterFact };
  });
}

interface Props {
  questions: QuizQuestion[];
  language: string;
  onTarget: (part: string | null) => void;
  onAnswer: (correct: boolean, streak: number) => void;
  onFinish: (score: number, total: number) => void;
}

export function Quiz({ questions, language, onTarget, onAnswer, onFinish }: Props) {
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const q = questions[idx];

  useEffect(() => {
    onTarget(q && q.kind === "spot" ? q.part : null);
    if (q) void speak(q.kind === "clue" ? q.prompt : tr(q.prompt, language), language);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx]);

  const safePic = useMemo(
    () => (q?.pictureSvg ? DOMPurify.sanitize(q.pictureSvg, { USE_PROFILES: { svg: true, svgFilters: true } }) : ""),
    [q],
  );

  if (!q) return null;
  const answered = picked !== null;
  const correct = picked === q.part;

  const choose = (opt: string) => {
    if (answered) return;
    setPicked(opt);
    const ok = opt === q.part;
    const nextStreak = ok ? streak + 1 : 0;
    setStreak(nextStreak);
    if (ok) setScore((s) => s + 1);
    sfx(ok ? "ding" : "wrong");
    onTarget(q.part);
    onAnswer(ok, nextStreak);
    const line = ok
      ? `${tr("Yes!", language)} ${q.part}! ${q.afterFact ?? ""}`
      : `${tr("Almost! It is the", language)} ${q.part}. ${q.afterFact ?? ""}`;
    void speak(line, language);
  };

  const next = () => {
    if (idx + 1 >= questions.length) {
      onTarget(null);
      onFinish(score, questions.length);
      return;
    }
    setPicked(null);
    setIdx(idx + 1);
  };

  return (
    <div className="quiz glass">
      <div className="quiz-top">
        <span className="quiz-count">
          Question {idx + 1} / {questions.length}
        </span>
        <div className="quiz-dots">
          {questions.map((_, i) => (
            <span key={i} className={`qdot ${i < idx ? "done" : i === idx ? "now" : ""}`} />
          ))}
        </div>
        {streak >= 2 ? <span className="combo">🔥 x{streak} combo!</span> : null}
      </div>
      <div className={`quiz-kind kind-${q.kind}`}>
        {q.kind === "spot" ? "👀 Spot it" : q.kind === "clue" ? "🕵️ Riddle" : "🎨 Picture round"}
      </div>
      <h3 className="quiz-prompt">{q.prompt}</h3>
      {q.kind === "picture" && safePic ? (
        <div className="quiz-picture" dangerouslySetInnerHTML={{ __html: safePic }} />
      ) : null}
      <div className="quiz-options">
        {q.options.map((opt, i) => {
          const state = !answered ? "" : opt === q.part ? "right" : opt === picked ? "wrong" : "dim";
          return (
            <button key={opt} className={`opt opt-${i} ${state}`} onClick={() => choose(opt)}>
              <span className="opt-letter">{"ABCD"[i]}</span>
              {opt}
            </button>
          );
        })}
      </div>
      {answered ? (
        <div className={`quiz-feedback ${correct ? "ok" : "no"}`}>
          <strong>{correct ? "🎉 Brilliant! +20 XP" : `💡 It's the ${q.part}`}</strong>
          {q.afterFact ? <p>{q.afterFact}</p> : null}
          <button className="btn btn-primary" onClick={next}>
            {idx + 1 >= questions.length ? "See my score 🏆" : "Next question ➜"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
