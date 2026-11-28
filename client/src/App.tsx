import {
  MAX_TEXT_LENGTH,
  type DidYouKnowCard,
  type ServerMessage,
  type StagePostMessage,
} from "@curious-minds/shared";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  CameraCapture,
  type CapturedPhotoPayload,
} from "./components/CameraCapture";
import { Observability } from "./components/Observability";
import { StageViewer } from "./components/StageViewer";
import { useWebSocket } from "./hooks/useWebSocket";

type ViewMode = "explore" | "observability";

function createTurnId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function getInitialView(): ViewMode {
  return window.location.pathname === "/observability"
    ? "observability"
    : "explore";
}

export function App() {
  const [view, setView] = useState<ViewMode>(getInitialView);
  const [question, setQuestion] = useState<string>("");
  const [buddyMessage, setBuddyMessage] = useState<string>(
    "Hi explorer! Snap a photo, tap a demo picture, or ask how anything works.",
  );
  const [stageLog, setStageLog] = useState<string[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rawSvg, setRawSvg] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [stageHtml, setStageHtml] = useState<string | null>(null);
  const [cards, setCards] = useState<DidYouKnowCard[]>([]);

  const handleServerMessage = useCallback((msg: ServerMessage) => {
    switch (msg.type) {
      case "session.ready":
        setStageLog((prev) => [
          `Connected (session ${msg.sessionId.slice(0, 8)})`,
          ...prev.slice(0, 7),
        ]);
        break;
      case "stage.status":
        setStageLog((prev) => [
          `${msg.stage}: ${msg.state}${msg.latencyMs !== undefined ? ` (${msg.latencyMs}ms)` : ""}`,
          ...prev.slice(0, 7),
        ]);
        break;
      case "vision.ready":
        setBuddyMessage(`${msg.subject} — ${msg.summary}`);
        break;
      case "plan.ready":
        setBuddyMessage(msg.voiceIntro);
        break;
      case "tavily.facts":
        setCards(msg.cards);
        break;
      case "svg.raw":
        setRawSvg(msg.svg);
        setPhotoBase64(msg.photoBase64 ?? null);
        break;
      case "html5.ready":
        setStageHtml(msg.html);
        break;
      case "error":
        setBuddyMessage(msg.message);
        break;
      default:
        break;
    }
  }, []);

  const { connectionState, sessionId, models, lastError, send } = useWebSocket({
    preferredLanguage: "en",
    onMessage: handleServerMessage,
  });

  useEffect(() => {
    const nextPath = view === "observability" ? "/observability" : "/";
    if (window.location.pathname !== nextPath) {
      window.history.replaceState(null, "", nextPath);
    }
  }, [view]);

  const submitPrompt = useCallback(
    (rawPrompt: string, existingTurnId?: string): boolean => {
      const trimmed = rawPrompt.trim();
      if (!trimmed) {
        return false;
      }
      return send({
        type: "text.query",
        turnId: existingTurnId ?? createTurnId(),
        text: trimmed,
        language: "en",
      });
    },
    [send],
  );

  const handleSubmitQuestion = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (submitPrompt(question)) {
      setQuestion("");
    }
  };

  const handlePhotoCapture = useCallback(
    (payload: CapturedPhotoPayload) => {
      const turnId = createTurnId();
      setPreviewUrl(payload.dataUrl);
      send({
        type: "image.capture",
        turnId,
        mimeType: payload.mimeType,
        imageBase64: payload.base64,
      });

      if (payload.suggestedPrompt) {
        submitPrompt(payload.suggestedPrompt, turnId);
      }
    },
    [send, submitPrompt],
  );

  const handleStageMessage = useCallback(
    (message: StagePostMessage) => {
      if (message.type === "speak") {
        send({
          type: "part.tap",
          turnId: createTurnId(),
          label: message.label,
          context: message.text,
        });
      } else if (message.type === "quiz_score") {
        setBuddyMessage(
          `Awesome job! You scored ${message.score} out of ${message.total}!`,
        );
      }
    },
    [send],
  );

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <span className="brand-dot" aria-hidden="true" />
          <h1>Curious Minds</h1>
          <span
            className={`status-pill status-${connectionState}`}
            aria-label={`Connection status: ${connectionState}`}
          >
            {connectionState}
          </span>
        </div>

        <div className="top-controls">
          <nav className="view-toggle" aria-label="Primary views">
            <button
              type="button"
              className={view === "explore" ? "active" : ""}
              onClick={() => setView("explore")}
            >
              Explore
            </button>
            <button
              type="button"
              className={view === "observability" ? "active" : ""}
              onClick={() => setView("observability")}
            >
              Metrics
            </button>
          </nav>
        </div>
      </header>

      {lastError ? (
        <div className="error-banner" role="status">
          {lastError}
        </div>
      ) : null}

      {view === "explore" ? (
        <main className="explore-layout">
          <section className="buddy-card" aria-live="polite">
            <div className="buddy-header">
              <div className="buddy-label">Curious Buddy</div>
              {previewUrl ? (
                <div className="buddy-thumb-wrap">
                  <img
                    className="buddy-thumb"
                    src={previewUrl}
                    alt="Captured photo thumbnail"
                  />
                  <button
                    type="button"
                    className="thumb-clear"
                    aria-label="Remove captured photo"
                    onClick={() => setPreviewUrl(null)}
                  >
                    ×
                  </button>
                </div>
              ) : null}
            </div>
            <p>{buddyMessage}</p>
          </section>

          <section className="stage-panel">
            <StageViewer
              html={stageHtml}
              rawSvg={rawSvg}
              photoBase64={photoBase64}
              connected={connectionState === "connected"}
              onStageMessage={handleStageMessage}
              onQuickPrompt={(prompt) => {
                submitPrompt(prompt);
              }}
            />
          </section>

          <section className="control-panel">
            <div className="input-dock">
              <CameraCapture
                disabled={connectionState !== "connected"}
                onCapture={handlePhotoCapture}
                onError={(message) => setBuddyMessage(message)}
              />

              <form className="question-form" onSubmit={handleSubmitQuestion}>
                <input
                  type="text"
                  value={question}
                  maxLength={MAX_TEXT_LENGTH}
                  enterKeyHint="send"
                  autoComplete="off"
                  onChange={(event) => setQuestion(event.target.value)}
                  placeholder="Ask anything... e.g. How does a bicycle work?"
                  aria-label="Ask a question"
                />
                <button
                  type="submit"
                  disabled={connectionState !== "connected" || !question.trim()}
                >
                  Ask
                </button>
              </form>
            </div>

            {previewUrl ? (
              <div className="capture-preview-desktop">
                <img
                  className="photo-preview"
                  src={previewUrl}
                  alt="Captured exploration preview"
                />
              </div>
            ) : null}

            {cards.length > 0 ? (
              <div className="facts-card">
                <h3>Did You Know?</h3>
                <ul>
                  {cards.map((card) => (
                    <li key={card.url}>
                      <strong>{card.title}</strong>
                      <p>{card.snippet}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <details className="activity-card">
              <summary>
                <span>Pipeline Status</span>
                <span className="activity-count">{stageLog.length}</span>
              </summary>
              {stageLog.length === 0 ? (
                <p className="muted">Waiting for your first curiosity turn...</p>
              ) : (
                <ul>
                  {stageLog.map((entry, idx) => (
                    <li key={`${idx}-${entry}`}>{entry}</li>
                  ))}
                </ul>
              )}
            </details>
          </section>
        </main>
      ) : (
        <Observability sessionId={sessionId} models={models} />
      )}
    </div>
  );
}
