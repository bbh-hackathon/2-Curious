import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  StageRenderResponseSchema,
  StageSampleMetaSchema,
  type StageRenderResponse,
} from "@curious-minds/shared";
import { z } from "zod";

const CachedPresetWorldSchema = StageRenderResponseSchema.extend({
  meta: StageSampleMetaSchema,
  subject: z.string().min(1),
  promptUsed: z.string().min(1),
  generatedAt: z.string().min(1),
});

export type DevStageSample = z.infer<typeof CachedPresetWorldSchema>;

const PRESET_WORLD_FILES = [
  "space-rocket.json",
  "food-cycle.json",
  "day-and-night.json",
] as const;

const PRESET_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "preset-worlds",
);

let cachedSamples: DevStageSample[] | null = null;

export function getDevSamples(): DevStageSample[] {
  if (cachedSamples) {
    return cachedSamples;
  }

  const loaded = PRESET_WORLD_FILES.map((fileName) => {
    const filePath = path.join(PRESET_DIR, fileName);
    const raw = readFileSync(filePath, "utf8");
    const json: unknown = JSON.parse(raw);
    return CachedPresetWorldSchema.parse(json);
  });

  cachedSamples = loaded;
  return loaded;
}

export function getDevSampleById(id: string): DevStageSample | undefined {
  return getDevSamples().find((sample) => sample.meta.id === id);
}

export function toCachedStageRenderResponse(
  sample: DevStageSample,
): StageRenderResponse {
  return {
    svg: sample.svg,
    photoBase64: sample.photoBase64,
    inspection: sample.inspection,
    blueprint: sample.blueprint,
    source: sample.source,
    model: sample.model,
    latencyMs: 0,
  };
}
