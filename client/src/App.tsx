import {
  MAX_IMAGE_BYTES,
  MAX_TEXT_LENGTH,
  MetricsResponseSchema,
  type DidYouKnowCard,
  type MetricsResponse,
  type ServerMessage,
  type StagePostMessage,
} from "@curious-minds/shared";
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { StageViewer } from "./components/StageViewer";
import { useWebSocket } from "./hooks/useWebSocket";

type ViewMode = "explore" | "observability";

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "de", label: "Deutsch" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
] as const;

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
  const [language, setLanguage] = useState<string>("en");
  const [question, setQuestion] = useState<string>("");
  const [buddyMessage, setBuddyMessage] = useState<string>(
    "Hi explorer! Ask me how anything works, or upload a photo to start.",
  );
  const [stageLog, setStageLog] = useState<string[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rawSvg, setRawSvg] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [stageHtml, setStageHtml] = useState<string | null>(null);
  const [cards, setCards] = useState<DidYouKnowCard[]>([]);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);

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
    preferredLanguage: language,
    onMessage: handleServerMessage,
  });

  useEffect(() => {
    const nextPath = view === "observability" ? "/observability" : "/";
    if (window.location.pathname !== nextPath) {
      window.history.replaceState(null, "", nextPath);
    }
  }, [view]);

  useEffect(() => {
    if (view !== "observability") {
      return;
    }

    const controller = new AbortController();
    setMetricsError(null);

    fetch("/api/metrics", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const json: unknown = await response.json();
        const parsed = MetricsResponseSchema.safeParse(json);
        if (!parsed.success) {
          throw new Error("Invalid metrics payload");
        }
        setMetrics(parsed.data);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setMetricsError(
          err instanceof Error ? err.message : "Failed to load metrics",
        );
      });

    return () => {
      controller.abort();
    };
  }, [view]);

  const handleLanguageChange = (nextLang: string): void => {
    setLanguage(nextLang);
    send({
      type: "language.change",
      turnId: createTurnId(),
      language: nextLang,
    });
  };

  const handleSubmitQuestion = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed) {
      return;
    }

    const sent = send({
      type: "text.query",
      turnId: createTurnId(),
      text: trimmed,
      language,
    });

    if (sent) {
      setQuestion("");
    }
  };

  const handleFileUpload = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      setBuddyMessage("That photo is over 6 MB — please pick a smaller photo!");
      return;
    }

    const mimeType =
      file.type === "image/png" ||
      file.type === "image/webp" ||
      file.type === "image/jpeg"
        ? file.type
        : null;

    if (!mimeType) {
      setBuddyMessage("Please upload a JPEG, PNG, or WebP photo.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      if (!dataUrl) {
        return;
      }
      const commaIndex = dataUrl.indexOf(",");
      if (commaIndex === -1) {
        return;
      }
      const base64 = dataUrl.slice(commaIndex + 1);
      setPreviewUrl(dataUrl);
      send({
        type: "image.capture",
        turnId: createTurnId(),
        mimeType,
        imageBase64: base64,
      });
    };
    reader.readAsDataURL(file);
  };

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
          <span className={`status-pill status-${connectionState}`}>
            {connectionState}
          </span>
        </div>

        <div className="top-controls">
          <label className="lang-select">
            <span className="sr-only">Language</span>
            <select
              value={language}
              onChange={(event) => handleLanguageChange(event.target.value)}
            >
              {LANGUAGES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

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
              Observability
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
          <section className="control-panel">
            <div className="buddy-card">
              <div className="buddy-label">Curious Buddy</div>
              <p>{buddyMessage}</p>
            </div>

            <div className="capture-card">
              <label className="upload-button">
                <span>Upload or Snap Photo</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  onChange={handleFileUpload}
                />
              </label>
              {previewUrl ? (
                <img
                  className="photo-preview"
                  src={previewUrl}
                  alt="Captured exploration preview"
                />
              ) : null}
            </div>

            <form className="question-form" onSubmit={handleSubmitQuestion}>
              <input
                type="text"
                value={question}
                maxLength={MAX_TEXT_LENGTH}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder="Ask anything... e.g. How does a bicycle work?"
                aria-label="Ask a question"
              />
              <button type="submit" disabled={connectionState !== "connected"}>
                Ask
              </button>
            </form>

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

            <div className="activity-card">
              <h3>Pipeline Status</h3>
              {stageLog.length === 0 ? (
                <p className="muted">Waiting for your first curiosity turn...</p>
              ) : (
                <ul>
                  {stageLog.map((entry, idx) => (
                    <li key={`${idx}-${entry}`}>{entry}</li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="stage-panel">
            <StageViewer
              html={stageHtml}
              rawSvg={rawSvg}
              photoBase64={photoBase64}
              onStageMessage={handleStageMessage}
            />
          </section>
        </main>
      ) : (
        <main className="observability-layout">
          <section className="obs-card">
            <h2>Active Gemini Per-Stage Models</h2>
            <p className="muted">
              Session: <code>{sessionId ?? "connecting..."}</code>
            </p>
            <div className="model-grid">
              {Object.entries(models ?? metrics?.models ?? {}).map(
                ([stage, modelName]) => (
                  <div key={stage} className="model-tile">
                    <span className="model-stage">{stage}</span>
                    <code>{modelName}</code>
                  </div>
                ),
              )}
            </div>
          </section>

          <section className="obs-card">
            <h2>ClickHouse Pipeline Telemetry</h2>
            {metricsError ? (
              <p className="muted">Could not load metrics: {metricsError}</p>
            ) : metrics ? (
              <div className="metrics-summary">
                <div>
                  <span className="metric-label">ClickHouse Status</span>
                  <strong>
                    {metrics.configured ? "Configured" : "Not Configured Yet"}
                  </strong>
                </div>
                <div>
                  <span className="metric-label">Total Explorations</span>
                  <strong>{metrics.totalExplorations}</strong>
                </div>
                <div>
                  <span className="metric-label">Error Rate</span>
                  <strong>{(metrics.errorRate * 100).toFixed(1)}%</strong>
                </div>
              </div>
            ) : (
              <p className="muted">Loading metrics...</p>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
