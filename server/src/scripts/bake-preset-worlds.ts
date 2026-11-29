import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  StageRenderResponseSchema,
  StageSampleMetaSchema,
  type ExperienceMode,
  type StageSampleMeta,
} from "@curious-minds/shared";
import { z } from "zod";
import { generateEspressoIllustration } from "../clients/espresso.js";
import { generateStageBlueprint } from "../stage-blueprint.js";

const CachedPresetWorldSchema = StageRenderResponseSchema.extend({
  meta: StageSampleMetaSchema,
  subject: z.string().min(1),
  promptUsed: z.string().min(1),
  generatedAt: z.string().min(1),
});

interface PresetSpec {
  meta: StageSampleMeta;
  subject: string;
  espressoPrompt: string;
  fallbackPrompt: string;
  labels: boolean;
  photo: boolean;
}

const PRESET_SPECS: PresetSpec[] = [
  {
    meta: {
      id: "space-rocket",
      name: "Space Rocket (X-Ray)",
      emoji: "🚀",
      mode: "xray" as ExperienceMode,
      description:
        "F13 space rocket cutaway diagram + aligned X-Ray exterior photo",
      hasPhoto: true,
      defaultQuestion: "How does a space rocket work inside when it blasts off?",
    },
    subject: "cross-section of a space rocket",
    espressoPrompt:
      "cross-section of a space rocket showing internal parts like payload fairing, crew capsule, fuel tank, oxidizer tank, rocket engine, nozzle, and fins",
    fallbackPrompt: "a space rocket cross-section",
    labels: true,
    photo: true,
  },
  {
    meta: {
      id: "food-cycle",
      name: "Food Cycle",
      emoji: "🌿",
      mode: "diagram" as ExperienceMode,
      description:
        "F13 food cycle diagram from sunlight and plants to animals and decomposers",
      hasPhoto: false,
      defaultQuestion: "How does energy move through the food cycle?",
    },
    subject: "the food cycle",
    espressoPrompt:
      "a labelled diagram of the food chain showing sunlight, producers, herbivores, carnivores, and decomposers",
    fallbackPrompt: "the food chain, labelled",
    labels: false,
    photo: false,
  },
  {
    meta: {
      id: "day-and-night",
      name: "Day & Night",
      emoji: "🌍",
      mode: "diagram" as ExperienceMode,
      description:
        "F13 diagram showing how Earth's spin creates daytime and nighttime",
      hasPhoto: false,
      defaultQuestion: "How do day and night work on Earth?",
    },
    subject: "how day and night work",
    espressoPrompt:
      "textbook diagram of how day and night work showing the sun shining rays on spinning Earth with tilted axis, day side, night side, and moon",
    fallbackPrompt: "day and night on Earth diagram",
    labels: true,
    photo: false,
  },
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = path.resolve(__dirname, "../preset-worlds");

async function bakePreset(spec: PresetSpec): Promise<void> {
  console.log(`\n=== Baking "${spec.meta.id}" (${spec.meta.name}) ===`);
  console.log(
    `F13 Espresso prompt="${spec.espressoPrompt}" labels=${spec.labels} photo=${spec.photo}`,
  );

  const espresso = await generateEspressoIllustration({
    prompt: spec.espressoPrompt,
    labels: spec.labels,
    language: "en",
    photo: spec.photo,
    simplifyPrompt: async () => spec.fallbackPrompt,
  });

  const hasPhoto = Boolean(espresso.photoBase64);
  console.log(
    `F13 Espresso done in ${espresso.latencyMs}ms | promptUsed="${espresso.promptUsed}" | svg=${Math.round(Buffer.byteLength(espresso.svg, "utf8") / 1024)}KB | photo=${hasPhoto ? `${Math.round(Buffer.byteLength(espresso.photoBase64!, "base64") / 1024)}KB` : "none"}`,
  );

  const blueprintResult = await generateStageBlueprint({
    svg: espresso.svg,
    photoBase64: espresso.photoBase64,
    mode: hasPhoto ? spec.meta.mode : spec.meta.mode === "xray" ? "diagram" : spec.meta.mode,
    subject: spec.subject,
    question: spec.meta.defaultQuestion,
    language: "en",
  });

  console.log(
    `Gemini Blueprint done in ${blueprintResult.latencyMs}ms | source=${blueprintResult.source} | model=${blueprintResult.model} | labels=${blueprintResult.inspection.labels.length} | hotspots=${blueprintResult.blueprint.hotspots.length} | tour=${blueprintResult.blueprint.tourSteps.length} | quiz=${blueprintResult.blueprint.quizQuestions.length}`,
  );
  console.log(
    `Labels: ${blueprintResult.inspection.labels.map((l) => l.text).join(", ")}`,
  );

  const record = CachedPresetWorldSchema.parse({
    meta: {
      ...spec.meta,
      hasPhoto,
    },
    subject: spec.subject,
    promptUsed: espresso.promptUsed,
    svg: espresso.svg,
    photoBase64: espresso.photoBase64,
    inspection: blueprintResult.inspection,
    blueprint: blueprintResult.blueprint,
    source: blueprintResult.source,
    model: blueprintResult.model,
    latencyMs: 0,
    generatedAt: new Date().toISOString(),
  });

  mkdirSync(OUTPUT_DIR, { recursive: true });
  const outPath = path.join(OUTPUT_DIR, `${spec.meta.id}.json`);
  writeFileSync(outPath, JSON.stringify(record, null, 2), "utf8");
  console.log(`Saved -> ${outPath}`);
}

async function main(): Promise<void> {
  const requestedIds = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
  const targets =
    requestedIds.length > 0
      ? PRESET_SPECS.filter((s) => requestedIds.includes(s.meta.id))
      : PRESET_SPECS;

  if (targets.length === 0) {
    console.error(
      `No matching preset IDs. Available: ${PRESET_SPECS.map((s) => s.meta.id).join(", ")}`,
    );
    process.exit(1);
  }

  for (const spec of targets) {
    await bakePreset(spec);
  }

  console.log("\nAll requested preset worlds baked successfully.");
}

main().catch((err) => {
  console.error("Failed to bake preset worlds:", err);
  process.exit(1);
});
