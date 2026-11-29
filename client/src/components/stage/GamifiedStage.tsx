import {
  STAGE_POST_MESSAGE_SOURCE,
  type StageBlueprint,
  type StageHotspot,
  type StagePostMessage,
  type StageToyAction,
} from "@curious-minds/shared";
import confetti from "canvas-confetti";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Eraser,
  Flame,
  Flashlight,
  Heart,
  Lightbulb,
  Palette,
  Play,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  Sparkles,
  Sticker,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchContentRef,
} from "react-zoom-pan-pinch";
import { CuriousBuddy, type BuddyMood } from "./CuriousBuddy";
import {
  PassportModal,
  getExplorerRank,
  loadPassport,
  savePassport,
  type ExplorerPassportData,
} from "./ExplorerPassport";
import { ParticleCanvas, type ParticleBurst } from "./ParticleCanvas";
import {
  RoughHighlightLayer,
  type MeasuredLabelBox,
} from "./RoughHighlightLayer";
import { playStageSound } from "./soundFx";
import {
  TraceOverlay,
  type StageStickerStamp,
  type TraceStroke,
} from "./TraceOverlay";
import { XRayArtLayer, type XRayStyle } from "./XRayArtLayer";

export type PlayMode = "explore" | "xray" | "quiz" | "tour" | "trace";

export interface DidYouKnowCard {
  title: string;
  snippet: string;
  url: string;
}

export interface GamifiedStageProps {
  rawSvg: string;
  photoBase64: string | null;
  blueprint: StageBlueprint | null;
  blueprintSource?: "gemini" | "fallback";
  blueprintModel?: string;
  isHydrating?: boolean;
  liveStatusMessage?: string | null;
  liveBuddyMessage?: string | null;
  muted?: boolean;
  isSpeaking?: boolean;
  onToggleMute?: () => void;
  onStageMessage?: (message: StagePostMessage) => void;
  composerSlot?: ReactNode;
  didYouKnowCards?: DidYouKnowCard[];
  externalPassportOpen?: boolean;
  onExternalPassportClose?: () => void;
  onPassportChange?: (passport: ExplorerPassportData) => void;
}

interface FloatingScorePopup {
  id: number;
  text: string;
  xPct: number;
  yPct: number;
  color: string;
}

const TRACE_COLORS = [
  { name: "Coral", hex: "#ff4d6d" },
  { name: "Tangerine", hex: "#ff9f1c" },
  { name: "Emerald", hex: "#10b981" },
  { name: "Sky", hex: "#0ea5e9" },
  { name: "Violet", hex: "#8b5cf6" },
  { name: "Pink", hex: "#ec4899" },
] as const;

const STICKER_STAMPS = ["⭐", "🚀", "⚡", "👑", "🌈", "🦖", "🔥", "💖"] as const;
const QUIZ_ROUND_SECONDS = 22;

function normalizeKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function parseViewBox(viewBox: string): [number, number, number, number] {
  const nums = viewBox
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n));
  if (nums.length === 4 && nums[2]! > 0 && nums[3]! > 0) {
    return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
  }
  return [0, 0, 1024, 1024];
}

export function GamifiedStage({
  rawSvg,
  photoBase64,
  blueprint,
  blueprintSource,
  blueprintModel,
  isHydrating = false,
  liveStatusMessage = null,
  liveBuddyMessage = null,
  muted: controlledMuted,
  isSpeaking = false,
  onToggleMute,
  onStageMessage,
  composerSlot,
  didYouKnowCards = [],
  externalPassportOpen = false,
  onExternalPassportClose,
  onPassportChange,
}: GamifiedStageProps) {
  const hasPhoto = Boolean(photoBase64);

  const [playMode, setPlayMode] = useState<PlayMode>(() => {
    const requestedMode = new URLSearchParams(window.location.search).get("mode");
    if (requestedMode === "xray" && Boolean(photoBase64)) return "xray";
    if (
      requestedMode === "quiz" ||
      requestedMode === "tour" ||
      requestedMode === "trace"
    ) {
      return requestedMode;
    }
    return "explore";
  });

  const [localMuted, setLocalMuted] = useState<boolean>(false);
  const muted = controlledMuted ?? localMuted;
  const handleToggleMute = useCallback((): void => {
    if (onToggleMute) {
      onToggleMute();
    } else {
      setLocalMuted((m) => !m);
    }
  }, [onToggleMute]);
  const [passport, setPassport] = useState<ExplorerPassportData>(() =>
    loadPassport(),
  );
  const [passportOpen, setPassportOpen] = useState<boolean>(false);
  const [mobileBuddyExpanded, setMobileBuddyExpanded] = useState<boolean>(false);
  const [mobilePowersOpen, setMobilePowersOpen] = useState<boolean>(false);
  const [mobileMissionCollapsed, setMobileMissionCollapsed] = useState<boolean>(false);

  const isPassportModalOpen = passportOpen || externalPassportOpen;
  const closePassportModal = useCallback(() => {
    setPassportOpen(false);
    onExternalPassportClose?.();
  }, [onExternalPassportClose]);

  useEffect(() => {
    onPassportChange?.(passport);
  }, [passport, onPassportChange]);

  // Read-only geometry measured from the untouched F13 SVG
  const [viewBox, setViewBox] = useState<string>("0 0 1024 1024");
  const [aspectRatio, setAspectRatio] = useState<number>(1);
  const [boxes, setBoxes] = useState<MeasuredLabelBox[]>([]);

  // Buddy Mascot state
  const [buddyMood, setBuddyMood] = useState<BuddyMood>("idle");
  const [buddyLine, setBuddyLine] = useState<string>(
    "Tap the glowing star orbs on the picture to pop secrets & earn stars!",
  );

  // Gamification & Popups state
  const [discoveredKeys, setDiscoveredKeys] = useState<Set<string>>(() => new Set());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [sessionStars, setSessionStars] = useState<number>(0);
  const [exploreCombo, setExploreCombo] = useState<number>(0);
  const [unlockedBadges, setUnlockedBadges] = useState<Set<string>>(() => new Set());
  const [floatingPopups, setFloatingPopups] = useState<FloatingScorePopup[]>([]);
  const [toastBanner, setToastBanner] = useState<string | null>(null);
  const [showTreasureWin, setShowTreasureWin] = useState<boolean>(false);

  // Spy X-Ray Scanner state
  const [xrayStyle, setXrayStyle] = useState<XRayStyle>("flashlight");
  const [xrayFade, setXrayFade] = useState<number>(0.55);
  const [curtainPct, setCurtainPct] = useState<number>(48);
  const [beamPos, setBeamPos] = useState<{ x: number; y: number }>({ x: 52, y: 48 });
  const [beamRadiusPx, setBeamRadiusPx] = useState<number>(115);
  const [xrayScannedKeys, setXrayScannedKeys] = useState<Set<string>>(() => new Set());
  const [lockedLabelText, setLockedLabelText] = useState<string | null>(null);

  // Story Tour state
  const [tourIndex, setTourIndex] = useState<number>(0);
  const [tourAutoPlay, setTourAutoPlay] = useState<boolean>(false);

  // Mystery Blitz Quiz state (3 Hearts, Timer, Combo!)
  const [quizIndex, setQuizIndex] = useState<number>(0);
  const [quizScore, setQuizScore] = useState<number>(0);
  const [quizStreak, setQuizStreak] = useState<number>(0);
  const [quizHearts, setQuizHearts] = useState<number>(3);
  const [quizTimeLeft, setQuizTimeLeft] = useState<number>(QUIZ_ROUND_SECONDS);
  const [quizRevealedKeys, setQuizRevealedKeys] = useState<Set<string>>(() => new Set());
  const [quizShowHint, setQuizShowHint] = useState<boolean>(false);
  const [quizFeedback, setQuizFeedback] = useState<string | null>(null);
  const [quizFinished, setQuizFinished] = useState<boolean>(false);
  const [wrongShakeKey, setWrongShakeKey] = useState<string | null>(null);

  // Magic Sticker & Trace Studio + Superpowers
  const [studioTool, setStudioTool] = useState<"brush" | "sticker">("brush");
  const [strokes, setStrokes] = useState<TraceStroke[]>([]);
  const [stickers, setStickers] = useState<StageStickerStamp[]>([]);
  const [traceColor, setTraceColor] = useState<string>(TRACE_COLORS[0].hex);
  const [rainbowMode, setRainbowMode] = useState<boolean>(true);
  const [brushSize, setBrushSize] = useState<number>(18);
  const [selectedSticker, setSelectedSticker] = useState<string>(STICKER_STAMPS[0]);
  const [burst, setBurst] = useState<ParticleBurst | null>(null);
  const [stageMotionAnim, setStageMotionAnim] = useState<string>("idle");
  const [superpowerGlow, setSuperpowerGlow] = useState<boolean>(false);

  const arenaRef = useRef<HTMLDivElement | null>(null);
  const [arenaSize, setArenaSize] = useState<{ width: number; height: number }>({
    width: 720,
    height: 540,
  });

  useEffect(() => {
    const el = arenaRef.current;
    if (!el) {
      return;
    }
    const updateSize = (): void => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setArenaSize({
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Fit the immutable F13 SVG frame cleanly inside the measured arena while preserving exact
  // viewBox aspectRatio so SVG, aligned X-Ray PNG, rough highlights, and hotspot overlays stay 1:1.
  const frameDims = useMemo(() => {
    const ratio =
      Number.isFinite(aspectRatio) && aspectRatio > 0
        ? Math.min(8, Math.max(0.2, aspectRatio))
        : 1;
    const isNarrow = arenaSize.width < 520;
    const padX = isNarrow ? 20 : 68;
    const padY = isNarrow ? 20 : 44;
    const availW = Math.max(200, arenaSize.width - padX);
    const availH = Math.max(160, arenaSize.height - padY);

    let width = availW;
    let height = width / ratio;
    if (height > availH) {
      height = availH;
      width = height * ratio;
    }
    return {
      width: Math.max(120, Math.round(width)),
      height: Math.max(48, Math.round(height)),
    };
  }, [arenaSize.width, arenaSize.height, aspectRatio]);

  const transformRef = useRef<ReactZoomPanPinchContentRef | null>(null);
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastComboTimeRef = useRef<number>(0);

  const centerStageView = useCallback((animationMs = 0) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        transformRef.current?.centerView(1, animationMs);
      });
    });
  }, []);

  // Re-center the canvas cleanly whenever arena size, SVG aspect ratio, or SVG artwork changes
  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        transformRef.current?.centerView(1, 0);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [rawSvg, frameDims.width, frameDims.height]);

  const worldThemeClass = useMemo(() => {
    const mode = blueprint?.mode ?? "xray";
    if (mode === "doodle") return "world-space";
    if (mode === "diagram") return "world-bio";
    if (mode === "map") return "world-atlas";
    return "world-sky";
  }, [blueprint?.mode]);

  const awardStars = useCallback((amount: number) => {
    setSessionStars((s) => s + amount);
    setPassport((prev) => {
      const next = { ...prev, totalStars: prev.totalStars + amount };
      savePassport(next);
      return next;
    });
  }, []);

  const spawnFloatingPopup = useCallback(
    (text: string, xPct: number, yPct: number, color = "#f59e0b") => {
      const id = Date.now() + Math.random();
      setFloatingPopups((prev) => [...prev.slice(-6), { id, text, xPct, yPct, color }]);
      setTimeout(() => {
        setFloatingPopups((prev) => prev.filter((p) => p.id !== id));
      }, 1150);
    },
    [],
  );

  const triggerBuddy = useCallback((mood: BuddyMood, line: string) => {
    setBuddyMood(mood);
    setBuddyLine(line);
  }, []);

  // Reset per-SVG interaction state whenever a brand-new F13 SVG arrives
  useEffect(() => {
    const requestedMode = new URLSearchParams(window.location.search).get("mode");
    const initialMode: PlayMode =
      requestedMode === "xray" && hasPhoto
        ? "xray"
        : requestedMode === "quiz" ||
            requestedMode === "tour" ||
            requestedMode === "trace"
          ? requestedMode
          : "explore";

    setPlayMode(initialMode);
    setDiscoveredKeys(new Set());
    setXrayScannedKeys(new Set());
    setLockedLabelText(null);
    setActiveKey(null);
    setSessionStars(0);
    setExploreCombo(0);
    setUnlockedBadges(new Set());
    setShowTreasureWin(false);
    setTourIndex(0);
    setTourAutoPlay(false);
    setQuizIndex(0);
    setQuizScore(0);
    setQuizStreak(0);
    setQuizHearts(3);
    setQuizTimeLeft(QUIZ_ROUND_SECONDS);
    setQuizRevealedKeys(new Set());
    setQuizShowHint(false);
    setQuizFeedback(null);
    setQuizFinished(false);
    setStrokes([]);
    setStickers([]);
    setStageMotionAnim("idle");
    setMobilePowersOpen(false);
    setMobileMissionCollapsed(false);
    centerStageView(200);
  }, [rawSvg, hasPhoto, centerStageView]);

  useEffect(() => {
    if (blueprint?.storyHook) {
      triggerBuddy("happy", blueprint.storyHook);
    }
  }, [blueprint?.storyHook, triggerBuddy]);

  useEffect(() => {
    if (liveBuddyMessage) {
      triggerBuddy(liveStatusMessage ? "excited" : "happy", liveBuddyMessage);
    }
  }, [liveBuddyMessage, liveStatusMessage, triggerBuddy]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Mystery Blitz countdown energy bar
  useEffect(() => {
    if (playMode !== "quiz" || quizFinished || !blueprint || blueprint.quizQuestions.length === 0) {
      return;
    }
    const timer = setInterval(() => {
      setQuizTimeLeft((prev) => {
        if (prev <= 1) {
          setQuizShowHint(true);
          return QUIZ_ROUND_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [playMode, quizFinished, blueprint, quizIndex]);

  const showToast = useCallback((message: string) => {
    setToastBanner(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastBanner(null);
    }, 3200);
  }, []);

  const fireConfetti = useCallback((intensity: "small" | "big") => {
    if (intensity === "big") {
      void confetti({ particleCount: 75, spread: 75, origin: { x: 0.25, y: 0.65 } });
      void confetti({ particleCount: 75, spread: 75, origin: { x: 0.75, y: 0.65 } });
    } else {
      void confetti({ particleCount: 38, spread: 58, origin: { y: 0.62 } });
    }
  }, []);

  const unlockBadgeByType = useCallback(
    (
      unlockType:
        | "discover_half"
        | "discover_all"
        | "quiz_ace"
        | "xray_pro"
        | "trace_artist",
    ) => {
      const badge = blueprint?.badges.find((b) => b.unlockType === unlockType);
      if (!badge) {
        return;
      }
      setUnlockedBadges((prev) => {
        if (prev.has(badge.id)) {
          return prev;
        }
        const next = new Set(prev);
        next.add(badge.id);
        playStageSound("fanfare", muted);
        fireConfetti("big");
        showToast(`🏅 NEW BADGE UNLOCKED: ${badge.emoji} ${badge.title}!`);
        triggerBuddy("celebrating", `WHOA!! You unlocked the ${badge.emoji} ${badge.title} badge!`);

        setPassport((curr) => {
          const alreadySaved = curr.badges.some(
            (b) => b.id === badge.id && b.worldTitle === (blueprint?.title ?? "Discovery"),
          );
          if (alreadySaved) return curr;
          const updated: ExplorerPassportData = {
            ...curr,
            badges: [
              ...curr.badges,
              {
                id: badge.id,
                title: badge.title,
                emoji: badge.emoji,
                worldTitle: blueprint?.title ?? "Discovery",
              },
            ],
          };
          savePassport(updated);
          return updated;
        });

        return next;
      });
    },
    [blueprint, fireConfetti, muted, showToast, triggerBuddy],
  );

  // Map normalized label text -> Gemini hotspot metadata
  const hotspotMap = useMemo(() => {
    const map = new Map<string, StageHotspot>();
    if (!blueprint) {
      return map;
    }
    for (const spot of blueprint.hotspots) {
      map.set(normalizeKey(spot.labelText), spot);
    }
    return map;
  }, [blueprint]);

  const handleGeometryMeasured = useCallback(
    (geometry: {
      viewBox: string;
      aspectRatio: number;
      boxes: MeasuredLabelBox[];
    }) => {
      setViewBox(geometry.viewBox);
      setAspectRatio(Math.max(0.5, Math.min(2, geometry.aspectRatio)));
      setBoxes(geometry.boxes);
    },
    [],
  );

  const emitSpeak = useCallback(
    (label: string, text?: string) => {
      onStageMessage?.({
        source: STAGE_POST_MESSAGE_SOURCE,
        type: "speak",
        label,
        text,
      });
    },
    [onStageMessage],
  );

  const focusBoxOnCamera = useCallback(
    (key: string, scale = 1.75) => {
      const idx = boxes.findIndex((b) => b.key === key);
      if (idx === -1) {
        return;
      }
      const targetEl = document.getElementById(`cm-pin-${idx}`);
      if (targetEl && transformRef.current) {
        transformRef.current.zoomToElement(targetEl, scale, 420, "easeOut");
      }
    },
    [boxes],
  );

  const [vbX, vbY, vbW, vbH] = parseViewBox(viewBox);

  // Handle tapping any glowing Treasure Orb / Mystery Vault Tile
  const handleHotspotTap = useCallback(
    (box: MeasuredLabelBox) => {
      const spot = hotspotMap.get(box.key);
      const cxPct = ((box.x + box.width / 2 - vbX) / vbW) * 100;
      const cyPct = ((box.y + box.height / 2 - vbY) / vbH) * 100;

      if (playMode === "quiz" && blueprint && blueprint.quizQuestions.length > 0 && !quizFinished) {
        const currentQ = blueprint.quizQuestions[quizIndex];
        if (!currentQ) return;

        const targetKey = normalizeKey(currentQ.targetLabelText);
        if (box.key === targetKey) {
          playStageSound("fanfare", muted);
          fireConfetti("small");
          setQuizRevealedKeys((prev) => new Set(prev).add(box.key));
          setActiveKey(box.key);

          const nextStreak = quizStreak + 1;
          const speedBonus = quizTimeLeft >= 12 ? 15 : 0;
          const pts = 25 + speedBonus + (nextStreak > 1 ? nextStreak * 5 : 0);
          const nextScore = quizScore + 1;

          setQuizScore(nextScore);
          setQuizStreak(nextStreak);
          awardStars(pts);
          spawnFloatingPopup(
            speedBonus > 0 ? `+${pts} ⭐ SPEED!` : `+${pts} ⭐`,
            cxPct,
            cyPct,
            "#10b981",
          );
          setQuizFeedback(currentQ.celebration);
          setQuizShowHint(false);
          triggerBuddy("celebrating", currentQ.celebration);

          const isLast = quizIndex + 1 >= blueprint.quizQuestions.length;
          if (isLast) {
            setQuizFinished(true);
            fireConfetti("big");
            unlockBadgeByType("quiz_ace");
            setPassport((curr) => {
              const updated = { ...curr, quizzesWon: curr.quizzesWon + 1 };
              savePassport(updated);
              return updated;
            });
            onStageMessage?.({
              source: STAGE_POST_MESSAGE_SOURCE,
              type: "quiz_score",
              score: nextScore,
              total: blueprint.quizQuestions.length,
            });
          } else {
            setTimeout(() => {
              setQuizIndex((i) => i + 1);
              setQuizTimeLeft(QUIZ_ROUND_SECONDS);
              setQuizFeedback(null);
            }, 1300);
          }
        } else {
          playStageSound("wrong", muted);
          setQuizStreak(0);
          setQuizHearts((h) => Math.max(1, h - 1));
          setWrongShakeKey(box.key);
          spawnFloatingPopup("Try again! 💫", cxPct, cyPct, "#ef4444");
          setQuizFeedback("Ooh, sneaky! Tap 💡 Hint or try another Vault Tile!");
          triggerBuddy("thinking", "So close! Tap Hint if you want a secret clue!");
          setTimeout(() => setWrongShakeKey(null), 500);
        }
        return;
      }

      // Treasure Pop (Explore) click behavior
      setActiveKey(box.key);
      playStageSound(spot?.soundCue ?? "pop", muted);

      const now = Date.now();
      const nextCombo = now - lastComboTimeRef.current < 4500 ? Math.min(5, exploreCombo + 1) : 1;
      lastComboTimeRef.current = now;
      setExploreCombo(nextCombo);

      setDiscoveredKeys((prev) => {
        if (prev.has(box.key)) {
          triggerBuddy("happy", spot?.explanation ?? `You tapped ${box.labelText}!`);
          return prev;
        }
        const next = new Set(prev);
        next.add(box.key);
        const earned = 15 + (nextCombo > 1 ? (nextCombo - 1) * 5 : 0);
        awardStars(earned);
        spawnFloatingPopup(
          nextCombo > 1 ? `+${earned} ⭐ x${nextCombo}!` : `+${earned} ⭐`,
          cxPct,
          cyPct,
          "#f59e0b",
        );
        triggerBuddy(
          "excited",
          `${spot?.emoji ?? "✨"} ${box.labelText}! ${spot?.explanation ?? ""}`,
        );

        if (boxes.length > 0) {
          if (next.size >= Math.ceil(boxes.length / 2)) {
            unlockBadgeByType("discover_half");
          }
          if (next.size >= boxes.length) {
            unlockBadgeByType("discover_all");
            setShowTreasureWin(true);
            awardStars(50);
            fireConfetti("big");
            setPassport((curr) => {
              const title = blueprint?.title ?? "Discovery";
              if (curr.worldsMastered.includes(title)) return curr;
              const updated = {
                ...curr,
                worldsMastered: [...curr.worldsMastered, title],
              };
              savePassport(updated);
              return updated;
            });
          }
        }
        return next;
      });

      emitSpeak(
        box.labelText,
        spot ? `${spot.explanation} ${spot.funFact}` : undefined,
      );
    },
    [
      awardStars,
      blueprint,
      boxes.length,
      emitSpeak,
      exploreCombo,
      fireConfetti,
      hotspotMap,
      muted,
      onStageMessage,
      playMode,
      quizFinished,
      quizIndex,
      quizScore,
      quizStreak,
      quizTimeLeft,
      spawnFloatingPopup,
      triggerBuddy,
      unlockBadgeByType,
      vbH,
      vbW,
      vbX,
      vbY,
    ],
  );

  // Story Tour camera autopilot
  const tourSteps = blueprint?.tourSteps ?? [];
  const activeTourStep =
    playMode === "tour" && tourSteps.length > 0
      ? tourSteps[tourIndex % tourSteps.length] ?? null
      : null;

  useEffect(() => {
    if (playMode !== "tour" || !activeTourStep) {
      return;
    }
    const key = normalizeKey(activeTourStep.labelText);
    setActiveKey(key);
    setDiscoveredKeys((prev) => new Set(prev).add(key));
    playStageSound("whoosh", muted);
    focusBoxOnCamera(key, 1.85);
    triggerBuddy("excited", activeTourStep.narration);
    emitSpeak(activeTourStep.labelText, activeTourStep.narration);
  }, [playMode, activeTourStep, focusBoxOnCamera, muted, emitSpeak, triggerBuddy]);

  useEffect(() => {
    if (playMode !== "tour" || !tourAutoPlay || tourSteps.length <= 1) {
      return;
    }
    const id = setInterval(() => {
      setTourIndex((prev) => (prev + 1) % tourSteps.length);
    }, 4800);
    return () => clearInterval(id);
  }, [playMode, tourAutoPlay, tourSteps.length]);

  const handleModeSwitch = (nextMode: PlayMode): void => {
    playStageSound("stamp", muted);
    setPlayMode(nextMode);
    setTourAutoPlay(false);
    setShowTreasureWin(false);
    setMobileMissionCollapsed(false);
    setMobilePowersOpen(false);

    if (nextMode === "xray" && hasPhoto) {
      unlockBadgeByType("xray_pro");
      triggerBuddy(
        "scanning",
        "SECRET AGENT X-RAY READY! Sweep your glowing radar beam over the photo to scan hidden parts!",
      );
      centerStageView(240);
    } else if (nextMode === "quiz") {
      setQuizIndex(0);
      setQuizScore(0);
      setQuizStreak(0);
      setQuizHearts(3);
      setQuizTimeLeft(QUIZ_ROUND_SECONDS);
      setQuizRevealedKeys(new Set());
      setQuizShowHint(false);
      setQuizFeedback(null);
      setQuizFinished(false);
      setActiveKey(null);
      triggerBuddy(
        "excited",
        "MYSTERY BLITZ TIME! Pop the secret '?' Vault Tile that solves each riddle before time runs out!",
      );
      centerStageView(240);
    } else if (nextMode === "tour") {
      setTourIndex(0);
    } else if (nextMode === "explore") {
      triggerBuddy(
        "happy",
        "TREASURE POP! Tap every glowing star orb to collect all holographic parts!",
      );
      centerStageView(240);
    } else if (nextMode === "trace") {
      triggerBuddy(
        "happy",
        "MAGIC STUDIO! Trace with the Rainbow Crayon or stamp shiny stickers right over the art!",
      );
      centerStageView(240);
    }
  };

  const handleToyAction = (action: StageToyAction): void => {
    playStageSound(action.animation === "launch" ? "whoosh" : "sparkle", muted);
    setBurst({ id: Date.now(), preset: action.particlePreset });
    setStageMotionAnim(action.animation);
    setSuperpowerGlow(true);
    awardStars(10);
    spawnFloatingPopup(`${action.emoji} +10 ⭐`, 50, 26, "#ec4899");
    triggerBuddy("celebrating", `${action.emoji} ${action.message}`);
    showToast(`${action.emoji} ${action.message}`);
    if (action.particlePreset === "confetti" || action.animation === "launch") {
      fireConfetti("small");
    }
    setTimeout(() => {
      setStageMotionAnim("idle");
      setSuperpowerGlow(false);
    }, 950);
  };

  // Spy X-Ray pointer move + live hidden-part radar lock-on!
  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (playMode !== "xray" || !hasPhoto) {
      return;
    }
    const container = canvasBoxRef.current;
    if (!container) {
      return;
    }
    const rect = container.getBoundingClientRect();
    const xPx = event.clientX - rect.left;
    const yPx = event.clientY - rect.top;
    const xPct = Math.max(0, Math.min(100, (xPx / rect.width) * 100));
    const yPct = Math.max(0, Math.min(100, (yPx / rect.height) * 100));

    if (xrayStyle === "flashlight") {
      setBeamPos({ x: xPct, y: yPct });

      // Detect if the Spy Radar Beam swept over any hidden label!
      let hitBox: MeasuredLabelBox | null = null;
      for (const box of boxes) {
        const bxPct = ((box.x + box.width / 2 - vbX) / vbW) * 100;
        const byPct = ((box.y + box.height / 2 - vbY) / vbH) * 100;
        const bxPx = (bxPct / 100) * rect.width;
        const byPx = (byPct / 100) * rect.height;
        if (Math.hypot(xPx - bxPx, yPx - byPx) <= beamRadiusPx * 0.78) {
          hitBox = box;
          break;
        }
      }

      if (hitBox) {
        setLockedLabelText(hitBox.labelText);
        if (!xrayScannedKeys.has(hitBox.key)) {
          const matchedBox = hitBox;
          const spot = hotspotMap.get(matchedBox.key);
          setXrayScannedKeys((prev) => new Set(prev).add(matchedBox.key));
          setDiscoveredKeys((prev) => new Set(prev).add(matchedBox.key));
          playStageSound("chime", muted);
          awardStars(15);
          const bxPct = ((matchedBox.x + matchedBox.width / 2 - vbX) / vbW) * 100;
          const byPct = ((matchedBox.y + matchedBox.height / 2 - vbY) / vbH) * 100;
          spawnFloatingPopup(`📡 ${matchedBox.labelText} +15 ⭐`, bxPct, byPct, "#0ea5e9");
          triggerBuddy(
            "scanning",
            `TARGET LOCKED: ${spot?.emoji ?? "🎯"} ${matchedBox.labelText}! ${spot?.explanation ?? ""}`,
          );
        }
      } else {
        setLockedLabelText(null);
      }
    } else if (xrayStyle === "curtain" && event.buttons === 1) {
      setCurtainPct(xPct);
    }
  };

  const handleAddStroke = (stroke: TraceStroke): void => {
    setStrokes((prev) => [...prev, stroke]);
    awardStars(5);
    unlockBadgeByType("trace_artist");
  };

  const handleAddSticker = (stamp: StageStickerStamp): void => {
    setStickers((prev) => [...prev, stamp]);
    playStageSound("boing", muted);
    awardStars(5);
    spawnFloatingPopup(`${stamp.emoji} +5 ⭐`, stamp.xPct, stamp.yPct, "#ec4899");
    unlockBadgeByType("trace_artist");
  };

  const accentColor = blueprint?.accentColor ?? "#5b4df5";
  const secondaryColor = blueprint?.secondaryColor ?? "#ff6b4a";
  const activeHotspot = activeKey ? hotspotMap.get(activeKey) ?? null : null;
  const activeBox = activeKey ? boxes.find((b) => b.key === activeKey) ?? null : null;
  const totalParts = boxes.length;
  const discoveredCount = discoveredKeys.size;
  const discoveryPct = totalParts > 0 ? Math.round((discoveredCount / totalParts) * 100) : 0;
  const rank = getExplorerRank(passport.totalStars);

  const activeXRayStyle: XRayStyle =
    playMode === "xray" && hasPhoto ? xrayStyle : "off";

  const stageMotionVariants = {
    idle: { y: 0, rotate: 0, scale: 1 },
    bounce: { y: [0, -22, 0, -12, 0], scale: [1, 1.04, 0.97, 1.02, 1] },
    float: { y: [0, -16, -5, -14, 0], rotate: [0, -2, 2, -1, 0] },
    wiggle: { rotate: [0, -5, 5, -4, 4, 0], scale: [1, 1.03, 1] },
    launch: { y: [0, 10, -34, -14, 0], scale: [1, 0.95, 1.06, 1] },
    pulse: { scale: [1, 1.06, 0.99, 1.04, 1] },
    spin: { rotate: [0, 9, -9, 5, 0], scale: [1, 1.04, 1] },
  };

  const hasActiveMission =
    (playMode === "xray" && hasPhoto) ||
    (playMode === "quiz" && Boolean(blueprint && blueprint.quizQuestions.length > 0)) ||
    (playMode === "tour" && Boolean(activeTourStep)) ||
    playMode === "trace";

  const missionControlsNode = hasActiveMission ? (
    <>
      {playMode === "xray" && hasPhoto ? (
        <div className="arcade-subbar xray-mission-bar">
          <div className="xray-mode-group">
            <button
              type="button"
              className={`pill-toggle ${xrayStyle === "flashlight" ? "active" : ""}`}
              onClick={() => setXrayStyle("flashlight")}
            >
              <Flashlight size={14} /> Radar
            </button>
            <button
              type="button"
              className={`pill-toggle ${xrayStyle === "curtain" ? "active" : ""}`}
              onClick={() => setXrayStyle("curtain")}
            >
              <ScanLine size={14} /> Curtain
            </button>
            <button
              type="button"
              className={`pill-toggle ${xrayStyle === "fade" ? "active" : ""}`}
              onClick={() => setXrayStyle("fade")}
            >
              <SlidersHorizontal size={14} /> Fade
            </button>
          </div>

          <div className="xray-controls-row">
            <div className="xray-scan-counter">
              📡 <strong>{xrayScannedKeys.size}/{totalParts}</strong>
            </div>
            {xrayStyle === "flashlight" ? (
              <label className="arcade-slider">
                <span>Beam</span>
                <input
                  type="range"
                  min={70}
                  max={205}
                  value={beamRadiusPx}
                  onChange={(e) => setBeamRadiusPx(Number(e.target.value))}
                />
              </label>
            ) : xrayStyle === "curtain" ? (
              <label className="arcade-slider">
                <span>Swipe</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={curtainPct}
                  onChange={(e) => setCurtainPct(Number(e.target.value))}
                />
              </label>
            ) : (
              <label className="arcade-slider">
                <span>Blend</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={xrayFade}
                  onChange={(e) => setXrayFade(Number(e.target.value))}
                />
              </label>
            )}
          </div>
        </div>
      ) : null}

      {playMode === "quiz" && blueprint && blueprint.quizQuestions.length > 0 ? (
        <div className="arcade-subbar quiz-blitz-bar">
          <div className="quiz-hud-row">
            <div className="quiz-hud-pills">
              <span className="hearts-pill" aria-label={`${quizHearts} hearts left`}>
                {[0, 1, 2].map((i) => (
                  <Heart
                    key={i}
                    size={15}
                    fill={i < quizHearts ? "#ef4444" : "#e2e8f0"}
                    color={i < quizHearts ? "#dc2626" : "#cbd5e1"}
                  />
                ))}
              </span>
              <span className="streak-pill">
                <Flame size={14} fill="#f97316" color="#ea580c" /> x{Math.max(1, quizStreak)}
              </span>
              <span className="timer-pill">⏱ {quizTimeLeft}s</span>
            </div>

            <button
              type="button"
              className="btn-3d btn-3d-gold compact-btn"
              onClick={() => setQuizShowHint(true)}
            >
              <Lightbulb size={14} /> Hint
            </button>
          </div>

          <div className="quiz-riddle-center">
            <span className="riddle-badge">
              RIDDLE {quizIndex + 1} OF {blueprint.quizQuestions.length}
            </span>
            <strong>{blueprint.quizQuestions[quizIndex]?.question}</strong>
            {quizShowHint ? (
              <span className="quiz-hint-line">
                💡 {blueprint.quizQuestions[quizIndex]?.hint}
              </span>
            ) : quizFeedback ? (
              <span className="quiz-feedback-line">{quizFeedback}</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {playMode === "tour" && activeTourStep ? (
        <div className="arcade-subbar tour-adventure-bar">
          <div className="tour-story-text">
            <span className="riddle-badge">
              STOP {tourIndex + 1} / {tourSteps.length}
            </span>
            <strong>{activeTourStep.headline}</strong>
          </div>
          <div className="tour-nav-group">
            <button
              type="button"
              className="btn-3d btn-3d-white icon-only"
              onClick={() =>
                setTourIndex((i) => (i - 1 + tourSteps.length) % tourSteps.length)
              }
              aria-label="Previous stop"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              className={`btn-3d compact-btn ${tourAutoPlay ? "btn-3d-coral" : "btn-3d-indigo"}`}
              onClick={() => setTourAutoPlay((a) => !a)}
            >
              {tourAutoPlay ? "⏸ Pause" : "▶ Auto-Play"}
            </button>
            <button
              type="button"
              className="btn-3d btn-3d-white icon-only"
              onClick={() => setTourIndex((i) => (i + 1) % tourSteps.length)}
              aria-label="Next stop"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      ) : null}

      {playMode === "trace" ? (
        <div className="arcade-subbar studio-bar">
          <div className="studio-top-row">
            <div className="xray-mode-group">
              <button
                type="button"
                className={`pill-toggle ${studioTool === "brush" ? "active" : ""}`}
                onClick={() => setStudioTool("brush")}
              >
                <Palette size={14} /> Crayon
              </button>
              <button
                type="button"
                className={`pill-toggle ${studioTool === "sticker" ? "active" : ""}`}
                onClick={() => setStudioTool("sticker")}
              >
                <Sticker size={14} /> Stickers
              </button>
            </div>

            <div className="tour-nav-group">
              <button
                type="button"
                className="btn-3d btn-3d-white icon-only"
                disabled={strokes.length === 0 && stickers.length === 0}
                onClick={() => {
                  if (studioTool === "sticker" && stickers.length > 0) {
                    setStickers((prev) => prev.slice(0, -1));
                  } else {
                    setStrokes((prev) => prev.slice(0, -1));
                  }
                }}
                title="Undo"
                aria-label="Undo"
              >
                <Undo2 size={16} />
              </button>
              <button
                type="button"
                className="btn-3d btn-3d-white icon-only"
                disabled={strokes.length === 0 && stickers.length === 0}
                onClick={() => {
                  setStrokes([]);
                  setStickers([]);
                }}
                title="Clear overlay"
                aria-label="Clear overlay"
              >
                <Eraser size={16} />
              </button>
            </div>
          </div>

          {studioTool === "brush" ? (
            <div className="studio-tools-group">
              <button
                type="button"
                className={`rainbow-swatch ${rainbowMode ? "active" : ""}`}
                onClick={() => setRainbowMode((r) => !r)}
                title="Rainbow Magic Brush"
              >
                🌈
              </button>
              {TRACE_COLORS.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  className={`color-swatch ${!rainbowMode && traceColor === swatch.hex ? "active" : ""}`}
                  style={{ backgroundColor: swatch.hex }}
                  onClick={() => {
                    setRainbowMode(false);
                    setTraceColor(swatch.hex);
                  }}
                  aria-label={`Color ${swatch.name}`}
                />
              ))}
              <label className="arcade-slider compact">
                <span>Tip</span>
                <input
                  type="range"
                  min={8}
                  max={36}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                />
              </label>
            </div>
          ) : (
            <div className="sticker-picker-row">
              {STICKER_STAMPS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className={`sticker-choice ${selectedSticker === emoji ? "active" : ""}`}
                  onClick={() => setSelectedSticker(emoji)}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </>
  ) : null;

  const superpowerActions = blueprint?.toyActions ?? [];

  return (
    <div
      className={`gamified-stage ${worldThemeClass}`}
      style={
        {
          "--stage-accent": accentColor,
          "--stage-secondary": secondaryColor,
        } as React.CSSProperties
      }
    >
      {/* Mobile-only Compact Buddy + Quest Strip */}
      <button
        type="button"
        className={`mobile-buddy-strip ${mobileBuddyExpanded ? "expanded" : ""}`}
        onClick={() => setMobileBuddyExpanded((v) => !v)}
        aria-expanded={mobileBuddyExpanded}
      >
        <span className="mobile-buddy-dot" style={{ background: accentColor }} aria-hidden="true">
          🤖
        </span>
        <span className="mobile-buddy-text">{buddyLine}</span>
        <span className="mobile-quest-chip">
          {discoveredCount}/{totalParts}
        </span>
      </button>

      {/* Desktop Left Play Console (Zero Page Scroll Split Studio) */}
      <aside className="stage-left-console" aria-label="Play Controls">
        {/* 1. Buddy Mascot + Mute */}
        <div className="console-section console-buddy-block">
          <div className="console-buddy-row">
            <CuriousBuddy
              mood={buddyMood}
              message={buddyLine}
              accentColor={accentColor}
              isSpeaking={isSpeaking}
            />
            <button
              type="button"
              className="btn-3d btn-3d-white icon-only console-mute-btn"
              onClick={handleToggleMute}
              title={muted ? "Unmute voice & sounds" : "Mute voice & sounds"}
              aria-label={muted ? "Unmute voice & sounds" : "Mute voice & sounds"}
            >
              {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
          </div>

          {/* Compact Explorer HUD (Rank + Stars + Trophies) */}
          <div className="console-hud-row">
            <div className="rank-pill" title={`Level ${rank.level}: ${rank.name}`}>
              <span className="rank-pill-emoji">{rank.emoji}</span>
              <div className="rank-pill-text">
                <strong>Lv.{rank.level} {rank.name}</strong>
                <span className="rank-mini-bar">
                  <span style={{ width: `${rank.progressPct}%` }} />
                </span>
              </div>
            </div>

            <div className="star-bank-pill" title="Session + Total Explorer Stars">
              <span className="star-spin">⭐</span>
              <strong>{passport.totalStars}</strong>
              {sessionStars > 0 ? <small>+{sessionStars}</small> : null}
            </div>

            <button
              type="button"
              className="btn-3d btn-3d-gold compact-btn trophy-btn"
              onClick={() => {
                playStageSound("chime", muted);
                setPassportOpen(true);
              }}
              title="Open Explorer Trophy Book"
            >
              <Trophy size={15} />
              <span>{passport.badges.length}</span>
            </button>
          </div>
        </div>

        {/* 2. Play Modes Grid */}
        <div className="console-section">
          <div className="console-section-label">PLAY MODES</div>
          <div className="console-mode-grid" role="tablist" aria-label="Game Modes">
            <button
              type="button"
              role="tab"
              aria-selected={playMode === "explore"}
              className={`btn-3d mode-btn-3d ${playMode === "explore" ? "btn-3d-indigo active" : "btn-3d-white"}`}
              onClick={() => handleModeSwitch("explore")}
            >
              <Compass size={15} /> Treasure Pop
            </button>

            {hasPhoto ? (
              <button
                type="button"
                role="tab"
                aria-selected={playMode === "xray"}
                className={`btn-3d mode-btn-3d ${playMode === "xray" ? "btn-3d-cyan active" : "btn-3d-white"}`}
                onClick={() => handleModeSwitch("xray")}
              >
                <Flashlight size={15} /> Spy X-Ray
              </button>
            ) : null}

            {blueprint && blueprint.quizQuestions.length > 0 ? (
              <button
                type="button"
                role="tab"
                aria-selected={playMode === "quiz"}
                className={`btn-3d mode-btn-3d ${playMode === "quiz" ? "btn-3d-coral active" : "btn-3d-white"}`}
                onClick={() => handleModeSwitch("quiz")}
              >
                <Zap size={15} /> Mystery Blitz
              </button>
            ) : null}

            {tourSteps.length > 0 ? (
              <button
                type="button"
                role="tab"
                aria-selected={playMode === "tour"}
                className={`btn-3d mode-btn-3d ${playMode === "tour" ? "btn-3d-violet active" : "btn-3d-white"}`}
                onClick={() => handleModeSwitch("tour")}
              >
                <Play size={15} /> Story Tour
              </button>
            ) : null}

            <button
              type="button"
              role="tab"
              aria-selected={playMode === "trace"}
              className={`btn-3d mode-btn-3d ${playMode === "trace" ? "btn-3d-emerald active" : "btn-3d-white"}`}
              onClick={() => handleModeSwitch("trace")}
            >
              <Palette size={15} /> Magic Studio
            </button>
          </div>
        </div>

        {/* 3. Active Mode Mission Controls (X-Ray / Quiz / Tour / Studio) */}
        {missionControlsNode ? (
          <div className="console-section console-mission-card">
            {missionControlsNode}
          </div>
        ) : null}

        {/* 4. World Quest Progress + Inline Badges */}
        <div className="console-section console-quest-card">
          <div className="quest-progress-box">
            <div className="quest-meta">
              <span>
                <strong>{blueprint?.title ?? "Vector World"}</strong>
              </span>
              <span className="quest-count">
                {discoveredCount}/{totalParts} Popped
              </span>
            </div>
            <div className="quest-bar-track">
              <motion.div
                className="quest-bar-fill"
                animate={{ width: `${discoveryPct}%` }}
                transition={{ type: "spring", stiffness: 280, damping: 24 }}
              />
            </div>
          </div>

          {blueprint && blueprint.badges.length > 0 ? (
            <div className="console-badges-row" aria-label="World Badges">
              <span className="console-mini-label">BADGES</span>
              <div className="console-badges-list">
                {blueprint.badges.map((badge) => {
                  const earned = unlockedBadges.has(badge.id);
                  return (
                    <motion.div
                      key={badge.id}
                      className={`console-badge-medal ${earned ? "earned" : "locked"}`}
                      animate={earned ? { scale: [1, 1.2, 1], rotate: [0, -8, 8, 0] } : {}}
                      title={`${badge.title}: ${badge.description}`}
                    >
                      <span>{badge.emoji}</span>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>

        {/* 5. Superpowers */}
        {superpowerActions.length > 0 ? (
          <div className="console-section console-powers-block">
            <div className="power-label">
              <Sparkles size={14} /> SUPERPOWERS
            </div>
            <div className="power-buttons">
              {superpowerActions.map((action, idx) => (
                <motion.button
                  key={action.id}
                  type="button"
                  className={`btn-3d compact-btn power-btn ${idx === 0 ? "btn-3d-coral" : idx === 1 ? "btn-3d-gold" : "btn-3d-cyan"}`}
                  whileHover={{ scale: 1.03, y: -1 }}
                  whileTap={{ scale: 0.95, y: 1 }}
                  onClick={() => handleToyAction(action)}
                >
                  <span className="toy-emoji">{action.emoji}</span>
                  <span>{action.label}</span>
                </motion.button>
              ))}
            </div>
          </div>
        ) : null}

        {/* 6. Tavily Did-You-Know Fact Cards (when available) */}
        {didYouKnowCards.length > 0 ? (
          <div className="console-section console-dyk-block">
            <div className="console-section-label">💡 DID YOU KNOW?</div>
            <div className="console-dyk-list">
              {didYouKnowCards.map((card) => (
                <div key={card.url} className="console-dyk-item">
                  <strong>{card.title}</strong>
                  <span>{card.snippet}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </aside>

      {/* Right Column (Desktop) / Main Viewport (Mobile): Hero Canvas + ChatGPT-style Composer */}
      <div className="stage-right-column">
        {/* Main Playable World Arena (Layers 1–4) */}
        <div
          ref={arenaRef}
          className={`stage-arena ${superpowerGlow ? "superpower-glow" : ""}`}
        >
          {/* Decorative World Clouds / Stars Backdrop */}
          <div className="world-scenery" aria-hidden="true">
            <span className="scenery-orb orb-1" />
            <span className="scenery-orb orb-2" />
            <span className="scenery-orb orb-3" />
          </div>

          {/* Layer 4A: Ambient + Superpower Burst Particle Canvas */}
          <ParticleCanvas
            ambientPreset={blueprint?.ambientParticles ?? "sparkles"}
            burst={burst}
            accentColor={accentColor}
            secondaryColor={secondaryColor}
          />

          {/* Floating Zoom Controls */}
          <div className="stage-zoom-controls">
            <button
              type="button"
              className="btn-3d btn-3d-white icon-only"
              onClick={() => transformRef.current?.zoomIn(0.35)}
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn size={17} />
            </button>
            <button
              type="button"
              className="btn-3d btn-3d-white icon-only"
              onClick={() => transformRef.current?.zoomOut(0.35)}
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut size={17} />
            </button>
            <button
              type="button"
              className="btn-3d btn-3d-white icon-only"
              onClick={() => centerStageView(240)}
              title="Fit & center canvas"
              aria-label="Fit and center canvas"
            >
              <RotateCcw size={17} />
            </button>
          </div>

          {/* Subtle Safety / Hydration Status Pill (bottom-left on desktop) */}
          <div className="arena-status-pill">
            {isHydrating ? (
              <span className="status-chip chip-hydrating">✨ Designing Game...</span>
            ) : (
              <span
                className="status-chip chip-safe"
                title={`Blueprint: ${blueprintSource ?? "instant"} (${blueprintModel ?? "default"})`}
              >
                🔒 F13 Art 100% Untouched
              </span>
            )}
          </div>

          {/* Mobile-only Floating Superpowers Pill + Tray */}
          {superpowerActions.length > 0 ? (
            <div className="mobile-powers-anchor">
              <AnimatePresence>
                {mobilePowersOpen ? (
                  <motion.div
                    className="mobile-powers-popover"
                    initial={{ opacity: 0, y: 12, scale: 0.94 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  >
                    {superpowerActions.map((action, idx) => (
                      <button
                        key={action.id}
                        type="button"
                        className={`btn-3d compact-btn ${idx === 0 ? "btn-3d-coral" : idx === 1 ? "btn-3d-gold" : "btn-3d-cyan"}`}
                        onClick={() => {
                          handleToyAction(action);
                          setMobilePowersOpen(false);
                        }}
                      >
                        <span>{action.emoji}</span>
                        <span>{action.label}</span>
                      </button>
                    ))}
                  </motion.div>
                ) : null}
              </AnimatePresence>
              <button
                type="button"
                className="btn-3d btn-3d-gold compact-btn mobile-powers-fab"
                onClick={() => setMobilePowersOpen((o) => !o)}
                aria-expanded={mobilePowersOpen}
              >
                <Sparkles size={14} />
                <span>Powers</span>
              </button>
            </div>
          ) : null}

          {/* Live AI Pipeline Progress Overlay (while F13 Espresso or Gemini is creating!) */}
          <AnimatePresence>
            {liveStatusMessage ? (
              <motion.div
                className="live-pipeline-pill"
                initial={{ opacity: 0, y: -18, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -14, scale: 0.94 }}
              >
                <span className="pipeline-spinner" aria-hidden="true" />
                <span>{liveStatusMessage}</span>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {/* Toast Celebration Banner */}
          <AnimatePresence>
            {toastBanner ? (
              <motion.div
                className="arcade-toast"
                initial={{ opacity: 0, y: -22, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -14, scale: 0.94 }}
                transition={{ type: "spring", stiffness: 440, damping: 24 }}
              >
                {toastBanner}
              </motion.div>
            ) : null}
          </AnimatePresence>

          <TransformWrapper
            ref={transformRef}
            initialScale={1}
            minScale={0.65}
            maxScale={3.5}
            centerOnInit
            centerZoomedOut
            limitToBounds={false}
            panning={{
              disabled:
                playMode === "trace" ||
                (playMode === "xray" && (xrayStyle === "flashlight" || xrayStyle === "curtain")),
            }}
            wheel={{ step: 0.14 }}
            doubleClick={{ disabled: true }}
          >
            <TransformComponent
              wrapperClass="stage-transform-wrapper"
              contentClass="stage-transform-content"
              wrapperStyle={{ width: "100%", height: "100%" }}
            >
              <motion.div
                ref={canvasBoxRef}
                className={`stage-art-frame ${playMode === "xray" && xrayStyle === "flashlight" ? "cursor-flashlight" : ""}`}
                style={{
                  width: `${frameDims.width}px`,
                  height: `${frameDims.height}px`,
                }}
                animate={stageMotionAnim}
                variants={stageMotionVariants}
                transition={{ duration: 0.85, ease: "easeInOut" }}
                onPointerMove={handleStagePointerMove}
                onPointerDown={handleStagePointerMove}
              >
                {/* Layer 1 + Layer 2: Immutable F13 SVG + Pixel-Aligned X-Ray PNG */}
                <XRayArtLayer
                  rawSvg={rawSvg}
                  photoBase64={photoBase64}
                  xrayStyle={activeXRayStyle}
                  xrayFade={xrayFade}
                  curtainPct={curtainPct}
                  beamPos={beamPos}
                  beamRadiusPx={beamRadiusPx}
                  scannedLabelText={lockedLabelText}
                  onGeometryMeasured={handleGeometryMeasured}
                />

                {/* Layer 3A: Hand-drawn RoughJS Highlights & Spotlight Mask */}
                <RoughHighlightLayer
                  viewBox={viewBox}
                  boxes={boxes}
                  discoveredKeys={discoveredKeys}
                  activeKey={activeKey}
                  spotlightActive={playMode === "tour"}
                  accentColor={accentColor}
                  secondaryColor={secondaryColor}
                />

                {/* Layer 3B: Interactive Treasure Orbs & 3D Quiz Mystery Vaults */}
                {playMode !== "trace" &&
                !(playMode === "xray" && (xrayStyle === "flashlight" || xrayStyle === "curtain")) ? (
                  <div className="stage-hotspot-overlay">
                    {boxes.map((box, idx) => {
                      const leftPct = ((box.x - vbX) / vbW) * 100;
                      const topPct = ((box.y - vbY) / vbH) * 100;
                      const widthPct = (box.width / vbW) * 100;
                      const heightPct = (box.height / vbH) * 100;

                      const isDiscovered = discoveredKeys.has(box.key);
                      const isActive = activeKey === box.key;
                      const isQuizMode = playMode === "quiz" && !quizFinished;
                      const isQuizRevealed = quizRevealedKeys.has(box.key);
                      const isWrong = wrongShakeKey === box.key;
                      const spot = hotspotMap.get(box.key);

                      return (
                        <motion.button
                          key={box.key}
                          id={`cm-pin-${idx}`}
                          type="button"
                          className={[
                            "hotspot-hitbox",
                            isDiscovered ? "discovered" : "undiscovered",
                            isActive ? "active" : "",
                            isQuizMode && !isQuizRevealed ? "quiz-vault-tile" : "",
                            isQuizMode && isQuizRevealed ? "quiz-revealed" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          style={{
                            left: `${Math.max(0, leftPct - 1.0)}%`,
                            top: `${Math.max(0, topPct - 1.0)}%`,
                            width: `${Math.min(100, widthPct + 2.0)}%`,
                            height: `${Math.min(100, heightPct + 2.0)}%`,
                          }}
                          animate={
                            isWrong
                              ? { x: [0, -8, 8, -6, 6, 0] }
                              : isActive
                                ? { scale: 1.08 }
                                : { scale: 1 }
                          }
                          whileHover={{ scale: 1.1 }}
                          whileTap={{ scale: 0.9 }}
                          transition={{ type: "spring", stiffness: 460, damping: 22 }}
                          onClick={(event) => {
                            event.stopPropagation();
                            handleHotspotTap(box);
                          }}
                          aria-label={
                            isQuizMode && !isQuizRevealed
                              ? "Mystery Vault — tap to unlock"
                              : `Pop ${box.labelText}`
                          }
                        >
                          {isQuizMode && !isQuizRevealed ? (
                            <span className="vault-qmark">?</span>
                          ) : (
                            <span
                              className={`treasure-orb ${isDiscovered ? "popped" : ""}`}
                              aria-hidden="true"
                            >
                              {isDiscovered ? spot?.emoji ?? "✓" : "★"}
                            </span>
                          )}
                        </motion.button>
                      );
                    })}
                  </div>
                ) : null}

                {/* Floating +XP / Combo Popups right over tapped parts */}
                <div className="floating-score-layer" aria-hidden="true">
                  <AnimatePresence>
                    {floatingPopups.map((popup) => (
                      <motion.span
                        key={popup.id}
                        className="floating-score-tag"
                        style={{
                          left: `${popup.xPct}%`,
                          top: `${popup.yPct}%`,
                          backgroundColor: popup.color,
                        }}
                        initial={{ opacity: 0, y: 6, scale: 0.6 }}
                        animate={{ opacity: 1, y: -38, scale: 1.1 }}
                        exit={{ opacity: 0, y: -58, scale: 0.9 }}
                        transition={{ duration: 0.85, ease: "easeOut" }}
                      >
                        {popup.text}
                      </motion.span>
                    ))}
                  </AnimatePresence>
                </div>

                {/* Layer 4B: Rainbow Magic Crayon & Sticker Stamper */}
                <TraceOverlay
                  viewBox={viewBox}
                  active={playMode === "trace"}
                  toolMode={studioTool}
                  strokes={strokes}
                  stickers={stickers}
                  color={traceColor}
                  rainbowMode={rainbowMode}
                  brushSize={brushSize}
                  selectedSticker={selectedSticker}
                  onAddStroke={handleAddStroke}
                  onAddSticker={handleAddSticker}
                />
              </motion.div>
            </TransformComponent>
          </TransformWrapper>

          {/* Holographic Collectible Sticker Card (Explore) */}
          <AnimatePresence>
            {activeBox && playMode !== "quiz" && playMode !== "tour" ? (
              <motion.aside
                key={activeBox.key}
                className="holo-sticker-card"
                initial={{ opacity: 0, y: 24, rotate: -2, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, y: 18, scale: 0.94 }}
                transition={{ type: "spring", stiffness: 390, damping: 24 }}
              >
                <div className="holo-card-head">
                  <span className="holo-emoji-badge">
                    {activeHotspot?.emoji ?? "⭐"}
                  </span>
                  <div>
                    <span className="holo-rarity">✨ COLLECTED PART</span>
                    <h3>{activeHotspot?.title ?? activeBox.labelText}</h3>
                  </div>
                  <button
                    type="button"
                    className="discovery-close"
                    onClick={() => setActiveKey(null)}
                    aria-label="Close card"
                  >
                    ×
                  </button>
                </div>
                <p className="holo-explanation">
                  {activeHotspot?.explanation ??
                    `Awesome find! You discovered "${activeBox.labelText}"!`}
                </p>
                {activeHotspot?.funFact ? (
                  <div className="holo-fact">
                    <strong>🤯 SECRET FACT:</strong> {activeHotspot.funFact}
                  </div>
                ) : null}
                <div className="holo-actions">
                  <button
                    type="button"
                    className="btn-3d btn-3d-white compact-btn"
                    onClick={() => focusBoxOnCamera(activeBox.key, 2.0)}
                  >
                    <ZoomIn size={14} /> Zoom In
                  </button>
                  <button
                    type="button"
                    className="btn-3d btn-3d-indigo compact-btn"
                    onClick={() =>
                      emitSpeak(
                        activeBox.labelText,
                        activeHotspot
                          ? `${activeHotspot.explanation} ${activeHotspot.funFact}`
                          : undefined,
                      )
                    }
                  >
                    <Volume2 size={14} /> Speak It!
                  </button>
                </div>
              </motion.aside>
            ) : null}
          </AnimatePresence>

          {/* 3-Star Victory Podium Overlay (Quiz Win OR All Parts Popped!) */}
          <AnimatePresence>
            {quizFinished || showTreasureWin ? (
              <motion.div
                className="victory-podium-overlay"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ type: "spring", stiffness: 360, damping: 24 }}
              >
                <div className="victory-stars">⭐⭐⭐</div>
                <h3>
                  {quizFinished
                    ? "MYSTERY BLITZ CHAMPION!"
                    : "TREASURE CHEST UNLOCKED!"}
                </h3>
                <p>
                  {quizFinished
                    ? `You solved ${quizScore} / ${blueprint?.quizQuestions.length ?? 0} riddles with ${quizHearts} ❤️ left!`
                    : `You popped ALL ${totalParts} parts and earned a +50 ⭐ World Master Bonus!`}
                </p>
                <div className="victory-buttons">
                  <button
                    type="button"
                    className="btn-3d btn-3d-gold"
                    onClick={() => {
                      setShowTreasureWin(false);
                      setPassportOpen(true);
                    }}
                  >
                    <Trophy size={16} /> Open Trophy Book
                  </button>
                  <button
                    type="button"
                    className="btn-3d btn-3d-indigo"
                    onClick={() => {
                      setShowTreasureWin(false);
                      if (quizFinished) {
                        handleModeSwitch("quiz");
                      }
                    }}
                  >
                    {quizFinished ? "🔄 Play Quiz Again" : "✨ Keep Playing"}
                  </button>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        {/* Mobile-only Collapsible Active Mode Mission Tray */}
        {missionControlsNode ? (
          <div className={`mobile-mission-tray ${mobileMissionCollapsed ? "collapsed" : ""}`}>
            <button
              type="button"
              className="mobile-mission-toggle"
              onClick={() => setMobileMissionCollapsed((c) => !c)}
              aria-expanded={!mobileMissionCollapsed}
            >
              <span>
                {playMode === "xray"
                  ? "🔦 Spy X-Ray Controls"
                  : playMode === "quiz"
                    ? `⚡ Riddle ${quizIndex + 1}/${blueprint?.quizQuestions.length ?? 1} · ⏱ ${quizTimeLeft}s`
                    : playMode === "tour"
                      ? `▶ Stop ${tourIndex + 1}/${tourSteps.length}`
                      : "🎨 Magic Studio Tools"}
              </span>
              {mobileMissionCollapsed ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {!mobileMissionCollapsed ? (
              <div className="mobile-mission-body">{missionControlsNode}</div>
            ) : null}
          </div>
        ) : null}

        {/* Mobile-only 5-Tab Equal-Width Mode Bar (Zero horizontal clipping!) */}
        <nav className="mobile-mode-bar" role="tablist" aria-label="Game Modes">
          <button
            type="button"
            role="tab"
            aria-selected={playMode === "explore"}
            className={`mobile-mode-tab ${playMode === "explore" ? "active tab-indigo" : ""}`}
            onClick={() => handleModeSwitch("explore")}
          >
            <Compass size={17} />
            <span>Pop</span>
          </button>

          {hasPhoto ? (
            <button
              type="button"
              role="tab"
              aria-selected={playMode === "xray"}
              className={`mobile-mode-tab ${playMode === "xray" ? "active tab-cyan" : ""}`}
              onClick={() => handleModeSwitch("xray")}
            >
              <Flashlight size={17} />
              <span>X-Ray</span>
            </button>
          ) : null}

          {blueprint && blueprint.quizQuestions.length > 0 ? (
            <button
              type="button"
              role="tab"
              aria-selected={playMode === "quiz"}
              className={`mobile-mode-tab ${playMode === "quiz" ? "active tab-coral" : ""}`}
              onClick={() => handleModeSwitch("quiz")}
            >
              <Zap size={17} />
              <span>Quiz</span>
            </button>
          ) : null}

          {tourSteps.length > 0 ? (
            <button
              type="button"
              role="tab"
              aria-selected={playMode === "tour"}
              className={`mobile-mode-tab ${playMode === "tour" ? "active tab-violet" : ""}`}
              onClick={() => handleModeSwitch("tour")}
            >
              <Play size={17} />
              <span>Tour</span>
            </button>
          ) : null}

          <button
            type="button"
            role="tab"
            aria-selected={playMode === "trace"}
            className={`mobile-mode-tab ${playMode === "trace" ? "active tab-emerald" : ""}`}
            onClick={() => handleModeSwitch("trace")}
          >
            <Palette size={17} />
            <span>Draw</span>
          </button>
        </nav>

        {/* ChatGPT-style Ask / Talk / Photo Composer directly below Canvas */}
        {composerSlot ? (
          <div className="stage-composer-dock">{composerSlot}</div>
        ) : null}
      </div>

      <PassportModal
        open={isPassportModalOpen}
        passport={passport}
        onClose={closePassportModal}
      />
    </div>
  );
}
