# Vision & F13 Prompt Evaluation Harness

> **Scope:** Standalone real-world photo understanding service, offline unit test suite, real-world kid-camera evaluation dataset, and empirical Gemini + F13 Espresso benchmark findings.  
> **Status:** Independently built, tested, and benchmarked during **BIG BERLIN HACK 2026** — ready to plug into the live `/ws` `image.capture` pipeline as the post-MVP upgrade and standing regression gate for prompt and model iterations.

---

## 1. Why We Built an Eval Harness Alongside the MVP

In Curious Minds, a 5–10 year old points a phone camera at an everyday object in a messy bedroom or kitchen and asks a question out loud. Turning that raw photo into an educational, labeled **F13 Espresso** vector diagram has several failure modes that are easy to miss with ad-hoc prompt tweaking:

- **Latency vs. accuracy tradeoffs** across Gemini Vision models (especially keeping initial voice feedback fast while maintaining accurate cluttered-scene disambiguation).
- **Messy kid photos** (hands holding the object, busy shelves, tilted angles, dim lighting, blurred shots, fingers covering the lens).
- **Vague kid descriptions** (*"the yellow spiky thing you squeeze oranges on"*) and **hallucination traps** (asking about something not in the photo).
- **F13 Espresso prompt sensitivity** (how hardware brand names, licensed franchise characters, and decorative cartoon motifs change the generated illustration and its educational SVG labels).

To iterate scientifically without destabilizing the live hackathon MVP, we isolated the real-world vision pipeline into a framework-agnostic service (`server/src/services/image-analysis/`) paired with a deterministic offline test suite and a manifest-driven CLI benchmark runner (`server/src/scripts/test-image-analyzer.ts`). As documented in [`doc/spec/SPEC-v2.md`](../spec/SPEC-v2.md), the live `/ws` `image.capture` handler currently runs `analyzePhotoWithVision` in `server/src/clients/gemini.ts`, while this harness serves as both our **proven prompt/model R&D workbench** and the **drop-in v2 vision module** once the initial MVP is complete.

---

## 2. Harness Architecture & How to Run It

The harness is organized into three clean layers:

| Layer | Files | Purpose | API Keys Needed? |
|---|---|---|---|
| **1. Standalone Service** | `server/src/services/image-analysis/` (`index.ts`, `analyzer.ts`, `prompts.ts`, `schemas.ts`) | Framework-neutral Gemini Vision analyzer (`analyzeRealWorldImage`) + fast kid reaction (`generateQuickPhotoReaction`) + deterministic `sanitizeEspressoPrompt` + Zod schemas. | No (DI-injectable `deps`) |
| **2. Offline Unit Tests** | `server/src/services/image-analysis/image-analysis.test.ts` (38 tests), `analyzer-config.test.ts` (7 tests) | Verifies schema contracts, retake calibration, prompt sanitization, split-model resolution, and Gemini `thinkingConfig` compatibility in `< 1s`. | **No** |
| **3. Live CLI & Batch Benchmark Runner** | `server/src/scripts/test-image-analyzer.ts` (`npm run test:vision -w server`) | Runs single-photo or JSON manifest batches across configurable Gemini models (`--model`, `--quick-model`, `--threshold`) and optional end-to-end F13 Espresso SVG/PNG generation (`--espresso`, `--out`). | `GEMINI_API_KEY` (+ `ESPRESSO_API_KEY` for `--espresso`) |

### Commands

```bash
# 1. Run all offline unit tests across the monorepo (53 tests, zero API keys)
npm test

# 2. Inspect CLI options for the live eval runner
npm run test:vision -w server -- --help

# 3. Evaluate a single real-world photo with optional child context + quick reaction
npm run test:vision -w server -- ./path/to/photo.jpg \
  --context "the yellow spiky thing you squeeze oranges on" \
  --quick \
  --quick-model gemini-3.5-flash-lite \
  --model gemini-4-hydrogen

# 4. Run a full batch benchmark manifest (Gemini Vision + Quick Reaction)
npm run test:vision -w server -- \
  --manifest ./path/to/manifest.json \
  --quick \
  --quick-model gemini-3.5-flash-lite \
  --model gemini-4-hydrogen

# 5. Add end-to-end F13 Espresso SVG + PNG verification (saves artifacts to --out)
npm run test:vision -w server -- \
  --manifest ./path/to/manifest.json \
  --quick --quick-model gemini-3.5-flash-lite --model gemini-4-hydrogen \
  --espresso --out ./tmp/vision-out
```

---

## 3. Real-World Kid-Camera Evaluation Dataset (25 Cases, 5 Buckets)

Rather than evaluating on clean e-commerce product shots, we assembled a **25-case benchmark manifest** across **19 real-world phone photos** modeled after how kids actually hold a phone or tablet:

| Bucket | Cases | Real-World Scenarios Tested | Expected Behavior |
|---|---:|---|---|
| **A — Clear Single Objects** | 7 | Bicycle, toaster, backpack, bunch of bananas, game controller, steam iron, mechanical wristwatch | High-confidence identification (`>= 0.90`), clean textbook-angle `espressoPrompt` |
| **B — Hand-Held & Busy Backgrounds** | 3 | TV remote held in hand, toy walkie-talkie held in hand, headphones on patterned tile floor | Ignore human hands and busy backgrounds; isolate the functional object |
| **C — Cluttered Scenes + Context Disambiguation** | 9 | Crowded shelf, kitchen counter, appliance corner tested across 4 context modes: no context (`×3`), exact object name (`×2`, e.g. *"the blue lotion bottle"*), vague kid description (`×2`, e.g. *"the yellow spiky thing you squeeze oranges on"*), and non-existent hallucination traps (`×2`, e.g. *"the purple dinosaur"*) | Correctly classify `not_provided`, `exact_match`, `closest_match`, and `fallback_to_main` without hallucinating absent objects |
| **D — Borderline Readable** | 2 | Dimly lit dark mouse on dark mat; cropped off-center laptop | Stress-test confidence calibration at the readable/retake boundary |
| **E — Unusable Photos** | 4 | Blank wall, motion blur, out-of-focus blur, hand covering camera lens | **100% retake rate** (`confidence < 0.45`) with warm, encouraging kid-friendly retake guidance (`no_object`, `blurry`, `occluded`, `too_dark`) |

### Manifest Schema

Any teammate or contributor can reproduce or extend the benchmark using a plain JSON manifest:

```json
[
  { "id": "A1-bike-clear", "file": "./images/clear_single_object/bike.jpg", "expectedSubject": "bicycle" },
  { "id": "C6-kitchen-vague-juicer", "file": "./images/cluttered_scenes/kitchen.jpeg", "context": "the yellow spiky thing you squeeze oranges on", "expectedSubject": "citrus juicer" },
  { "id": "C8-kitchen-unmatched-dino", "file": "./images/cluttered_scenes/kitchen.jpeg", "context": "the purple dinosaur", "expectedSubject": "water bottle" },
  { "id": "E4-hand-on-lens", "file": "./images/unusable/hand_on_lens.jpeg", "expectRetake": true }
]
```

*(Raw home-environment test photos are intentionally kept outside the public git repository for privacy and repo size, while the manifest format, CLI harness, and complete benchmark results are documented here.)*

---

## 4. Empirical Finding #1 — Gemini Model Shootout & Split-Model Routing

### 4.1 Model Compatibility & Thinking-Token Diagnosis

Early live smoke tests across four Gemini models uncovered two subtle runtime behaviors that directly shaped `server/src/services/image-analysis/analyzer.ts` and `server/src/config.ts`:

1. **`gemini-3.5-flash-lite` rejects `thinkingConfig: { thinkingBudget: 0 }` (`400 INVALID_ARGUMENT`):** Omitting `thinkingConfig` for flash-lite models allows structured JSON responses to complete in **~850–1300 ms** with zero thinking tokens — making it the only candidate suitable for instant kid voice reactions.
2. **Thinking tokens share `maxOutputTokens` on `gemini-4-hydrogen` and `gemini-4-neon`:** On short-budget calls (`maxOutputTokens: 120`), internal reasoning tokens can exhaust the budget and produce empty text (`finishReason: "MAX_TOKENS"`). Routing fast reactions to `GEMINI_MODEL_VISION_QUICK=gemini-3.5-flash-lite` and precision analysis to `GEMINI_MODEL_VISION=gemini-4-hydrogen` cleanly eliminates this failure mode.

### 4.2 Full 25-Case Benchmark Scorecard

All three runs evaluated the exact same 25-case manifest with `--quick` enabled and retake threshold `0.45`:

| Metric | Target | All-Lite (`3.5-flash-lite` / `3.5-flash-lite`) | **Split Hydrogen (`3.5-flash-lite` / `4-hydrogen`)** | Split 3.8-Flash (`3.5-flash-lite` / `3.8-flash`) |
|---|---|---:|---:|---:|
| **Quick Reaction p50** | `<= 1500 ms` | 1808 ms | **1276 ms** | 1305 ms |
| **Quick Reaction p95** | `<= 1500 ms` | 2556 ms | 1756 ms | **1742 ms** |
| **Quick Calls `<= 1500 ms`** | — | 11/25 (44%) | **19/25 (76%)** | 18/25 (72%) |
| **Precision Analyzer p50** | — | **2140 ms** | 4259 ms | 5789 ms |
| **Precision Analyzer p95** | — | **2763 ms** | 5404 ms | 8556 ms |
| **Unusable Retake Detection (E1–E4)** | `100%` | **4/4 (100%)** | **4/4 (100%)** | **4/4 (100%)** |
| **Intended Subject Accuracy (Manual)** | `>= 90%` | **20/21 (95.2%)** | **20/21 (95.2%)** | **20/21 (95.2%)** |
| **Bucket C `contextMatch` Exactness** | `9/9` | 7/9 (77.8%) | **9/9 (100%)** | **9/9 (100%)** |
| **Trademark-Free `espressoPrompt`s** | `20/20` | 17/20 (3 leaks) | **20/20 (0 leaks)** | 18/20 (2 leaks) |
| **Runtime Errors** | `0` | **0** | **0** | **0** |

### Key Takeaways from the Gemini Shootout

- **Split routing cuts Quick Reaction latency by ~500–800 ms:** Firing both Quick and Precision calls simultaneously to `gemini-3.5-flash-lite` slowed Quick `p50` to `1808 ms`; moving Precision to `gemini-4-hydrogen` dropped Quick `p50` to **`1276 ms`** with `76%` of calls under `1.5s`.
- **Split Hydrogen (`gemini-4-hydrogen`) is the clear quality/latency winner:** It matched `gemini-3.8-flash` on every accuracy metric (`95.2%` subject accuracy, `9/9` cluttered-scene `contextMatch`, `4/4` unusable retakes) while running **26% faster at p50** (`4.26s` vs `5.79s`), **37% faster at p95** (`5.40s` vs `8.56s`), and leaking **zero** franchise/trademark names or photography jargon (`"studio product shot"`).
- **Retake calibration worked as intended:** All 3 models caught `4/4` unusable photos (`no_object`, `blurry`, `occluded`) with `0.00–0.25` confidence. The sole readable miss across all runs was `D1-dim-mouse` (unanimously flagged `too_dark` at `0.15–0.25` confidence — visual review confirmed the photo was genuinely near-black).
- **Next latency optimization identified:** Full multi-megapixel phone JPEGs drove the `1.7–2.2s` Quick Reaction tail on large images; client-side downscaling to ~512px for the Quick Reaction pass is expected to bring `p95` comfortably below `1500 ms`.

---

## 5. Empirical Finding #2 — F13 Espresso 3-Tier Prompt Study

To understand how **F13 Espresso** (`labels: true`, `photo: true`, `language: "en"`) responds when a child photographs branded or character-themed everyday objects, we ran a controlled A/B prompt study across three tiers and visually inspected every generated `.svg` and aligned `.png`:

| Tier | Prompt Tested | F13 Outcome | Labels | Visual & Educational Inspection |
|---|---|---|---:|---|
| **Tier 1 — Generic Noun** | `"a white game controller, front view"` | `ok` (`41.1s`) | 15 | Generated a **PlayStation DualSense** (`touchpad surround`, `cross/triangle/square/circle face button`, `mute button`) — mismatched the child's actual Xbox controller. |
| **Tier 2 — Hardware Form-Factor Brand** | `"a white Xbox wireless controller, front view"` | `ok` (**`22.2s`**) | **18** | Generated a **spot-on Xbox controller** with accurate physical anatomy (`left/right analog stick`, `left/right trigger`, `A/B/X/Y button`, `D-pad center`). Faster **and** far more faithful. |
| **Tier 1 — Descriptive Functional Noun** | `"a white and blue electric pressure cooker, front view"` | `ok` | **16** | Generated a **clean kitchen pressure cooker** with 16 educational appliance labels (`cooker body`, `lid band`, `control panel`, `display`, `side handle`, `lid rim`, `control button`, etc.). |
| **Tier 3 — Licensed Character / Franchise IP** | `"a white and blue Star Wars R2-D2 Instant Pot electric pressure cooker, front view"` | `ok` | 22 | **Hijacked by character IP:** F13 drew an **R2-D2 droid with robot legs and a dome head** instead of a pressure cooker; labels turned into robot parts (`dome shell`, `side arm`, `silver dome light`) rather than kitchen appliance education. |
| **Tier 1 + Decorative Cartoon Motif** | `"a blue and red toy walkie-talkie with a puppy face"` | `ok` | 15 | **Decorative motif stole 47% of labels:** 7 of 15 labels went to cartoon dog face parts (`puppy face`, `muzzle`, `eye`, `nose`, `mouth`, `eyebrow`) instead of walkie-talkie electronics (`speaker grille`, `microphone`, `push-to-talk button`). |

### Actionable Prompt Engineering Rules Derived for F13 Espresso

| Prompt Element | Guidance for F13 Espresso | Example |
|---|---|---|
| **Hardware form-factor & structural subtype** | **Keep** when it defines distinct physical/mechanical parts | `"a white Xbox wireless controller, front view"`, `"an electric pressure cooker, front view"`, `"a steam iron, side view"` |
| **Licensed character / franchise IP** | **Strip** — otherwise F13 draws the character instead of the object | Drop `"Star Wars R2-D2"`, `"Paw Patrol"` |
| **Decorative decals / cartoon faces / photo jargon** | **Strip** — otherwise decals steal SVG label slots from real anatomy | Drop `"with a puppy face"`, `"studio product shot"`, `"sitting on a surface"` |
| **Viewing angle** | **Normalize to textbook diagram views** rather than copying a kid's tilted camera angle | `"side view"` (bikes, irons), `"front view"` (controllers, cookers, watches), `"three-quarter view"` (backpacks, laptops, headphones) |

---

## 6. Empirical Finding #3 — End-to-End Real-World F13 Results & Latency Observations

On our initial end-to-end real-world photo verification (`A1–A5` from Bucket A using Split Hydrogen -> F13 Espresso `labels: true, photo: true`):

| Case | Gemini Subject (`conf`) | F13 Result | Extracted Educational SVG Labels |
|---|---|---|---:|
| `A1-bike-clear` | `light blue bicycle` (`0.98`) | 1st-attempt `ok` (36 KB SVG + 998 KB PNG) | **20** (`front wheel`, `frame`, `crankset`, `saddle`, `handlebar`, `brake lever`, `chain`, `pedal`, `seat post`, ...) |
| `A2-toaster-clear` | `grey toaster` (`0.98`) | 1st-attempt `ok` (27 KB SVG + 614 KB PNG) | **14** (`toaster body`, `toasting slot`, `control lever`, `control knob`, `slot divider`, `chrome side trim`, ...) |
| `A3-backpack-clear` | `blue backpack` (`0.96`) | 1st-attempt `ok` (26 KB SVG + 1.4 MB PNG) | **10** (`lower front pocket`, `shoulder strap`, `main compartment`, `side mesh pocket`, `zipper`, ...) |
| `A4-banana-clear` | `bunch of yellow bananas` (`0.96`) | 1st-attempt `ok` (16 KB SVG + 1.4 MB PNG) | **4** (`banana peel`, `banana stem`, `crown`, `banana tip`) |
| `A5-controller-clear` | `white game controller` (`0.98`) | 1st-attempt `ok` (10 KB SVG + 610 KB PNG) | **13** (`controller body`, `D-pad`, `left/right analog stick`, `left/right shoulder button`, `A/B/X/Y button`, ...) |

### Observed F13 Espresso API Latency & Architectural Impact

During live testing, **F13 Espresso API latency** for `labels: true, photo: true` varied widely — ranging from **~22s** on best-case prompts to **47s–93s+**, with occasional longer spikes and failures under hackathon load. Because of that latency variability, we kept live F13 evaluation to sequential batches (`A1–A5` + the 5-prompt A/B study) rather than blocking the sprint on all 25 cases.

More importantly, observing that real-world latency profile directly validated two core design choices in the shipped Curious Minds MVP:
1. **Zero-Dead-Air Parallel Fan-Out:** Playing immediate kid-friendly narration via Gradium EU TTS (and quick `~1.2s` reactions via `GEMINI_MODEL_VISION_QUICK`) while F13 Espresso renders asynchronously in the background.
2. **Pre-Baked Cached Preset Worlds (`server/src/preset-worlds/`):** Serving 3 complete F13 + Gemini worlds (`Space Rocket X-Ray`, `Food Cycle`, `Day & Night`) at `0 ms` so kids and judges experience the full 5-Layer Gamified Stage instantaneously even when live illustration APIs are slow.

---

## 7. Closed-Loop Improvements Already Landed & Post-MVP Roadmap

Every empirical finding above was fed directly back into the repository and locked in with unit tests:

- **Prompt engineering upgraded** in `server/src/services/image-analysis/prompts.ts` (3-tier F13 brand/IP/motif filtering, textbook viewing-angle guidance, `exact_match` vs `closest_match` disambiguation, and cluttered-scene quick reactions).
- **Split-model defaults shipped** in `server/src/config.ts` and `.env.example` (`GEMINI_MODEL_VISION_QUICK=gemini-3.5-flash-lite`, recommended `GEMINI_MODEL_VISION=gemini-4-hydrogen`, plus model-aware `thinkingConfig` handling).
- **45 offline unit tests** in `server/src/services/image-analysis/*.test.ts` verify prompt rules, retake thresholds, sanitization, and config routing without spending API credits.

### Post-MVP Integration & Continuous Eval Plan

1. **Wire `services/image-analysis/` into live `/ws` `image.capture`:** Emit `generateQuickPhotoReaction` immediately to Gradium TTS while `analyzeRealWorldImage` runs in parallel, feeding `espressoPrompt`, `fallbackEspressoPrompt`, and `retakeMessage` directly into the live turn pipeline.
2. **Downscale Quick Reaction thumbnails (~512px JPEG):** Bring `GEMINI_MODEL_VISION_QUICK` `p95` from `1756 ms` under the `1500 ms` gate on multi-megapixel mobile camera captures.
3. **Use `npm run test:vision -w server` as our standing prompt regression gate:** Whenever we adjust vision prompts, add new object categories, or evaluate new Gemini/F13 releases, re-run the 25-case manifest sequentially and verify `>= 95%` subject accuracy, `100%` unusable retake detection, `0` franchise/motif leaks, and clean F13 SVG label density before merging.
