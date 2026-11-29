const MAX_ESPRESSO_PROMPT_LENGTH = 160;
const MAX_VISIBLE_OBJECTS = 5;

const LEADING_CONVERSATIONAL_PREFIX =
  /^(?:please\s+draw\s+me|please\s+draw|draw\s+me|draw|please\s+show\s+me|show\s+me|a\s+picture\s+of|an\s+illustration\s+of|please\s+tell\s+me\s+about|tell\s+me\s+about)(?:\s*[:,-]\s*|\s+|$)/i;

function stripSurroundingQuotes(text: string): string {
  let current = text.trim();
  while (current.length >= 2) {
    const first = current[0];
    const last = current[current.length - 1];
    const isMatchingPair =
      (first === '"' && last === '"') ||
      (first === "'" && last === "'") ||
      (first === "`" && last === "`") ||
      (first === "\u201c" && last === "\u201d") ||
      (first === "\u2018" && last === "\u2019");
    if (!isMatchingPair) {
      break;
    }
    current = current.slice(1, -1).trim();
  }
  return current;
}

function sanitizeSinglePrompt(raw: string): string {
  let text = raw.replace(/\s+/g, " ").trim();
  if (!text) {
    return "";
  }

  let previous = "";
  while (text !== previous) {
    previous = text;
    text = stripSurroundingQuotes(text);
    text = text.replace(LEADING_CONVERSATIONAL_PREFIX, "").trim();
    text = stripSurroundingQuotes(text);
    text = text.replace(/[.!?]+$/g, "").trim();
  }

  text = text.replace(/\s+/g, " ").trim();
  if (text.length > MAX_ESPRESSO_PROMPT_LENGTH) {
    text = text
      .slice(0, MAX_ESPRESSO_PROMPT_LENGTH)
      .replace(/[.!?]+$/g, "")
      .trim();
  }

  return text;
}

export function normalizeVisibleObjects(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) {
      continue;
    }
    const dedupeKey = trimmed.toLowerCase();
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    normalized.push(trimmed);
    if (normalized.length >= MAX_VISIBLE_OBJECTS) {
      break;
    }
  }

  return normalized;
}

export function sanitizeEspressoPrompt(
  raw: string,
  fallbackSubject?: string,
): string {
  const cleaned = sanitizeSinglePrompt(raw);
  if (cleaned.length > 0) {
    return cleaned;
  }
  if (fallbackSubject !== undefined) {
    return sanitizeSinglePrompt(fallbackSubject);
  }
  return "";
}

export function buildRealWorldObjectPrompt(context?: string): string {
  const trimmedContext = context?.trim();
  const hasContext = Boolean(trimmedContext && trimmedContext.length > 0);

  const contextSection = hasContext
    ? [
        `Child's context: "${trimmedContext}"`,
        "Context disambiguation rules:",
        '- If the child\'s context directly names a visible real-world object in the photo, select that object and set contextMatch to "exact_match".',
        '- If the child\'s context loosely describes a visible real-world object (for example, "that shiny wheel thing"), select the closest visible matching object and set contextMatch to "closest_match".',
        '- If the child\'s context refers to something not visible in the photo, ignore the unmatched item, select the main prominent foreground real-world object instead, and set contextMatch to "fallback_to_main".',
      ]
    : [
        "No child context was provided.",
        'Select the single most prominent foreground real-world physical object and set contextMatch to "not_provided".',
      ];

  return [
    "You are Curious Minds' real-world photo analyzer for curious children ages 5 to 10.",
    "Respond strictly in English JSON matching the provided schema.",
    "",
    "Scope: Identify ONE concrete real-world physical object (everyday item, machine, vehicle, animal, plant, food, tool, or toy).",
    "Do NOT describe a multi-object scene, background clutter, or human hands holding the item.",
    "",
    "Step 1 (Cluttered-scene grounding):",
    "First list up to 5 prominent visible objects in `visibleObjects` to ground your choice before picking the single target subject.",
    "",
    "Step 2 (Target selection):",
    ...contextSection,
    "",
    "Step 3 (Unreadable photo check):",
    "If the photo is too blurry, too dark, occluded (blocked lens or finger), has no recognizable real-world object, or is otherwise unrecognizable:",
    '- Set `isReadable` to false and `confidence` to a low number (below 0.45).',
    '- Set `subjectNoun`, `description`, `espressoPrompt`, `fallbackEspressoPrompt`, and `tavilyQuery` to empty strings "".',
    '- Set `retakeReason` to one of: "blurry", "too_dark", "occluded", "no_object", "unrecognizable".',
    "- Write a warm, encouraging 1-sentence `retakeMessage` telling a 5-10 year old how to snap a clearer photo.",
    "",
    "Step 4 (Readable photo fields — when `isReadable` is true):",
    '- Set `retakeReason` to "" and `retakeMessage` to "".',
    '- `subjectNoun`: clean canonical English real-world noun (e.g. "red bicycle", "espresso machine", "blue running shoe").',
    "- `description`: brief factual visual description covering color, shape, view/pose, and 2-4 visible parts.",
    '- `espressoPrompt`: ONE concrete drawable noun phrase in English with optional color, pose, or view (e.g. "a red bicycle, side view", "an espresso machine", "a blue running shoe"). No conversational words ("please draw", "show me"), no multi-object scenes, no hands or backgrounds.',
    '- `fallbackEspressoPrompt`: a simpler stripped-down 2-4 word concrete noun phrase (e.g. "a bicycle", "a coffee machine", "a running shoe") for automatic retry if a detailed prompt is rejected.',
    "- `tavilyQuery`: a concise kid-friendly English search query to find fun facts about the chosen object.",
    "- `confidence`: calibrated number from 0.0 to 1.0 reflecting how clearly the target object is visible and identified.",
  ].join("\n");
}

export function buildQuickReactionPrompt(): string {
  return [
    "You are Curious Buddy reacting immediately to a photo snapped by a curious child (ages 5-10).",
    "Respond strictly in English JSON matching the provided schema.",
    "- Keep `roughTopic` to 1-3 broad words (e.g. 'cool machine', 'neat animal', 'fun vehicle', 'mystery find').",
    "- Keep `spokenReaction` to 1 short, playful, warm, child-safe English sentence (16 words or fewer) ready for immediate voice playback.",
    "- Use broad, low-commitment phrasing rather than guessing specific exact models or risky details.",
    "- If the photo looks dark, blurry, or ambiguous, stay playful and curious (e.g. 'Ooh, a mystery photo! Let me squint really closely at that!').",
  ].join("\n");
}
