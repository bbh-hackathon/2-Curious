import { MAX_IMAGE_BYTES } from "@curious-minds/shared";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  generateEspressoIllustration,
  type EspressoGenerateResult,
} from "../clients/espresso.js";
import {
  config,
  getModelForStage,
  getQuickVisionModel,
} from "../config.js";
import {
  analyzeRealWorldImage,
  generateQuickPhotoReaction,
  type AnalyzeRealWorldImageResult,
  type ImageAnalyzerDeps,
  type QuickPhotoReactionResult,
} from "../services/image-analysis/index.js";
import { inspectSvgReadOnly } from "../svg-inspector.js";

// ============================================================================
// Constants & Schemas
// ============================================================================

const DEFAULT_OUT_DIR = "./tmp/vision-out";
const DEFAULT_THRESHOLD = 0.45;
const QUICK_LATENCY_TARGET_MS = 1500;
const ESPRESSO_FIRST_ATTEMPT_TARGET_PCT = 95;
const UNUSABLE_RETAKE_TARGET_PCT = 100;

type SupportedImageMimeType = "image/jpeg" | "image/png" | "image/webp";

const EXTENSION_TO_MIME: Record<string, SupportedImageMimeType> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

const ManifestEntrySchema = z.object({
  id: z.string().trim().min(1, "Manifest entry 'id' must be a non-empty string"),
  file: z.string().trim().min(1, "Manifest entry 'file' must be a non-empty string"),
  context: z.string().optional(),
  expectedSubject: z.string().optional(),
  expectRetake: z.boolean().optional(),
});

const ManifestSchema = z
  .array(ManifestEntrySchema)
  .min(1, "Manifest JSON must be a non-empty array of photo entries.");

type ManifestEntry = z.infer<typeof ManifestEntrySchema>;

interface CliOptions {
  help: boolean;
  mode: "single" | "batch";
  imagePath?: string;
  manifestPath?: string;
  context?: string;
  quick: boolean;
  espresso: boolean;
  outDir: string;
  model?: string;
  quickModel?: string;
  threshold: number;
}

interface LoadedImage {
  resolvedPath: string;
  stem: string;
  mimeType: SupportedImageMimeType;
  imageBase64: string;
  byteLength: number;
}

type EspressoOutcome =
  | {
      status: "first_attempt" | "fallback_recovered";
      result: EspressoGenerateResult;
      labelCount: number;
      labels: string[];
      viewBox?: string;
      svgByteLength: number;
      svgPath: string;
      pngPath?: string;
    }
  | {
      status: "failed";
      error: string;
    }
  | {
      status: "skipped";
      reason: string;
    };

interface BatchItemReport {
  entry: ManifestEntry;
  resolvedFile: string;
  quickResult?: QuickPhotoReactionResult;
  quickError?: string;
  analysisResult?: AnalyzeRealWorldImageResult;
  analysisError?: string;
  espressoOutcome?: EspressoOutcome;
}

// ============================================================================
// Usage & CLI Parsing
// ============================================================================

function printUsage(): void {
  const defaultModel = getModelForStage("vision");
  const defaultQuickModel = getQuickVisionModel();
  const lines = [
    "Curious Minds — Real-World Photo Understanding CLI & Batch Benchmark Runner",
    "",
    "Usage:",
    "  Single-photo mode:",
    "    npm run test:vision -w server -- <image-path> [options]",
    "",
    "  Batch manifest mode:",
    "    npm run test:vision -w server -- --manifest <manifest.json> [options]",
    "",
    "Options:",
    '  --context <text>      Optional child context / question (single-photo mode only)',
    "  --manifest <path>     Path to a batch manifest JSON file",
    "  --quick               Run generateQuickPhotoReaction in parallel with precision analysis",
    '  --espresso            Generate F13 Espresso SVG (+ PNG) when analysis status is "ok"',
    `  --out <dir>           Directory for saved .svg/.png artifacts (default: ${DEFAULT_OUT_DIR})`,
    `  --model <id>          Override Gemini model ID (default: ${defaultModel})`,
    `  --quick-model <id>    Override Gemini model ID for --quick reaction (default: ${defaultQuickModel}, or --model when --model is passed without --quick-model)`,
    `  --threshold <0..1>    Confidence retake threshold in [0, 1] (default: ${DEFAULT_THRESHOLD})`,
    "  -h, --help            Show this help message and exit",
    "",
    "Supported image extensions:",
    "  .jpg, .jpeg (image/jpeg) | .png (image/png) | .webp (image/webp) — max 6 MB",
    "",
    "Manifest JSON format:",
    "  [",
    '    { "id": "bike-clear", "file": "./photos/bike.jpg", "expectedSubject": "bicycle" },',
    '    { "id": "desk-mug", "file": "./photos/desk.jpg", "context": "the yellow cup", "expectedSubject": "mug" },',
    '    { "id": "dark-lens", "file": "./photos/dark.jpg", "expectRetake": true }',
    "  ]",
    '  Relative "file" paths are resolved relative to the manifest directory.',
    "",
    "Environment variables (auto-loaded from repo root .env):",
    "  GEMINI_API_KEY        Required for all live runs",
    "  ESPRESSO_API_KEY      Required when --espresso is enabled",
    "",
    "Examples:",
    "  npm run test:vision -w server -- ./photos/bike.jpg --quick",
    "  npm run test:vision -w server -- ./photos/bike.jpg --quick --quick-model gemini-3.5-flash-lite --model gemini-4-hydrogen",
    '  npm run test:vision -w server -- ./photos/desk.jpg --context "the yellow cup" --quick --espresso',
    "  npm run test:vision -w server -- --manifest ./photos/manifest.json --quick --espresso --threshold 0.45",
  ];
  console.log(lines.join("\n"));
}

function parseCliArgs(argv: string[]): CliOptions {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h", default: false },
        manifest: { type: "string" },
        context: { type: "string" },
        quick: { type: "boolean", default: false },
        espresso: { type: "boolean", default: false },
        out: { type: "string" },
        model: { type: "string" },
        "quick-model": { type: "string" },
        threshold: { type: "string" },
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new CliUsageError(`Invalid arguments: ${message}`);
  }

  const values = parsed.values;
  const positionals = parsed.positionals;

  if (values.help === true) {
    return {
      help: true,
      mode: "single",
      quick: false,
      espresso: false,
      outDir: DEFAULT_OUT_DIR,
      threshold: DEFAULT_THRESHOLD,
    };
  }

  const manifestRaw = typeof values.manifest === "string" ? values.manifest.trim() : undefined;
  if (values.manifest !== undefined && (!manifestRaw || manifestRaw.length === 0)) {
    throw new CliUsageError("--manifest requires a non-empty file path.");
  }

  const outRaw = typeof values.out === "string" ? values.out.trim() : DEFAULT_OUT_DIR;
  if (outRaw.length === 0) {
    throw new CliUsageError("--out requires a non-empty directory path.");
  }

  const modelRaw = typeof values.model === "string" ? values.model.trim() : undefined;
  if (values.model !== undefined && (!modelRaw || modelRaw.length === 0)) {
    throw new CliUsageError("--model requires a non-empty model ID.");
  }

  const quickModelRaw =
    typeof values["quick-model"] === "string"
      ? values["quick-model"].trim()
      : undefined;
  if (
    values["quick-model"] !== undefined &&
    (!quickModelRaw || quickModelRaw.length === 0)
  ) {
    throw new CliUsageError("--quick-model requires a non-empty model ID.");
  }

  let threshold = DEFAULT_THRESHOLD;
  if (typeof values.threshold === "string") {
    const trimmed = values.threshold.trim();
    const numeric = Number(trimmed);
    if (trimmed.length === 0 || !Number.isFinite(numeric) || numeric < 0 || numeric > 1) {
      throw new CliUsageError(
        `Invalid --threshold value "${values.threshold}". Expected a number between 0 and 1 (e.g. 0.45).`,
      );
    }
    threshold = numeric;
  }

  const contextValue = typeof values.context === "string" ? values.context : undefined;

  if (manifestRaw) {
    if (positionals.length > 0) {
      throw new CliUsageError(
        `Cannot combine --manifest with positional <image-path> (${positionals.join(", ")}). Choose either single-photo or batch manifest mode.`,
      );
    }
    if (contextValue !== undefined) {
      throw new CliUsageError(
        '--context cannot be used with --manifest. Set the optional "context" field per entry in your manifest JSON instead.',
      );
    }
    return {
      help: false,
      mode: "batch",
      manifestPath: manifestRaw,
      quick: values.quick === true,
      espresso: values.espresso === true,
      outDir: outRaw,
      model: modelRaw,
      quickModel: quickModelRaw,
      threshold,
    };
  }

  if (positionals.length === 0) {
    throw new CliUsageError(
      "Missing input. Provide an <image-path> or --manifest <path> (or pass --help for usage).",
    );
  }
  if (positionals.length > 1) {
    throw new CliUsageError(
      `Expected a single <image-path>, received ${positionals.length}: ${positionals.join(", ")}`,
    );
  }

  return {
    help: false,
    mode: "single",
    imagePath: positionals[0],
    context: contextValue,
    quick: values.quick === true,
    espresso: values.espresso === true,
    outDir: outRaw,
    model: modelRaw,
    quickModel: quickModelRaw,
    threshold,
  };
}

class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

class CliRuntimeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliRuntimeError";
  }
}

// ============================================================================
// File & Validation Helpers
// ============================================================================

function detectMimeType(filePath: string): SupportedImageMimeType {
  const ext = path.extname(filePath).toLowerCase();
  const mime = EXTENSION_TO_MIME[ext];
  if (!mime) {
    const shown = ext.length > 0 ? `"${ext}"` : "(none)";
    throw new CliRuntimeError(
      `Unsupported image extension ${shown} for "${filePath}". Supported extensions: .jpg, .jpeg, .png, .webp.`,
    );
  }
  return mime;
}

async function loadImageFile(filePath: string): Promise<LoadedImage> {
  const resolvedPath = path.resolve(filePath);
  const mimeType = detectMimeType(resolvedPath);

  let buffer: Buffer;
  try {
    buffer = await readFile(resolvedPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new CliRuntimeError(
        `Image file not found: ${resolvedPath} (cwd: ${process.cwd()})`,
      );
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new CliRuntimeError(`Failed to read image file "${resolvedPath}": ${detail}`);
  }

  if (buffer.byteLength === 0) {
    throw new CliRuntimeError(`Image file is empty (0 bytes): ${resolvedPath}`);
  }
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    const actualMb = (buffer.byteLength / (1024 * 1024)).toFixed(2);
    const maxMb = (MAX_IMAGE_BYTES / (1024 * 1024)).toFixed(0);
    throw new CliRuntimeError(
      `Image file "${resolvedPath}" is ${actualMb} MB, exceeding the ${maxMb} MB maximum size.`,
    );
  }

  return {
    resolvedPath,
    stem: path.parse(resolvedPath).name,
    mimeType,
    imageBase64: buffer.toString("base64"),
    byteLength: buffer.byteLength,
  };
}

async function loadManifestFile(
  manifestPath: string,
): Promise<{ resolvedManifestPath: string; manifestDir: string; entries: ManifestEntry[] }> {
  const resolvedManifestPath = path.resolve(manifestPath);
  let rawText: string;
  try {
    rawText = await readFile(resolvedManifestPath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new CliRuntimeError(
        `Manifest file not found: ${resolvedManifestPath} (cwd: ${process.cwd()})`,
      );
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new CliRuntimeError(
      `Failed to read manifest file "${resolvedManifestPath}": ${detail}`,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText) as unknown;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new CliRuntimeError(
      `Manifest file "${resolvedManifestPath}" contains invalid JSON: ${detail}`,
    );
  }

  const result = ManifestSchema.safeParse(parsedJson);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => {
        const loc = issue.path.length > 0 ? `[${issue.path.join(".")}]` : "root";
        return `  - ${loc}: ${issue.message}`;
      })
      .join("\n");
    throw new CliRuntimeError(
      `Manifest validation failed for "${resolvedManifestPath}":\n${issues}`,
    );
  }

  return {
    resolvedManifestPath,
    manifestDir: path.dirname(resolvedManifestPath),
    entries: result.data,
  };
}

function assertRequiredApiKeys(options: CliOptions): void {
  if (!config.GEMINI_API_KEY) {
    throw new CliRuntimeError(
      "Missing GEMINI_API_KEY. Set GEMINI_API_KEY in the repo root .env file or your environment before running live vision tests.",
    );
  }
  if (options.espresso && !config.ESPRESSO_API_KEY) {
    throw new CliRuntimeError(
      "Missing ESPRESSO_API_KEY (required when --espresso is enabled). Set ESPRESSO_API_KEY in the repo root .env file or your environment, or omit --espresso.",
    );
  }
}

function sanitizeFilenameStem(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned : fallback;
}

// ============================================================================
// Espresso Execution & Artifact Saving
// ============================================================================

async function runEspressoAndSave(
  espressoRequest: {
    prompt: string;
    fallbackPrompt: string;
    labels: true;
    photo: true;
    language: "en";
  },
  outDir: string,
  stem: string,
): Promise<EspressoOutcome> {
  let usedFallbackCallback = false;

  try {
    const espressoResult = await generateEspressoIllustration({
      prompt: espressoRequest.prompt,
      labels: espressoRequest.labels,
      photo: espressoRequest.photo,
      language: espressoRequest.language,
      simplifyPrompt: async () => {
        usedFallbackCallback = true;
        return espressoRequest.fallbackPrompt;
      },
    });

    const acceptedOnFirstAttempt =
      espressoResult.promptUsed === espressoRequest.prompt && !usedFallbackCallback;

    const resolvedOutDir = path.resolve(outDir);
    await mkdir(resolvedOutDir, { recursive: true });

    const svgPath = path.join(resolvedOutDir, `${stem}.svg`);
    await writeFile(svgPath, espressoResult.svg, "utf8");

    let pngPath: string | undefined;
    if (espressoResult.photoBase64) {
      pngPath = path.join(resolvedOutDir, `${stem}.png`);
      await writeFile(pngPath, Buffer.from(espressoResult.photoBase64, "base64"));
    }

    const inspection = inspectSvgReadOnly(espressoResult.svg, {
      hasPhoto: Boolean(espressoResult.photoBase64),
    });

    return {
      status: acceptedOnFirstAttempt ? "first_attempt" : "fallback_recovered",
      result: espressoResult,
      labelCount: inspection.labels.length,
      labels: inspection.labels.map((label) => label.text),
      viewBox: inspection.viewBox,
      svgByteLength: inspection.byteLength,
      svgPath,
      pngPath,
    };
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ============================================================================
// Formatting & Statistics Helpers
// ============================================================================

function formatMs(ms: number): string {
  return `${Math.round(ms)} ms`;
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatPct(numerator: number, denominator: number): string {
  if (denominator <= 0) {
    return "n/a";
  }
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function computePercentile(values: readonly number[], percentile: number): number | undefined {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1),
  );
  return sorted[idx];
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`;
}

function wrapText(text: string, width: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  if (words.length === 0 || (words.length === 1 && words[0] === "")) {
    return [""];
  }
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current.length === 0) {
      current = word;
    } else if (current.length + 1 + word.length <= width) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current.length > 0) {
    lines.push(current);
  }
  return lines;
}

function renderTwoColumnBox(
  leftTitle: string,
  leftLines: string[],
  rightTitle: string,
  rightLines: string[],
  colWidth = 44,
): string {
  const pad = (value: string): string =>
    value.length >= colWidth ? value.slice(0, colWidth) : value.padEnd(colWidth, " ");

  const expand = (lines: string[]): string[] =>
    lines.flatMap((line) => wrapText(line, colWidth));

  const leftExpanded = expand(leftLines);
  const rightExpanded = expand(rightLines);
  const rowCount = Math.max(leftExpanded.length, rightExpanded.length);

  const top = `┌─${"─".repeat(colWidth)}─┬─${"─".repeat(colWidth)}─┐`;
  const header = `│ ${pad(leftTitle)} │ ${pad(rightTitle)} │`;
  const sep = `├─${"─".repeat(colWidth)}─┼─${"─".repeat(colWidth)}─┤`;
  const bottom = `└─${"─".repeat(colWidth)}─┴─${"─".repeat(colWidth)}─┘`;

  const rows: string[] = [top, header, sep];
  for (let i = 0; i < rowCount; i += 1) {
    rows.push(`│ ${pad(leftExpanded[i] ?? "")} │ ${pad(rightExpanded[i] ?? "")} │`);
  }
  rows.push(bottom);
  return rows.join("\n");
}

function renderTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, colIdx) => {
    let max = header.length;
    for (const row of rows) {
      const cell = row[colIdx] ?? "";
      if (cell.length > max) {
        max = cell.length;
      }
    }
    return max;
  });

  const formatRow = (cells: string[]): string =>
    cells.map((cell, i) => cell.padEnd(widths[i], " ")).join(" | ");

  const divider = widths.map((w) => "-".repeat(w)).join("-+-");

  return [formatRow(headers), divider, ...rows.map(formatRow)].join("\n");
}

function isLooseSubjectMatch(expected: string, actual: string): boolean {
  const norm = (value: string): string =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const exp = norm(expected);
  const act = norm(actual);
  if (!exp || !act) {
    return false;
  }
  if (act.includes(exp) || exp.includes(act)) {
    return true;
  }
  const expTokens = exp.split(" ").filter((token) => token.length >= 3);
  return expTokens.length > 0 && expTokens.every((token) => act.includes(token));
}

function printEspressoOutcome(outcome: EspressoOutcome): void {
  console.log("\n=== F13 Espresso Illustration ===");
  if (outcome.status === "skipped") {
    console.log(`Status:       SKIPPED (${outcome.reason})`);
    return;
  }
  if (outcome.status === "failed") {
    console.log(`Status:       FAILED`);
    console.log(`Error:        ${outcome.error}`);
    return;
  }

  const attemptBadge =
    outcome.status === "first_attempt"
      ? "FIRST ATTEMPT ACCEPTED"
      : "422 FALLBACK RECOVERED";
  console.log(`Status:       ${attemptBadge}`);
  console.log(`Prompt used:  ${outcome.result.promptUsed}`);
  console.log(`Latency:      ${formatMs(outcome.result.latencyMs)}`);
  console.log(`SVG size:     ${formatKb(outcome.svgByteLength)}${outcome.viewBox ? ` (viewBox: ${outcome.viewBox})` : ""}`);
  console.log(`SVG labels:   ${outcome.labelCount}${outcome.labels.length > 0 ? ` — ${outcome.labels.join(", ")}` : ""}`);
  console.log(`Saved SVG:    ${outcome.svgPath}`);
  console.log(`Saved PNG:    ${outcome.pngPath ?? "(none returned by F13)"}`);
}

function resolveRunModels(options: CliOptions): {
  precisionDeps: ImageAnalyzerDeps | undefined;
  resolvedPrecisionModel: string;
  quickDeps: ImageAnalyzerDeps | undefined;
  resolvedQuickModel: string;
} {
  const precisionDeps: ImageAnalyzerDeps | undefined = options.model
    ? { model: options.model }
    : undefined;
  const resolvedPrecisionModel = options.model ?? getModelForStage("vision");

  let quickDeps: ImageAnalyzerDeps | undefined;
  let resolvedQuickModel: string;
  if (options.quickModel) {
    quickDeps = { model: options.quickModel };
    resolvedQuickModel = options.quickModel;
  } else if (options.model) {
    quickDeps = { model: options.model };
    resolvedQuickModel = options.model;
  } else {
    quickDeps = undefined;
    resolvedQuickModel = getQuickVisionModel();
  }

  return {
    precisionDeps,
    resolvedPrecisionModel,
    quickDeps,
    resolvedQuickModel,
  };
}

// ============================================================================
// Single-Photo Mode
// ============================================================================

async function runSinglePhotoMode(options: CliOptions): Promise<boolean> {
  if (!options.imagePath) {
    throw new CliUsageError("Missing <image-path>.");
  }

  const loaded = await loadImageFile(options.imagePath);
  assertRequiredApiKeys(options);

  const {
    precisionDeps,
    resolvedPrecisionModel,
    quickDeps,
    resolvedQuickModel,
  } = resolveRunModels(options);

  console.log("=== Single-Photo Vision Test ===");
  console.log(`File:         ${loaded.resolvedPath}`);
  console.log(`MIME / Size:  ${loaded.mimeType} (${formatKb(loaded.byteLength)})`);
  console.log(`Model:        ${resolvedPrecisionModel}`);
  if (options.quick) {
    const splitNote =
      resolvedQuickModel !== resolvedPrecisionModel
        ? options.quickModel
          ? " (split override)"
          : " (split default)"
        : " (same as precision)";
    console.log(`Quick model:  ${resolvedQuickModel}${splitNote}`);
  }
  console.log(`Threshold:    ${options.threshold}`);
  if (options.context !== undefined) {
    console.log(`Context:      "${options.context}"`);
  }
  console.log(
    `Modes:        precision${options.quick ? " + quick (parallel)" : ""}${options.espresso ? " + espresso" : ""}`,
  );
  console.log("");

  let quickResult: QuickPhotoReactionResult | undefined;
  let quickError: string | undefined;
  let analysisResult: AnalyzeRealWorldImageResult | undefined;
  let analysisError: string | undefined;

  if (options.quick) {
    const [quickSettled, analysisSettled] = await Promise.allSettled([
      generateQuickPhotoReaction(
        { imageBase64: loaded.imageBase64, mimeType: loaded.mimeType },
        quickDeps,
      ),
      analyzeRealWorldImage(
        {
          imageBase64: loaded.imageBase64,
          mimeType: loaded.mimeType,
          context: options.context,
          retakeThreshold: options.threshold,
        },
        precisionDeps,
      ),
    ]);

    if (quickSettled.status === "fulfilled") {
      quickResult = quickSettled.value;
    } else {
      quickError =
        quickSettled.reason instanceof Error
          ? quickSettled.reason.message
          : String(quickSettled.reason);
    }

    if (analysisSettled.status === "fulfilled") {
      analysisResult = analysisSettled.value;
    } else {
      analysisError =
        analysisSettled.reason instanceof Error
          ? analysisSettled.reason.message
          : String(analysisSettled.reason);
    }

    const leftLines = quickResult
      ? [
          `Latency: ${formatMs(quickResult.latencyMs)} (${
            quickResult.latencyMs <= QUICK_LATENCY_TARGET_MS
              ? `PASS <= ${QUICK_LATENCY_TARGET_MS} ms`
              : `SLOW > ${QUICK_LATENCY_TARGET_MS} ms`
          })`,
          `Model:   ${quickResult.model}`,
          `Topic:   ${quickResult.data.roughTopic}`,
          `Spoken:  "${quickResult.data.spokenReaction}"`,
        ]
      : [
          `Status:  ERROR`,
          `Model:   ${resolvedQuickModel}`,
          `Error:   ${quickError ?? "Unknown error"}`,
        ];

    const rightLines = analysisResult
      ? analysisResult.data.status === "ok"
        ? [
            `Latency: ${formatMs(analysisResult.latencyMs)}`,
            `Model:   ${analysisResult.model}`,
            `Status:  OK (conf ${analysisResult.data.confidence.toFixed(2)})`,
            `Subject: ${analysisResult.data.subjectNoun}`,
            `Context: ${analysisResult.data.contextMatch}`,
            `Prompt:  ${analysisResult.data.espressoPrompt}`,
          ]
        : [
            `Latency: ${formatMs(analysisResult.latencyMs)}`,
            `Model:   ${analysisResult.model}`,
            `Status:  RETAKE NEEDED (conf ${analysisResult.data.confidence.toFixed(2)})`,
            `Reason:  ${analysisResult.data.retakeReason}`,
            `Message: "${analysisResult.data.retakeMessage}"`,
          ]
      : [
          `Status:  ERROR`,
          `Model:   ${resolvedPrecisionModel}`,
          `Error:   ${analysisError ?? "Unknown error"}`,
        ];

    console.log(
      renderTwoColumnBox(
        "Quick Reaction (Parallel)",
        leftLines,
        "Precision Analyzer (Parallel)",
        rightLines,
      ),
    );
  } else {
    analysisResult = await analyzeRealWorldImage(
      {
        imageBase64: loaded.imageBase64,
        mimeType: loaded.mimeType,
        context: options.context,
        retakeThreshold: options.threshold,
      },
      precisionDeps,
    );
  }

  if (!analysisResult) {
    console.log("\n=== Precision Analysis Details ===");
    console.log(`Status:           ERROR`);
    console.log(`Model:            ${resolvedPrecisionModel}`);
    console.log(`Error:            ${analysisError ?? "Unknown error"}`);
    if (quickError) {
      console.log("\n=== Quick Reaction Error ===");
      console.log(`Model:            ${resolvedQuickModel}`);
      console.log(`Error:            ${quickError}`);
    }
    if (options.espresso) {
      printEspressoOutcome({
        status: "skipped",
        reason: "precision analysis failed",
      });
    }
    return false;
  }

  console.log("\n=== Precision Analysis Details ===");
  const data = analysisResult.data;
  console.log(`Status:           ${data.status}`);
  console.log(`Latency:          ${formatMs(analysisResult.latencyMs)}`);
  console.log(`Model:            ${analysisResult.model}`);
  console.log(`Confidence:       ${data.confidence.toFixed(2)} (threshold: ${options.threshold})`);
  console.log(
    `Visible objects:  ${data.visibleObjects.length > 0 ? data.visibleObjects.join(", ") : "(none)"}`,
  );

  if (data.status === "ok") {
    console.log(`Subject noun:     ${data.subjectNoun}`);
    console.log(`Context match:    ${data.contextMatch}`);
    console.log(`Description:      ${data.description}`);
    console.log(`Espresso prompt:  ${data.espressoPrompt}`);
    console.log(`Fallback prompt:  ${data.fallbackEspressoPrompt}`);
    console.log(`Tavily query:     ${data.tavilyQuery}`);
    console.log(
      `Espresso request: labels=${String(data.espressoRequest.labels)}, photo=${String(data.espressoRequest.photo)}, language="${data.espressoRequest.language}"`,
    );
  } else {
    console.log(`Retake reason:    ${data.retakeReason}`);
    console.log(`Retake message:   ${data.retakeMessage}`);
  }

  if (quickError) {
    console.log("\n=== Quick Reaction Error ===");
    console.log(`Model:            ${resolvedQuickModel}`);
    console.log(`Error:            ${quickError}`);
  }

  let hasRuntimeFailure = Boolean(quickError);
  if (options.espresso) {
    if (data.status === "ok") {
      const outcome = await runEspressoAndSave(
        data.espressoRequest,
        options.outDir,
        sanitizeFilenameStem(loaded.stem, "output"),
      );
      printEspressoOutcome(outcome);
      if (outcome.status === "failed") {
        hasRuntimeFailure = true;
      }
    } else {
      printEspressoOutcome({
        status: "skipped",
        reason: `analysis returned status="${data.status}" (${data.retakeReason})`,
      });
    }
  }

  return !hasRuntimeFailure;
}

// ============================================================================
// Batch Manifest Mode
// ============================================================================

async function runBatchManifestMode(options: CliOptions): Promise<boolean> {
  if (!options.manifestPath) {
    throw new CliUsageError("Missing --manifest <path>.");
  }

  const { resolvedManifestPath, manifestDir, entries } = await loadManifestFile(
    options.manifestPath,
  );

  // Pre-load & validate all image files before spending API credits
  const loadedEntries: Array<{ entry: ManifestEntry; image: LoadedImage }> = [];
  const preloadErrors: string[] = [];
  for (const entry of entries) {
    const resolvedFile = path.resolve(manifestDir, entry.file);
    try {
      const image = await loadImageFile(resolvedFile);
      loadedEntries.push({ entry, image });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      preloadErrors.push(`  - [${entry.id}] ${message}`);
    }
  }

  if (preloadErrors.length > 0) {
    throw new CliRuntimeError(
      `Manifest pre-flight image check failed (${preloadErrors.length} error(s)):\n${preloadErrors.join("\n")}`,
    );
  }

  assertRequiredApiKeys(options);

  const {
    precisionDeps,
    resolvedPrecisionModel,
    quickDeps,
    resolvedQuickModel,
  } = resolveRunModels(options);

  console.log("=== Batch Vision Benchmark ===");
  console.log(`Manifest:     ${resolvedManifestPath} (${entries.length} photo(s))`);
  console.log(`Model:        ${resolvedPrecisionModel}`);
  if (options.quick) {
    const splitNote =
      resolvedQuickModel !== resolvedPrecisionModel
        ? options.quickModel
          ? " (split override)"
          : " (split default)"
        : " (same as precision)";
    console.log(`Quick model:  ${resolvedQuickModel}${splitNote}`);
  }
  console.log(`Threshold:    ${options.threshold}`);
  console.log(
    `Modes:        precision${options.quick ? " + quick (parallel)" : ""}${options.espresso ? ` + espresso -> ${path.resolve(options.outDir)}` : ""}`,
  );
  console.log("");

  const reports: BatchItemReport[] = [];
  const usedStems = new Set<string>();

  for (let i = 0; i < loadedEntries.length; i += 1) {
    const { entry, image } = loadedEntries[i];
    const progressPrefix = `[${i + 1}/${loadedEntries.length}] ${entry.id}`;

    let quickResult: QuickPhotoReactionResult | undefined;
    let quickError: string | undefined;
    let analysisResult: AnalyzeRealWorldImageResult | undefined;
    let analysisError: string | undefined;

    if (options.quick) {
      const [quickSettled, analysisSettled] = await Promise.allSettled([
        generateQuickPhotoReaction(
          { imageBase64: image.imageBase64, mimeType: image.mimeType },
          quickDeps,
        ),
        analyzeRealWorldImage(
          {
            imageBase64: image.imageBase64,
            mimeType: image.mimeType,
            context: entry.context,
            retakeThreshold: options.threshold,
          },
          precisionDeps,
        ),
      ]);

      if (quickSettled.status === "fulfilled") {
        quickResult = quickSettled.value;
      } else {
        quickError =
          quickSettled.reason instanceof Error
            ? quickSettled.reason.message
            : String(quickSettled.reason);
      }

      if (analysisSettled.status === "fulfilled") {
        analysisResult = analysisSettled.value;
      } else {
        analysisError =
          analysisSettled.reason instanceof Error
            ? analysisSettled.reason.message
            : String(analysisSettled.reason);
      }
    } else {
      try {
        analysisResult = await analyzeRealWorldImage(
          {
            imageBase64: image.imageBase64,
            mimeType: image.mimeType,
            context: entry.context,
            retakeThreshold: options.threshold,
          },
          precisionDeps,
        );
      } catch (err) {
        analysisError = err instanceof Error ? err.message : String(err);
      }
    }

    let espressoOutcome: EspressoOutcome | undefined;
    if (options.espresso) {
      if (analysisResult?.data.status === "ok") {
        const baseStem = sanitizeFilenameStem(entry.id, `photo-${i + 1}`);
        let uniqueStem = baseStem;
        let suffix = 2;
        while (usedStems.has(uniqueStem)) {
          uniqueStem = `${baseStem}-${suffix}`;
          suffix += 1;
        }
        usedStems.add(uniqueStem);

        espressoOutcome = await runEspressoAndSave(
          analysisResult.data.espressoRequest,
          options.outDir,
          uniqueStem,
        );
      } else {
        const reason = analysisError
          ? "analyzer failed"
          : `retake_needed (${analysisResult?.data.status === "retake_needed" ? analysisResult.data.retakeReason : "unknown"})`;
        espressoOutcome = { status: "skipped", reason };
      }
    }

    reports.push({
      entry,
      resolvedFile: image.resolvedPath,
      quickResult,
      quickError,
      analysisResult,
      analysisError,
      espressoOutcome,
    });

    const parts: string[] = [];
    if (analysisResult) {
      if (analysisResult.data.status === "ok") {
        parts.push(
          `ok ("${analysisResult.data.subjectNoun}", conf=${analysisResult.data.confidence.toFixed(2)}, ${formatMs(analysisResult.latencyMs)})`,
        );
      } else {
        parts.push(
          `retake (${analysisResult.data.retakeReason}, conf=${analysisResult.data.confidence.toFixed(2)}, ${formatMs(analysisResult.latencyMs)})`,
        );
      }
    } else {
      parts.push(`analyzer ERROR: ${analysisError ?? "unknown"}`);
    }

    if (options.quick) {
      if (quickResult) {
        parts.push(`quick=${formatMs(quickResult.latencyMs)}`);
      } else {
        parts.push(`quick ERROR`);
      }
    }

    if (espressoOutcome) {
      if (espressoOutcome.status === "first_attempt") {
        parts.push(
          `espresso=1st (${espressoOutcome.labelCount} labels, ${formatMs(espressoOutcome.result.latencyMs)})`,
        );
      } else if (espressoOutcome.status === "fallback_recovered") {
        parts.push(
          `espresso=fallback (${espressoOutcome.labelCount} labels, ${formatMs(espressoOutcome.result.latencyMs)})`,
        );
      } else if (espressoOutcome.status === "failed") {
        parts.push(`espresso=FAILED`);
      } else {
        parts.push(`espresso=skipped`);
      }
    }

    console.log(`${progressPrefix} -> ${parts.join(" | ")}`);
  }

  printBatchReviewTables(reports, options);
  printBatchScorecard(reports, options);

  const hasRuntimeErrors = reports.some(
    (report) =>
      Boolean(report.analysisError) ||
      Boolean(report.quickError) ||
      report.espressoOutcome?.status === "failed",
  );
  return !hasRuntimeErrors;
}

function printBatchReviewTables(
  reports: readonly BatchItemReport[],
  options: CliOptions,
): void {
  console.log("\n=== Per-Photo Review Table ===");

  const headers = [
    "ID",
    "Status",
    "Expected",
    "Subject / Retake",
    "Ctx Match",
    "Conf",
    "Espresso Prompt",
  ];
  if (options.quick) {
    headers.push("Quick");
  }
  headers.push("Analyze");
  if (options.espresso) {
    headers.push("F13 Espresso");
  }

  const rows: string[][] = reports.map((report) => {
    const expectedLabel = report.entry.expectRetake
      ? "[retake]"
      : report.entry.expectedSubject ?? "-";

    let statusCell = "error";
    let subjectCell = truncateText(report.analysisError ?? "error", 28);
    let contextMatchCell = "-";
    let confCell = "-";
    let promptCell = "-";
    let analyzeMsCell = "ERR";

    if (report.analysisResult) {
      analyzeMsCell = formatMs(report.analysisResult.latencyMs);
      const data = report.analysisResult.data;
      confCell = data.confidence.toFixed(2);
      if (data.status === "ok") {
        statusCell = "ok";
        subjectCell = truncateText(data.subjectNoun, 28);
        contextMatchCell = data.contextMatch;
        promptCell = truncateText(data.espressoPrompt, 34);
      } else {
        statusCell = "retake";
        subjectCell = `[${data.retakeReason}]`;
      }
    }

    const row = [
      report.entry.id,
      statusCell,
      truncateText(expectedLabel, 22),
      subjectCell,
      contextMatchCell,
      confCell,
      promptCell,
    ];

    if (options.quick) {
      row.push(report.quickResult ? formatMs(report.quickResult.latencyMs) : "ERR");
    }
    row.push(analyzeMsCell);

    if (options.espresso) {
      const outcome = report.espressoOutcome;
      if (!outcome || outcome.status === "skipped") {
        row.push("skipped");
      } else if (outcome.status === "first_attempt") {
        row.push(`1st (${outcome.labelCount} lbls)`);
      } else if (outcome.status === "fallback_recovered") {
        row.push(`fallback (${outcome.labelCount} lbls)`);
      } else {
        row.push("FAILED");
      }
    }

    return row;
  });

  console.log(renderTable(headers, rows));

  // Side-by-side Intended Subject Review (untruncated details for manual grading)
  const readableReports = reports.filter((report) => !report.entry.expectRetake);
  if (readableReports.length > 0) {
    console.log("\n=== Intended Subject Review (Readable Photos) ===");
    const reviewHeaders = [
      "ID",
      "Expected Subject",
      "Actual Subject",
      "Context Match",
      "Conf",
      "Espresso Prompt",
    ];
    if (options.quick) {
      reviewHeaders.push("Quick Reaction");
    }

    const reviewRows: string[][] = readableReports.map((report) => {
      const data = report.analysisResult?.data;
      const actualSubject =
        data?.status === "ok"
          ? data.subjectNoun
          : data?.status === "retake_needed"
            ? `FALSE RETAKE (${data.retakeReason})`
            : `ERROR: ${report.analysisError ?? "unknown"}`;
      const contextMatch = data?.status === "ok" ? data.contextMatch : "-";
      const conf = data ? data.confidence.toFixed(2) : "-";
      const espressoPrompt = data?.status === "ok" ? data.espressoPrompt : "-";

      const row = [
        report.entry.id,
        report.entry.expectedSubject ?? "(not specified)",
        actualSubject,
        contextMatch,
        conf,
        espressoPrompt,
      ];
      if (options.quick) {
        row.push(
          report.quickResult
            ? `[${report.quickResult.data.roughTopic}] ${report.quickResult.data.spokenReaction}`
            : `ERROR: ${report.quickError ?? "unknown"}`,
        );
      }
      return row;
    });

    console.log(renderTable(reviewHeaders, reviewRows));
  }
}

function printBatchScorecard(
  reports: readonly BatchItemReport[],
  options: CliOptions,
): void {
  console.log("\n=== Aggregate PRD Scorecard ===");

  // 1. Quick reaction latency (PRD target: <= 1500 ms)
  if (options.quick) {
    const quickLatencies = reports
      .map((r) => r.quickResult?.latencyMs)
      .filter((ms): ms is number => ms !== undefined);
    const qP50 = computePercentile(quickLatencies, 50);
    const qP95 = computePercentile(quickLatencies, 95);
    const qErrors = reports.filter((r) => Boolean(r.quickError)).length;

    if (qP50 !== undefined && qP95 !== undefined) {
      const verdict = qP95 <= QUICK_LATENCY_TARGET_MS ? "PASS" : "FAIL";
      console.log(
        `Quick reaction latency:      p50 = ${formatMs(qP50)} | p95 = ${formatMs(qP95)} (n=${quickLatencies.length}${qErrors > 0 ? `, errors=${qErrors}` : ""})  [target <= ${QUICK_LATENCY_TARGET_MS} ms: ${verdict}]`,
      );
    } else {
      console.log(
        `Quick reaction latency:      n/a (0 succeeded, ${qErrors} error(s))  [target <= ${QUICK_LATENCY_TARGET_MS} ms: FAIL]`,
      );
    }
  } else {
    console.log("Quick reaction latency:      skipped (pass --quick to benchmark)");
  }

  // 2. Precision analyzer latency
  const analyzeLatencies = reports
    .map((r) => r.analysisResult?.latencyMs)
    .filter((ms): ms is number => ms !== undefined);
  const aP50 = computePercentile(analyzeLatencies, 50);
  const aP95 = computePercentile(analyzeLatencies, 95);
  const aErrors = reports.filter((r) => Boolean(r.analysisError)).length;

  if (aP50 !== undefined && aP95 !== undefined) {
    console.log(
      `Precision analyzer latency:  p50 = ${formatMs(aP50)} | p95 = ${formatMs(aP95)} (n=${analyzeLatencies.length}${aErrors > 0 ? `, errors=${aErrors}` : ""})`,
    );
  } else {
    console.log(
      `Precision analyzer latency:  n/a (0 succeeded, ${aErrors} error(s))`,
    );
  }

  // 3. Unusable photo retake rate (PRD target: 100%) + false-retake count
  const expectRetakeReports = reports.filter((r) => r.entry.expectRetake === true);
  const readableReports = reports.filter((r) => r.entry.expectRetake !== true);

  const caughtRetakes = expectRetakeReports.filter(
    (r) => r.analysisResult?.data.status === "retake_needed",
  ).length;
  const falseRetakes = readableReports.filter(
    (r) => r.analysisResult?.data.status === "retake_needed",
  ).length;

  if (expectRetakeReports.length > 0) {
    const retakePct = (caughtRetakes / expectRetakeReports.length) * 100;
    const verdict = retakePct >= UNUSABLE_RETAKE_TARGET_PCT ? "PASS" : "FAIL";
    console.log(
      `Unusable photo retake rate:  ${caughtRetakes}/${expectRetakeReports.length} (${formatPct(caughtRetakes, expectRetakeReports.length)})  [target ${UNUSABLE_RETAKE_TARGET_PCT}%: ${verdict}]`,
    );
  } else {
    console.log(
      `Unusable photo retake rate:  n/a (no entries with expectRetake: true in manifest)`,
    );
  }
  console.log(
    `False retakes (readable):    ${falseRetakes}/${readableReports.length} (${formatPct(falseRetakes, readableReports.length)})`,
  );

  // 4. Intended subject review (PRD target: >= 90%, manual review)
  const expectedSubjectReports = readableReports.filter(
    (r) => typeof r.entry.expectedSubject === "string" && r.entry.expectedSubject.trim().length > 0,
  );
  const looseMatchedCount = expectedSubjectReports.filter((r) => {
    const expected = r.entry.expectedSubject ?? "";
    return (
      r.analysisResult?.data.status === "ok" &&
      isLooseSubjectMatch(expected, r.analysisResult.data.subjectNoun)
    );
  }).length;
  const readableOkCount = readableReports.filter(
    (r) => r.analysisResult?.data.status === "ok",
  ).length;

  if (expectedSubjectReports.length > 0) {
    console.log(
      `Intended subject review:     ${readableOkCount}/${readableReports.length} ok | heuristic text match ${looseMatchedCount}/${expectedSubjectReports.length} (${formatPct(looseMatchedCount, expectedSubjectReports.length)}) — verify table above (PRD target >= 90%)`,
    );
  } else {
    console.log(
      `Intended subject review:     ${readableOkCount}/${readableReports.length} readable photos returned status="ok" (add "expectedSubject" for side-by-side comparison; PRD target >= 90%)`,
    );
  }

  // 5. First-attempt F13 Espresso acceptance rate (PRD target: >= 95%)
  if (options.espresso) {
    const firstAttempt = reports.filter(
      (r) => r.espressoOutcome?.status === "first_attempt",
    ).length;
    const fallbackRecovered = reports.filter(
      (r) => r.espressoOutcome?.status === "fallback_recovered",
    ).length;
    const failed = reports.filter(
      (r) => r.espressoOutcome?.status === "failed",
    ).length;
    const skipped = reports.filter(
      (r) => !r.espressoOutcome || r.espressoOutcome.status === "skipped",
    ).length;
    const attempted = firstAttempt + fallbackRecovered + failed;

    if (attempted > 0) {
      const firstPct = (firstAttempt / attempted) * 100;
      const verdict = firstPct >= ESPRESSO_FIRST_ATTEMPT_TARGET_PCT ? "PASS" : "FAIL";
      console.log(
        `F13 Espresso 1st-attempt:    ${firstAttempt}/${attempted} (${formatPct(firstAttempt, attempted)}) | fallback-recovered: ${fallbackRecovered} | failed: ${failed} | skipped: ${skipped}  [target >= ${ESPRESSO_FIRST_ATTEMPT_TARGET_PCT}%: ${verdict}]`,
      );

      const labelCounts = reports
        .map((r) =>
          r.espressoOutcome &&
          (r.espressoOutcome.status === "first_attempt" ||
            r.espressoOutcome.status === "fallback_recovered")
            ? r.espressoOutcome.labelCount
            : undefined,
        )
        .filter((count): count is number => count !== undefined);

      if (labelCounts.length > 0) {
        const avgLabels =
          labelCounts.reduce((sum, count) => sum + count, 0) / labelCounts.length;
        console.log(
          `F13 SVG artifacts saved:     ${labelCounts.length} SVG(s) in ${path.resolve(options.outDir)} (avg ${avgLabels.toFixed(1)} labels/SVG)`,
        );
      }
    } else {
      console.log(
        `F13 Espresso 1st-attempt:    n/a (0 attempted, ${skipped} skipped)`,
      );
    }
  } else {
    console.log("F13 Espresso 1st-attempt:    skipped (pass --espresso to evaluate F13)");
  }

  // Runtime errors detail (if any)
  const runtimeErrors: string[] = [];
  for (const report of reports) {
    if (report.quickError) {
      runtimeErrors.push(`  - [${report.entry.id}] quick reaction: ${report.quickError}`);
    }
    if (report.analysisError) {
      runtimeErrors.push(`  - [${report.entry.id}] analyzer: ${report.analysisError}`);
    }
    if (report.espressoOutcome?.status === "failed") {
      runtimeErrors.push(`  - [${report.entry.id}] espresso: ${report.espressoOutcome.error}`);
    }
  }
  if (runtimeErrors.length > 0) {
    console.log(`\n=== Runtime Errors (${runtimeErrors.length}) ===`);
    console.log(runtimeErrors.join("\n"));
  }
}

// ============================================================================
// Entrypoint
// ============================================================================

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));

  if (options.help) {
    printUsage();
    return;
  }

  const ok =
    options.mode === "batch"
      ? await runBatchManifestMode(options)
      : await runSinglePhotoMode(options);

  if (!ok) {
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  if (err instanceof CliUsageError) {
    console.error(`Error: ${err.message}\n`);
    printUsage();
    process.exitCode = 1;
    return;
  }
  if (err instanceof CliRuntimeError) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Unexpected error: ${message}`);
  process.exitCode = 1;
});
