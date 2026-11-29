# Curious Minds (`2-Curious`)

> **BIG BERLIN HACK (Nov 28–29, 2026)** · **Track:** F13 Espresso (`70% Creativity / 30% Solves a real problem`) · **License:** MIT

**Curious Minds** is an open-source, zero-login, mobile-first voice-and-camera web app for kids (ages 5–10). A child snaps a photo of anything around them—or a drawing they made on paper—and asks a question out loud (or by text). Within seconds, **F13 Espresso**, **Google Gemini**, and **Gradium Realtime Voice** turn their curiosity into an interactive, talking, **Non-Destructive 5-Layer Gamified Vector Toy World**.

- **Live Cloud Run App (`europe-west3`):** [https://curious-minds-544068092530.europe-west3.run.app](https://curious-minds-v2-544068092530.europe-west3.run.app/)
- **Interactive Backend Workflow Visualizer:** https://curious-minds-544068092530.europe-west3.run.app/workflow
- **Live Observability Dashboard:** https://curious-minds-544068092530.europe-west3.run.app/observability
- **As-Built Technical Specification (v2 + Deviations from Original Spec):** [`doc/spec/SPEC-v2.md`](./doc/spec/SPEC-v2.md)

---

## How the Backend Works (End-to-End Request Flow)

Explore the live interactive version at [`/workflow`](https://curious-minds-544068092530.europe-west3.run.app/workflow) or watch the full 8-phase pipeline from initial WebSocket handshake through parallel Vision/ASR, Zero-Dead-Air TTS ⚡ F13 Espresso fan-out, read-only SVG inspection, `StageBlueprint` hydration, `part.tap` follow-ups, and async ClickHouse telemetry:

![Curious Minds End-to-End Backend Pipeline](./doc/backend-architecture.gif)

---

## What Kids Experience

Kids never have to pick a technical mode—**Gemini Vision** automatically classifies the scene (`xray`, `doodle`, `diagram`, `map`):

1. **Real-World X-Ray Mode** *(photos of everyday objects: bicycle, sunflower, coffee machine, sneaker, etc.)*
   - Generates a labeled vector diagram + pixel-aligned photorealistic PNG via **F13 Espresso** (`labels: true`, `photo: true`).
   - Kids scan inside objects with the **Spy X-Ray** radar beam, split curtain, or fade slider.
2. **Doodle-to-Alive, Diagram & Map Modes** *(kids' paper drawings & science questions: rocket, dinosaur, food cycle, day & night)*
   - Transforms drawings or questions into crisp labeled vector art via **F13 Espresso** and hydrates them with interactive hotspots, stories, quizzes, particle bursts, and voice narration.

### 5-Layer Non-Destructive Gamified Stage
Every F13 Espresso SVG is rendered **100% untouched** (sanitized read-only with `DOMPurify`, coordinates measured read-only via `getBBox()` + `getCTM()`), powering 5 kid play modes on aligned overlay layers:

- **Treasure Pop:** Tap glowing orbs aligned to every F13 `<text>` label to hear **Gradium TTS** explanations and unlock facts.
- **Spy X-Ray:** Reveal labeled SVG anatomy beneath F13's aligned photorealistic PNG using a movable radar lens, curtain, or opacity slider.
- **Mystery Blitz:** Hide labels behind `?` vault tiles for interactive tap-the-right-part quiz rounds with confetti celebrations.
- **Story Tour:** Guided `roughjs` spotlight walkthrough with Curious Buddy narration.
- **Magic Studio & Explorer Passport:** `perfect-freehand` rainbow crayon tracing, sticker stamper, procedural Web Audio sound effects, and persistent trophy badges.

### Instant Zero-Key / Offline Demo Worlds
- **3 Pre-Baked Cached Preset Worlds** (`Space Rocket X-Ray`, `Food Cycle`, `Day & Night`) served from `server/src/preset-worlds/` at `0 ms` latency—work out of the box even with **zero API keys**.
- **4 Built-In Demo Photos** (`Bicycle`, `Sunflower`, `Rocket Doodle`, `Dino Doodle`) directly in `CameraCapture.tsx` for camera-less laptops and stage demos, plus a full **text input fallback** for mic-less environments.

---

## APIs, Frameworks & Tools Used

### External APIs & Partner Integrations

| Partner / API | SDK / Transport | Role in Curious Minds | Status |
|---|---|---|---|
| **F13 Espresso** | `openai` (`^7.65.0`) → `https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1` (`model: "espresso"`) | Generates labeled SVGs + aligned transparent X-Ray PNGs with automatic `422` prompt-simplification retry and `429` `Retry-After` backoff (`server/src/clients/espresso.ts`). | **Active** |
| **Google Gemini** | `@google/genai` (`^3.6.1`, unified `GoogleGenAI`) | Per-stage configurable models for Vision, Structured Planner, `StageBlueprint` JSON generation, Part-Tap Follow-ups, and standalone Image Analysis (`server/src/clients/gemini.ts`, `stage-blueprint.ts`, `services/image-analysis/`). | **Active** |
| **Gradium (EU default / US)** | Native WebSockets (`ws`) → `wss://eu.api.gradium.ai/api/speech/{asr,tts}` | Real-time streaming PCM speech-to-text (`asr.partial`/`asr.final`) and multilingual kid-friendly TTS (`en`, `de`, `fr`, `es`, `pt`) with word-level caption timings (`server/src/clients/gradium.ts`). | **Active** |
| **ClickHouse Cloud** | `@clickhouse/client` (`^1.25.0`) | Non-blocking async `pipeline_events` telemetry recording exact resolved model strings + `/api/metrics` & live `/observability` waterfall dashboard, with automatic in-memory fallback (`server/src/clients/clickhouse.ts`). | **Active** |
| **Aikido Security Hygiene** | Secure-by-design controls | Strict `DOMPurify` SVG sanitization, `<iframe sandbox="allow-scripts">` (never `allow-same-origin`), Zod validation on all WS/REST/`postMessage`/env boundaries, zero client secrets, non-root `node:22-slim` container. | **Active** |
| **Tavily Search** | Reserved (`TAVILY_API_KEY`) | Protocol frame (`tavily.facts`), UI *"Did you know?"* cards (`GamifiedStage.tsx`), and `tavilyQuery` generation (`services/image-analysis/`) are implemented; live `@tavily/core` server client was deferred during the hackathon sprint (see [`SPEC-v2.md`](./doc/spec/SPEC-v2.md)). | **Protocol & UI Ready** |

### Core Frameworks & Libraries

| Layer | Technologies |
|---|---|
| **Runtime & Monorepo** | Node.js 22+ (ESM), TypeScript `5.8` (`strict: true`), npm workspaces (`shared`, `server`, `client`) |
| **Shared Protocol** | `zod` (`^4.6`) discriminated unions (`shared/src/protocol.ts`) shared across server and client |
| **Backend (`server/`)** | Fastify `5`, `@fastify/websocket`, `@fastify/static`, `ws`, `fast-xml-parser` (read-only SVG inspection), `tsx` |
| **Frontend (`client/`)** | React `19`, Vite `6`, `dompurify`, `motion`, `react-zoom-pan-pinch`, `roughjs`, `perfect-freehand`, `canvas-confetti`, `lucide-react`, Web Audio API |
| **Testing & Infra** | Vitest `3`, Docker (multi-stage `node:22-slim`, non-root), GCP Cloud Run (`europe-west3`), GitHub Actions CI/CD |

---

## Setup & Installation (Local Development)

### Prerequisites
- **Node.js 22+** (`node -v`) and `npm`
- *(Optional)* Docker Desktop (for local container builds or Cloud Run deploys)
- *(Optional)* API keys in `.env` — **you can run and explore the app without any API keys** using the 3 pre-baked preset worlds, deterministic fallback blueprints, and in-memory telemetry buffer.

### 1. Clone, Install & Configure

```bash
git clone https://github.com/bbh-hackathon/2-Curious.git
cd 2-Curious

# Install all workspace dependencies (shared, server, client)
npm ci

# Create your local environment file (never commit .env!)
cp .env.example .env
# Optional: fill in ESPRESSO_API_KEY, GEMINI_API_KEY, GRADIUM_API_KEY, CLICKHOUSE_*
```

### 2. Verify Typecheck, Tests & Build

```bash
npm run typecheck   # Builds shared, then typechecks shared, server, and client
npm test            # Runs all offline Vitest unit tests (no API keys required)
npm run build       # Builds shared -> client -> server
```

### 3. Run Locally

**Development mode** (hot-reloading Vite on `:5173` proxying `/ws` and `/api/*` to Fastify on `:8080`):
```bash
npm run dev
# Open http://localhost:5173 (and http://localhost:5173/observability)
```

**Production bundle locally:**
```bash
npm run build
npm start
# Open http://localhost:8080 (and http://localhost:8080/observability)
```

**Run via Docker locally:**
```bash
docker build -t curious-minds .
docker run --rm -p 8080:8080 --env-file .env curious-minds
# Open http://localhost:8080
```

### 4. Developer & Benchmark CLI Scripts

```bash
# Regenerate doc/backend-architecture.gif & client/public/backend-architecture.gif from /workflow?capture=1
npm run build && npm run workflow:gif

# Live Gemini Vision benchmark & single-photo CLI (requires GEMINI_API_KEY)
npm run test:vision -w server

# Regenerate cached F13 + Gemini preset worlds in server/src/preset-worlds/
npm run bake:presets -w server
```

---

## Environment Variables & Per-Stage Gemini Models

All environment variables are validated at startup in `server/src/config.ts` (template in `.env.example`):

| Env Var | Default | Description |
|---|---|---|
| `PORT` | `8080` | Server port (binds `0.0.0.0`). |
| `NODE_ENV` | `development` | `development`, `test`, or `production`. |
| `ESPRESSO_API_KEY` | *(optional)* | F13 Espresso API key for live SVG + X-Ray PNG generation. |
| `GEMINI_API_KEY` | *(optional)* | Google Gemini API key (`@google/genai`). |
| `GEMINI_MODEL_DEFAULT` | `gemini-3.8-flash` | Global fallback model for all Gemini stages. |
| `GEMINI_MODEL_VISION` | `GEMINI_MODEL_DEFAULT` | Image recognition & mode classification (`.env.example` suggests `gemini-4-hydrogen`). |
| `GEMINI_MODEL_VISION_QUICK` | `gemini-3.5-flash-lite` | Fast quick-reaction model used by `server/src/services/image-analysis/`. |
| `GEMINI_MODEL_PLANNER` | `GEMINI_MODEL_DEFAULT` | Structured turn planning & `422` prompt simplification. |
| `GEMINI_MODEL_HTML5` | `GEMINI_MODEL_DEFAULT` | Post-F13 `StageBlueprint` JSON generation. |
| `GEMINI_MODEL_FOLLOWUP` | `GEMINI_MODEL_DEFAULT` | Kid-friendly explanations on part taps. |
| `GRADIUM_API_KEY` | *(optional)* | Gradium Realtime Voice API key (ASR + TTS). |
| `GRADIUM_REGION` | `eu` | Gradium region (`eu` or `us`). |
| `GRADIUM_VOICE_ID` | *(curated per language)* | Optional voice override for Gradium TTS. |
| `TAVILY_API_KEY` | *(optional)* | Reserved for Tavily fact search (client deferred). |
| `CLICKHOUSE_URL` | *(optional)* | ClickHouse Cloud URL; falls back to in-memory telemetry if unset. |
| `CLICKHOUSE_USERNAME` | `default` | ClickHouse username. |
| `CLICKHOUSE_PASSWORD` | *(optional)* | ClickHouse password. |
| `CLICKHOUSE_DATABASE` | `default` | ClickHouse database name. |

Every ClickHouse span logs the **exact resolved model string**, visible on `/observability`.

---

## API Endpoints Overview

| Endpoint | Description |
|---|---|
| `WS /ws` | Primary real-time session protocol (`session.init`, `image.capture`, `audio.*`, `text.query`, `part.tap`, `language.change` → `vision.ready`, `asr.*`, `plan.ready`, `tts.*`, `svg.raw`, `stage.blueprint`, `error`). |
| `GET /healthz`, `GET /api/health` | Health status, active resolved models, and partner configuration flags. |
| `GET /api/metrics` | Latency percentiles (`p50`/`p95`), error rates, mode breakdown, and turn waterfalls (ClickHouse or in-memory fallback). |
| `GET /api/stage/samples` | Lists metadata for the 3 cached preset worlds (`space-rocket`, `food-cycle`, `day-and-night`). |
| `GET /api/stage/samples/:id` | Returns a complete pre-baked `StageRenderResponse` at `0 ms` AI latency. |
| `POST /api/stage/render` | Renders a preset world or generates a `StageBlueprint` for any submitted raw F13 SVG. |

Full schemas are defined in [`shared/src/protocol.ts`](./shared/src/protocol.ts) and documented in [`doc/spec/SPEC-v2.md`](./doc/spec/SPEC-v2.md).

---

## Deploying to GCP Cloud Run (`europe-west3`)

CI/CD runs automatically via `.github/workflows/deploy.yml` (`npm ci` → `typecheck` → `test` → `build` → Cloud Run deploy on `main` when GCP secrets are configured). For manual teammate deploys, project defaults (`berlinhack26ber-4307`, `europe-west3`, `curious-minds`) are built into `scripts/deploy-cloudrun.sh`:

```bash
gcloud auth login
npm run deploy          # Build linux/amd64 image, push to Artifact Registry, sync .env, deploy
npm run deploy:env      # Fast env-only sync without rebuilding container
npm run hooks:install   # Optional: auto-deploy on commit via .githooks/post-commit
```

*(To skip the post-commit deploy on a single commit, run `SKIP_CLOUDRUN_DEPLOY=1 git commit ...`.)*

---

## Repository Structure

```text
2-Curious/
├── LICENSE                              # MIT License
├── README.md                            # Project overview, setup, stack & API reference
├── AGENTS.md                            # Engineering guidelines, mobile UX & security invariants
├── Dockerfile                           # Multi-stage Node 22 slim, non-root, port 8080
├── .env.example                         # Environment variable template
├── vitest.config.ts                     # Workspace Vitest configuration
├── .githooks/post-commit                # Optional auto-deploy hook for Cloud Run
├── .github/workflows/deploy.yml         # CI: typecheck + test + build + Cloud Run deploy
├── scripts/
│   ├── deploy-cloudrun.sh               # Teammate-safe local Cloud Run deploy script
│   └── generate-workflow-gif.mjs        # Captures /workflow?capture=1 into doc/ & client/public/ GIFs
├── doc/
│   ├── backend-architecture.gif         # Animated end-to-end backend pipeline GIF
│   ├── spec/SPEC-v2.md                  # As-built technical specification & deviations from v1
│   ├── spec/SPEC.md                     # Original pre-build technical specification (v1)
│   ├── f13-espresso-api.pdf             # F13 Espresso API reference
│   ├── prds/                            # Product requirements (real-world photo understanding)
│   ├── plans/                           # Implementation & benchmark plans
│   └── handover/                        # Experiment reports & hackathon session notes
├── shared/src/
│   ├── protocol.ts                      # Single source of truth for WS, REST & Blueprint Zod schemas
│   └── protocol.test.ts
├── server/src/
│   ├── index.ts                         # Fastify + static SPA + /ws + /api/metrics + /api/stage/* + /healthz
│   ├── config.ts                        # Zod env validation + per-stage Gemini model resolver
│   ├── svg-inspector.ts                 # Strictly read-only F13 SVG inspector (fast-xml-parser)
│   ├── stage-blueprint.ts               # Post-F13 Gemini StageBlueprint generator + instant fallback
│   ├── dev-samples.ts                   # Cached preset world loader
│   ├── preset-worlds/                   # Baked F13 + Gemini worlds (space-rocket, food-cycle, day-and-night)
│   ├── clients/                         # Partner adapters: espresso.ts, gemini.ts, gradium.ts, clickhouse.ts
│   ├── services/image-analysis/         # Standalone real-world photo analyzer + offline Vitest suite
│   └── scripts/                         # CLI utilities: bake-preset-worlds.ts, test-image-analyzer.ts
└── client/
    ├── public/backend-architecture.gif  # Served directly at /backend-architecture.gif
    └── src/
        ├── App.tsx                      # Mobile-first split studio + /workflow + /observability views
        ├── hooks/                       # useWebSocket.ts, useMicStream.ts, useAudioPlayer.ts
        └── components/
            ├── BackendWorkflow.tsx      # Interactive animated backend pipeline visualizer (/workflow)
            ├── CameraCapture.tsx        # Camera snap, upload & 4 built-in demo photos
            ├── Observability.tsx        # Live ClickHouse p50/p95 latency charts & turn waterfalls
            ├── StageViewer.tsx          # Primary 5-Layer GamifiedStage + legacy sandboxed iframe toggle
            └── stage/                   # GamifiedStage, XRayArtLayer, RoughHighlightLayer, ParticleCanvas,
                                         # TraceOverlay, CuriousBuddy, ExplorerPassport, soundFx
```

---

## Documentation Index

- [`doc/spec/SPEC-v2.md`](./doc/spec/SPEC-v2.md) — **As-Built Technical Specification** (complete architecture, Mermaid diagrams, protocol reference, 5-Layer Gamified Stage design, and explicit deviations from original `SPEC.md`).
- [`doc/spec/SPEC.md`](./doc/spec/SPEC.md) — Original pre-build technical specification (preserved for historical comparison).
- [`AGENTS.md`](./AGENTS.md) — Engineering guidelines, mobile-first UX rules, partner SDK contracts, and security invariants.
- [`doc/prds/real-world-photo-understanding.prd.md`](./doc/prds/real-world-photo-understanding.prd.md) & [`doc/plans/real-world-photo-understanding.plan.md`](./doc/plans/real-world-photo-understanding.plan.md) — PRD, design, and benchmark plan for `server/src/services/image-analysis/`.
- [`doc/f13-espresso-api.pdf`](./doc/f13-espresso-api.pdf) — F13 Espresso API specification.

---

## License

Released under the [MIT License](./LICENSE).
