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
        '- "exact_match": Use ONLY when the child directly names the visible real-world object (for example, "the red mug" or "the frying pan"). Select that object and set contextMatch to "exact_match".',
        '- "closest_match": Use when the child describes the object\'s appearance, shape, or function without directly naming it (for example, "that shiny wheel thing" or "the yellow spiky thing you squeeze oranges on"). Select the closest visible matching object and set contextMatch to "closest_match".',
        '- "fallback_to_main": Use when the child\'s context refers to something not visible in the photo. Ignore the unmatched item, select the main prominent foreground real-world object instead, and set contextMatch to "fallback_to_main".',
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
    '- `subjectNoun`: clean canonical English real-world noun for the functional object (e.g. "electric pressure cooker", "Xbox wireless controller", "red bicycle", "blue running shoe"). Strip decorative character IP, cartoon decals, stickers, and consumer brand logos, but keep hardware form-factor names or structural subtypes when they define real physical parts.',
    "- `description`: brief factual visual description covering color, shape, view/pose, and 2-4 visible parts.",
    "- `espressoPrompt`: ONE concrete English noun phrase that generates an educational labeled-parts SVG diagram for kids ages 5-10, emphasizing the functional object and its real structural or mechanical parts:",
    '  - Strip decorative character/franchise IP, cartoon faces/decals, stickers, CPG brand logos, and photo/staging jargon (NEVER write "Star Wars", "R2-D2", "Paw Patrol", "with a puppy face", "Nivea", "studio product shot", or "sitting on a surface").',
    '  - Keep unmistakable hardware form-factor names and functional structural subtypes when they define the real physical parts (e.g. "a white Xbox wireless controller, front view", "an electric pressure cooker, front view", "a steam iron, side view", "a skeleton mechanical wristwatch showing inner gears, front view", "over-ear headphones, three-quarter view").',
    '  - Always choose the clearest educational textbook diagram viewing angle to expose key parts rather than copying the child\'s awkward or tilted camera angle: use "side view" (bikes, vehicles, irons, shoes), "front view" (controllers, remotes, pressure cookers, watches), or "three-quarter view" (3D appliances, backpacks, juicers, laptops, headphones).',
    '  - No conversational words ("please draw", "show me"), no multi-object scenes, and no hands or backgrounds.',
    '- `fallbackEspressoPrompt`: a simpler stripped-down 2-4 word concrete functional noun phrase (e.g. "a pressure cooker", "a game controller", "a bicycle", "a running shoe") for automatic retry if a detailed prompt is rejected.',
    "- `tavilyQuery`: a concise kid-friendly English search query to find fun facts about the chosen object.",
    "- `confidence`: calibrated number from 0.0 to 1.0 reflecting how clearly the target object is visible and identified.",
  ].join("\n");
}

export function buildQuickReactionPrompt(): string {
  return [
    "You are Curious Buddy reacting immediately to a photo snapped by a curious child (ages 5-10).",
    "Respond strictly in English JSON matching the provided schema.",
    "- Keep `roughTopic` to 1-3 broad words (e.g. 'cool machine', 'neat animal', 'fun vehicle', 'kitchen gadgets', 'mystery find').",
    "- Keep `spokenReaction` to 1 short, playful, warm, child-safe English sentence (16 words or fewer) ready for immediate voice playback.",
    "- Use broad, low-commitment phrasing rather than guessing specific exact models or risky details.",
    "- Cluttered scenes: if the photo contains multiple distinct objects (such as on a kitchen counter, desk, or shelf), react warmly to the broad scene or category (e.g. 'Ooh, lots of cool kitchen gadgets here! Let me take a closer look!') instead of naming one specific item that might contradict what the child wants to explore.",
    "- If the photo looks dark, blurry, or ambiguous, stay playful and curious (e.g. 'Ooh, a mystery photo! Let me squint really closely at that!').",
  ].join("\n");
}
