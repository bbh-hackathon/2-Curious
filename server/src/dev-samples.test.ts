import { StageRenderResponseSchema } from "@curious-minds/shared";
import { describe, expect, it } from "vitest";
import {
  getDevSampleById,
  getDevSamples,
  toCachedStageRenderResponse,
} from "./dev-samples.js";

describe("cached preset worlds (dev-samples)", () => {
  it("loads the three cached preset worlds in expected order", () => {
    const samples = getDevSamples();
    expect(samples.map((s) => s.meta.id)).toEqual([
      "space-rocket",
      "food-cycle",
      "day-and-night",
    ]);
  });

  it("includes an aligned X-Ray PNG photo for space-rocket", () => {
    const rocket = getDevSampleById("space-rocket");
    expect(rocket).toBeDefined();
    expect(rocket!.meta.mode).toBe("xray");
    expect(rocket!.meta.hasPhoto).toBe(true);
    expect(rocket!.photoBase64).toBeTruthy();
    expect(rocket!.inspection.hasPhoto).toBe(true);
    expect(rocket!.inspection.labels.length).toBeGreaterThanOrEqual(6);
  });

  it("provides full cached blueprints and games for all three worlds with 0ms render payload", () => {
    for (const sample of getDevSamples()) {
      expect(sample.svg).toContain("<svg");
      expect(sample.inspection.labels.length).toBeGreaterThan(0);
      expect(sample.blueprint.hotspots.length).toBeGreaterThanOrEqual(
        sample.inspection.labels.length,
      );
      expect(sample.blueprint.tourSteps.length).toBeGreaterThan(0);
      expect(sample.blueprint.quizQuestions.length).toBeGreaterThan(0);
      expect(sample.blueprint.toyActions.length).toBeGreaterThan(0);

      const response = toCachedStageRenderResponse(sample);
      expect(StageRenderResponseSchema.safeParse(response).success).toBe(true);
      expect(response.latencyMs).toBe(0);
    }
  });
});
