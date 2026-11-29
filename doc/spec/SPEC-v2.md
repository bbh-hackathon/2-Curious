# Curious Minds — Technical Specification v2 (As-Built Architecture)

> **Status:** As-Built Technical Specification (supersedes [`doc/spec/SPEC.md`](./SPEC.md) as the authoritative reference for the shipped codebase; `SPEC.md` is preserved unchanged as the original pre-build design specification).
> **Event:** BIG BERLIN HACK (Nov 28–29, 2026) · **Track:** F13 Espresso (`70% Creativity / 30% Solves a real problem`)
> **Repository:** `https://github.com/bbh-hackathon/2-Curious` · **License:** MIT

---

## 1. Deviations from Original `SPEC.md`

During implementation, several deliberate architectural upgrades and scope adjustments were made to improve visual fidelity, rendering reliability, kid-safety, latency, and offline testability. Every deviation from [`doc/spec/SPEC.md`](./SPEC.md) is documented below for transparent jury evaluation:

| Area | Original `SPEC.md` (v1) | As-Built Implementation (v2) | Engineering Rationale |
|---|---|---|---|
| **Primary Interactive Stage** | Server mutates F13 SVG (`data-cm-label`), asks Gemini to generate raw HTML5/CSS/JS around `{{ESPRESSO_SVG}}`, and renders inside `<iframe sandbox="allow-scripts">` via `html5.ready`. | **Non-Destructive 5-Layer Gamified Stage** driven by structured Zod-validated JSON (`StageBlueprint`) over WebSocket frame `stage.blueprint` and REST `/api/stage/render`. Legacy sandboxed `<iframe>` viewer is retained in `StageViewer.tsx` as an optional toggle whenever `html5.ready` is provided. | Eliminates broken LLM-generated JS/CSS, preserves F13 Espresso's vector art 100% untouched, ensures instant deterministic fallback when Gemini is slow or unconfigured, and enables richer interactive game modes (Treasure Pop, Spy X-Ray, Mystery Blitz, Story Tour, Magic Studio, Explorer Passport). |
| **SVG Inspection (`svg-inspector.ts`)** | Mutates `<text>` nodes by stamping `data-cm-label` attributes before injection. | **Strictly read-only** inspection using `fast-xml-parser` (`inspectSvgReadOnly`) extracting a compact ~1–2 KB `SvgInspectionSummary` (`viewBox`, `width`, `height`, deduplicated `<text>`/`<tspan>` labels + coordinates, `groupIds`, `byteLength`, `hasPhoto`). Client aligns overlays read-only via DOM `getBBox()` + `getCTM()`. | Guarantees zero vector/style mutation on F13 Espresso SVG output while still solving the 1 MB SVG token trap. |
| **Experience Modes** | 2 modes: `xray`, `doodle`. | 4 modes: `xray`, `doodle`, `diagram`, `map` (`ExperienceModeSchema` in `shared/src/protocol.ts`). | Supports scientific diagrams (e.g., food cycle, day & night) and maps in addition to real-world X-Ray photos and paper doodles. |
| **Cached Preset Worlds & Stage Lab APIs** | Not in original spec. | Added `GET /api/stage/samples`, `GET /api/stage/samples/:id`, `POST /api/stage/render`, and 3 pre-baked F13 + Gemini worlds (`server/src/preset-worlds/`: `space-rocket.json`, `food-cycle.json`, `day-and-night.json`) built via `server/src/scripts/bake-preset-worlds.ts`. | Enables zero-latency stage demos and lets judges evaluate the full 5-Layer Gamified Stage locally even with zero API keys. |
| **Image Understanding Service & Split Vision Models** | Single `GEMINI_MODEL_VISION` call inside `server/src/clients/gemini.ts`. | Added standalone, framework-agnostic `server/src/services/image-analysis/` (`analyzer.ts`, `prompts.ts`, `schemas.ts`) with offline Vitest tests and CLI benchmark harness (`server/src/scripts/test-image-analyzer.ts`), plus `GEMINI_MODEL_VISION_QUICK` (`gemini-3.5-flash-lite`) for fast child reactions. *Note:* The live `/ws` `image.capture` handler currently calls `analyzePhotoWithVision` in `server/src/clients/gemini.ts`; `services/image-analysis/` is ready for plug-in integration and independently benchmarked. | Decouples prompt engineering, retake detection, and Espresso prompt sanitization from Fastify/WS state for deterministic offline unit testing and live model benchmarking. |
| **Gemini Default Model** | `gemini-2.5-flash` fallback. | `gemini-3.8-flash` fallback (`GEMINI_MODEL_DEFAULT`), plus `GEMINI_MODEL_VISION_QUICK=gemini-3.5-flash-lite`. | `gemini-2.5-flash` returns `404 NOT_FOUND` for new API keys. |
| **Tavily Search Integration** | Active partner client (`@tavily/core` in `server/src/clients/tavily.ts`) fanned out in parallel. | **Protocol & UI ready, server client deferred:** `TAVILY_API_KEY` env validation (`config.ts`), `tavily.facts` WS frame (`shared/src/protocol.ts`), `DidYouKnowCard` rendering (`GamifiedStage.tsx`), `tavily` observability series (`Observability.tsx`), and `tavilyQuery` generation (`services/image-analysis/`) are implemented, while `@tavily/core` and `server/src/clients/tavily.ts` were not wired into the live WS pipeline during the hackathon sprint. | Sprint time was prioritized on F13 Espresso reliability, Gradium real-time EU ASR/TTS, and the 5-Layer Gamified Stage. Documented explicitly here so jury expectations match code 1:1. |
| **Server & Client Module Layout** | Planned `server/src/pipeline.ts` and client `VoiceBar.tsx`, `BuddyBanner.tsx`, `TavilyFeed.tsx`. | Turn orchestration is consolidated in `server/src/index.ts`; frontend uses a unified mobile-first split studio (`App.tsx`, `CameraCapture.tsx`, `StageViewer.tsx`, `Observability.tsx`, and 8 modular components in `client/src/components/stage/`). | Reduced indirection during rapid iteration while keeping shared protocol, partner clients, services, and stage layers cleanly separated. |
| **`language.change` WS Frame** | Spec envisioned immediately re-running Espresso on the last subject. | Updates `state.preferredLanguage` on the WebSocket session and emits `stage.status` (`stage: "language", state: "completed"`), applying the new language to all subsequent queries, voice turns, and taps. | Avoids unexpected costly/slow F13 re-generations when a child is merely switching languages before asking their next question. |

---

## 2. As-Built System Architecture

Interactive hosted visualizer: [`https://curious-minds-544068092530.europe-west3.run.app/workflow`](https://curious-minds-544068092530.europe-west3.run.app/workflow) (regenerated via `npm run build && npm run workflow:gif`).

![Curious Minds End-to-End Backend Pipeline](../backend-architecture.gif)

### 2.1 Component & Data Flow Diagram

```mermaid
flowchart TD
    Client[Kid WebApp - React 19 + Vite 6 + 5-Layer Gamified Stage]
    Client <-->|WebSocket /ws| Server[Node 22 + Fastify 5 on GCP Cloud Run]
    Client <-->|REST /api/stage/* & /api/metrics| Server

    Server -->|Photo bytes| GemVision[Gemini Vision - GEMINI_MODEL_VISION]
    Server <-->|Live PCM audio| GradASR[Gradium EU/US ASR WS]

    GemVision --> GemPlan[Gemini Planner - GEMINI_MODEL_PLANNER]
    GradASR --> GemPlan

    GemPlan -->|Immediate voiceIntro| GradTTS[Gradium EU/US TTS WS]
    GemPlan -->|Text -> SVG + aligned PNG| F13[F13 Espresso API via openai SDK]

    GradTTS -->|tts.audio + tts.word + tts.done| Client
    F13 -->|svg.raw immediately| Client

    F13 -->|Read-only ~1-2 KB SvgInspectionSummary| Inspector[svg-inspector.ts - fast-xml-parser]
    Inspector --> Blueprint[stage-blueprint.ts - GEMINI_MODEL_HTML5 + fallback]
    Blueprint -->|stage.blueprint JSON| Client

    Client -->|part.tap| GemFollow[Gemini Follow-up - GEMINI_MODEL_FOLLOWUP]
    GemFollow --> GradTTS

    Presets[(Pre-Baked Preset Worlds JSON)] -->|0ms cached stage| Server
    Server -.->|Async telemetry + in-memory fallback| CH[(ClickHouse Cloud)]
```

### 2.2 End-to-End Turn Sequence (Live WebSocket Pipeline)

```mermaid
sequenceDiagram
    autonumber
    participant Kid as Kid WebApp (React 19)
    participant WS as Server (Fastify + /ws)
    participant Gem as Google Gemini (@google/genai)
    participant Grad as Gradium (EU/US ASR & TTS)
    participant F13 as F13 Espresso API
    participant CH as ClickHouse Cloud

    Kid->>WS: session.init { sessionId?, preferredLanguage? }
    WS-->>Kid: session.ready { sessionId, models }

    Note over Kid,Grad: Parallel Photo Capture & Voice Question
    Kid->>WS: image.capture { turnId, mimeType, imageBase64 }
    WS->>Gem: analyzePhotoWithVision (GEMINI_MODEL_VISION)
    Kid->>WS: audio.start + audio.chunk* (PCM)
    WS->>Grad: Stream PCM to ASR WS
    Grad-->>WS: Partial transcript
    WS-->>Kid: asr.partial
    Kid->>WS: audio.end
    Grad-->>WS: Final transcript
    WS-->>Kid: asr.final
    Gem-->>WS: VisionAnalysis (mode, subject, summary)
    WS-->>Kid: vision.ready
    WS--)CH: recordPipelineEvent (vision, asr)

    Note over WS,Gem: Structured Turn Planning
    WS->>Gem: planCuriosityTurn (GEMINI_MODEL_PLANNER)
    Gem-->>WS: CuriosityPlan (espressoPrompt, labels, photo, language, voiceIntro)
    WS-->>Kid: plan.ready

    Note over WS,F13: Parallel Fan-Out (Zero Dead Air)
    par Voice Narration
        WS->>Grad: streamGradiumTts (voiceIntro)
        Grad-->>WS: Audio chunks + word timings
        WS-->>Kid: tts.audio + tts.word + tts.done
    and F13 Vector Illustration
        WS->>F13: POST /chat/completions (model="espresso", labels, photo, language)
        F13-->>WS: Untouched SVG + optional aligned transparent PNG
        WS-->>Kid: svg.raw (renders immediately in XRayArtLayer)
    end
    WS--)CH: recordPipelineEvent (tts, espresso)

    Note over WS,Kid: Non-Destructive Blueprint Hydration
    WS->>WS: inspectSvgReadOnly (fast-xml-parser -> ~1-2 KB summary)
    WS->>Gem: generateStageBlueprint (GEMINI_MODEL_HTML5, or instant fallback)
    Gem-->>WS: Zod-validated StageBlueprint JSON
    WS-->>Kid: stage.blueprint (hydrates hotspots, tour, quiz, toy actions, badges)
    WS--)CH: recordPipelineEvent (html5)

    Note over Kid,Grad: Interactive Exploration Loop
    Kid->>WS: part.tap { turnId, label, context? }
    WS->>Gem: answerPartTapFollowup (GEMINI_MODEL_FOLLOWUP)
    Gem-->>WS: Kid-friendly 1-2 sentence explanation
    WS->>Grad: streamGradiumTts (explanation)
    Grad-->>WS: Audio chunks + word timings
    WS-->>Kid: tts.audio + tts.word + tts.done
```

---

## 3. Complete Tech Stack, APIs, Frameworks & Tools

### 3.1 External APIs & Partner Integrations

| Partner / API | SDK / Transport | Implementation File | Status & Behavior |
|---|---|---|---|
| **F13 Espresso** | `openai` (`^7.65.0`) against `https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1`, `model: "espresso"`, `timeout: 300_000`, `maxRetries: 0` | `server/src/clients/espresso.ts` | **Active.** Generates labeled SVGs + best-effort aligned PNGs (`labels`, `photo`, `language`). Single automatic retry on `422 unsupported_request` (prompt simplified via Gemini Planner) and single `Retry-After` backoff on `429 rate_limit_exceeded`. |
| **Google Gemini** | `@google/genai` (`^3.6.1`, unified `GoogleGenAI` SDK) | `server/src/clients/gemini.ts`, `server/src/stage-blueprint.ts`, `server/src/services/image-analysis/analyzer.ts` | **Active.** Powers Vision, Planner, StageBlueprint generation, Part-Tap Follow-ups, and standalone Image Analysis using structured JSON outputs (`responseMimeType: "application/json"`, `responseJsonSchema`) validated by Zod. |
| **Gradium (EU default / US)** | Native WebSockets (`ws`) to `wss://{region}.api.gradium.ai/api/speech/asr` and `/tts` with `x-api-key` auth | `server/src/clients/gradium.ts` | **Active.** Streams real-time PCM ASR (`asr.partial` / `asr.final`) and kid-friendly multilingual TTS (`en`, `de`, `fr`, `es`, `pt`) with word-level caption timestamps (`tts.word`). |
| **ClickHouse Cloud** | `@clickhouse/client` (`^1.25.0`) | `server/src/clients/clickhouse.ts` | **Active (non-blocking).** Auto-creates `pipeline_events` table, performs async fire-and-forget inserts recording exact resolved model strings, powers `/api/metrics`, and seamlessly falls back to an in-memory ring buffer if unconfigured or unreachable. |
| **Aikido Security Hygiene** | Secure-by-design controls across frontend, backend, and Docker | `XRayArtLayer.tsx`, `StageViewer.tsx`, `shared/src/protocol.ts`, `Dockerfile` | **Active.** Strict `DOMPurify` SVG sanitization, `<iframe sandbox="allow-scripts">` (never `allow-same-origin`), Zod validation on every boundary, zero client secrets, non-root `node:22-slim` container. |
| **Tavily Search** | Planned `@tavily/core` | `shared/src/protocol.ts`, `server/src/config.ts`, `GamifiedStage.tsx`, `services/image-analysis/` | **Protocol & UI Ready (server client deferred).** Schema, config, UI fact cards, and search query generation exist; live server search call not yet wired. |

### 3.2 Frameworks, Libraries & Tooling

- **Runtime & Language:** Node.js 22+ (ESM, `"type": "module"`), TypeScript `5.8.2` (`"strict": true` across all workspaces), npm workspaces (`shared`, `server`, `client`).
- **Shared Contract (`shared/`):** `zod` (`^4.6.7`) discriminated unions (`ClientMessageSchema`, `ServerMessageSchema`, `StageBlueprintSchema`, `StagePostMessageSchema`, `MetricsResponseSchema`).
- **Backend (`server/`):** `fastify` (`^5.2.2`), `@fastify/websocket` (`^11.1.0`), `@fastify/static` (`^11.0.0`), `ws`, `fast-xml-parser` (`^5.12.1`), `tsx` (`^4.19.3`).
- **Frontend (`client/`):** React `19.0.0`, Vite `6.2.2`, `dompurify` (`^3.2.4`), `motion` (`^14.14.0`), `react-zoom-pan-pinch` (`^4.4.0`), `roughjs` (`^4.6.6`), `perfect-freehand` (`^1.2.3`), `canvas-confetti` (`^1.9.4`), `lucide-react` (`^1.83.0`), Web Audio API (`soundFx.ts`, `useMicStream.ts`, `useAudioPlayer.ts`).
- **Testing & CI/CD:** Vitest `3.2.7`, multi-stage `Dockerfile` (`node:22-slim`), GitHub Actions (`.github/workflows/deploy.yml`), GCP Cloud Run (`europe-west3`, `--timeout=3600`, `--session-affinity`).

---

## 4. Environment Variables & Per-Stage Model Resolution

Validated at startup via Zod in `server/src/config.ts`:

| Variable | Required? | Default | Purpose |
|---|---|---|---|
| `PORT` | No | `8080` | HTTP/WebSocket listen port (binds `0.0.0.0`). |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production`. |
| `ESPRESSO_API_KEY` | For live F13 turns | *(unset)* | F13 Espresso API key (cached preset worlds work without it). |
| `GEMINI_API_KEY` | For live AI turns | *(unset)* | Google Gemini API key (deterministic fallback blueprints work without it). |
| `GEMINI_MODEL_DEFAULT` | No | `gemini-3.8-flash` | Global fallback model for all Gemini stages. |
| `GEMINI_MODEL_VISION` | No | `GEMINI_MODEL_DEFAULT` | Image recognition (`gemini-4-hydrogen` recommended in `.env.example`). |
| `GEMINI_MODEL_VISION_QUICK` | No | `gemini-3.5-flash-lite` | Ultra-fast quick reaction model in `services/image-analysis/`. |
| `GEMINI_MODEL_PLANNER` | No | `GEMINI_MODEL_DEFAULT` | Structured turn planning & `422` prompt simplification. |
| `GEMINI_MODEL_HTML5` | No | `GEMINI_MODEL_DEFAULT` | `StageBlueprint` JSON generation (`server/src/stage-blueprint.ts`). |
| `GEMINI_MODEL_FOLLOWUP` | No | `GEMINI_MODEL_DEFAULT` | Kid-friendly explanations on `part.tap`. |
| `GRADIUM_API_KEY` | For voice ASR/TTS | *(unset)* | Gradium Realtime Voice key (text fallback works without it). |
| `GRADIUM_REGION` | No | `eu` | Gradium cluster region (`eu` or `us`). |
| `GRADIUM_VOICE_ID` | No | *(per-language default)* | Overrides built-in curated kid-friendly voices (`en`, `de`, `fr`, `es`, `pt`). |
| `TAVILY_API_KEY` | No | *(unset)* | Reserved config key for Tavily fact search (currently deferred). |
| `CLICKHOUSE_URL` | No | *(unset)* | ClickHouse Cloud HTTPS endpoint; falls back to in-memory buffer if unset. |
| `CLICKHOUSE_USERNAME` | No | `default` | ClickHouse username. |
| `CLICKHOUSE_PASSWORD` | No | *(unset)* | ClickHouse password. |
| `CLICKHOUSE_DATABASE` | No | `default` | ClickHouse database name. |

---

## 5. HTTP REST & WebSocket API Contracts

### 5.1 HTTP Endpoints (`server/src/index.ts`)

| Method & Path | Purpose |
|---|---|
| `GET /healthz` & `GET /api/health` | Liveness/readiness check returning service status, uptime, resolved `models`, and boolean `partners` configuration flags. |
| `GET /api/metrics` | Returns `MetricsResponse` (total explorations, error rate, mode breakdown, per-stage p50/p95 latencies, recent turn waterfalls, active models) from ClickHouse or in-memory fallback. |
| `GET /api/stage/samples` | Lists metadata for the 3 pre-baked preset worlds (`space-rocket`, `food-cycle`, `day-and-night`) plus partner readiness flags. |
| `GET /api/stage/samples/:id` | Returns a complete cached `StageRenderResponse` (SVG, aligned PNG, `SvgInspectionSummary`, `StageBlueprint`) with `latencyMs: 0`. |
| `POST /api/stage/render` | Accepts `{ sampleId?, svg?, photoBase64?, mode?, subject?, question?, language? }`. Returns cached preset immediately when unmodified, or runs `inspectSvgReadOnly` + `generateStageBlueprint` on custom raw F13 SVGs. |
| `GET /ws` | Full-duplex WebSocket endpoint (`maxPayload: 10 MB`). |
| `GET /*` | Serves `client/dist` static assets with SPA fallback (supports `/workflow`, `/observability`, and `/backend-architecture.gif`). |

### 5.2 WebSocket Protocol (`shared/src/protocol.ts`)

- **Limits:** `MAX_IMAGE_BYTES = 6 MB`, `MAX_AUDIO_CHUNK_BASE64_LENGTH = 512 KB`, `MAX_TEXT_LENGTH = 1000`, `MAX_WS_PAYLOAD_BYTES = 10 MB`.
- **Client → Server (8 frame types):**
  - `session.init` (`sessionId?`, `preferredLanguage?`)
  - `image.capture` (`turnId`, `mimeType`, `imageBase64`)
  - `audio.start` (`turnId`, `sampleRate`, `mimeType`)
  - `audio.chunk` (`turnId`, `audioBase64`)
  - `audio.end` (`turnId`)
  - `text.query` (`turnId`, `text`, `language?`)
  - `part.tap` (`turnId`, `label`, `context?`)
  - `language.change` (`turnId`, `language`)
- **Server → Client (14 frame types):**
  - `session.ready`, `stage.status`, `vision.ready`, `asr.partial`, `asr.final`, `plan.ready`, `tts.audio`, `tts.word`, `tts.done`, `tavily.facts`, `svg.raw`, `stage.blueprint`, `html5.ready`, `error`.

---

## 6. Non-Destructive 5-Layer Gamified Stage

The frontend stage (`client/src/components/stage/GamifiedStage.tsx`) turns any untouched F13 Espresso SVG (+ optional transparent aligned PNG) into a mobile-first interactive toy world across five synchronized layers:

1. **Layer 1 — Ambient Atmosphere & Stage Shell:** Dynamic world palette (`accentColor`, `secondaryColor`) and zoom/pan container (`react-zoom-pan-pinch`) locked to the measured SVG `aspectRatio`.
2. **Layer 2 — Immutable F13 Art & X-Ray Layer (`XRayArtLayer.tsx`):** Sanitizes raw F13 SVG with `DOMPurify` (`FORBID_TAGS: ["script", "foreignObject"]`, `FORBID_ATTR: ["onload", "onerror", "onclick"]`), renders the aligned transparent PNG inside a white-backed masked wrapper (`.stage-photo-mask-wrap`) for clean Spy X-Ray masking, and measures `<text>` bounding boxes read-only via `getBBox()` + `getCTM()`.
3. **Layer 3 — Hand-Drawn Highlight & Spotlight Layer (`RoughHighlightLayer.tsx`):** Renders sketchy `roughjs` callout rings and Story Tour spotlight masks aligned 1:1 with F13 `<text>` coordinates.
4. **Layer 4 — 60fps Particle FX (`ParticleCanvas.tsx`) & Procedural Sound (`soundFx.ts`):** Canvas particle presets (`sparkles`, `flames`, `bubbles`, `rain`, `snow`, `stars`, `confetti`) plus zero-asset Web Audio API sound effects (`pop`, `sparkle`, `chime`, `whoosh`, `boing`) and `canvas-confetti` celebrations.
5. **Layer 5 — Interactive Overlays (`TraceOverlay.tsx`, `CuriousBuddy.tsx`, `ExplorerPassport.tsx`):**
   - **5 Kid Play Modes:** **Treasure Pop** (tap glowing orbs to discover parts), **Spy X-Ray** (radar beam / split curtain / fade slider between photo and labeled SVG), **Mystery Blitz** (hide labels behind `?` vault tiles for quiz challenges), **Story Tour** (guided spotlight narration), and **Magic Studio** (`perfect-freehand` rainbow crayon tracing & sticker stamper).
   - **Explorer Passport:** Persistent `localStorage` rank & trophy book unlocking badges (`discover_half`, `discover_all`, `quiz_ace`, `xray_pro`, `trace_artist`).

---

## 7. Independent Pipeline Service & Testing Strategy

### 7.1 Standalone `image-analysis` Service (`server/src/services/image-analysis/`)
- Framework-neutral service (`index.ts` barrel exporting `analyzeRealWorldImage`, `generateQuickPhotoReaction`, `sanitizeEspressoPrompt`, and Zod schemas).
- Handles cluttered real-world photos, context hints, unreadable photo retake guidance (`blurry`, `too_dark`, `occluded`, `no_object`, `unrecognizable`), Espresso prompt sanitization, and fallback concrete noun prompts.
- Accepts dependency-injected `deps` so unit tests run 100% offline without API keys.

### 7.2 Automated Test Suites & CLI Benchmarks
- **Unit tests (`npm test` via Vitest):**
  - `shared/src/protocol.test.ts` — WebSocket & blueprint Zod schema validation.
  - `server/src/svg-inspector.test.ts` — Read-only F13 SVG parsing, `<tspan>` merging, and zero-mutation checks.
  - `server/src/dev-samples.test.ts` — Pre-baked preset worlds schema and cache integrity.
  - `server/src/services/image-analysis/image-analysis.test.ts` — Prompt sanitization, cluttered-scene handling, retake fallback paths.
  - `server/src/services/image-analysis/analyzer-config.test.ts` — Split-model configuration & thinkingConfig compatibility.
- **Live CLI Scripts (`server/src/scripts/`, excluded from `server/dist/`):**
  - `npm run test:vision -w server` (`test-image-analyzer.ts`) — Live single-photo and batch benchmark runner for Gemini Vision models.
  - `npm run bake:presets -w server` (`bake-preset-worlds.ts`) — Regenerates cached F13 + Gemini JSON worlds under `server/src/preset-worlds/`.

---

## 8. Actual Repository Structure

```text
2-Curious/
├── LICENSE                                  # MIT License
├── README.md                                # Setup, APIs, frameworks, deployment & doc index
├── AGENTS.md                                # Engineering guidelines & architectural invariants
├── Dockerfile                               # Multi-stage node:22-slim, non-root, port 8080
├── .env.example                             # Template for all server/partner env vars
├── package.json                             # Root npm workspaces & scripts
├── vitest.config.ts                         # Monorepo Vitest configuration
├── .githooks/post-commit                    # Optional auto-deploy hook for Cloud Run
├── .github/workflows/deploy.yml             # CI: typecheck + test + build + Cloud Run deploy
├── scripts/
│   ├── deploy-cloudrun.sh                   # Local Cloud Run build, push & env-sync script
│   └── generate-workflow-gif.mjs            # Captures /workflow?capture=1 into doc/ & client/public/ GIFs
├── doc/
│   ├── backend-architecture.gif             # Animated 8-phase backend pipeline GIF
│   ├── spec/
│   │   ├── SPEC.md                          # Original pre-build technical specification (v1)
│   │   └── SPEC-v2.md                       # This document: as-built architecture & deviations
│   ├── f13-espresso-api.pdf                 # F13 Espresso API specification
│   ├── prds/real-world-photo-understanding.prd.md
│   ├── plans/real-world-photo-understanding.plan.md
│   └── handover/                            # Hackathon experiment & session notes
├── shared/src/
│   ├── index.ts
│   ├── protocol.ts                          # Single source of truth for WS, REST & Blueprint Zod schemas
│   └── protocol.test.ts
├── server/src/
│   ├── index.ts                             # Fastify + /ws + /api/metrics + /api/stage/* + /healthz + SPA
│   ├── config.ts                            # Zod env validation + per-stage Gemini model resolver
│   ├── svg-inspector.ts                     # Strictly read-only F13 SVG inspector (fast-xml-parser)
│   ├── svg-inspector.test.ts
│   ├── stage-blueprint.ts                   # Gemini StageBlueprint generator + deterministic fallback
│   ├── dev-samples.ts                       # Pre-baked preset world loader
│   ├── dev-samples.test.ts
│   ├── preset-worlds/                       # Cached F13 + Gemini worlds (space-rocket, food-cycle, day-and-night)
│   ├── clients/
│   │   ├── espresso.ts                      # F13 Espresso client (openai SDK, 422/429 retry handling)
│   │   ├── gemini.ts                        # Gemini Vision, Planner, Simplify & Follow-up (@google/genai)
│   │   ├── gradium.ts                       # Gradium EU/US realtime ASR & TTS WebSocket client
│   │   └── clickhouse.ts                    # Async ClickHouse telemetry + /api/metrics + in-memory fallback
│   ├── services/image-analysis/             # Standalone real-world photo understanding & quick reaction unit
│   │   ├── index.ts
│   │   ├── analyzer.ts
│   │   ├── prompts.ts
│   │   ├── schemas.ts
│   │   ├── analyzer-config.test.ts
│   │   └── image-analysis.test.ts
│   └── scripts/
│       ├── bake-preset-worlds.ts
│       └── test-image-analyzer.ts
└── client/
    ├── public/backend-architecture.gif      # Served at /backend-architecture.gif
    └── src/
        ├── main.tsx
        ├── App.tsx                          # Mobile-first split studio + /workflow + /observability routes
        ├── styles.css
        ├── hooks/
        │   ├── useWebSocket.ts              # Typed auto-reconnecting WebSocket client
        │   ├── useMicStream.ts              # Hold-to-talk PCM audio capture & streaming
        │   └── useAudioPlayer.ts            # Queued Gradium audio playback + synced captions
        └── components/
            ├── BackendWorkflow.tsx          # Interactive 8-phase backend pipeline visualizer (/workflow)
            ├── CameraCapture.tsx            # Camera snap, file upload & 4 built-in demo photos
            ├── Observability.tsx            # Live ClickHouse p50/p95 charts & turn waterfalls
            ├── StageViewer.tsx              # Primary 5-Layer GamifiedStage + legacy sandboxed iframe toggle
            └── stage/
                ├── GamifiedStage.tsx        # 5 play modes: Treasure Pop, Spy X-Ray, Mystery Blitz, Story Tour, Magic Studio
                ├── XRayArtLayer.tsx         # Immutable DOMPurify SVG + white-backed PNG + getBBox/getCTM
                ├── RoughHighlightLayer.tsx  # Hand-drawn roughjs callouts & Story Tour spotlight mask
                ├── ParticleCanvas.tsx       # 60fps Canvas ambient & toy-action particle engine
                ├── TraceOverlay.tsx         # perfect-freehand rainbow crayon + sticker stamper
                ├── CuriousBuddy.tsx         # Animated expressive mascot reacting to user actions
                ├── ExplorerPassport.tsx     # Persistent localStorage rank & trophy book modal
                └── soundFx.ts               # Zero-asset Web Audio API procedural sound synth
```

---

## 9. Security, Privacy & Deployment Invariants

- **Zero Login / Kid-Safe by Default:** No accounts, no PII collection, no client-side API keys (`VITE_*` secrets prohibited), and strict payload ceilings (`<= 6 MB` image, `<= 1000` char text).
- **Non-Destructive Sanitization & Sandboxing:** Raw F13 SVGs pass through `DOMPurify` with `<script>`, `<foreignObject>`, and inline event handlers stripped. Optional legacy HTML5 renders strictly inside `<iframe sandbox="allow-scripts" srcdoc={html} />` with Zod-validated `postMessage` events (`source === "curious-minds-stage"`).
- **Container & Cloud Run Hardening:** Multi-stage `Dockerfile` pins `node:22-slim`, installs production-only dependencies for `shared` and `server`, runs as non-root `USER node`, listens on `8080`, and deploys to GCP Cloud Run (`europe-west3`) with `--timeout=3600`, `--session-affinity`, and `--allow-unauthenticated` via GitHub Actions (`.github/workflows/deploy.yml`) or `scripts/deploy-cloudrun.sh`.
