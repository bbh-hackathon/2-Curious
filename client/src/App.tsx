import {
  MAX_IMAGE_BYTES,
  MAX_TEXT_LENGTH,
  MetricsResponseSchema,
  StageRenderResponseSchema,
  StageSampleMetaSchema,
  type DidYouKnowCard,
  type ExperienceMode,
  type MetricsResponse,
  type ServerMessage,
  type StageBlueprint,
  type StagePostMessage,
  type StageSampleMeta,
} from "@curious-minds/shared";
import {
  Activity,
  Camera,
  FolderUp,
  ImagePlus,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { z } from "zod";
import { StageViewer } from "./components/StageViewer";
import { useWebSocket } from "./hooks/useWebSocket";

type ViewMode = "explore" | "observability";

const SamplesResponseSchema = z.object({
  samples: z.array(StageSampleMetaSchema),
  geminiConfigured: z.boolean(),
  espressoConfigured: z.boolean().optional(),
  html5Model: z.string(),
});

const LANGUAGES = [
  { code: "en", label: "🇬🇧 EN" },
  { code: "de", label: "🇩🇪 DE" },
  { code: "es", label: "🇪🇸 ES" },
  { code: "fr", label: "🇫🇷 FR" },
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

function describeStageProgress(stage: string, state: string): string | null {
  if (state !== "running" && state !== "started") {
    return null;
  }
  switch (stage) {
    case "vision":
      return "👀 Looking closely at your photo with Gemini Vision...";
    case "planner":
      return "🧠 Planning your interactive toy with Gemini...";
    case "espresso":
      return "🎨 F13 Espresso is drawing your crisp vector art (5–20s)...";
    case "blueprint":
      return "✨ Gemini is crafting your mini-games, quiz & superpowers...";
    case "followup":
      return "💬 Buddy is thinking of a fun answer...";
    default:
      return `Working on ${stage}...`;
  }
}

export function App() {
  const [view, setView] = useState<ViewMode>(getInitialView);
  const [language, setLanguage] = useState<string>("en");
  const [question, setQuestion] = useState<string>("");
  const [buddyMessage, setBuddyMessage] = useState<string | null>(null);
  const [liveStatusMessage, setLiveStatusMessage] = useState<string | null>(
    null,
  );
  const [stageLog, setStageLog] = useState<string[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rawSvg, setRawSvg] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [stageHtml, setStageHtml] = useState<string | null>(null);
  const [blueprint, setBlueprint] = useState<StageBlueprint | null>(null);
  const [blueprintSource, setBlueprintSource] = useState<
    "gemini" | "fallback" | undefined
  >(undefined);
  const [blueprintModel, setBlueprintModel] = useState<string | undefined>(
    undefined,
  );
  const [isHydrating, setIsHydrating] = useState<boolean>(false);
  const [samples, setSamples] = useState<StageSampleMeta[]>([]);
  const [activeSampleId, setActiveSampleId] = useState<string | null>(null);
  const [customSvgText, setCustomSvgText] = useState<string | null>(null);
  const [customSvgName, setCustomSvgName] = useState<string | null>(null);
  const [customPhotoBase64, setCustomPhotoBase64] = useState<string | null>(
    null,
  );
  const [customMode, setCustomMode] = useState<ExperienceMode>("xray");
  const [cards, setCards] = useState<DidYouKnowCard[]>([]);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  const didAutoLoadSampleRef = useRef<boolean>(false);

  const handleServerMessage = useCallback((msg: ServerMessage) => {
    switch (msg.type) {
      case "session.ready":
        setStageLog((prev) => [
          `Connected (session ${msg.sessionId.slice(0, 8)}, ${msg.models.html5})`,
          ...prev.slice(0, 9),
        ]);
        break;
      case "stage.status": {
        setStageLog((prev) => [
          `${msg.stage}: ${msg.state}${msg.latencyMs !== undefined ? ` (${msg.latencyMs}ms)` : ""}`,
          ...prev.slice(0, 9),
        ]);
        const progressText = describeStageProgress(msg.stage, msg.state);
        if (progressText) {
          setLiveStatusMessage(progressText);
        } else if (
          msg.stage === "blueprint" ||
          msg.stage === "followup" ||
          msg.state === "failed"
        ) {
          setLiveStatusMessage(null);
        }
        break;
      }
      case "vision.ready":
        setBuddyMessage(`Ooh! I spotted ${msg.subject}! ${msg.summary}`);
        break;
      case "plan.ready":
        setBuddyMessage(msg.voiceIntro);
        break;
      case "tavily.facts":
        setCards(msg.cards);
        break;
      case "svg.raw":
        setActiveSampleId(null);
        setRawSvg(msg.svg);
        setPhotoBase64(msg.photoBase64 ?? null);
        setStageHtml(null);
        setBlueprint(null);
        setIsHydrating(true);
        break;
      case "stage.blueprint":
        setBlueprint(msg.blueprint);
        setBlueprintSource(msg.source);
        setBlueprintModel(msg.model);
        setIsHydrating(false);
        setLiveStatusMessage(null);
        break;
      case "html5.ready":
        setStageHtml(msg.html);
        setIsHydrating(false);
        setLiveStatusMessage(null);
        break;
      case "error":
        setBuddyMessage(msg.message);
        setIsHydrating(false);
        setLiveStatusMessage(null);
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

  const renderStageFromApi = useCallback(
    async (payload: {
      sampleId?: string;
      svg?: string;
      photoBase64?: string;
      mode?: ExperienceMode;
      subject?: string;
      question?: string;
    }) => {
      setIsHydrating(true);
      setLiveStatusMessage("✨ Gemini is building your gamified world...");
      setStageHtml(null);
      if (payload.svg) {
        setRawSvg(payload.svg);
        setPhotoBase64(payload.photoBase64 ?? null);
      }

      try {
        const response = await fetch("/api/stage/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            language,
          }),
        });
        if (!response.ok) {
          const errText = await response.text();
          throw new Error(errText || `HTTP ${response.status}`);
        }
        const json: unknown = await response.json();
        const parsed = StageRenderResponseSchema.safeParse(json);
        if (!parsed.success) {
          throw new Error("Invalid stage render payload");
        }

        const data = parsed.data;
        setRawSvg(data.svg);
        setPhotoBase64(data.photoBase64 ?? null);
        setBlueprint(data.blueprint);
        setBlueprintSource(data.source);
        setBlueprintModel(data.model);
        setBuddyMessage(data.blueprint.storyHook);
        setStageLog((prev) => [
          `stage.blueprint (${data.source}, ${data.model}, ${data.inspection.labels.length} labels, ${data.latencyMs}ms)`,
          ...prev.slice(0, 9),
        ]);
      } catch (err) {
        setBuddyMessage(
          `Could not launch world: ${err instanceof Error ? err.message : "unknown error"}`,
        );
      } finally {
        setIsHydrating(false);
        setLiveStatusMessage(null);
      }
    },
    [language],
  );

  // Auto-load sample only if ?sample=... is passed or on first boot
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/stage/samples", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const json: unknown = await res.json();
        const parsed = SamplesResponseSchema.safeParse(json);
        if (parsed.success) {
          setSamples(parsed.data.samples);
          if (!didAutoLoadSampleRef.current && parsed.data.samples.length > 0) {
            const requestedSample = new URLSearchParams(
              window.location.search,
            ).get("sample");
            const match =
              (requestedSample
                ? parsed.data.samples.find((s) => s.id === requestedSample)
                : null) ?? parsed.data.samples[0]!;
            didAutoLoadSampleRef.current = true;
            setActiveSampleId(match.id);
            void renderStageFromApi({
              sampleId: match.id,
              question: match.defaultQuestion,
            });
          }
        }
      })
      .catch(() => {
        // Non-blocking
      });

    return () => {
      controller.abort();
    };
  }, [renderStageFromApi]);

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

  const handleLoadSample = (sample: StageSampleMeta): void => {
    setActiveSampleId(sample.id);
    void renderStageFromApi({
      sampleId: sample.id,
      question: sample.defaultQuestion,
    });
  };

  const handleCustomSvgUpload = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : null;
      if (!text || !text.includes("<svg")) {
        setBuddyMessage("That file doesn't look like an SVG image.");
        return;
      }
      setCustomSvgText(text);
      setCustomSvgName(file.name);
      setActiveSampleId(null);
      const inferredSubject = file.name
        .replace(/\.svg$/i, "")
        .replace(/[-_]+/g, " ");
      void renderStageFromApi({
        svg: text,
        photoBase64: customPhotoBase64 ?? undefined,
        mode: customMode,
        subject: inferredSubject || "F13 Espresso Illustration",
      });
    };
    reader.readAsText(file);
  };

  const handleCustomPhotoUpload = (
    event: ChangeEvent<HTMLInputElement>,
  ): void => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      if (!dataUrl) return;
      const commaIdx = dataUrl.indexOf(",");
      if (commaIdx === -1) return;
      const b64 = dataUrl.slice(commaIdx + 1);
      setCustomPhotoBase64(b64);
      if (customSvgText) {
        setPhotoBase64(b64);
        void renderStageFromApi({
          svg: customSvgText,
          photoBase64: b64,
          mode: customMode,
          subject: (customSvgName ?? "F13 Illustration").replace(/\.svg$/i, ""),
        });
      }
    };
    reader.readAsDataURL(file);
  };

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
    if (!trimmed) return;

    setLiveStatusMessage("🧠 Planning your interactive toy with Gemini...");
    setBuddyMessage(`Ooh, great question! "${trimmed}" — let's build your toy!`);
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
    if (!file) return;

    if (file.size > MAX_IMAGE_BYTES) {
      setBuddyMessage("That photo is over 6 MB — try a smaller photo!");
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
      if (!dataUrl) return;
      const commaIndex = dataUrl.indexOf(",");
      if (commaIndex === -1) return;
      const base64 = dataUrl.slice(commaIndex + 1);
      setPreviewUrl(dataUrl);
      setLiveStatusMessage("👀 Looking closely at your photo with Gemini Vision...");
      setBuddyMessage("Awesome photo! Let me see what you snapped...");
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
        setBuddyMessage(
          message.text
            ? `${message.label}: ${message.text}`
            : `Let's explore ${message.label}!`,
        );
        send({
          type: "part.tap",
          turnId: createTurnId(),
          label: message.label,
          context: message.text,
        });
      } else if (message.type === "quiz_score") {
        setBuddyMessage(
          `AWESOME!! You scored ${message.score} out of ${message.total}!`,
        );
      }
    },
    [send],
  );

  return (
    <div className="app-shell">
      {/* Compact Arcade Top Navigation + Instant Sample Switcher */}
      <header className="top-bar">
        <div className="brand">
          <span className="brand-badge" aria-hidden="true">
            <Sparkles size={16} />
          </span>
          <h1>Curious Minds</h1>
          <span
            className={`live-dot live-${connectionState}`}
            title={connectionState}
          />
        </div>

        {view === "explore" ? (
          <div className="world-switcher-bar" aria-label="Quick F13 Worlds">
            {samples.map((sample) => (
              <button
                key={sample.id}
                type="button"
                className={`world-pill ${activeSampleId === sample.id ? "active" : ""}`}
                onClick={() => handleLoadSample(sample)}
                disabled={isHydrating}
              >
                <span>{sample.emoji}</span>
                <span>{sample.name.replace(/\s*\(.*\)/, "")}</span>
              </button>
            ))}

            <label
              className="world-pill upload-pill"
              title="Drop any raw F13 .svg file"
            >
              <FolderUp size={14} />
              <span>
                {customSvgName ? customSvgName.slice(0, 12) : "Load .SVG"}
              </span>
              <input
                type="file"
                accept=".svg,image/svg+xml"
                onChange={handleCustomSvgUpload}
              />
            </label>

            <label
              className="world-pill upload-pill"
              title="Attach aligned X-Ray .png"
            >
              <ImagePlus size={14} />
              <span>{customPhotoBase64 ? "PNG ✓" : "+ PNG"}</span>
              <input
                type="file"
                accept="image/png"
                onChange={handleCustomPhotoUpload}
              />
            </label>

            {customSvgName ? (
              <select
                className="mini-select"
                value={customMode}
                onChange={(e) =>
                  setCustomMode(e.target.value as ExperienceMode)
                }
                aria-label="Custom SVG mode"
              >
                <option value="xray">X-Ray</option>
                <option value="diagram">Diagram</option>
                <option value="doodle">Doodle</option>
                <option value="map">Map</option>
              </select>
            ) : null}
          </div>
        ) : null}

        <div className="top-controls">
          <select
            className="mini-select"
            value={language}
            onChange={(event) => handleLanguageChange(event.target.value)}
            aria-label="Language"
          >
            {LANGUAGES.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </select>

          <nav className="view-toggle" aria-label="Primary views">
            <button
              type="button"
              className={view === "explore" ? "active" : ""}
              onClick={() => setView("explore")}
            >
              Play
            </button>
            <button
              type="button"
              className={view === "observability" ? "active" : ""}
              onClick={() => setView("observability")}
            >
              Stats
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
        <main className="playground-layout">
          {/* Prominent Create / Snap Photo / Ask Dock — ALWAYS Visible Above the Fold! */}
          <section className="create-hero-dock" aria-label="Snap a photo or ask a question">
            <label className="btn-3d btn-3d-violet snap-hero-btn">
              <Camera size={19} />
              <span>Upload / Snap Photo</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={handleFileUpload}
              />
            </label>

            {previewUrl ? (
              <div className="uploaded-thumb-pill">
                <img
                  className="dock-thumb"
                  src={previewUrl}
                  alt="Uploaded photo preview"
                />
                <button
                  type="button"
                  className="thumb-clear-btn"
                  onClick={() => setPreviewUrl(null)}
                  aria-label="Clear uploaded photo preview"
                >
                  <X size={13} />
                </button>
              </div>
            ) : null}

            <form className="ask-dock-form" onSubmit={handleSubmitQuestion}>
              <input
                type="text"
                value={question}
                maxLength={MAX_TEXT_LENGTH}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder='Ask anything to draw live! e.g. "How does a volcano work?" or "Show me a guitar"'
                aria-label="Ask Buddy a question"
              />
              <button
                type="submit"
                className="btn-3d btn-3d-coral create-submit-btn"
                disabled={connectionState !== "connected" || Boolean(liveStatusMessage)}
              >
                <Wand2 size={16} />
                <span>Create Toy!</span>
              </button>
            </form>

            <details className="pipeline-activity-drawer">
              <summary title="View live Gemini & F13 pipeline timings">
                <Activity size={15} />
                <span>Log</span>
                <span className="log-count">{stageLog.length}</span>
              </summary>
              <div className="pipeline-activity-popover">
                <strong>Live AI Pipeline Log</strong>
                {stageLog.length === 0 ? (
                  <p className="muted">Waiting for your first turn...</p>
                ) : (
                  <ul>
                    {stageLog.map((entry, idx) => (
                      <li key={`${idx}-${entry}`}>{entry}</li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
          </section>

          {/* Full-Bleed Hero Gamified Stage */}
          <section className="hero-stage-shell">
            <StageViewer
              html={stageHtml}
              rawSvg={rawSvg}
              photoBase64={photoBase64}
              blueprint={blueprint}
              blueprintSource={blueprintSource}
              blueprintModel={blueprintModel}
              isHydrating={isHydrating}
              liveStatusMessage={liveStatusMessage}
              liveBuddyMessage={buddyMessage}
              onStageMessage={handleStageMessage}
            />
          </section>

          {cards.length > 0 ? (
            <section className="did-you-know-strip">
              {cards.map((card) => (
                <div key={card.url} className="dyk-chip">
                  <strong>💡 {card.title}</strong>
                  <span>{card.snippet}</span>
                </div>
              ))}
            </section>
          ) : null}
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
