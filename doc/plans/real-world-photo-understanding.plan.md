# Implementation Plan: Standalone Real-World Photo Understanding & Quick Reaction Unit

> **Source PRD:** [real-world-photo-understanding.prd.md](../prds/real-world-photo-understanding.prd.md) (Covers Milestones 1 & 2)  
> **Partner Contracts:** [f13-espresso-api.pdf](../f13-espresso-api.pdf) · [SPEC.md](../spec/SPEC.md)  
> **Status:** Ready to implement

---

## 1. Objective & Isolation Boundary

Build and independently verify the **Real-World Photo Understanding & Quick Reaction** capability as a self-contained server module before wiring it into the WebSocket, voice, and frontend pipeline.

### Architectural Flow of This Unit

```text
Photo (base64 JPEG / PNG / WebP) + optional child context
  ├──► generateQuickPhotoReaction(input, deps?)
  │        Lightweight (~0.5–1.5s), photo-only, tiny output budget
  │        → { roughTopic, spokenReaction }
  │        → Eliminates silent dead air immediately for TTS
  │
  └──► analyzeRealWorldImage(input, deps?)
           Precision structured extraction + optional context disambiguation
           → status: "retake_needed" { retakeReason, retakeMessage, confidence, visibleObjects }
           → OR status: "ok" { subjectNoun, description, espressoPrompt,
                               fallbackEspressoPrompt, contextMatch, confidence,
                               visibleObjects, tavilyQuery, espressoRequest }
           → Feeds F13 Espresso (labels: true, photo: true, language: "en")
```

### In Scope (This Standalone Build)
- Pure, zero-Fastify, zero-WebSocket TypeScript module (`server/src/image-analyzer.ts`) with injectable Gemini dependencies.
- Offline Vitest unit test suite (`server/src/image-analyzer.test.ts`), runnable with zero API keys via `npm test -w server`.
- Live CLI test & batch benchmark harness (`server/src/scripts/test-image-analyzer.ts`), runnable via `npm run test:vision -w server`, to evaluate real-world photos against all 4 PRD success metrics.

### Explicitly Out of Scope / Deferred
- Multi-language support beyond English (explicitly out of scope for v1 in the PRD; `espressoRequest.language` is fixed to `"en"`).
- Storing `lastImage` on `ConnectionState` and updating `/ws` (`image.capture`, `text.query`, ASR handoff) in `server/src/index.ts` (Phase 2 — PRD Milestone 3).
- Adding or updating WebSocket message schemas in `shared/src/protocol.ts` (Phase 2).
- Connecting Gradium TTS, Tavily fan-out, and frontend retake/reaction UI (Phase 2).
- Standalone HTTP endpoints (redundant with the CLI harness and avoids exposing unauthenticated API-credit-burning routes on Cloud Run).

---

## 2. File Map

Zero changes to `server/src/index.ts`, `server/src/clients/espresso.ts`, `shared/`, or `client/`.

| File | Action | Purpose |
|---|---|---|
| `server/src/image-analyzer.ts` | **Create** | Core standalone unit: Zod schemas, prompt builders, `sanitizeEspressoPrompt`, `analyzeRealWorldImage`, `generateQuickPhotoReaction`, and DI interface. |
| `server/src/image-analyzer.test.ts` | **Create** | Offline Vitest unit tests (colocated to match `server/src/svg-inspector.test.ts`) covering prompt builders, sanitization, Zod input validation, retake threshold gating, and mocked Gemini flows. |
| `server/src/scripts/test-image-analyzer.ts` | **Create** | Live CLI runner supporting single-photo inspection (`--quick`, `--context`, `--espresso`, `--out`, `--model`, `--threshold`) and batch manifest benchmarking (`--manifest`) against all 4 PRD success metrics. |
| `server/package.json` | **Edit** | Add `"test:vision": "tsx --env-file-if-exists=../.env src/scripts/test-image-analyzer.ts"` (Vitest `"test"` script is handled by the Vitest setup branch). |

---

## 3. Core Module Specification (`server/src/image-analyzer.ts`)

### 3.1 Dependency Injection & Model Resolution

```ts
export interface ImageAnalyzerDeps {
  /** Structural subset of GoogleGenAI["models"]["generateContent"] for offline mocking */
  generateContent?: (params: {
    model: string;
    contents: unknown;
    config?: Record<string, unknown>;
  }) => Promise<{ text?: string }>;
  /** Explicit model override for A/B latency benchmarking (defaults to getModelForStage("vision")) */
  model?: string;
}
```

- Default client uses `new GoogleGenAI({ apiKey: config.GEMINI_API_KEY })` from `@google/genai` (never `@google/generative-ai`).
- Default model resolves via `getModelForStage("vision")` in `server/src/config.ts`.
- Throws a clear error if `deps.generateContent` is omitted and `GEMINI_API_KEY` is unset.

### 3.2 Input Validation (Zod)

Keep validation idiomatic to the rest of the repo — one Zod schema plus decoded size check:
- `mimeType`: `z.enum(["image/jpeg", "image/png", "image/webp"])`
- `imageBase64`: non-empty valid base64 string whose decoded byte length satisfies `0 < bytes <= MAX_IMAGE_BYTES` (6 MB, imported from `@curious-minds/shared`).
- `context`: optional string, trimmed (blank coerced to `undefined`), max `MAX_TEXT_LENGTH` (1,000 chars, imported from `@curious-minds/shared`).
- `retakeThreshold`: optional number in `[0, 1]`, defaulting to `0.45`.

### 3.3 Deterministic Prompt Sanitizer

**`sanitizeEspressoPrompt(raw: string, fallbackSubject?: string): string`**
- Strips surrounding quotes, newlines, leading conversational prefixes (`"please draw"`, `"draw me"`, `"draw"`, `"show me"`, `"a picture of"`, `"an illustration of"`, `"tell me about"`), trailing punctuation (`.`, `!`, `?`), and collapses repeated whitespace.
- Caps length at 160 characters (well below F13's 8,000-char limit) to keep single-object prompts concise and 422-safe.
- Falls back to sanitized `fallbackSubject` if stripping leaves an empty string.

### 3.4 Function 1: `analyzeRealWorldImage(input, deps?)`

**Input:**
```ts
export interface AnalyzeRealWorldImageInput {
  imageBase64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  context?: string;
  retakeThreshold?: number; // default 0.45
  signal?: AbortSignal;
}
```

**Output (Discriminated Union — prevents invalid empty-subject states on unreadable photos):**
```ts
export const RetakeReasonSchema = z.enum([
  "blurry",
  "too_dark",
  "occluded",
  "no_object",
  "unrecognizable",
]);

export const ContextMatchSchema = z.enum([
  "not_provided",
  "exact_match",
  "closest_match",
  "fallback_to_main",
]);

export interface EspressoIllustrationRequest {
  prompt: string;          // sanitized espressoPrompt
  fallbackPrompt: string;  // sanitized fallbackEspressoPrompt
  labels: true;
  photo: true;
  language: "en";
}

export type RealWorldSubjectAnalysis =
  | {
      status: "retake_needed";
      retakeReason: z.infer<typeof RetakeReasonSchema>;
      retakeMessage: string;     // Warm, encouraging child-friendly guidance
      confidence: number;        // 0..1
      visibleObjects: string[];  // Empty or partial list if anything was glimpsed
    }
  | {
      status: "ok";
      subjectNoun: string;            // Clean canonical real-world noun (e.g. "red bicycle")
      description: string;            // Factual color, shape, view/pose, 2–4 visible parts
      espressoPrompt: string;         // Single-object F13-ready visual noun phrase (sanitized)
      fallbackEspressoPrompt: string; // Simpler 2–4 word concrete noun for 422 recovery (sanitized)
      contextMatch: z.infer<typeof ContextMatchSchema>;
      confidence: number;             // 0..1
      visibleObjects: string[];       // Up to 5 prominent items (aids cluttered-scene selection)
      tavilyQuery: string;            // Concise kid-friendly fun-facts search query
      espressoRequest: EspressoIllustrationRequest;
    };

export interface AnalyzeRealWorldImageResult {
  data: RealWorldSubjectAnalysis;
  model: string;
  latencyMs: number;
}
```

**Prompt Design (`buildRealWorldObjectPrompt(context?: string)`):**
- **Scope:** Real-world physical objects (everyday items, machines, vehicles, animals, plants, foods, tools, toys). Select **one** concrete foreground subject.
- **Cluttered-scene grounding:** List up to 5 `visibleObjects` first to ground selection before choosing the single target subject (mitigates PRD Risk #2 under `thinkingBudget: 0`).
- **Context disambiguation rules:**
  - `context` omitted → pick the prominent foreground real-world object (`contextMatch: "not_provided"`).
  - `context` directly names a visible object → pick it (`contextMatch: "exact_match"`).
  - `context` loosely describes a visible object (e.g. *"that shiny wheel thing"*) → pick the closest visible match (`contextMatch: "closest_match"`).
  - `context` refers to something not in the photo → fall back to the main foreground object (`contextMatch: "fallback_to_main"`).
- **F13 Espresso phrasing rules (per `doc/f13-espresso-api.pdf`):**
  - `espressoPrompt`: one concrete drawable noun phrase with optional color, pose, or view (`"a red bicycle, side view"`, `"an espresso machine"`, `"a blue running shoe"`). No conversational words, no multi-object scenes, no hands or backgrounds.
  - `fallbackEspressoPrompt`: stripped-down 2–4 word concrete noun (`"a bicycle"`, `"a coffee machine"`, `"a running shoe"`) for automatic `422 unsupported_request` retry.
- **Unreadable photo detection & deterministic gate:**
  - Raw Gemini schema allows empty strings on subject fields when `isReadable: false`, avoiding parse failures on pitch-black or severely blurry photos.
  - Module enforces: `const needsRetake = !raw.isReadable || raw.confidence < retakeThreshold || sanitizedPrompt.length === 0`.
  - When `needsRetake` is true, returns `{ status: "retake_needed", ... }` with a guaranteed warm kid-friendly `retakeMessage` (using a default fallback if omitted) and a valid `retakeReason` (defaulting to `"unrecognizable"`).
- **Gemini request config:**
  - `responseMimeType: "application/json"`
  - `responseJsonSchema: REAL_WORLD_ANALYSIS_JSON_SCHEMA`
  - `thinkingConfig: { thinkingBudget: 0 }`
  - `temperature: 0.2`
  - `abortSignal: input.signal`

### 3.5 Function 2: `generateQuickPhotoReaction(input, deps?)`

**Input:**
```ts
export interface QuickPhotoReactionInput {
  imageBase64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  signal?: AbortSignal;
}
```

**Output:**
```ts
export interface QuickPhotoReaction {
  roughTopic: string;      // 1–3 word broad category (e.g. "cool machine", "animal", "mystery find")
  spokenReaction: string;  // 1 short playful English sentence (<= 16 words) safe for immediate TTS
}

export interface QuickPhotoReactionResult {
  data: QuickPhotoReaction;
  model: string;
  latencyMs: number;
}
```

**Prompt & Config Design (`buildQuickReactionPrompt()`):**
- Minimal token count for lowest time-to-first-voice (PRD target: `≤ 1.5s`).
- Instructs the model to react warmly for a 5–10 year old using **broad, low-commitment phrasing** so it never contradicts the precision analyzer (mitigates PRD Risk #1).
- Handles dark/blurry/ambiguous photos playfully (e.g. *"Ooh, a mystery photo! Let me squint really closely at that!"*).
- **Gemini request config:**
  - `responseMimeType: "application/json"`
  - `responseJsonSchema: QUICK_REACTION_JSON_SCHEMA`
  - `thinkingConfig: { thinkingBudget: 0 }`
  - `maxOutputTokens: 120` *(keeps output tiny while preventing mid-JSON truncation)*
  - `temperature: 0.6`
  - `abortSignal: input.signal`

---

## 4. Independent Testing & Evaluation Plan

### Tier 1: Offline Unit Tests (`server/src/image-analyzer.test.ts`)
Written in **Vitest** (`describe`, `it`, `expect`, `vi`) and run via `npm test -w server` (zero network calls, zero API keys):

1. **Prompt Builders**
   - `buildRealWorldObjectPrompt()` without context specifies foreground selection and `not_provided`.
   - `buildRealWorldObjectPrompt("the red mug")` injects context and disambiguation rules.
   - `buildQuickReactionPrompt()` enforces short, playful, broad phrasing.
2. **Deterministic Sanitizer**
   - `sanitizeEspressoPrompt` strips conversational prefixes (`"Please draw a red bicycle."` → `"a red bicycle"`), quotes, newlines, excessive length (>160 chars), and falls back to `fallbackSubject` when stripped to empty.
3. **Zod Input Validation**
   - Rejects unsupported MIME (`image/gif`), empty base64, invalid base64, decoded size > 6 MB, context > 1,000 chars, and out-of-range `retakeThreshold`.
4. **Mocked Gemini Flows**
   - Single clear foreground object (no context) → `status: "ok"`, `contextMatch: "not_provided"`, sanitized `espressoRequest` (`labels: true`, `photo: true`, `language: "en"`).
   - Cluttered scene + matching context → `contextMatch: "exact_match"` / `"closest_match"`.
   - Cluttered scene + unmatched context → `contextMatch: "fallback_to_main"`.
   - Unreadable photo (`isReadable: false`, empty subject strings from model) → cleanly parses and returns `status: "retake_needed"` with default `retakeMessage` when omitted (no Zod crash).
   - Threshold boundary (`isReadable: true`, `confidence: 0.4`) → returns `status: "ok"` at `retakeThreshold: 0.35`, `status: "retake_needed"` at `retakeThreshold: 0.45`.
   - Quick reaction → verifies `thinkingBudget: 0`, `maxOutputTokens: 120`, 2-field output shape, and clean error on empty/malformed JSON.

### Tier 2: Live CLI Test & Benchmark Runner (`server/src/scripts/test-image-analyzer.ts`)
Run via `npm run test:vision -w server -- ...` (auto-loads root `.env` via `tsx --env-file-if-exists=../.env`):

1. **Single-Photo Mode:**
   ```bash
   npm run test:vision -w server -- ./path/to/photo.jpg \
     [--context "the shiny metal part"] \
     [--quick] \
     [--espresso] \
     [--out ./tmp/vision-out] \
     [--model gemini-3.8-flash] \
     [--threshold 0.45]
   ```
   - Auto-detects MIME from file extension (`.jpg`/`.jpeg`, `.png`, `.webp`) and base64-encodes the file.
   - With `--quick`, runs `generateQuickPhotoReaction` and `analyzeRealWorldImage` in parallel and prints both outputs and latencies side-by-side.
   - With `--espresso` (when `status === "ok"`), calls `generateEspressoIllustration` from `server/src/clients/espresso.ts` with `simplifyPrompt: async () => data.espressoRequest.fallbackPrompt`. Detects first-attempt acceptance vs. 422 fallback recovery directly via `result.promptUsed === data.espressoRequest.prompt`, saves `<stem>.svg` and `<stem>.png` to `--out`, and prints extracted SVG label count via `inspectSvgReadOnly`.

2. **Batch Manifest Benchmark Mode** *(directly evaluates all 4 PRD Success Metrics)*:
   ```bash
   npm run test:vision -w server -- --manifest ./path/to/manifest.json [--quick] [--espresso] [--threshold 0.45]
   ```
   - Manifest JSON shape:
     ```json
     [
       { "id": "bike-clear", "file": "./photos/bike.jpg", "expectedSubject": "bicycle" },
       { "id": "desk-mug", "file": "./photos/desk.jpg", "context": "the yellow cup", "expectedSubject": "mug" },
       { "id": "dark-lens", "file": "./photos/dark.jpg", "expectRetake": true }
     ]
     ```
   - Outputs a per-photo table and aggregate PRD scorecard:
     - **Quick reaction latency:** p50 / p95 ms *(PRD target: `≤ 1500 ms`)*
     - **Precision analyzer latency:** p50 / p95 ms *(answers PRD Open Question #2)*
     - **Unusable photo retake rate:** `%` on `expectRetake: true` photos + false-retake count on readable photos *(PRD target: `100%`, tunes PRD Open Question #1)*
     - **Intended subject review:** side-by-side `expectedSubject` vs `subjectNoun`, `contextMatch`, `espressoPrompt`, `confidence` *(PRD target: `≥ 90%`)*
     - **First-attempt F13 Espresso acceptance rate:** first-try vs fallback-recovered vs failed via `promptUsed` *(PRD target: `≥ 95%`, when `--espresso` is passed)*

### Tier 3: Repo Verification Gate
Run from repository root:
```bash
npm run typecheck
npm run build
npm test -w server
```

---

## 5. Sequenced Implementation Tasks (Thread-Ready Handoff)

Each task is scoped so an independent thread/worktree can execute and verify it with zero overlapping file edits within a wave.

```text
Wave 1 (Active)
  ├── Task 0: Vitest test runner setup (DONE — merged in 340194f)
  └── Task 1: Core module (server/src/image-analyzer.ts)

Wave 2 (Parallel — after Task 1 merges to main)
  ├── Task 2: Offline Vitest unit tests (server/src/image-analyzer.test.ts)
  └── Task 3: Live CLI & batch benchmark runner (server/src/scripts/test-image-analyzer.ts)

Wave 3 (Validation gate — before Phase 2 / Milestone 3 integration)
  └── Task 4: Live real-world photo benchmark & prompt/threshold tuning
```

---

### Task 1: Core Image Analyzer Module
- **Branch / Base:** `feat/image-analyzer-core` from `main`
- **Depends on:** Nothing
- **Files owned:** `server/src/image-analyzer.ts` *(create only — touch no other files)*
- **Deliverables:**
  - Implement all schemas, types, prompt builders, sanitizer, and functions specified in §3:
    - `AnalyzeRealWorldImageInput`, `QuickPhotoReactionInput`, `ImageAnalyzerDeps`
    - `RetakeReasonSchema`, `ContextMatchSchema`, `EspressoIllustrationRequest`, `RealWorldSubjectAnalysis` (discriminated union `"ok" | "retake_needed"`), `QuickPhotoReaction`
    - `sanitizeEspressoPrompt(raw, fallbackSubject?)`
    - `buildRealWorldObjectPrompt(context?)` & `buildQuickReactionPrompt()`
    - `analyzeRealWorldImage(input, deps?)` (Zod input check + `MAX_IMAGE_BYTES`, Gemini structured JSON with `thinkingBudget: 0`, `temperature: 0.2`, deterministic retake gate defaulting `retakeThreshold = 0.45`, fixed `language: "en"`)
    - `generateQuickPhotoReaction(input, deps?)` (Zod input check, Gemini structured JSON with `thinkingBudget: 0`, `maxOutputTokens: 120`, `temperature: 0.6`)
  - Strictly follow `AGENTS.md` §3 & §6.1 (`@google/genai`, `getModelForStage("vision")`, strict TypeScript, no `any`).
- **Done when:**
  - `npm run typecheck`, `npm run build`, and `npm test` pass cleanly with zero warnings/errors.
  - All exported symbols match §3 so Tasks 2 & 3 compile cleanly against them.

---

### Task 2: Offline Vitest Unit Tests
- **Branch / Base:** `test/image-analyzer-unit` from `main` *(after Task 1 merges)*
- **Depends on:** Task 1 (`server/src/image-analyzer.ts`)
- **Files owned:** `server/src/image-analyzer.test.ts` *(create only — touch no other files)*
- **Deliverables:**
  - Write Vitest unit tests (`describe`, `it`, `expect`, `vi`) covering all Tier 1 cases in §4:
    1. Prompt builders (`buildRealWorldObjectPrompt` with/without context, `buildQuickReactionPrompt`).
    2. `sanitizeEspressoPrompt` (conversational prefix stripping, quotes, newlines, 160-char cap, empty-string fallback).
    3. Zod input validation (bad MIME, empty/invalid base64, >6 MB image, >1,000 char context, out-of-range `retakeThreshold`).
    4. Mocked Gemini `analyzeRealWorldImage` flows via `deps.generateContent`: single object (`not_provided`), cluttered scene + `exact_match` / `closest_match` / `fallback_to_main`, unreadable photo (`isReadable: false` with empty subject strings → `status: "retake_needed"` + fallback `retakeMessage`), `retakeThreshold` boundary (`0.4` passes at `0.35`, fails at `0.45`).
    5. Mocked Gemini `generateQuickPhotoReaction` flows: asserts `thinkingBudget: 0` & `maxOutputTokens: 120`, validates 2-field output, verifies clean error on empty/malformed JSON.
- **Done when:**
  - `npm run typecheck`, `npm run build`, and `npm test -w server` all pass with zero network calls or API keys.

---

### Task 3: Live CLI Test & Batch Benchmark Runner
- **Branch / Base:** `feat/image-analyzer-cli` from `origin/main` *(after Task 0 & Task 1 merge — runs in parallel with Task 2)*
- **Depends on:** Task 1 (`server/src/image-analyzer.ts`) *(waiting for Task 0 avoids any `server/package.json` conflict)*
- **Files owned:** `server/src/scripts/test-image-analyzer.ts` (create), `server/package.json` (add `"test:vision"` script only)
- **Deliverables:**
  - Add `"test:vision": "tsx --env-file-if-exists=../.env src/scripts/test-image-analyzer.ts"` to `server/package.json`.
  - Implement single-photo mode (`<image-path> [--context "..."] [--quick] [--espresso] [--out <dir>] [--model <id>] [--threshold <0..1>]`):
    - Detect MIME from file extension (`.jpg`/`.jpeg`, `.png`, `.webp`) and read as base64.
    - Run `generateQuickPhotoReaction` + `analyzeRealWorldImage` in parallel when `--quick` is set and print latencies + outputs side-by-side.
    - When `--espresso` is set and `status === "ok"`, call `generateEspressoIllustration` with `simplifyPrompt: async () => data.espressoRequest.fallbackPrompt`, detect first-attempt vs. fallback recovery via `promptUsed`, save `.svg` and `.png` to `--out`, and print SVG label count via `inspectSvgReadOnly`.
  - Implement batch manifest mode (`--manifest <path> [--quick] [--espresso] [--model <id>] [--threshold <0..1>]`) printing per-photo results and the 4-metric PRD scorecard (quick-reaction p50/p95, precision p50/p95, unreadable retake rate + false-retake count, subject review table, first-attempt F13 acceptance rate).
  - Include clean `--help` usage output and clear exit-code/error messages for missing files or API keys.
- **Done when:**
  - `npm run typecheck` and `npm run build` pass.
  - `npm run test:vision -w server -- --help` runs cleanly and prints usage.

---

### Task 4: Live Real-World Photo Evaluation & Threshold Tuning
- **Branch / Base:** Optional tuning branch from `origin/main` *(after Tasks 2 & 3 merge)*
- **Depends on:** Task 2 + Task 3
- **Deliverables:**
  - Collect ~15–20 real phone photos locally (single clear objects, cluttered scenes with/without child context, dark/blurry/occluded shots) in a gitignored local folder with a `manifest.json`.
  - Run `npm run test:vision -w server -- --manifest <path> --quick --espresso`.
  - Record measured results against PRD Success Metrics (`≤ 1.5s` quick reaction, `≥ 90%` subject accuracy, `≥ 95%` first-attempt F13 acceptance, `100%` unusable retake rate).
  - Adjust prompts or default `retakeThreshold` if needed and update `doc/prds/real-world-photo-understanding.prd.md` Milestones 1 & 2 status to `complete` before starting Phase 2 (Milestone 3 integration).

---

## 6. Phase 2 Handoff Contract (For Later Integration — Milestone 3)

Once the standalone unit passes live evaluation, integrating it into `server/src/index.ts` will only require:
- Storing `lastImage?: { imageBase64: string; mimeType: "image/jpeg" | "image/png" | "image/webp" }` on `ConnectionState` (cleared on disconnect / overwritten on next `image.capture`).
- On `image.capture`: fire `generateQuickPhotoReaction` immediately for zero-dead-air TTS, and run `analyzeRealWorldImage` (immediately or with arriving voice/text context).
- If `result.data.status === "retake_needed"`: deliver `result.data.retakeMessage` without calling F13 Espresso.
- If `result.data.status === "ok"`: call `generateEspressoIllustration` with `simplifyPrompt: async () => result.data.espressoRequest.fallbackPrompt` and fan out `tavilyQuery` + `generateStageBlueprint` in parallel.
