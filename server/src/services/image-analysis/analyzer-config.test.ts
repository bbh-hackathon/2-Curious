import { afterEach, describe, expect, it, vi } from "vitest";
import { getModelForStage, getQuickVisionModel } from "../../config.js";
import {
  analyzeRealWorldImage,
  generateQuickPhotoReaction,
  supportsThinkingConfig,
  type ImageAnalyzerDeps,
} from "./index.js";

const SAMPLE_IMAGE_BASE64 = Buffer.from("fake-photo-payload").toString(
  "base64",
);

type GenerateContentFn = NonNullable<ImageAnalyzerDeps["generateContent"]>;

function createMockGenerateContent(responseText: string) {
  return vi.fn<GenerateContentFn>().mockResolvedValue({ text: responseText });
}

function makeRawAnalysisJson(): string {
  return JSON.stringify({
    isReadable: true,
    visibleObjects: ["red bicycle"],
    subjectNoun: "red bicycle",
    description: "A red bicycle parked outdoors.",
    espressoPrompt: "a red bicycle",
    fallbackEspressoPrompt: "a bicycle",
    contextMatch: "not_provided",
    confidence: 0.94,
    tavilyQuery: "fun facts about bicycles for kids",
    retakeReason: "",
    retakeMessage: "",
  });
}

function makeQuickReactionJson(): string {
  return JSON.stringify({
    roughTopic: "cool bike",
    spokenReaction: "Whoa, that looks like an awesome ride!",
  });
}

describe("GEMINI_MODEL_VISION_QUICK configuration & split-model defaults", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("getQuickVisionModel() returns a non-empty string", () => {
    const model = getQuickVisionModel();
    expect(typeof model).toBe("string");
    expect(model.trim().length).toBeGreaterThan(0);
  });

  it("defaults getQuickVisionModel() to gemini-3.5-flash-lite when GEMINI_MODEL_VISION_QUICK is unset or blank", async () => {
    const original = process.env.GEMINI_MODEL_VISION_QUICK;
    try {
      delete process.env.GEMINI_MODEL_VISION_QUICK;
      vi.resetModules();
      const unsetConfig = await import("../../config.js");
      expect(unsetConfig.getQuickVisionModel()).toBe("gemini-3.5-flash-lite");

      process.env.GEMINI_MODEL_VISION_QUICK = "   ";
      vi.resetModules();
      const blankConfig = await import("../../config.js");
      expect(blankConfig.getQuickVisionModel()).toBe("gemini-3.5-flash-lite");
    } finally {
      if (original === undefined) {
        delete process.env.GEMINI_MODEL_VISION_QUICK;
      } else {
        process.env.GEMINI_MODEL_VISION_QUICK = original;
      }
    }
  });

  it("honors a configured GEMINI_MODEL_VISION_QUICK env var without affecting getModelForStage('vision')", async () => {
    vi.stubEnv("GEMINI_MODEL_VISION", "gemini-4-hydrogen");
    vi.stubEnv("GEMINI_MODEL_VISION_QUICK", "gemini-3.5-flash-lite-custom");
    vi.resetModules();

    const freshConfig = await import("../../config.js");
    expect(freshConfig.getModelForStage("vision")).toBe("gemini-4-hydrogen");
    expect(freshConfig.getQuickVisionModel()).toBe(
      "gemini-3.5-flash-lite-custom",
    );
  });

  it("generateQuickPhotoReaction() without deps.model resolves to getQuickVisionModel() and omits thinkingConfig for -lite models", async () => {
    const expectedQuickModel = getQuickVisionModel();
    const generateContent = createMockGenerateContent(makeQuickReactionJson());

    const result = await generateQuickPhotoReaction(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
      },
      { generateContent },
    );

    expect(generateContent).toHaveBeenCalledTimes(1);
    const call = generateContent.mock.calls[0]?.[0];
    expect(call?.model).toBe(expectedQuickModel);
    expect(result.model).toBe(expectedQuickModel);

    if (supportsThinkingConfig(expectedQuickModel)) {
      expect(call?.config).toMatchObject({
        thinkingConfig: { thinkingBudget: 0 },
      });
    } else {
      expect(call?.config).not.toHaveProperty("thinkingConfig");
      expect(call?.config?.thinkingConfig).toBeUndefined();
    }
  });

  it("generateQuickPhotoReaction() omits thinkingConfig when GEMINI_MODEL_VISION_QUICK is unset (default gemini-3.5-flash-lite)", async () => {
    const original = process.env.GEMINI_MODEL_VISION_QUICK;
    try {
      delete process.env.GEMINI_MODEL_VISION_QUICK;
      vi.resetModules();
      const freshAnalyzer = await import("./analyzer.js");
      const generateContent = createMockGenerateContent(
        makeQuickReactionJson(),
      );

      const result = await freshAnalyzer.generateQuickPhotoReaction(
        {
          imageBase64: SAMPLE_IMAGE_BASE64,
          mimeType: "image/jpeg",
        },
        { generateContent },
      );

      expect(result.model).toBe("gemini-3.5-flash-lite");
      const call = generateContent.mock.calls[0]?.[0];
      expect(call?.model).toBe("gemini-3.5-flash-lite");
      expect(call?.config).not.toHaveProperty("thinkingConfig");
      expect(call?.config?.thinkingConfig).toBeUndefined();
    } finally {
      if (original === undefined) {
        delete process.env.GEMINI_MODEL_VISION_QUICK;
      } else {
        process.env.GEMINI_MODEL_VISION_QUICK = original;
      }
    }
  });

  it("generateQuickPhotoReaction() with explicit deps.model honors the override", async () => {
    const generateContent = createMockGenerateContent(makeQuickReactionJson());

    const result = await generateQuickPhotoReaction(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/png",
      },
      { generateContent, model: "  gemini-3.8-flash  " },
    );

    expect(generateContent).toHaveBeenCalledTimes(1);
    const call = generateContent.mock.calls[0]?.[0];
    expect(call?.model).toBe("gemini-3.8-flash");
    expect(result.model).toBe("gemini-3.8-flash");
    expect(call?.config).toMatchObject({
      thinkingConfig: { thinkingBudget: 0 },
    });
  });

  it("analyzeRealWorldImage() without deps.model continues resolving to getModelForStage('vision')", async () => {
    const expectedVisionModel = getModelForStage("vision");
    const generateContent = createMockGenerateContent(makeRawAnalysisJson());

    const result = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
      },
      { generateContent },
    );

    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(generateContent.mock.calls[0]?.[0]?.model).toBe(expectedVisionModel);
    expect(result.model).toBe(expectedVisionModel);
  });
});
