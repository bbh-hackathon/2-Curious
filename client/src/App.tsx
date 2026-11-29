import {
  MAX_TEXT_LENGTH,
  StageRenderResponseSchema,
  StageSampleMetaSchema,
  type DidYouKnowCard,
  type ExperienceMode,
  type ServerMessage,
  type StageBlueprint,
  type StagePostMessage,
  type StageRenderResponse,
  type StageSampleMeta,
} from "@curious-minds/shared";
import {
  Activity,
  FolderUp,
  ImagePlus,
  Menu,
  Mic,
  Sparkles,
  Square,
  Trophy,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { z } from "zod";
import { BackendWorkflow } from "./components/BackendWorkflow";
import {
  CameraCapture,
  type CapturedPhotoPayload,
} from "./components/CameraCapture";
import { Observability } from "./components/Observability";
import {
  getExplorerRank,
  loadPassport,
  type ExplorerPassportData,
} from "./components/stage/ExplorerPassport";
import { StageViewer } from "./components/StageViewer";
import { useAudioPlayer } from "./hooks/useAudioPlayer";
import { useMicStream } from "./hooks/useMicStream";
import { useWebSocket } from "./hooks/useWebSocket";

type ViewMode = "explore" | "workflow" | "observability";

const SamplesResponseSchema = z.object({
  samples: z.array(StageSampleMetaSchema),
  geminiConfigured: z.boolean(),
  espressoConfigured: z.boolean().optional(),
  html5Model: z.string(),
});

function createTurnId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function getInitialView(): ViewMode {
  if (window.location.pathname === "/observability") {
    return "observability";
  }
  if (window.location.pathname === "/workflow") {
    return "workflow";
  }
  return "explore";
}

function isWorkflowCaptureMode(): boolean {
  return (
    window.location.pathname === "/workflow" &&
    new URLSearchParams(window.location.search).get("capture") === "1"
  );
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
    case "asr":
      return state === "running"
        ? "🎙️ Finishing your voice question..."
        : null;
    case "tts":
      return null;
    default:
      return `Working on ${stage}...`;
  }
}

export function App() {
  const [view, setView] = useState<ViewMode>(getInitialView);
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
  const [muted, setMuted] = useState<boolean>(false);
  const [liveTranscript, setLiveTranscript] = useState<string>("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [externalPassportOpen, setExternalPassportOpen] = useState<boolean>(false);
  const [passportSummary, setPassportSummary] = useState<ExplorerPassportData>(
    () => loadPassport(),
  );

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  const didAutoLoadSampleRef = useRef<boolean>(false);
  const presetCacheRef = useRef<Map<string, StageRenderResponse>>(new Map());
  const presetAbortRef = useRef<AbortController | null>(null);
  const micPointerDownAtRef = useRef<number | null>(null);

  const cancelPendingPresetLoad = useCallback(() => {
    presetAbortRef.current?.abort();
    presetAbortRef.current = null;
  }, []);

  const {
    isSpeaking,
    unlock: unlockAudio,
    prepareTurn: prepareSpeechTurn,
    enqueueChunk: enqueueSpeechChunk,
    markTurnDone: markSpeechTurnDone,
    stop: stopSpeech,
  } = useAudioPlayer({ muted });

  const handleServerMessage = useCallback(
    (msg: ServerMessage) => {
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
            (msg.stage === "asr" &&
              (msg.state === "completed" || msg.state === "skipped")) ||
            msg.state === "failed"
          ) {
            setLiveStatusMessage(null);
          }
          break;
        }
        case "asr.partial":
          setLiveTranscript(msg.text);
          if (msg.text.trim()) {
            setBuddyMessage(`🎙️ "${msg.text}..."`);
          }
          break;
        case "asr.final":
          setLiveTranscript("");
          if (msg.text.trim()) {
            setBuddyMessage(
              `Ooh, great question! "${msg.text}" — let's build your toy!`,
            );
          }
          break;
        case "vision.ready":
          setBuddyMessage(`Ooh! I spotted ${msg.subject}! ${msg.summary}`);
          break;
        case "plan.ready":
          setBuddyMessage(msg.voiceIntro);
          prepareSpeechTurn(msg.turnId, msg.voiceIntro);
          break;
        case "tts.audio":
          enqueueSpeechChunk({
            turnId: msg.turnId,
            seq: msg.seq,
            audioBase64: msg.audioBase64,
            format: msg.format,
          });
          break;
        case "tts.done":
          markSpeechTurnDone(msg.turnId);
          break;
        case "tavily.facts":
          setCards(msg.cards);
          break;
        case "svg.raw":
          cancelPendingPresetLoad();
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
    },
    [cancelPendingPresetLoad, enqueueSpeechChunk, markSpeechTurnDone, prepareSpeechTurn],
  );

  const { connectionState, sessionId, models, lastError, send } = useWebSocket({
    preferredLanguage: "en",
    onMessage: handleServerMessage,
  });

  const {
    isRecording,
    isSupported: isMicSupported,
    audioLevel,
    startRecording,
    stopRecording,
  } = useMicStream({
    onStart: (turnId, sampleRate, mimeType) => {
      cancelPendingPresetLoad();
      stopSpeech();
      setLiveTranscript("");
      setBuddyMessage("🎙️ Listening! Ask me anything...");
      send({
        type: "audio.start",
        turnId,
        sampleRate,
        mimeType,
      });
    },
    onChunk: (turnId, audioBase64) => {
      send({
        type: "audio.chunk",
        turnId,
        audioBase64,
      });
    },
    onEnd: (turnId) => {
      send({
        type: "audio.end",
        turnId,
      });
    },
    onError: (message) => {
      setLiveTranscript("");
      setBuddyMessage(message);
    },
  });

  const micDisabled =
    !isMicSupported ||
    connectionState !== "connected" ||
    (Boolean(liveStatusMessage) && !isRecording);

  const handleMicPointerDown = (): void => {
    if (micDisabled) return;
    unlockAudio();
    if (isRecording) {
      micPointerDownAtRef.current = -1;
      return;
    }
    micPointerDownAtRef.current = Date.now();
    void startRecording(createTurnId());
  };

  const handleMicPointerUp = (): void => {
    const downAt = micPointerDownAtRef.current;
    micPointerDownAtRef.current = null;
    if (downAt === null) return;
    if (downAt === -1) {
      stopRecording();
      return;
    }
    // Hold-to-talk (> 350ms): release sends immediately. Quick tap stays recording until tapped again.
    if (Date.now() - downAt >= 350) {
      stopRecording();
    }
  };

  const handleMicPointerCancel = (): void => {
    const downAt = micPointerDownAtRef.current;
    micPointerDownAtRef.current = null;
    if (downAt !== null && downAt > 0 && Date.now() - downAt >= 350) {
      stopRecording();
    }
  };

  useEffect(() => {
    const nextPath =
      view === "observability"
        ? "/observability"
        : view === "workflow"
          ? "/workflow"
          : "/";
    if (window.location.pathname !== nextPath) {
      window.history.replaceState(null, "", nextPath);
    }
  }, [view]);

  const applyStageData = useCallback(
    (
      data: StageRenderResponse,
      options: { sampleId?: string; cached?: boolean } = {},
    ) => {
      if (options.sampleId !== undefined) {
        setActiveSampleId(options.sampleId);
      }
      setStageHtml(null);
      setRawSvg(data.svg);
      setPhotoBase64(data.photoBase64 ?? null);
      setBlueprint(data.blueprint);
      setBlueprintSource(data.source);
      setBlueprintModel(data.model);
      setBuddyMessage(data.blueprint.storyHook);
      setIsHydrating(false);
      setStageLog((prev) => [
        `stage.blueprint (${options.cached ? "cached" : data.source}, ${data.model}, ${data.inspection.labels.length} labels, ${data.latencyMs}ms)`,
        ...prev.slice(0, 9),
      ]);
    },
    [],
  );

  const fetchPresetWorld = useCallback(
    async (
      sampleId: string,
      signal?: AbortSignal,
    ): Promise<StageRenderResponse> => {
      const cached = presetCacheRef.current.get(sampleId);
      if (cached) {
        return cached;
      }

      const response = await fetch(
        `/api/stage/samples/${encodeURIComponent(sampleId)}`,
        { signal },
      );
      if (!response.ok) {
        const errText = await response.text();
        throw new Error(errText || `HTTP ${response.status}`);
      }
      const json: unknown = await response.json();
      const parsed = StageRenderResponseSchema.safeParse(json);
      if (!parsed.success) {
        throw new Error("Invalid cached preset world payload");
      }

      presetCacheRef.current.set(sampleId, parsed.data);
      return parsed.data;
    },
    [],
  );

  // Instant, non-blocking cached preset loader (never locks camera, voice, or text input)
  const loadCachedSample = useCallback(
    async (sampleId: string) => {
      cancelPendingPresetLoad();

      const cached = presetCacheRef.current.get(sampleId);
      if (cached) {
        applyStageData(cached, { sampleId, cached: true });
        return;
      }

      const controller = new AbortController();
      presetAbortRef.current = controller;
      setActiveSampleId(sampleId);

      try {
        const data = await fetchPresetWorld(sampleId, controller.signal);
        if (controller.signal.aborted) return;
        applyStageData(data, { sampleId, cached: true });
      } catch (err) {
        if (controller.signal.aborted) return;
        setBuddyMessage(
          `Could not launch world: ${err instanceof Error ? err.message : "unknown error"}`,
        );
      } finally {
        if (presetAbortRef.current === controller) {
          presetAbortRef.current = null;
        }
      }
    },
    [applyStageData, cancelPendingPresetLoad, fetchPresetWorld],
  );

  const renderStageFromApi = useCallback(
    async (payload: {
      sampleId?: string;
      svg?: string;
      photoBase64?: string;
      mode?: ExperienceMode;
      subject?: string;
      question?: string;
    }) => {
      cancelPendingPresetLoad();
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
            language: "en",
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

        applyStageData(parsed.data);
      } catch (err) {
        setBuddyMessage(
          `Could not launch world: ${err instanceof Error ? err.message : "unknown error"}`,
        );
      } finally {
        setIsHydrating(false);
        setLiveStatusMessage(null);
      }
    },
    [applyStageData, cancelPendingPresetLoad],
  );

  // Auto-load requested cached world (or default Space Rocket X-Ray) without blocking user controls,
  // and silently pre-warm the remaining cached worlds in the background for 0ms switching.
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
            await loadCachedSample(match.id);

            if (controller.signal.aborted) return;
            for (const other of parsed.data.samples) {
              if (other.id === match.id) continue;
              void fetchPresetWorld(other.id, controller.signal).catch(() => {
                // Non-blocking background cache pre-warm
              });
            }
          }
        }
      })
      .catch(() => {
        // Non-blocking
      });

    return () => {
      controller.abort();
      cancelPendingPresetLoad();
    };
  }, [cancelPendingPresetLoad, fetchPresetWorld, loadCachedSample]);

  const handleLoadSample = (sample: StageSampleMeta): void => {
    void loadCachedSample(sample.id);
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

  const submitPrompt = useCallback(
    (rawPrompt: string): boolean => {
      const trimmed = rawPrompt.trim();
      if (!trimmed) return false;

      cancelPendingPresetLoad();
      unlockAudio();
      setLiveStatusMessage("🧠 Planning your interactive toy with Gemini...");
      setBuddyMessage(`Ooh, great question! "${trimmed}" — let's build your toy!`);
      return send({
        type: "text.query",
        turnId: createTurnId(),
        text: trimmed,
        language: "en",
      });
    },
    [cancelPendingPresetLoad, send, unlockAudio],
  );

  const handleSubmitQuestion = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (submitPrompt(question)) {
      setQuestion("");
    }
  };

  const handlePhotoCapture = useCallback(
    (payload: CapturedPhotoPayload) => {
      cancelPendingPresetLoad();
      unlockAudio();
      const turnId = createTurnId();
      setPreviewUrl(payload.dataUrl);
      setLiveStatusMessage("👀 Looking closely at your photo with Gemini Vision...");
      setBuddyMessage("Awesome photo! Let me see what you snapped...");
      send({
        type: "image.capture",
        turnId,
        mimeType: payload.mimeType,
        imageBase64: payload.base64,
      });
    },
    [cancelPendingPresetLoad, send, unlockAudio],
  );

  const handleStageMessage = useCallback(
    (message: StagePostMessage) => {
      if (message.type === "speak") {
        unlockAudio();
        const turnId = createTurnId();
        const spokenText = message.text
          ? `${message.label}: ${message.text}`
          : `Let's explore ${message.label}!`;
        setBuddyMessage(spokenText);
        prepareSpeechTurn(turnId, spokenText);
        send({
          type: "part.tap",
          turnId,
          label: message.label,
          context: message.text,
        });
      } else if (message.type === "quiz_score") {
        setBuddyMessage(
          `AWESOME!! You scored ${message.score} out of ${message.total}!`,
        );
      }
    },
    [prepareSpeechTurn, send, unlockAudio],
  );

  const mobileRank = getExplorerRank(passportSummary.totalStars);

  // ChatGPT-style Ask / Talk / Photo composer docked right below the canvas
  const composerSlot = (
    <div className="chatgpt-composer-bar" aria-label="Snap a photo or ask Buddy">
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

      <CameraCapture
        variant="composer-button"
        disabled={connectionState !== "connected" || Boolean(liveStatusMessage)}
        onCapture={handlePhotoCapture}
        onError={(message) => setBuddyMessage(message)}
      />

      <form className="ask-dock-form" onSubmit={handleSubmitQuestion}>
        {isMicSupported ? (
          <button
            type="button"
            className={`btn-3d mic-talk-btn ${isRecording ? "is-recording" : "btn-3d-indigo"}`}
            style={
              isRecording
                ? ({
                    "--mic-level": audioLevel.toFixed(2),
                  } as React.CSSProperties)
                : undefined
            }
            disabled={micDisabled}
            onPointerDown={handleMicPointerDown}
            onPointerUp={handleMicPointerUp}
            onPointerCancel={handleMicPointerCancel}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (micDisabled) return;
                unlockAudio();
                if (isRecording) {
                  stopRecording();
                } else {
                  void startRecording(createTurnId());
                }
              }
            }}
            title={
              isRecording
                ? "Tap to finish & send your voice question"
                : "Hold or tap to ask Buddy out loud!"
            }
            aria-label={
              isRecording
                ? "Stop recording and send question"
                : "Hold or tap to ask Buddy out loud"
            }
            aria-pressed={isRecording}
          >
            {isRecording ? <Square size={15} /> : <Mic size={18} />}
            <span>{isRecording ? "Done" : "Talk"}</span>
          </button>
        ) : null}

        <input
          type="text"
          value={isRecording && liveTranscript ? liveTranscript : question}
          maxLength={MAX_TEXT_LENGTH}
          enterKeyHint="send"
          autoComplete="off"
          readOnly={isRecording}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={
            isRecording
              ? "🎙️ Listening... speak your question!"
              : 'Ask anything to draw live! e.g. "How does a volcano work?"'
          }
          aria-label="Ask Buddy a question"
        />

        <div className="composer-demos-desktop">
          <CameraCapture
            variant="samples-popover"
            disabled={connectionState !== "connected" || Boolean(liveStatusMessage)}
            onCapture={handlePhotoCapture}
            onError={(message) => setBuddyMessage(message)}
          />
        </div>

        <button
          type="submit"
          className="btn-3d btn-3d-coral create-submit-btn"
          disabled={
            connectionState !== "connected" ||
            isRecording ||
            Boolean(liveStatusMessage) ||
            !question.trim()
          }
          aria-label="Create interactive toy"
        >
          <Wand2 size={16} />
          <span>Create</span>
        </button>
      </form>
    </div>
  );

  const captureMode = isWorkflowCaptureMode();
  if (captureMode && view === "workflow") {
    return <BackendWorkflow models={models} captureMode />;
  }

  return (
    <div className={`app-shell ${view === "explore" ? "app-shell-studio" : ""}`}>
      {/* Slim Single-Row Top Bar (Desktop Split Studio + Mobile Hamburger Header) */}
      <header className="top-bar">
        <div className="top-bar-left">
          <button
            type="button"
            className="btn-3d btn-3d-white icon-only mobile-hamburger-btn"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open menu"
            aria-expanded={mobileMenuOpen}
          >
            <Menu size={20} />
          </button>

          <div className="brand">
            <span className="brand-badge" aria-hidden="true">
              <Sparkles size={15} />
            </span>
            <h1>Curious Minds</h1>
            <span
              className={`live-dot live-${connectionState}`}
              title={connectionState}
            />
          </div>
        </div>

        {/* Desktop-only Center World Switcher */}
        {view === "explore" ? (
          <div className="world-switcher-bar desktop-only-flex" aria-label="Quick F13 Worlds">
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
          </div>
        ) : null}

        {/* Desktop-only Right Controls (SVG/PNG Lab Popover + Log + Play/Metrics) */}
        <div className="top-controls desktop-only-flex">
          {view === "explore" ? (
            <>
              <details className="top-popover-drawer">
                <summary title="Load custom F13 .SVG or aligned .PNG">
                  <FolderUp size={15} />
                  <span>{customSvgName ? customSvgName.slice(0, 10) : "SVG/PNG"}</span>
                </summary>
                <div className="top-popover-panel">
                  <strong>Custom F13 Art Loader</strong>
                  <label className="drawer-upload-btn">
                    <FolderUp size={15} />
                    <span>{customSvgName ? customSvgName : "Load raw .SVG file"}</span>
                    <input
                      type="file"
                      accept=".svg,image/svg+xml"
                      onChange={handleCustomSvgUpload}
                    />
                  </label>
                  <label className="drawer-upload-btn">
                    <ImagePlus size={15} />
                    <span>
                      {customPhotoBase64 ? "Aligned X-Ray .PNG ✓" : "Attach aligned .PNG"}
                    </span>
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
                      <option value="xray">X-Ray Mode</option>
                      <option value="diagram">Diagram Mode</option>
                      <option value="doodle">Doodle Mode</option>
                      <option value="map">Map Mode</option>
                    </select>
                  ) : null}
                </div>
              </details>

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
            </>
          ) : null}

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
              className={view === "workflow" ? "active" : ""}
              onClick={() => setView("workflow")}
            >
              Workflow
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

        {/* Mobile-only Right Quick Actions (Stars -> Trophies + Mute) */}
        <div className="mobile-top-actions">
          {view === "explore" ? (
            <button
              type="button"
              className="mobile-star-btn"
              onClick={() => setExternalPassportOpen(true)}
              aria-label={`Open Trophy Book, ${passportSummary.totalStars} stars`}
            >
              <span>⭐</span>
              <strong>{passportSummary.totalStars}</strong>
            </button>
          ) : (
            <button
              type="button"
              className="btn-3d btn-3d-indigo compact-btn"
              onClick={() => setView("explore")}
            >
              Back to Play
            </button>
          )}
          <button
            type="button"
            className="btn-3d btn-3d-white icon-only mobile-mute-btn"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? "Unmute voice & sounds" : "Mute voice & sounds"}
          >
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
        </div>
      </header>

      {/* Mobile Slide-Over Hamburger Menu Drawer */}
      <AnimatePresence>
        {mobileMenuOpen ? (
          <motion.div
            className="mobile-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMobileMenuOpen(false)}
          >
            <motion.aside
              className="mobile-drawer-panel"
              aria-label="Curious Minds Menu"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", stiffness: 380, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mobile-drawer-head">
                <div className="brand">
                  <span className="brand-badge" aria-hidden="true">
                    <Sparkles size={15} />
                  </span>
                  <strong>Curious Minds</strong>
                </div>
                <button
                  type="button"
                  className="passport-close"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close menu"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="mobile-drawer-scroll">
                {/* Explorer Rank & Trophy Book */}
                <section className="drawer-section">
                  <div className="drawer-section-title">EXPLORER</div>
                  <div className="drawer-rank-box">
                    <span className="rank-pill-emoji">{mobileRank.emoji}</span>
                    <div className="rank-pill-text">
                      <strong>
                        Lv.{mobileRank.level} {mobileRank.name}
                      </strong>
                      <span className="rank-mini-bar">
                        <span style={{ width: `${mobileRank.progressPct}%` }} />
                      </span>
                    </div>
                    <strong className="drawer-stars-inline">
                      ⭐ {passportSummary.totalStars}
                    </strong>
                  </div>
                  <button
                    type="button"
                    className="btn-3d btn-3d-gold drawer-full-btn"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setView("explore");
                      setExternalPassportOpen(true);
                    }}
                  >
                    <Trophy size={16} />
                    <span>Trophy Book ({passportSummary.badges.length})</span>
                  </button>
                </section>

                {/* Switch Worlds */}
                <section className="drawer-section">
                  <div className="drawer-section-title">SWITCH WORLD</div>
                  <div className="drawer-worlds-list">
                    {samples.map((sample) => (
                      <button
                        key={sample.id}
                        type="button"
                        className={`world-pill drawer-world-btn ${activeSampleId === sample.id ? "active" : ""}`}
                        onClick={() => {
                          setView("explore");
                          handleLoadSample(sample);
                          setMobileMenuOpen(false);
                        }}
                        disabled={isHydrating}
                      >
                        <span>{sample.emoji}</span>
                        <span>{sample.name.replace(/\s*\(.*\)/, "")}</span>
                      </button>
                    ))}
                  </div>
                </section>

                {/* Built-in Demo Photos */}
                <section className="drawer-section">
                  <div className="drawer-section-title">TRY A DEMO PHOTO</div>
                  <CameraCapture
                    variant="samples-grid"
                    disabled={connectionState !== "connected" || Boolean(liveStatusMessage)}
                    onCapture={(payload) => {
                      setView("explore");
                      handlePhotoCapture(payload);
                    }}
                    onError={(message) => setBuddyMessage(message)}
                    onSampleSelected={() => setMobileMenuOpen(false)}
                  />
                </section>

                {/* View Switcher */}
                <section className="drawer-section">
                  <div className="drawer-section-title">VIEW</div>
                  <div className="view-toggle drawer-view-toggle">
                    <button
                      type="button"
                      className={view === "explore" ? "active" : ""}
                      onClick={() => {
                        setView("explore");
                        setMobileMenuOpen(false);
                      }}
                    >
                      Play Studio
                    </button>
                    <button
                      type="button"
                      className={view === "workflow" ? "active" : ""}
                      onClick={() => {
                        setView("workflow");
                        setMobileMenuOpen(false);
                      }}
                    >
                      Workflow
                    </button>
                    <button
                      type="button"
                      className={view === "observability" ? "active" : ""}
                      onClick={() => {
                        setView("observability");
                        setMobileMenuOpen(false);
                      }}
                    >
                      Metrics
                    </button>
                  </div>
                </section>

                {/* Dev Lab Tools (.SVG / + PNG) */}
                <section className="drawer-section">
                  <div className="drawer-section-title">CUSTOM F13 ART LAB</div>
                  <div className="drawer-lab-row">
                    <label className="drawer-upload-btn">
                      <FolderUp size={15} />
                      <span>{customSvgName ? customSvgName.slice(0, 14) : "Load .SVG"}</span>
                      <input
                        type="file"
                        accept=".svg,image/svg+xml"
                        onChange={(e) => {
                          handleCustomSvgUpload(e);
                          setMobileMenuOpen(false);
                        }}
                      />
                    </label>
                    <label className="drawer-upload-btn">
                      <ImagePlus size={15} />
                      <span>{customPhotoBase64 ? "PNG ✓" : "+ PNG"}</span>
                      <input
                        type="file"
                        accept="image/png"
                        onChange={(e) => {
                          handleCustomPhotoUpload(e);
                          setMobileMenuOpen(false);
                        }}
                      />
                    </label>
                  </div>
                  {customSvgName ? (
                    <select
                      className="mini-select drawer-select"
                      value={customMode}
                      onChange={(e) =>
                        setCustomMode(e.target.value as ExperienceMode)
                      }
                      aria-label="Custom SVG mode"
                    >
                      <option value="xray">X-Ray Mode</option>
                      <option value="diagram">Diagram Mode</option>
                      <option value="doodle">Doodle Mode</option>
                      <option value="map">Map Mode</option>
                    </select>
                  ) : null}
                </section>

                {/* Pipeline Log */}
                <section className="drawer-section">
                  <details className="drawer-log-details">
                    <summary>
                      <Activity size={15} />
                      <span>Live AI Pipeline Log</span>
                      <span className="log-count">{stageLog.length}</span>
                    </summary>
                    {stageLog.length === 0 ? (
                      <p className="muted">Waiting for your first turn...</p>
                    ) : (
                      <ul className="drawer-log-list">
                        {stageLog.map((entry, idx) => (
                          <li key={`${idx}-${entry}`}>{entry}</li>
                        ))}
                      </ul>
                    )}
                  </details>
                </section>

                <div className="drawer-footer-badge">
                  <span className="status-chip chip-safe">
                    🔒 F13 Art 100% Untouched
                  </span>
                </div>
              </div>
            </motion.aside>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {lastError ? (
        <div className="error-banner" role="status">
          {lastError}
        </div>
      ) : null}

      {view === "explore" ? (
        <main className="playground-layout">
          <section className="hero-stage-shell">
            <StageViewer
              html={stageHtml}
              rawSvg={rawSvg}
              photoBase64={photoBase64}
              connected={connectionState === "connected"}
              blueprint={blueprint}
              blueprintSource={blueprintSource}
              blueprintModel={blueprintModel}
              isHydrating={isHydrating}
              liveStatusMessage={liveStatusMessage}
              liveBuddyMessage={buddyMessage}
              muted={muted}
              isSpeaking={isSpeaking}
              onToggleMute={() => setMuted((m) => !m)}
              onStageMessage={handleStageMessage}
              onQuickPrompt={(prompt) => {
                submitPrompt(prompt);
              }}
              composerSlot={composerSlot}
              didYouKnowCards={cards}
              externalPassportOpen={externalPassportOpen}
              onExternalPassportClose={() => setExternalPassportOpen(false)}
              onPassportChange={setPassportSummary}
            />
          </section>
        </main>
      ) : view === "workflow" ? (
        <BackendWorkflow models={models} />
      ) : (
        <Observability sessionId={sessionId} models={models} />
      )}
    </div>
  );
}
