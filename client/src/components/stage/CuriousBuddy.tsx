import { motion } from "motion/react";

export type BuddyMood =
  | "idle"
  | "happy"
  | "excited"
  | "scanning"
  | "thinking"
  | "celebrating";

export interface CuriousBuddyProps {
  mood: BuddyMood;
  message: string;
  accentColor: string;
  isSpeaking?: boolean;
}

/**
 * Animated living Curious Buddy mascot that reacts dynamically to every
 * discovery, X-Ray scan lock, quiz streak, and superpower action.
 */
export function CuriousBuddy({
  mood,
  message,
  accentColor,
  isSpeaking = false,
}: CuriousBuddyProps) {
  const effectiveMood: BuddyMood =
    isSpeaking && mood === "idle" ? "excited" : mood;

  const bodyMotion =
    effectiveMood === "celebrating"
      ? { y: [0, -10, 0, -8, 0], rotate: [0, -8, 8, -5, 0], scale: [1, 1.08, 1] }
      : effectiveMood === "excited"
        ? { y: [0, -7, 0], scale: [1, 1.06, 1] }
        : effectiveMood === "scanning"
          ? { rotate: [-4, 4, -4], y: [0, -3, 0] }
          : { y: [0, -4, 0] };

  const mouthPath =
    isSpeaking
      ? "M 38 61 Q 50 75 62 61 Z"
      : effectiveMood === "celebrating" || effectiveMood === "excited"
        ? "M 38 62 Q 50 76 62 62 Z"
        : effectiveMood === "thinking"
          ? "M 42 66 Q 50 62 58 66"
          : effectiveMood === "scanning"
            ? "M 44 65 A 6 4 0 1 0 56 65 A 6 4 0 1 0 44 65"
            : "M 39 62 Q 50 72 61 62";

  return (
    <div className="buddy-mascot-bar">
      <motion.div
        className="buddy-avatar-wrap"
        animate={bodyMotion}
        transition={{
          duration: isSpeaking ? 0.45 : effectiveMood === "idle" ? 2.4 : 0.7,
          repeat:
            isSpeaking || effectiveMood === "idle" || effectiveMood === "scanning"
              ? Infinity
              : 1,
          ease: "easeInOut",
        }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 100 100" className="buddy-svg">
          {/* Glowing antenna */}
          <line
            x1="50"
            y1="20"
            x2="50"
            y2="8"
            stroke="#fbbf24"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <circle cx="50" cy="8" r="7" fill="#fde047" stroke="#f59e0b" strokeWidth="2.5" />

          {/* Cute round explorer ears */}
          <circle cx="17" cy="52" r="10" fill={accentColor} stroke="#1e1b4b" strokeWidth="3.5" />
          <circle cx="83" cy="52" r="10" fill={accentColor} stroke="#1e1b4b" strokeWidth="3.5" />

          {/* Main bouncy body */}
          <rect
            x="20"
            y="22"
            width="60"
            height="62"
            rx="28"
            fill={accentColor}
            stroke="#1e1b4b"
            strokeWidth="4"
          />
          {/* Glossy visor face */}
          <rect
            x="28"
            y="34"
            width="44"
            height="40"
            rx="18"
            fill="#ffffff"
            stroke="#1e1b4b"
            strokeWidth="3"
          />

          {/* Rosy cheeks */}
          <circle cx="35" cy="59" r="4.5" fill="#fda4af" opacity="0.85" />
          <circle cx="65" cy="59" r="4.5" fill="#fda4af" opacity="0.85" />

          {/* Expressive Eyes */}
          {mood === "celebrating" ? (
            <>
              <path
                d="M 35 50 Q 40 43 45 50"
                fill="none"
                stroke="#1e1b4b"
                strokeWidth="3.8"
                strokeLinecap="round"
              />
              <path
                d="M 55 50 Q 60 43 65 50"
                fill="none"
                stroke="#1e1b4b"
                strokeWidth="3.8"
                strokeLinecap="round"
              />
            </>
          ) : mood === "scanning" ? (
            <>
              <circle cx="40" cy="50" r="6.5" fill="#0ea5e9" stroke="#1e1b4b" strokeWidth="2.5" />
              <circle cx="60" cy="50" r="6.5" fill="#0ea5e9" stroke="#1e1b4b" strokeWidth="2.5" />
              <circle cx="42" cy="48" r="2.2" fill="#ffffff" />
              <circle cx="62" cy="48" r="2.2" fill="#ffffff" />
            </>
          ) : (
            <>
              <circle cx="40" cy="50" r="5.5" fill="#1e1b4b" />
              <circle cx="60" cy="50" r="5.5" fill="#1e1b4b" />
              <circle cx="42" cy="48" r="2" fill="#ffffff" />
              <circle cx="62" cy="48" r="2" fill="#ffffff" />
            </>
          )}

          {/* Mouth */}
          <path
            d={mouthPath}
            fill={
              isSpeaking ||
              effectiveMood === "celebrating" ||
              effectiveMood === "excited"
                ? "#fb7185"
                : "none"
            }
            stroke="#1e1b4b"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </motion.div>

      <motion.div
        key={message}
        className="buddy-speech-bubble"
        initial={{ opacity: 0.4, y: 4, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 28 }}
      >
        <span className="buddy-name-tag">
          {isSpeaking ? "CURIOUS BUDDY · 🔊 SPEAKING" : "CURIOUS BUDDY"}
        </span>
        <p>{message}</p>
      </motion.div>
    </div>
  );
}
