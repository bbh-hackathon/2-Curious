import {
  StageBlueprintSchema,
  type DidYouKnowCard,
  type ExperienceMode,
  type StageBadge,
  type StageBlueprint,
  type StageHotspot,
  type StageParticlePreset,
  type StageQuizQuestion,
  type StageTourStep,
  type StageToyAction,
  type SvgInspectionSummary,
} from "@curious-minds/shared";
import { GoogleGenAI } from "@google/genai";
import { config, getModelForStage } from "./config.js";
import { inspectSvgReadOnly } from "./svg-inspector.js";

export interface GenerateStageBlueprintInput {
  svg: string;
  photoBase64?: string;
  mode: ExperienceMode;
  subject: string;
  question?: string;
  language?: string;
  facts?: DidYouKnowCard[];
  signal?: AbortSignal;
}

export interface GenerateStageBlueprintResult {
  inspection: SvgInspectionSummary;
  blueprint: StageBlueprint;
  source: "gemini" | "fallback";
  model: string;
  latencyMs: number;
}

const STAGE_BLUEPRINT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "subtitle",
    "storyHook",
    "mode",
    "language",
    "accentColor",
    "secondaryColor",
    "ambientParticles",
    "hotspots",
    "tourSteps",
    "quizQuestions",
    "toyActions",
    "badges",
  ],
  properties: {
    title: { type: "string" },
    subtitle: { type: "string" },
    storyHook: { type: "string" },
    mode: { type: "string", enum: ["xray", "doodle", "diagram", "map"] },
    language: { type: "string" },
    accentColor: { type: "string" },
    secondaryColor: { type: "string" },
    ambientParticles: {
      type: "string",
      enum: ["sparkles", "flames", "bubbles", "rain", "snow", "stars", "confetti"],
    },
    hotspots: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "labelText",
          "title",
          "emoji",
          "explanation",
          "funFact",
          "quizClue",
          "soundCue",
        ],
        properties: {
          id: { type: "string" },
          labelText: { type: "string" },
          title: { type: "string" },
          emoji: { type: "string" },
          explanation: { type: "string" },
          funFact: { type: "string" },
          quizClue: { type: "string" },
          soundCue: {
            type: "string",
            enum: ["pop", "sparkle", "chime", "whoosh", "boing"],
          },
        },
      },
    },
    tourSteps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["hotspotId", "labelText", "headline", "narration"],
        properties: {
          hotspotId: { type: "string" },
          labelText: { type: "string" },
          headline: { type: "string" },
          narration: { type: "string" },
        },
      },
    },
    quizQuestions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "targetLabelText", "question", "hint", "celebration"],
        properties: {
          id: { type: "string" },
          targetLabelText: { type: "string" },
          question: { type: "string" },
          hint: { type: "string" },
          celebration: { type: "string" },
        },
      },
    },
    toyActions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "emoji", "particlePreset", "animation", "message"],
        properties: {
          id: { type: "string" },
          label: { type: "string" },
          emoji: { type: "string" },
          particlePreset: {
            type: "string",
            enum: ["sparkles", "flames", "bubbles", "rain", "snow", "stars", "confetti"],
          },
          animation: {
            type: "string",
            enum: ["bounce", "float", "wiggle", "launch", "pulse", "spin"],
          },
          message: { type: "string" },
        },
      },
    },
    badges: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "title", "emoji", "description", "unlockType"],
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          emoji: { type: "string" },
          description: { type: "string" },
          unlockType: {
            type: "string",
            enum: ["discover_half", "discover_all", "quiz_ace", "xray_pro", "trace_artist"],
          },
        },
      },
    },
  },
} as const;

const KNOWN_PART_KNOWLEDGE: Record<
  string,
  { emoji: string; explanation: string; funFact: string; quizClue: string }
> = {
  saddle: {
    emoji: "🪑",
    explanation: "The comfy seat where the rider sits and balances while pedaling!",
    funFact: "Early bicycles had wooden seats and were nicknamed 'boneshakers'!",
    quizClue: "Which comfy part do you sit on when you ride?",
  },
  frame: {
    emoji: "🔺",
    explanation: "The strong metal skeleton shaped like triangles that holds the whole bike together.",
    funFact: "Triangles are the strongest shape in engineering, which keeps bikes light yet super sturdy!",
    quizClue: "Which strong red skeleton holds all the bicycle parts together?",
  },
  handlebar: {
    emoji: "🧭",
    explanation: "You hold onto the handlebar to steer left, right, and stay balanced!",
    funFact: "Steering actually works together with leaning your body into a turn!",
    quizClue: "Which part do your hands grip to steer the bike?",
  },
  bell: {
    emoji: "🔔",
    explanation: "A cheerful ring-ring signal that lets walkers and friends know you are rolling by!",
    funFact: "The classic bicycle bell was invented in 1877 and uses tiny spinning hammers inside!",
    quizClue: "Which shiny part makes a 'ring-ring!' sound to say hello?",
  },
  basket: {
    emoji: "🧺",
    explanation: "A woven front carrier perfect for snacks, books, or a favorite plush explorer!",
    funFact: "Front baskets sit near the steering fork so you can keep an eye on your treasures!",
    quizClue: "Where can you carry your snacks or a teddy bear up front?",
  },
  "front wheel": {
    emoji: "🛞",
    explanation: "The front wheel turns where you steer and rolls smoothly over bumps.",
    funFact: "Spokes work like tiny guitar strings pulling evenly from the center hub to keep the rim round!",
    quizClue: "Which spinning wheel turns left and right when you steer?",
  },
  "rear wheel": {
    emoji: "⚙️",
    explanation: "The power wheel! The chain spins the rear wheel to push the whole bicycle forward.",
    funFact: "Every time you push the pedal once, the rear wheel can spin two or three whole times!",
    quizClue: "Which wheel gets spun by the chain to push you forward?",
  },
  pedal: {
    emoji: "👟",
    explanation: "Where your feet push down to turn your leg energy into forward motion!",
    funFact: "A bicycle is one of the most energy-efficient machines humans have ever invented!",
    quizClue: "Which part do your feet push around and around to go faster?",
  },
  chain: {
    emoji: "⛓️",
    explanation: "A clever loop of linked metal pieces that carries power from the pedals to the back wheel.",
    funFact: "A typical bike chain has more than 100 tiny interlocking links working in harmony!",
    quizClue: "Which linked metal loop carries your pedal power to the back wheel?",
  },
  "cell wall": {
    emoji: "🧱",
    explanation: "The sturdy outer shield that gives a plant cell its strong boxy shape!",
    funFact: "Plant cell walls are made of cellulose — the same tough fiber used to make paper!",
    quizClue: "Which strong outer wall gives a plant cell its boxy armor?",
  },
  "cell membrane": {
    emoji: "🚪",
    explanation: "A smart security gate just inside the wall that decides what enters and leaves the cell.",
    funFact: "Every single living cell on Earth — plant, animal, or microbe — has a cell membrane!",
    quizClue: "Which thin gatekeeper controls what comes in and out of the cell?",
  },
  nucleus: {
    emoji: "🧠",
    explanation: "The command center! It holds DNA instructions telling the whole cell what to do.",
    funFact: "If you stretched out the DNA inside one tiny cell, it would be longer than a big kid!",
    quizClue: "Which purple command center holds the cell's master instructions?",
  },
  chloroplast: {
    emoji: "☀️",
    explanation: "Tiny green solar kitchens that turn sunlight, water, and air into sweet plant food!",
    funFact: "Chloroplasts contain chlorophyll, which is the magical pigment that makes leaves green!",
    quizClue: "Which green solar-powered part turns sunlight into plant food?",
  },
  mitochondrion: {
    emoji: "⚡",
    explanation: "The cell's mini power station that turns food into ready-to-use energy!",
    funFact: "Active cells can pack hundreds or even thousands of tiny mitochondria inside!",
    quizClue: "Which orange powerhouse turns food into energy for the cell?",
  },
  vacuole: {
    emoji: "💧",
    explanation: "A giant water balloon inside the cell that stores water and helps plants stand tall!",
    funFact: "When a plant wilts, it is because its vacuoles ran low on water and shrunk!",
    quizClue: "Which giant blue water bubble keeps the plant firm and hydrated?",
  },
  cytoplasm: {
    emoji: "🫧",
    explanation: "The gentle jelly-like sea filling the cell so every tiny part can float safely.",
    funFact: "Cytoplasm is mostly water and constantly swirls tiny parts around inside the cell!",
    quizClue: "What is the jelly-like ocean inside the cell where parts float?",
  },
  ribosome: {
    emoji: "🏗️",
    explanation: "Microscopic builder dots that snap together proteins to repair and grow the cell!",
    funFact: "Even though ribosomes are super tiny, a single cell can have millions of them!",
    quizClue: "Which tiny builder dots make proteins for the cell?",
  },
  "cell energy": {
    emoji: "🔋",
    explanation: "Sparkling energy molecules made from sunlight and sugar to power plant growth!",
    funFact: "Plants share extra oxygen into the air we breathe while making their food!",
    quizClue: "Which label points to the cell's buzzing energy power?",
  },
  "nose cone": {
    emoji: "🔺",
    explanation: "The pointy tip at the top that slices smoothly through the sky!",
    funFact: "Real rockets have rounded nose tips so they don't overheat when zooming super fast!",
    quizClue: "Which pointy red tip leads the rocket through the clouds?",
  },
  "astronaut window": {
    emoji: "👩‍🚀",
    explanation: "The round porthole where astronauts peek out at sparkling stars and blue Earth!",
    funFact: "Spacecraft windows have multiple super-thick glass panes to keep astronauts cozy and safe!",
    quizClue: "Where do astronauts look out to wave at Planet Earth?",
  },
  "right fin": {
    emoji: "🪽",
    explanation: "A steering wing on the right side that helps keep the rocket flying straight up!",
    funFact: "Fins work in air just like feathers on the back of a dart!",
    quizClue: "Which orange wing on the right keeps the rocket steady?",
  },
  "left fin": {
    emoji: "🪽",
    explanation: "The matching wing on the left that balances the rocket as it blasts skyward!",
    funFact: "Even paper airplanes use symmetrical wings so they glide smoothly instead of spinning!",
    quizClue: "Which orange wing on the left balances the rocket?",
  },
  "rocket flame": {
    emoji: "🔥",
    explanation: "A roaring burst of hot exhaust pushing downward so the rocket shoots upward!",
    funFact: "That push-down-to-go-up trick is Newton's Third Law — just like letting go of an inflated balloon!",
    quizClue: "Which fiery blast pushes the rocket straight up into space?",
  },
  "star badge": {
    emoji: "⭐",
    explanation: "Your special mission emblem showing this spacecraft belongs to a fearless explorer!",
    funFact: "Every real space crew designs their very own colorful mission patch before launch!",
    quizClue: "Which shiny blue-and-gold patch marks your space mission?",
  },
};

function sanitizeColor(color: string, fallback: string): string {
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

function defaultAmbientParticles(mode: ExperienceMode, subject: string): StageParticlePreset {
  const lower = subject.toLowerCase();
  if (lower.includes("rocket") || lower.includes("volcano") || lower.includes("fire")) {
    return "stars";
  }
  if (lower.includes("water") || lower.includes("ocean") || lower.includes("cell") || lower.includes("fish")) {
    return "bubbles";
  }
  if (lower.includes("weather") || lower.includes("cloud")) {
    return "rain";
  }
  if (mode === "doodle") {
    return "sparkles";
  }
  return "sparkles";
}

function buildFallbackBlueprint(
  input: GenerateStageBlueprintInput,
  inspection: SvgInspectionSummary,
): StageBlueprint {
  const language = input.language?.trim() || "en";
  const subjectTitle =
    input.subject
      .trim()
      .replace(/^a\s+|^an\s+|^the\s+/i, "")
      .replace(/\b\w/g, (c) => c.toUpperCase()) ||
    "Curious Discovery";

  const accentByMode: Record<ExperienceMode, [string, string]> = {
    xray: ["#4f46e5", "#ff6b4a"],
    diagram: ["#0f9d58", "#7c3aed"],
    doodle: ["#f97316", "#2563eb"],
    map: ["#0284c7", "#f59e0b"],
  };
  const [accentColor, secondaryColor] = accentByMode[input.mode];

  const emojis = ["✨", "🔎", "🌟", "🧩", "🚀", "🎈", "💡", "🎯", "⚡", "🌈"];
  const soundCues: StageHotspot["soundCue"][] = ["pop", "sparkle", "chime", "whoosh", "boing"];

  const hotspots: StageHotspot[] = inspection.labels.map((label, idx) => {
    const known = KNOWN_PART_KNOWLEDGE[label.text.toLowerCase()];
    return {
      id: `part-${idx}`,
      labelText: label.text,
      title: label.text,
      emoji: known?.emoji ?? emojis[idx % emojis.length]!,
      explanation:
        known?.explanation ??
        `${label.text} is an important part of ${input.subject} that helps everything work together!`,
      funFact:
        known?.funFact ??
        (input.facts?.[idx % (input.facts.length || 1)]?.snippet ||
          `Look closely at ${label.text} — zooming in reveals how neatly it connects to the rest of the picture!`),
      quizClue:
        known?.quizClue ??
        `Can you spot and tap the part labeled "${label.text}" on the picture?`,
      soundCue: soundCues[idx % soundCues.length]!,
    };
  });

  const tourSteps: StageTourStep[] = hotspots.slice(0, 6).map((spot, idx) => ({
    hotspotId: spot.id,
    labelText: spot.labelText,
    headline: `Stop ${idx + 1}: ${spot.emoji} ${spot.title}`,
    narration: `${spot.explanation} Fun fact: ${spot.funFact}`,
  }));

  const quizQuestions: StageQuizQuestion[] = hotspots.slice(0, 5).map((spot, idx) => ({
    id: `quiz-${idx}`,
    targetLabelText: spot.labelText,
    question: spot.quizClue,
    hint: `Look for the secret badge near ${spot.emoji} — it starts with "${spot.labelText.slice(0, 2).toUpperCase()}..."!`,
    celebration: `Woohoo! You found ${spot.title}! ${spot.emoji}`,
  }));

  const isRocket = input.subject.toLowerCase().includes("rocket");
  const isPlant = input.subject.toLowerCase().includes("plant") || input.subject.toLowerCase().includes("cell");
  const isBike = input.subject.toLowerCase().includes("bicycle") || input.subject.toLowerCase().includes("bike");

  const toyActions: StageToyAction[] = isRocket
    ? [
        {
          id: "blast-off",
          label: "Blast Off!",
          emoji: "🚀",
          particlePreset: "flames",
          animation: "launch",
          message: "3... 2... 1... LIFT OFF into the starry galaxy!",
        },
        {
          id: "star-shower",
          label: "Star Shower",
          emoji: "🌟",
          particlePreset: "stars",
          animation: "float",
          message: "Whoa! Look at those cosmic shooting stars swirling around!",
        },
        {
          id: "space-dance",
          label: "Zero-G Wiggle",
          emoji: "🛸",
          particlePreset: "sparkles",
          animation: "wiggle",
          message: "Floating weightlessly in outer space!",
        },
      ]
    : isPlant
      ? [
          {
            id: "sunlight-boost",
            label: "Sunlight Boost!",
            emoji: "☀️",
            particlePreset: "sparkles",
            animation: "pulse",
            message: "Chloroplasts are soaking up sunshine and making yummy plant food!",
          },
          {
            id: "water-splash",
            label: "Water Drop!",
            emoji: "💧",
            particlePreset: "bubbles",
            animation: "bounce",
            message: "The vacuole is filling up with cool water so the plant stands tall!",
          },
          {
            id: "oxygen-party",
            label: "Release Oxygen",
            emoji: "🫧",
            particlePreset: "confetti",
            animation: "float",
            message: "Fresh oxygen bubbles floating out into the air we breathe!",
          },
        ]
      : isBike
        ? [
            {
              id: "turbo-pedal",
              label: "Turbo Pedal!",
              emoji: "⚡",
              particlePreset: "sparkles",
              animation: "bounce",
              message: "Zoom! Your feet push the pedals, the chain pulls, and the wheels fly!",
            },
            {
              id: "ring-bell",
              label: "Ring Bell!",
              emoji: "🔔",
              particlePreset: "confetti",
              animation: "wiggle",
              message: "Ring-ring! Comin' through on the shiny red bicycle!",
            },
            {
              id: "rainbow-ride",
              label: "Rainy Ride",
              emoji: "🌧️",
              particlePreset: "rain",
              animation: "float",
              message: "Splish-splash! Grippy tires help you steer safely through puddles!",
            },
          ]
        : [
            {
              id: "magic-sparkles",
              label: "Magic Sparkles!",
              emoji: "✨",
              particlePreset: "sparkles",
              animation: "pulse",
              message: `Magic explorer energy lighting up ${subjectTitle}!`,
            },
            {
              id: "happy-bounce",
              label: "Bounce!",
              emoji: "🎈",
              particlePreset: "confetti",
              animation: "bounce",
              message: `Boing! ${subjectTitle} is ready to play!`,
            },
            {
              id: "star-burst",
              label: "Star Burst!",
              emoji: "🌟",
              particlePreset: "stars",
              animation: "wiggle",
              message: `Super curiosity unlocked on ${subjectTitle}!`,
            },
          ];

  const badges: StageBadge[] = [
    {
      id: "curious-scout",
      title: "Curious Scout",
      emoji: "🔍",
      description: "Discover half of the labeled parts",
      unlockType: "discover_half",
    },
    {
      id: "master-explorer",
      title: "Master Explorer",
      emoji: "🏆",
      description: "Discover every single part on the stage!",
      unlockType: "discover_all",
    },
    {
      id: "quiz-champ",
      title: "Quiz Champion",
      emoji: "🧠",
      description: "Ace the Mystery Hunt quiz",
      unlockType: "quiz_ace",
    },
    ...(inspection.hasPhoto
      ? [
          {
            id: "xray-wizard",
            title: "X-Ray Wizard",
            emoji: "🔦",
            description: "Use the Magic X-Ray Scanner",
            unlockType: "xray_pro" as const,
          },
        ]
      : []),
    {
      id: "doodle-artist",
      title: "Trace Artist",
      emoji: "🖍️",
      description: "Trace or draw on the stage overlay",
      unlockType: "trace_artist",
    },
  ];

  return {
    title: `${subjectTitle} Explorer`,
    subtitle:
      input.question?.trim() ||
      `Tap the labels, scan with X-Ray, and play the Mystery Quiz!`,
    storyHook: `Welcome, Explorer! Tap the glowing labels on ${input.subject} to uncover hidden secrets, try the Magic Tour, or play the Mystery Quiz!`,
    mode: input.mode,
    language,
    accentColor,
    secondaryColor,
    ambientParticles: defaultAmbientParticles(input.mode, input.subject),
    hotspots,
    tourSteps,
    quizQuestions,
    toyActions,
    badges,
  };
}

function mergeMissingLabels(
  blueprint: StageBlueprint,
  fallback: StageBlueprint,
): StageBlueprint {
  const existing = new Set(
    blueprint.hotspots.map((spot) => spot.labelText.toLowerCase().trim()),
  );
  const mergedHotspots = [...blueprint.hotspots];
  for (const fbSpot of fallback.hotspots) {
    if (!existing.has(fbSpot.labelText.toLowerCase().trim())) {
      mergedHotspots.push(fbSpot);
    }
  }

  return {
    ...blueprint,
    accentColor: sanitizeColor(blueprint.accentColor, fallback.accentColor),
    secondaryColor: sanitizeColor(blueprint.secondaryColor, fallback.secondaryColor),
    hotspots: mergedHotspots,
    tourSteps:
      blueprint.tourSteps.length > 0 ? blueprint.tourSteps : fallback.tourSteps,
    quizQuestions:
      blueprint.quizQuestions.length > 0
        ? blueprint.quizQuestions
        : fallback.quizQuestions,
    toyActions:
      blueprint.toyActions.length > 0 ? blueprint.toyActions : fallback.toyActions,
    badges: blueprint.badges.length > 0 ? blueprint.badges : fallback.badges,
  };
}

/**
 * Post-F13 interactive stage blueprint generator.
 * Reads the F13 SVG read-only (never modifies a single byte of the SVG)
 * and asks Gemini (@google/genai) to craft a playful gamified blueprint
 * powering Explore Scavenger Hunt, Story Tour, Mystery Quiz, Particles, and Badges.
 */
export async function generateStageBlueprint(
  input: GenerateStageBlueprintInput,
): Promise<GenerateStageBlueprintResult> {
  const startedAt = Date.now();
  const model = getModelForStage("html5");
  const inspection = inspectSvgReadOnly(input.svg, {
    hasPhoto: Boolean(input.photoBase64),
  });
  const fallback = buildFallbackBlueprint(input, inspection);

  if (!config.GEMINI_API_KEY) {
    return {
      inspection,
      blueprint: fallback,
      source: "fallback",
      model: `${model} (fallback: GEMINI_API_KEY unset)`,
      latencyMs: Date.now() - startedAt,
    };
  }

  try {
    const ai = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
    const language = input.language?.trim() || "en";
    const factsSummary =
      input.facts && input.facts.length > 0
        ? input.facts
            .slice(0, 4)
            .map((card) => `- ${card.title}: ${card.snippet}`)
            .join("\n")
        : "No external search facts provided; use accurate kid-friendly real-world knowledge.";

    const prompt = [
      "You are the Curious Minds Interactive Toy Designer for kids ages 5 to 10.",
      "An F13 Espresso SVG illustration has already been created and will be displayed untouched in our gamified web stage.",
      "Your job is to output a joyful, scientifically accurate, playful JSON blueprint that turns the untouched SVG into an unforgettable interactive learning game.",
      "",
      `Subject: ${input.subject}`,
      `Mode: ${input.mode}`,
      `Child's question: ${input.question?.trim() || "Tell me how this works!"}`,
      `Language code for all kid-facing copy: ${language}`,
      `Has aligned X-Ray photo: ${inspection.hasPhoto}`,
      `Compact SVG summary (${inspection.byteLength} bytes, viewBox=${inspection.viewBox ?? "unknown"}):`,
      JSON.stringify(inspection.labels),
      "",
      "Reference facts:",
      factsSummary,
      "",
      "CRITICAL RULES:",
      "1. Create one hotspot for EVERY label in the SVG label list, setting `labelText` to the EXACT matching string from the SVG label list.",
      "2. Keep explanations warm, vivid, accurate, and 1-2 short sentences suited for ages 5-10.",
      "3. Create 4-6 `tourSteps` referencing exact `hotspotId` and `labelText` values in a natural storytelling order.",
      "4. Create 3-5 `quizQuestions` as fun riddles where `targetLabelText` matches an exact SVG label (never give away the label word verbatim in the riddle!).",
      "5. Create 3 fun `toyActions` tailored to this subject (each triggers non-destructive particle FX and stage motion).",
      "6. Include 4-5 `badges` using the allowed `unlockType` enum values.",
      "7. Use vibrant kid-friendly hex colors for `accentColor` and `secondaryColor`.",
    ].join("\n");

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseJsonSchema: STAGE_BLUEPRINT_JSON_SCHEMA,
        thinkingConfig: { thinkingBudget: 0 },
        temperature: 0.7,
        abortSignal: input.signal,
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      throw new Error("Gemini returned an empty blueprint response");
    }

    const parsedJson: unknown = JSON.parse(rawText);
    const validated = StageBlueprintSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new Error(
        `Invalid Gemini blueprint JSON: ${validated.error.issues[0]?.message ?? "schema mismatch"}`,
      );
    }

    return {
      inspection,
      blueprint: mergeMissingLabels(validated.data, fallback),
      source: "gemini",
      model,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    console.warn("Gemini stage blueprint generation failed; using deterministic fallback:", err);
    return {
      inspection,
      blueprint: fallback,
      source: "fallback",
      model,
      latencyMs: Date.now() - startedAt,
    };
  }
}
