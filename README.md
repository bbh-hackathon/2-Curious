# Curious Minds (`2-Curious`)

> **BIG BERLIN HACK (Nov 28–29, 2026)** · **Track:** F13 Espresso (`70% Creativity / 30% Solves a real problem`)

**Curious Minds** is an open, zero-login, mobile-first voice-and-camera web app for kids (ages 5–10). A child snaps a photo of anything around them—or a drawing they made on paper—and asks a question out loud. Within seconds, their curiosity turns into a **talking, clickable, animated HTML5 vector toy** backed by real facts.

- **Live Cloud Run App (`europe-west3`):** https://curious-minds-544068092530.europe-west3.run.app
- **Live Observability Dashboard:** https://curious-minds-544068092530.europe-west3.run.app/observability

---

## Experience Modes

Kids never have to pick a mode—**Gemini Vision** classifies the captured image automatically:

1. **Real-World X-Ray Mode** *(photos of everyday objects: bicycle, sunflower, coffee machine, sneaker, toaster, etc.)*
   - Generates a labeled vector diagram via **F13 Espresso** (`labels: true`, `photo: true`).
   - Includes a **Magic X-Ray Slider** fading smoothly between Espresso's pixel-aligned photorealistic PNG and the labeled SVG diagram.
   - Every SVG `<text>` label is tappable (triggers **Gradium TTS** explanations), paired with interactive animations, playful controls, and a **Quiz Mode**.
2. **Doodle-to-Alive Mode** *(photos of kids' paper drawings: rocket, dinosaur, robot, castle, etc.)*
   - Transforms the drawing into crisp vector art via **F13 Espresso**.
   - **Gemini HTML5** brings it to life with animations, `<canvas>` particle effects, interactive action buttons, and voice narration.

Built-in **demo sample photos** (**Bicycle**, **Sunflower**, **Rocket Doodle**, **Dino Doodle**) are included directly in the capture dock for instant testing on camera-less laptops or stage demos.

---

## Quick Start (Local Development)

Requires **Node.js 22+**.

```bash
# 1. Install all workspace dependencies (shared, server, client)
npm ci

# 2. Configure environment variables (never commit .env!)
cp .env.example .env
# Fill in ESPRESSO_API_KEY, GEMINI_API_KEY, TAVILY_API_KEY, GRADIUM_API_KEY, CLICKHOUSE_*

# 3. Run typecheck and production build
npm run typecheck
npm run build

# 4. Run local dev servers (Vite on :5173 proxying WS/API to Fastify on :8080)
npm run dev
```

To run the production bundle locally:

```bash
npm run build
npm start
# Open http://localhost:8080 (and http://localhost:8080/observability)
```

---

## Deploying to GCP Cloud Run (`europe-west3`)

All non-secret project defaults (`berlinhack26ber-4307`, `europe-west3`, `curious-minds`) are built into `scripts/deploy-cloudrun.sh`.

```bash
# Authenticate gcloud with project access & ensure Docker Desktop is running
gcloud auth login

# Build linux/amd64 image, push to Artifact Registry, merge local .env, and deploy
npm run deploy

# Fast env-only sync without rebuilding the container
npm run deploy:env

# Optional: auto-deploy on every git commit via tracked .githooks/post-commit
npm run hooks:install
```

*(To skip the post-commit deploy on a single commit, run `SKIP_CLOUDRUN_DEPLOY=1 git commit ...`.)*

---

## Partner Stack (6)

| Partner | Role |
|---|---|
| **F13 Espresso** | Text-to-SVG labeled illustrations + pixel-aligned X-Ray PNGs (OpenAI-compatible API) |
| **Gradium (EU)** | Real-time WebSocket ASR (speech-to-text) and TTS with word-level caption timings |
| **Google Gemini** | Per-stage configurable models (`Vision`, `Planner`, `HTML5`, `Follow-up`) via `@google/genai` |
| **Tavily** | Fast web search powering live *"Did you know?"* cards and grounded facts |
| **ClickHouse Cloud** | Async `pipeline_events` telemetry + `/api/metrics` & live `/observability` waterfall dashboard |
| **Aikido Hygiene** | Strict `<iframe sandbox="allow-scripts">`, CSP, DOMPurify SVG sanitization, Zod validation, 0 `npm audit` vulns, non-root `node:22-slim` container |

---

## Per-Stage Configurable Gemini Models

Models can be tuned per pipeline stage via environment variables without code changes:

| Env Var | Stage | Default Fallback |
|---|---|---|
| `GEMINI_MODEL_DEFAULT` | Global fallback | `gemini-2.5-flash` |
| `GEMINI_MODEL_VISION` | Image recognition & mode classification | `GEMINI_MODEL_DEFAULT` |
| `GEMINI_MODEL_PLANNER` | Structured JSON planning | `GEMINI_MODEL_DEFAULT` |
| `GEMINI_MODEL_HTML5` | Interactive HTML5 stage generation | `GEMINI_MODEL_DEFAULT` |
| `GEMINI_MODEL_FOLLOWUP` | Kid-friendly tap & voice follow-ups | `GEMINI_MODEL_DEFAULT` |

Every ClickHouse telemetry span logs the **exact resolved model string**, visible on `/observability`.

---

## Repository Structure

```text
2-Curious/
├── AGENTS.md                        # Coding agent rules, mobile UX & stack invariants
├── README.md
├── Dockerfile                       # Multi-stage Node 22 slim, non-root, port 8080
├── .env.example
├── .githooks/post-commit            # Auto-builds & deploys to Cloud Run on commit
├── scripts/deploy-cloudrun.sh       # Teammate-safe local Cloud Run deploy script
├── .github/workflows/deploy.yml     # CI typecheck + build + Cloud Run deploy
├── doc/
│   ├── spec/SPEC.md                 # Full technical specification & Mermaid diagrams
│   └── f13-espresso-api.pdf         # F13 Espresso API reference
├── shared/src/protocol.ts           # Single source of truth for WS Zod schemas & metrics types
├── server/src/
│   ├── index.ts                     # Fastify + static SPA + /ws + /api/metrics + /api/health + /healthz
│   ├── config.ts                    # Zod env validation + per-stage Gemini model resolver
│   └── clients/clickhouse.ts        # Async ClickHouse telemetry + /api/metrics queries + fallback buffer
└── client/src/
    ├── App.tsx                      # Mobile-first exploration view + /observability toggle
    ├── hooks/useWebSocket.ts        # Typed auto-reconnecting WS hook
    └── components/
        ├── CameraCapture.tsx        # Mobile camera upload + built-in sample demo photos
        ├── StageViewer.tsx          # Sandboxed HTML5 iframe + DOMPurify SVG/X-Ray fallback
        └── Observability.tsx        # Live ClickHouse p50/p95 latency charts & turn waterfalls
```

---

## Documentation

- [`doc/spec/SPEC.md`](./doc/spec/SPEC.md) — Complete technical specification, architecture & sequence diagrams, WebSocket protocol, SVG inspector contract, Cloud Run deployment, and build milestones.
- [`doc/f13-espresso-api.pdf`](./doc/f13-espresso-api.pdf) — F13 Espresso API documentation.
- [`AGENTS.md`](./AGENTS.md) — Engineering guidelines, mobile-first UX rules, SDK rules, and security invariants.
