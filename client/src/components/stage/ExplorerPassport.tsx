import { Trophy, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

export interface PassportBadgeRecord {
  id: string;
  title: string;
  emoji: string;
  worldTitle: string;
}

export interface ExplorerPassportData {
  totalStars: number;
  worldsMastered: string[];
  badges: PassportBadgeRecord[];
  quizzesWon: number;
}

const STORAGE_KEY = "curious-minds-explorer-passport-v1";

const RANKS = [
  { level: 1, name: "Curious Cub", emoji: "🐣", minStars: 0 },
  { level: 2, name: "Star Seeker", emoji: "🌟", minStars: 80 },
  { level: 3, name: "X-Ray Agent", emoji: "🕵️", minStars: 200 },
  { level: 4, name: "Science Wizard", emoji: "🧙", minStars: 380 },
  { level: 5, name: "Grand Inventor", emoji: "🚀", minStars: 600 },
] as const;

export function getExplorerRank(totalStars: number): {
  level: number;
  name: string;
  emoji: string;
  nextStars: number | null;
  progressPct: number;
} {
  let currentIdx = 0;
  for (let i = 0; i < RANKS.length; i++) {
    if (totalStars >= RANKS[i]!.minStars) {
      currentIdx = i;
    }
  }
  const current = RANKS[currentIdx]!;
  const next = RANKS[currentIdx + 1] ?? null;
  if (!next) {
    return {
      level: current.level,
      name: current.name,
      emoji: current.emoji,
      nextStars: null,
      progressPct: 100,
    };
  }
  const span = Math.max(1, next.minStars - current.minStars);
  const progressPct = Math.min(
    100,
    Math.round(((totalStars - current.minStars) / span) * 100),
  );
  return {
    level: current.level,
    name: current.name,
    emoji: current.emoji,
    nextStars: next.minStars,
    progressPct,
  };
}

export function loadPassport(): ExplorerPassportData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { totalStars: 0, worldsMastered: [], badges: [], quizzesWon: 0 };
    }
    const parsed = JSON.parse(raw) as Partial<ExplorerPassportData>;
    return {
      totalStars: typeof parsed.totalStars === "number" ? parsed.totalStars : 0,
      worldsMastered: Array.isArray(parsed.worldsMastered)
        ? parsed.worldsMastered.filter((v): v is string => typeof v === "string")
        : [],
      badges: Array.isArray(parsed.badges) ? parsed.badges : [],
      quizzesWon: typeof parsed.quizzesWon === "number" ? parsed.quizzesWon : 0,
    };
  } catch {
    return { totalStars: 0, worldsMastered: [], badges: [], quizzesWon: 0 };
  }
}

export function savePassport(data: ExplorerPassportData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore private-mode storage limits
  }
}

export interface PassportModalProps {
  open: boolean;
  passport: ExplorerPassportData;
  onClose: () => void;
}

export function PassportModal({ open, passport, onClose }: PassportModalProps) {
  const rank = getExplorerRank(passport.totalStars);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="passport-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className="passport-modal"
            initial={{ opacity: 0, scale: 0.88, y: 24 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 16 }}
            transition={{ type: "spring", stiffness: 380, damping: 26 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="passport-header">
              <div className="passport-title">
                <Trophy size={24} color="#f59e0b" />
                <div>
                  <h2>Explorer Trophy Book</h2>
                  <span>Your saved stars, ranks &amp; shiny stickers!</span>
                </div>
              </div>
              <button
                type="button"
                className="passport-close"
                onClick={onClose}
                aria-label="Close Trophy Book"
              >
                <X size={18} />
              </button>
            </div>

            <div className="passport-rank-card">
              <div className="rank-medal">{rank.emoji}</div>
              <div className="rank-info">
                <div className="rank-label">LEVEL {rank.level} EXPLORER</div>
                <h3>{rank.name}</h3>
                <div className="rank-bar-track">
                  <div
                    className="rank-bar-fill"
                    style={{ width: `${rank.progressPct}%` }}
                  />
                </div>
                <small>
                  {rank.nextStars
                    ? `${passport.totalStars} / ${rank.nextStars} ⭐ to next rank`
                    : `${passport.totalStars} ⭐ — Max Rank Reached!`}
                </small>
              </div>
            </div>

            <div className="passport-metrics-row">
              <div className="passport-stat">
                <strong>⭐ {passport.totalStars}</strong>
                <span>Total Stars</span>
              </div>
              <div className="passport-stat">
                <strong>🏅 {passport.badges.length}</strong>
                <span>Badges Earned</span>
              </div>
              <div className="passport-stat">
                <strong>🧠 {passport.quizzesWon}</strong>
                <span>Quizzes Won</span>
              </div>
            </div>

            <div className="passport-section">
              <h4>Collected Sticker Badges</h4>
              {passport.badges.length === 0 ? (
                <p className="passport-empty">
                  Pop glowing stars, sweep the Spy X-Ray beam, or ace Mystery Blitz
                  to fill your trophy shelf!
                </p>
              ) : (
                <div className="passport-badge-grid">
                  {passport.badges.map((b) => (
                    <div key={`${b.worldTitle}-${b.id}`} className="passport-badge-tile">
                      <span className="pb-emoji">{b.emoji}</span>
                      <strong>{b.title}</strong>
                      <small>{b.worldTitle}</small>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
