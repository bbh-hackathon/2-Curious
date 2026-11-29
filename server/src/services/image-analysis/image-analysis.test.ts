import { MAX_IMAGE_BYTES, MAX_TEXT_LENGTH } from "@curious-minds/shared";
import { describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { getModelForStage } from "../../config.js";
import {
  type AnalyzeRealWorldImageInput,
  type ImageAnalyzerDeps,
  type QuickPhotoReactionInput,
  analyzeRealWorldImage,
  buildQuickReactionPrompt,
  buildRealWorldObjectPrompt,
  generateQuickPhotoReaction,
  sanitizeEspressoPrompt,
  supportsThinkingConfig,
} from "./index.js";

const SAMPLE_IMAGE_BASE64 = Buffer.from("fake-photo-payload").toString(
  "base64",
);
const OVERSIZED_IMAGE_BASE64 = "A".repeat(
  Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4,
);

type GenerateContentFn = NonNullable<ImageAnalyzerDeps["generateContent"]>;

function createMockGenerateContent(responseText: string | undefined) {
  return vi.fn<GenerateContentFn>().mockResolvedValue({ text: responseText });
}

function makeRawAnalysis(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    isReadable: true,
    visibleObjects: ["red bicycle", "brick wall"],
    subjectNoun: "red bicycle",
    description:
      "A bright red bicycle shown from the side with two spoked wheels, handlebars, pedals, and a saddle.",
    espressoPrompt: "a red bicycle, side view",
    fallbackEspressoPrompt: "a bicycle",
    contextMatch: "not_provided",
    confidence: 0.92,
    tavilyQuery: "fun facts about bicycles for kids",
    retakeReason: "",
    retakeMessage: "",
    ...overrides,
  };
}

describe("prompt builders", () => {
  describe("buildRealWorldObjectPrompt", () => {
    it("specifies foreground real-world object selection and not_provided when context is omitted", () => {
      const prompt = buildRealWorldObjectPrompt();

      expect(prompt).toContain("No child context was provided.");
      expect(prompt).toContain("prominent foreground real-world physical object");
      expect(prompt).toContain('"not_provided"');
      expect(prompt).not.toContain("Child's context:");
    });

    it("treats whitespace-only context the same as omitted context", () => {
      const prompt = buildRealWorldObjectPrompt("   \n\t  ");

      expect(prompt).toContain("No child context was provided.");
      expect(prompt).toContain('"not_provided"');
      expect(prompt).not.toContain("Child's context:");
    });

    it("injects trimmed child context and exact/closest/fallback disambiguation rules", () => {
      const prompt = buildRealWorldObjectPrompt("  the red mug  ");

      expect(prompt).toContain('Child\'s context: "the red mug"');
      expect(prompt).toContain("Context disambiguation rules:");
      expect(prompt).toContain('"exact_match"');
      expect(prompt).toContain('"closest_match"');
      expect(prompt).toContain('"fallback_to_main"');
      expect(prompt).not.toContain("No child context was provided.");
    });

    it("provides contrasting examples for exact_match vs closest_match when context is provided", () => {
      const prompt = buildRealWorldObjectPrompt("the frying pan");

      expect(prompt).toContain("directly names the visible real-world object");
      expect(prompt).toContain('"the red mug"');
      expect(prompt).toContain('"the frying pan"');
      expect(prompt).toContain(
        "describes the object's appearance, shape, or function without directly naming it",
      );
      expect(prompt).toContain('"that shiny wheel thing"');
      expect(prompt).toContain(
        '"the yellow spiky thing you squeeze oranges on"',
      );
    });

    it("emphasizes educational labeled-parts SVG diagrams and strips decorative IP, cartoon motifs, and photo jargon", () => {
      const prompt = buildRealWorldObjectPrompt();

      expect(prompt).toContain("educational labeled-parts SVG diagram");
      expect(prompt).toContain("decorative character/franchise IP");
      expect(prompt).toContain("cartoon faces/decals");
      expect(prompt).toContain("CPG brand logos");
      expect(prompt).toContain("photo/staging jargon");
      expect(prompt).toContain('"Star Wars"');
      expect(prompt).toContain('"R2-D2"');
      expect(prompt).toContain('"Paw Patrol"');
      expect(prompt).toContain('"with a puppy face"');
      expect(prompt).toContain('"Nivea"');
      expect(prompt).toContain('"studio product shot"');
      expect(prompt).toContain('"sitting on a surface"');
    });

    it("preserves functional hardware form-factors and enforces canonical textbook diagram viewing angles", () => {
      const prompt = buildRealWorldObjectPrompt();

      expect(prompt).toContain("hardware form-factor names");
      expect(prompt).toContain("Xbox wireless controller");
      expect(prompt).toContain("electric pressure cooker");
      expect(prompt).toContain("steam iron");
      expect(prompt).toContain(
        "skeleton mechanical wristwatch showing inner gears",
      );
      expect(prompt).toContain("over-ear headphones");
      expect(prompt).toContain("educational textbook diagram viewing angle");
      expect(prompt).toContain('"side view"');
      expect(prompt).toContain('"front view"');
      expect(prompt).toContain('"three-quarter view"');
    });
  });

  describe("buildQuickReactionPrompt", () => {
    it("enforces short, playful, broad, low-commitment phrasing", () => {
      const prompt = buildQuickReactionPrompt();

      expect(prompt).toContain("roughTopic");
      expect(prompt).toContain("spokenReaction");
      expect(prompt).toContain("1-3 broad words");
      expect(prompt).toContain("playful");
      expect(prompt).toContain("16 words or fewer");
      expect(prompt).toContain("broad, low-commitment phrasing");
    });

    it("instructs broad scene-level reactions on cluttered multi-object photos", () => {
      const prompt = buildQuickReactionPrompt();

      expect(prompt).toContain("Cluttered scenes:");
      expect(prompt).toContain("multiple distinct objects");
      expect(prompt).toContain("broad scene or category");
      expect(prompt).toContain("instead of naming one specific item");
      expect(prompt).toContain(
        "Ooh, lots of cool kitchen gadgets here! Let me take a closer look!",
      );
    });
  });
});

describe("sanitizeEspressoPrompt", () => {
  it("strips leading conversational prefixes and trailing punctuation", () => {
    expect(sanitizeEspressoPrompt("Please draw a red bicycle.")).toBe(
      "a red bicycle",
    );
    expect(sanitizeEspressoPrompt("draw me an espresso machine!")).toBe(
      "an espresso machine",
    );
    expect(sanitizeEspressoPrompt("Show me a blue running shoe?")).toBe(
      "a blue running shoe",
    );
    expect(sanitizeEspressoPrompt("Please tell me about a wooden train.")).toBe(
      "a wooden train",
    );
  });

  it("strips chained conversational prefixes", () => {
    expect(sanitizeEspressoPrompt("Please draw a picture of a mug!")).toBe(
      "a mug",
    );
    expect(
      sanitizeEspressoPrompt(
        'Please show me: "an illustration of a vintage camera!"',
      ),
    ).toBe("a vintage camera");
  });

  it("strips surrounding straight and smart quotes, newlines, and extra whitespace", () => {
    expect(
      sanitizeEspressoPrompt('\u201cPlease draw\n  a\t red\n\n bicycle...\u201d'),
    ).toBe("a red bicycle");
    expect(
      sanitizeEspressoPrompt("\u2018'a shiny teapot?!'\u2019"),
    ).toBe("a shiny teapot");
    expect(sanitizeEspressoPrompt("`a green frog!`")).toBe("a green frog");
  });

  it("does not mangle words starting with prefix substrings", () => {
    expect(sanitizeEspressoPrompt("a wooden drawer")).toBe("a wooden drawer");
    expect(sanitizeEspressoPrompt("drawer")).toBe("drawer");
    expect(sanitizeEspressoPrompt("drawbridge")).toBe("drawbridge");
    expect(sanitizeEspressoPrompt("showroom")).toBe("showroom");
  });

  it("enforces the 160-character cap and trims trailing punctuation after truncation", () => {
    const longPrompt = `${"a".repeat(158)}... extra words beyond limit`;
    const result = sanitizeEspressoPrompt(longPrompt);

    expect(result.length).toBeLessThanOrEqual(160);
    expect(result).toBe("a".repeat(158));

    const plainLong = "b".repeat(200);
    expect(sanitizeEspressoPrompt(plainLong)).toHaveLength(160);
  });

  it("falls back to sanitized fallbackSubject when stripped to empty", () => {
    expect(
      sanitizeEspressoPrompt("Please draw!", "  'a red bicycle.' "),
    ).toBe("a red bicycle");
    expect(sanitizeEspressoPrompt("   ...   ", "a ceramic mug")).toBe(
      "a ceramic mug",
    );
    expect(sanitizeEspressoPrompt("Please draw!", "Show me!")).toBe("");
    expect(sanitizeEspressoPrompt("Please draw!")).toBe("");
  });
});

describe("Zod input validation", () => {
  describe("analyzeRealWorldImage", () => {
    it("rejects unsupported MIME types without calling Gemini", async () => {
      const generateContent = createMockGenerateContent(
        JSON.stringify(makeRawAnalysis()),
      );

      await expect(
        analyzeRealWorldImage(
          {
            imageBase64: SAMPLE_IMAGE_BASE64,
            mimeType:
              "image/gif" as unknown as AnalyzeRealWorldImageInput["mimeType"],
          },
          { generateContent },
        ),
      ).rejects.toBeInstanceOf(ZodError);

      expect(generateContent).not.toHaveBeenCalled();
    });

    it("rejects empty and invalid base64 strings", async () => {
      const generateContent = createMockGenerateContent(
        JSON.stringify(makeRawAnalysis()),
      );

      for (const badBase64 of ["", "not!valid@base64", "abc", "A=AA"]) {
        await expect(
          analyzeRealWorldImage(
            {
              imageBase64: badBase64,
              mimeType: "image/jpeg",
            },
            { generateContent },
          ),
        ).rejects.toBeInstanceOf(ZodError);
      }

      expect(generateContent).not.toHaveBeenCalled();
    });

    it("rejects images whose decoded size exceeds MAX_IMAGE_BYTES (6 MB)", async () => {
      const generateContent = createMockGenerateContent(
        JSON.stringify(makeRawAnalysis()),
      );

      await expect(
        analyzeRealWorldImage(
          {
            imageBase64: OVERSIZED_IMAGE_BASE64,
            mimeType: "image/png",
          },
          { generateContent },
        ),
      ).rejects.toBeInstanceOf(ZodError);

      expect(generateContent).not.toHaveBeenCalled();
    });

    it("rejects context exceeding MAX_TEXT_LENGTH (1,000 chars)", async () => {
      const generateContent = createMockGenerateContent(
        JSON.stringify(makeRawAnalysis()),
      );

      await expect(
        analyzeRealWorldImage(
          {
            imageBase64: SAMPLE_IMAGE_BASE64,
            mimeType: "image/webp",
            context: "x".repeat(MAX_TEXT_LENGTH + 1),
          },
          { generateContent },
        ),
      ).rejects.toBeInstanceOf(ZodError);

      expect(generateContent).not.toHaveBeenCalled();
    });

    it("rejects out-of-range retakeThreshold values (<0 or >1)", async () => {
      const generateContent = createMockGenerateContent(
        JSON.stringify(makeRawAnalysis()),
      );

      for (const badThreshold of [-0.01, 1.01, Number.NaN]) {
        await expect(
          analyzeRealWorldImage(
            {
              imageBase64: SAMPLE_IMAGE_BASE64,
              mimeType: "image/jpeg",
              retakeThreshold: badThreshold,
            },
            { generateContent },
          ),
        ).rejects.toBeInstanceOf(ZodError);
      }

      expect(generateContent).not.toHaveBeenCalled();
    });

    it("treats whitespace-only context as omitted (not_provided)", async () => {
      const generateContent = createMockGenerateContent(
        JSON.stringify(makeRawAnalysis({ contextMatch: "exact_match" })),
      );

      const result = await analyzeRealWorldImage(
        {
          imageBase64: SAMPLE_IMAGE_BASE64,
          mimeType: "image/jpeg",
          context: "   \n\t  ",
        },
        { generateContent },
      );

      expect(generateContent).toHaveBeenCalledTimes(1);
      const callArgs = generateContent.mock.calls[0]?.[0];
      const contents = callArgs?.contents as unknown[];
      expect(contents[1]).toBe(buildRealWorldObjectPrompt(undefined));
      expect(result.data.status).toBe("ok");
      if (result.data.status === "ok") {
        expect(result.data.contextMatch).toBe("not_provided");
      }
    });
  });

  describe("generateQuickPhotoReaction", () => {
    it("rejects unsupported MIME types without calling Gemini", async () => {
      const generateContent = createMockGenerateContent(
        JSON.stringify({
          roughTopic: "cool bike",
          spokenReaction: "Whoa, that looks like a super fast ride!",
        }),
      );

      await expect(
        generateQuickPhotoReaction(
          {
            imageBase64: SAMPLE_IMAGE_BASE64,
            mimeType:
              "image/gif" as unknown as QuickPhotoReactionInput["mimeType"],
          },
          { generateContent },
        ),
      ).rejects.toBeInstanceOf(ZodError);

      expect(generateContent).not.toHaveBeenCalled();
    });

    it("rejects empty, invalid, and oversized (>6 MB) base64 payloads", async () => {
      const generateContent = createMockGenerateContent(
        JSON.stringify({
          roughTopic: "mystery find",
          spokenReaction: "Ooh, let me take a closer look at that!",
        }),
      );

      for (const badBase64 of [
        "",
        "not!valid@base64",
        "abc",
        OVERSIZED_IMAGE_BASE64,
      ]) {
        await expect(
          generateQuickPhotoReaction(
            {
              imageBase64: badBase64,
              mimeType: "image/jpeg",
            },
            { generateContent },
          ),
        ).rejects.toBeInstanceOf(ZodError);
      }

      expect(generateContent).not.toHaveBeenCalled();
    });
  });
});

describe("analyzeRealWorldImage", () => {
  it("handles a single clear foreground object without context and supports model override", async () => {
    const controller = new AbortController();
    const generateContent = createMockGenerateContent(
      JSON.stringify(
        makeRawAnalysis({
          visibleObjects: [
            " red bicycle ",
            "Red Bicycle",
            "brick wall",
            "sidewalk",
            "tree",
            "lamp post",
            "cloud",
          ],
          espressoPrompt: 'Please draw "a red bicycle, side view!"',
          fallbackEspressoPrompt: "Draw me a bicycle.",
        }),
      ),
    );

    const result = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/png",
        signal: controller.signal,
      },
      { generateContent, model: "gemini-custom-vision" },
    );

    expect(generateContent).toHaveBeenCalledTimes(1);
    const call = generateContent.mock.calls[0]?.[0];
    expect(call?.model).toBe("gemini-custom-vision");
    expect(call?.contents).toEqual([
      {
        inlineData: {
          mimeType: "image/png",
          data: SAMPLE_IMAGE_BASE64,
        },
      },
      buildRealWorldObjectPrompt(undefined),
    ]);
    expect(call?.config).toMatchObject({
      responseMimeType: "application/json",
      thinkingConfig: { thinkingBudget: 0 },
      temperature: 0.2,
      abortSignal: controller.signal,
    });

    expect(result.model).toBe("gemini-custom-vision");
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.data).toEqual({
      status: "ok",
      subjectNoun: "red bicycle",
      description:
        "A bright red bicycle shown from the side with two spoked wheels, handlebars, pedals, and a saddle.",
      espressoPrompt: "a red bicycle, side view",
      fallbackEspressoPrompt: "a bicycle",
      contextMatch: "not_provided",
      confidence: 0.92,
      visibleObjects: [
        "red bicycle",
        "brick wall",
        "sidewalk",
        "tree",
        "lamp post",
      ],
      tavilyQuery: "fun facts about bicycles for kids",
      espressoRequest: {
        prompt: "a red bicycle, side view",
        fallbackPrompt: "a bicycle",
        labels: true,
        photo: true,
        language: "en",
      },
    });
  });

  it("defaults to getModelForStage('vision') when deps.model is omitted", async () => {
    const generateContent = createMockGenerateContent(
      JSON.stringify(makeRawAnalysis()),
    );

    const result = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
      },
      { generateContent },
    );

    expect(result.model).toBe(getModelForStage("vision"));
    expect(generateContent.mock.calls[0]?.[0]?.model).toBe(
      getModelForStage("vision"),
    );
  });

  it("supports exact_match, closest_match, and fallback_to_main for cluttered scenes with context", async () => {
    const cases: Array<{
      context: string;
      contextMatch: "exact_match" | "closest_match" | "fallback_to_main";
      subjectNoun: string;
      espressoPrompt: string;
    }> = [
      {
        context: "the red mug",
        contextMatch: "exact_match",
        subjectNoun: "red ceramic mug",
        espressoPrompt: "a red ceramic mug",
      },
      {
        context: "that shiny wheel thing",
        contextMatch: "closest_match",
        subjectNoun: "silver bicycle wheel",
        espressoPrompt: "a silver bicycle wheel",
      },
      {
        context: "the purple dinosaur",
        contextMatch: "fallback_to_main",
        subjectNoun: "espresso machine",
        espressoPrompt: "an espresso machine",
      },
    ];

    for (const testCase of cases) {
      const generateContent = createMockGenerateContent(
        JSON.stringify(
          makeRawAnalysis({
            visibleObjects: [
              "espresso machine",
              "red ceramic mug",
              "silver bicycle wheel",
            ],
            subjectNoun: testCase.subjectNoun,
            espressoPrompt: testCase.espressoPrompt,
            fallbackEspressoPrompt: testCase.espressoPrompt,
            contextMatch: testCase.contextMatch,
          }),
        ),
      );

      const result = await analyzeRealWorldImage(
        {
          imageBase64: SAMPLE_IMAGE_BASE64,
          mimeType: "image/jpeg",
          context: testCase.context,
        },
        { generateContent },
      );

      expect(result.data.status).toBe("ok");
      if (result.data.status === "ok") {
        expect(result.data.contextMatch).toBe(testCase.contextMatch);
        expect(result.data.subjectNoun).toBe(testCase.subjectNoun);
        expect(result.data.espressoRequest.prompt).toBe(
          testCase.espressoPrompt,
        );
      }
    }
  });

  it("defensively coerces contextMatch to fallback_to_main if model returns not_provided despite context", async () => {
    const generateContent = createMockGenerateContent(
      JSON.stringify(makeRawAnalysis({ contextMatch: "not_provided" })),
    );

    const result = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
        context: "the red bicycle",
      },
      { generateContent },
    );

    expect(result.data.status).toBe("ok");
    if (result.data.status === "ok") {
      expect(result.data.contextMatch).toBe("fallback_to_main");
    }
  });

  it("returns retake_needed cleanly on unreadable photos with empty subject strings and falls back to a kid-friendly retakeMessage", async () => {
    const generateContent = createMockGenerateContent(
      JSON.stringify({
        isReadable: false,
        visibleObjects: [],
        subjectNoun: "",
        description: "",
        espressoPrompt: "",
        fallbackEspressoPrompt: "",
        contextMatch: "not_provided",
        confidence: 0.12,
        tavilyQuery: "",
        retakeReason: "too_dark",
        retakeMessage: "",
      }),
    );

    const result = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
      },
      { generateContent },
    );

    expect(result.data).toEqual({
      status: "retake_needed",
      retakeReason: "too_dark",
      retakeMessage:
        "Ooh, it's a little too dark to see your discovery! Try turning on a light and taking another photo!",
      confidence: 0.12,
      visibleObjects: [],
    });
  });

  it("preserves a model-supplied retakeMessage and defaults empty retakeReason to unrecognizable", async () => {
    const generateContent = createMockGenerateContent(
      JSON.stringify({
        isReadable: false,
        visibleObjects: ["shadow"],
        subjectNoun: "",
        description: "",
        espressoPrompt: "",
        fallbackEspressoPrompt: "",
        confidence: 0.2,
        tavilyQuery: "",
        retakeReason: "",
        retakeMessage: "Try stepping into the sunlight and snap again!",
      }),
    );

    const result = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/webp",
      },
      { generateContent },
    );

    expect(result.data).toEqual({
      status: "retake_needed",
      retakeReason: "unrecognizable",
      retakeMessage: "Try stepping into the sunlight and snap again!",
      confidence: 0.2,
      visibleObjects: ["shadow"],
    });
  });

  it("enforces retakeThreshold boundary for isReadable=true and confidence=0.4", async () => {
    const lowConfidencePayload = JSON.stringify(
      makeRawAnalysis({
        isReadable: true,
        confidence: 0.4,
        retakeReason: "blurry",
        retakeMessage: "",
      }),
    );

    const passingResult = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
        retakeThreshold: 0.35,
      },
      { generateContent: createMockGenerateContent(lowConfidencePayload) },
    );

    expect(passingResult.data.status).toBe("ok");

    const failingResult = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
        retakeThreshold: 0.45,
      },
      { generateContent: createMockGenerateContent(lowConfidencePayload) },
    );

    expect(failingResult.data.status).toBe("retake_needed");
    if (failingResult.data.status === "retake_needed") {
      expect(failingResult.data.retakeReason).toBe("blurry");
      expect(failingResult.data.retakeMessage.length).toBeGreaterThan(0);
    }

    const defaultThresholdResult = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
      },
      { generateContent: createMockGenerateContent(lowConfidencePayload) },
    );

    expect(defaultThresholdResult.data.status).toBe("retake_needed");
  });

  it("returns retake_needed when espressoPrompt and subjectNoun sanitize to empty", async () => {
    const generateContent = createMockGenerateContent(
      JSON.stringify(
        makeRawAnalysis({
          isReadable: true,
          confidence: 0.9,
          subjectNoun: "   ",
          espressoPrompt: "Please draw!",
          fallbackEspressoPrompt: "",
          retakeReason: "",
          retakeMessage: "",
        }),
      ),
    );

    const result = await analyzeRealWorldImage(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
      },
      { generateContent },
    );

    expect(result.data.status).toBe("retake_needed");
    if (result.data.status === "retake_needed") {
      expect(result.data.retakeReason).toBe("unrecognizable");
      expect(result.data.retakeMessage.length).toBeGreaterThan(0);
    }
  });

  it("throws clean errors on empty or malformed JSON responses", async () => {
    await expect(
      analyzeRealWorldImage(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: createMockGenerateContent("") },
      ),
    ).rejects.toThrow(/empty response/i);

    await expect(
      analyzeRealWorldImage(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: createMockGenerateContent(undefined) },
      ),
    ).rejects.toThrow(/empty response/i);

    await expect(
      analyzeRealWorldImage(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: createMockGenerateContent("{not valid json") },
      ),
    ).rejects.toThrow(/malformed JSON/i);
  });
});

describe("generateQuickPhotoReaction", () => {
  it("forwards low-latency Gemini config, abortSignal, and validates the 2-field output", async () => {
    const controller = new AbortController();
    const generateContent = createMockGenerateContent(
      JSON.stringify({
        roughTopic: "  cool machine  ",
        spokenReaction: "  Whoa, that looks like an awesome gadget!  ",
      }),
    );

    const result = await generateQuickPhotoReaction(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/webp",
        signal: controller.signal,
      },
      { generateContent, model: "gemini-fast-vision" },
    );

    expect(generateContent).toHaveBeenCalledTimes(1);
    const call = generateContent.mock.calls[0]?.[0];
    expect(call?.model).toBe("gemini-fast-vision");
    expect(call?.contents).toEqual([
      {
        inlineData: {
          mimeType: "image/webp",
          data: SAMPLE_IMAGE_BASE64,
        },
      },
      buildQuickReactionPrompt(),
    ]);
    expect(call?.config).toMatchObject({
      responseMimeType: "application/json",
      thinkingConfig: { thinkingBudget: 0 },
      temperature: 0.6,
      abortSignal: controller.signal,
    });
    expect(call?.config?.maxOutputTokens).toBeUndefined();
    expect(call?.config).not.toHaveProperty("maxOutputTokens");

    expect(result.model).toBe("gemini-fast-vision");
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.data).toEqual({
      roughTopic: "cool machine",
      spokenReaction: "Whoa, that looks like an awesome gadget!",
    });
  });

  it("throws clean errors on empty, malformed, or schema-invalid JSON responses", async () => {
    await expect(
      generateQuickPhotoReaction(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: createMockGenerateContent("") },
      ),
    ).rejects.toThrow(/empty response/i);

    await expect(
      generateQuickPhotoReaction(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: createMockGenerateContent(undefined) },
      ),
    ).rejects.toThrow(/empty response/i);

    await expect(
      generateQuickPhotoReaction(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: createMockGenerateContent("{truncated") },
      ),
    ).rejects.toThrow(/malformed JSON/i);

    await expect(
      generateQuickPhotoReaction(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        {
          generateContent: createMockGenerateContent(
            JSON.stringify({ roughTopic: "   ", spokenReaction: "Cool!" }),
          ),
        },
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });
});

describe("Gemini model thinkingConfig compatibility", () => {
  it("identifies -lite models case-insensitively via supportsThinkingConfig", () => {
    expect(supportsThinkingConfig("gemini-3.8-flash")).toBe(true);
    expect(supportsThinkingConfig("gemini-4-hydrogen")).toBe(true);
    expect(supportsThinkingConfig("gemini-4-neon")).toBe(true);
    expect(supportsThinkingConfig("gemini-3.5-flash-lite")).toBe(false);
    expect(supportsThinkingConfig("GEMINI-3.5-FLASH-LITE")).toBe(false);
    expect(supportsThinkingConfig("gemini-2.5-flash-lite-preview")).toBe(false);
  });

  it.each(["gemini-3.8-flash", "gemini-4-hydrogen"])(
    "includes thinkingConfig: { thinkingBudget: 0 } for standard model %s in both analyzer functions",
    async (model) => {
      const precisionMock = createMockGenerateContent(
        JSON.stringify(makeRawAnalysis()),
      );
      await analyzeRealWorldImage(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: precisionMock, model },
      );

      expect(precisionMock.mock.calls[0]?.[0]?.config).toMatchObject({
        thinkingConfig: { thinkingBudget: 0 },
      });

      const quickMock = createMockGenerateContent(
        JSON.stringify({
          roughTopic: "cool bike",
          spokenReaction: "Whoa, that looks like a super speedy bicycle!",
        }),
      );
      await generateQuickPhotoReaction(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: quickMock, model },
      );

      const quickConfig = quickMock.mock.calls[0]?.[0]?.config;
      expect(quickConfig).toMatchObject({
        thinkingConfig: { thinkingBudget: 0 },
      });
      expect(quickConfig?.maxOutputTokens).toBeUndefined();
      expect(quickConfig).not.toHaveProperty("maxOutputTokens");
    },
  );

  it.each(["gemini-3.5-flash-lite", "GEMINI-3.5-FLASH-LITE"])(
    "omits thinkingConfig completely for -lite model %s in both analyzer functions",
    async (model) => {
      const precisionMock = createMockGenerateContent(
        JSON.stringify(makeRawAnalysis()),
      );
      await analyzeRealWorldImage(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: precisionMock, model },
      );

      const precisionConfig = precisionMock.mock.calls[0]?.[0]?.config;
      expect(precisionConfig).toBeDefined();
      expect(precisionConfig).not.toHaveProperty("thinkingConfig");
      expect(precisionConfig?.thinkingConfig).toBeUndefined();

      const quickMock = createMockGenerateContent(
        JSON.stringify({
          roughTopic: "neat gadget",
          spokenReaction: "Ooh, what a cool gizmo! Let me take a closer look!",
        }),
      );
      await generateQuickPhotoReaction(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { generateContent: quickMock, model },
      );

      const quickConfig = quickMock.mock.calls[0]?.[0]?.config;
      expect(quickConfig).toBeDefined();
      expect(quickConfig).not.toHaveProperty("thinkingConfig");
      expect(quickConfig?.thinkingConfig).toBeUndefined();
      expect(quickConfig).not.toHaveProperty("maxOutputTokens");
    },
  );
});
