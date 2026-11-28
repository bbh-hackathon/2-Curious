# Curious Minds — Technical Specification

> **Event:** BIG BERLIN HACK (Nov 28–29, 2026) · **Track:** F13 Espresso (`70% Creativity / 30% Solves a real problem`)
> **Partner Stack (6):** F13 Espresso · Gradium (ASR + TTS) · Google Gemini (per-stage configurable) · Tavily · ClickHouse · Aikido

---

## 1. Product Vision

**Curious Minds** is an open, zero-login, voice-and-camera web app for kids (ages 5–10). A child snaps a photo of anything around them—or a drawing they made on paper—and asks a question out loud. Within seconds, their curiosity turns into a **talking, clickable, animated HTML5 vector toy** backed by real facts.

### Two Auto-Detected Experience Modes
Kids never pick a mode; **Gemini Vision** classifies the image automatically:

1. **Real-World X-Ray Mode** *(photo of a bicycle, flower, coffee machine, sneaker, toaster, etc.)*
   - Generates a labeled vector diagram/drawing via **F13 Espresso** with `labels: true` and `photo: true`.
   - Includes a **Magic X-Ray Slider** fading smoothly between Espresso's pixel-aligned photorealistic PNG and the labeled vector diagram.
   - Every SVG `<text>` label becomes tappable (triggers **Gradium TTS** explanation), plus interactive animations, playful controls (e.g., *Sunlight* slider, *Pedal Speed* slider), and a **Quiz Mode** that hides labels and challenges the kid to tap the right part.
2. **Doodle-to-Alive Mode** *(photo of a kid's paper drawing—rocket, dinosaur, robot, castle)*
   - Transforms the kid's drawing into crisp vector art via **F13 Espresso**.
   - **Gemini HTML5** brings it to life with animations, HTML5 `<canvas>` particle effects (thruster flames, sparkles, rain), interactive action buttons (*"Launch!"*, *"Roar!"*, *"Dance!"*), and voice narration.

### Continuous Curiosity Loop
- Kids can **tap any part** of the HTML5 scene to hear Gradium explain it.
- Kids can **ask follow-up voice questions** over the same WebSocket (*"What does that red part do?"*, *"Make it faster!"*, *"Say the labels in German!"*).
- Includes a **text input fallback** alongside voice so the app works smoothly even on devices/environments without a mic.

---

## 2. System Architecture & Diagrams

### 2.1 System Flow Diagram

```mermaid
flowchart TD
    Client[Kid WebApp - React + Vite + HTML5 Stage] <-->|WebSocket| Server[Node 22 + Fastify + ws on GCP Cloud Run]

    Server -->|Photo bytes| GemVision[Gemini Vision - GEMINI_MODEL_VISION]
    Server <-->|Live PCM audio| GradASR[Gradium EU ASR WS]

    GemVision --> GemPlan[Gemini Planner - GEMINI_MODEL_PLANNER]
    GradASR --> GemPlan

    GemPlan -->|Immediate reaction| GradTTS[Gradium EU TTS WS]
    GemPlan -->|Fast web facts| Tavily[Tavily Search API]
    GemPlan -->|Text -> SVG + PNG| F13[F13 Espresso API]

    GradTTS -->|Audio + word timings| Client
    Tavily -->|Live Did You Know cards| Client
    F13 -->|Raw SVG + X-Ray PNG immediately| Client

    F13 -->|Compact SVG summary| GemHTML[Gemini HTML5 Gen - GEMINI_MODEL_HTML5]
    Tavily --> GemHTML
    GemHTML -->|HTML5 with injected SVG + PNG| Client

    Client -->|Part tap / voice follow-up| GemFollow[Gemini Follow-up - GEMINI_MODEL_FOLLOWUP]
    GemFollow --> GradTTS

    Server -.->|Async span telemetry| CH[(ClickHouse Cloud)]
```

### 2.2 End-to-End Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    participant Kid as Kid WebApp (Client)
    participant WS as Server (Fastify + WS)
    participant Gem as Gemini (Per-Stage Models)
    participant Grad as Gradium EU (ASR + TTS)
    participant Tav as Tavily Search
    participant F13 as F13 Espresso API
    participant CH as ClickHouse

    Kid->>WS: session.init
    WS-->>Kid: session.ready (sessionId, active models)

    Note over Kid,Grad: Parallel Capture & Recognition
    Kid->>WS: image.capture (photo base64)
    WS->>Gem: Vision analysis (GEMINI_MODEL_VISION)
    Kid->>WS: audio.start + audio.chunk (stream)
    WS->>Grad: Stream PCM audio (EU ASR WS)
    Grad-->>WS: Partial transcript
    WS-->>Kid: asr.partial
    Kid->>WS: audio.end
    Grad-->>WS: Final transcript
    WS-->>Kid: asr.final
    Gem-->>WS: Vision context + mode (xray / doodle)
    WS-->>Kid: vision.ready
    WS--)CH: Log vision + asr spans

    Note over WS,Gem: Merge & Plan
    WS->>Gem: Merge vision + transcript (GEMINI_MODEL_PLANNER)
    Gem-->>WS: Plan JSON (espressoPrompt, labels, photo, language, tavilyQuery, voiceIntro)
    WS-->>Kid: plan.ready

    Note over WS,F13: Parallel Fan-out (Zero Dead Air)
    par Voice Intro
        WS->>Grad: Synthesize voiceIntro (EU TTS WS)
        Grad-->>WS: Audio chunks + word timings
        WS-->>Kid: tts.audio + tts.word + tts.done
    and Live Discovery Feed
        WS->>Tav: Fast search (tavilyQuery)
        Tav-->>WS: Answer + Did You Know cards
        WS-->>Kid: tavily.facts (rendered while drawing)
    and Vector Illustration
        WS->>F13: POST /chat/completions (espresso, labels: true, photo: true)
        F13-->>WS: Labeled SVG + aligned X-Ray PNG
        WS-->>Kid: svg.raw (immediate preview + X-Ray slider)
    end
    WS--)CH: Log tts + tavily + f13 spans

    Note over WS,Kid: HTML5 Hydration (1ms Lossless SVG Injection)
    WS->>WS: svg-inspector extracts compact summary + tags labels
    WS->>Gem: Summary + Tavily facts -> HTML5 template (GEMINI_MODEL_HTML5)
    Gem-->>WS: Self-contained HTML5 with {{ESPRESSO_SVG}} placeholder
    WS->>WS: Inject full F13 SVG + X-Ray PNG
    WS-->>Kid: html5.ready (renders in sandboxed iframe)
    WS--)CH: Log html5 span

    Note over Kid,Grad: Continuous Curiosity Loop
    Kid->>WS: part.tap (via iframe postMessage)
    WS->>Gem: Short kid-friendly explanation (GEMINI_MODEL_FOLLOWUP)
    Gem-->>WS: Explanation text
    WS->>Grad: Synthesize explanation (EU TTS WS)
    Grad-->>WS: Audio chunks + word timings
    WS-->>Kid: tts.audio + tts.word + tts.done
    WS--)CH: Log followup + tts spans
```

---

## 3. End-to-End Pipeline & Latency Strategy

Because **F13 Espresso** drawings can take several seconds (non-streaming, up to 300s timeout), the pipeline eliminates dead air via **parallel execution** and **progressive WebSocket updates**:

| Phase | Trigger | Parallel Work | What the Kid Sees / Hears |
|---|---|---|---|
| **1. Capture** | Kid snaps photo | `image.capture` sent immediately → **Gemini Vision** starts *before* the kid even finishes talking | Camera preview + big pulsing Walkie-Talkie mic button |
| **2. Ask** | Kid holds mic & speaks | Audio chunks stream live to **Gradium EU ASR** (`wss://eu.api.gradium.ai/api/speech/asr`) | Live partial transcript bubbles appear |
| **3. Plan** | Both Vision + ASR done | **Gemini Planner** produces strict JSON: `mode`, `espresso_prompt`, `labels`, `photo`, `language`, `tavily_query`, `voice_intro` | Status pill updates (*"Getting ready..."*) |
| **4. Fan-out** | Plan ready | **3 parallel calls**:<br>a) **Gradium EU TTS** speaks `voice_intro`<br>b) **Tavily** `fast` search fetches facts<br>c) **F13 Espresso** generates `<svg>` + optional `photo: true` PNG | `~1s`: Friendly voice talks back with synced captions<br>`~1.5s`: **"Did you know?"** fact cards stream in live<br>`~5–15s`: Raw **F13 SVG + X-Ray slider** renders immediately |
| **5. Hydrate** | F13 SVG + Tavily done | Server runs `svg-inspector` → extracts ~1–2 KB summary → **Gemini HTML5** outputs interactive HTML5 with `{{ESPRESSO_SVG}}` placeholder → server injects full lossless SVG in `<1ms` | Scene smoothly upgrades into an animated, clickable interactive HTML5 toy with controls & quiz |
| **6. Explore** | Kid taps part or asks follow-up | Tap sends `part.tap` (or follow-up voice) → **Gemini Follow-up** generates kid-friendly answer → **Gradium TTS** speaks it aloud | Instant voice answers & interactive replay |

### Graceful Fallbacks (Demo-Proofing)
- **F13 `422 unsupported_request`**: Server retries once via Gemini Planner with a simplified concrete drawable noun (e.g., `"a red bicycle"`).
- **F13 `429 rate_limit_exceeded`**: Respect `Retry-After` (max 2 req/sec per key) with single backoff retry.
- **Gemini HTML5 failure/timeout**: The client already rendered the sanitized raw F13 SVG + built-in X-Ray slider + auto-wired clickable `<text>` labels as a baseline fallback—so the demo never breaks.
- **Tavily / ClickHouse unavailable**: Non-blocking; logged and skipped cleanly without failing the user turn.

---

## 4. Per-Stage Configurable Gemini Models

Every Gemini call uses `@google/genai` through a single helper `getModelForStage(stage)` backed by environment variables so models can be tuned or swapped per stage without code changes:

| Env Var | Stage | Purpose | Default Fallback |
|---|---|---|---|
| `GEMINI_MODEL_DEFAULT` | Global fallback | Used when a stage-specific var is unset | `gemini-2.5-flash` |
| `GEMINI_MODEL_VISION` | Stage 2a (`vision`) | Multimodal image recognition + object/doodle classification | `GEMINI_MODEL_DEFAULT` |
| `GEMINI_MODEL_PLANNER` | Stage 2b (`planner`) | Structured JSON prompt translation for Espresso + Tavily + voice intro | `GEMINI_MODEL_DEFAULT` |
| `GEMINI_MODEL_HTML5` | Stage 4 (`html5`) | Generates interactive HTML5 + CSS + JS toy around `{{ESPRESSO_SVG}}` | `GEMINI_MODEL_DEFAULT` |
| `GEMINI_MODEL_FOLLOWUP` | Stage 5 (`followup`) | Fast kid-friendly explanations on part taps & voice follow-ups | `GEMINI_MODEL_DEFAULT` |

Every ClickHouse telemetry event records the **exact resolved model string** used for that stage, making A/B latency & quality comparisons visible on `/observability`.

---

## 5. Partner Integration Contracts

### 5.1 F13 Espresso (`server/src/clients/espresso.ts`)
- **SDK**: `openai` (`baseURL: "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1"`, `apiKey: ESPRESSO_API_KEY`, `timeout: 300_000`, `maxRetries: 0`).
- **Request**:
  ```ts
  {
    model: "espresso",
    messages: [{ role: "user", content: plan.espressoPrompt }],
    labels: plan.labels,       // true for drawings
    language: plan.language,   // e.g. "en", "de", "es", "fr"
    photo: plan.photo,         // true for drawings & diagrams -> X-Ray overlay
  }
  ```
- **Response**:
  - `choices[0].message.content` → complete `<svg xmlns="http://www.w3.org/2000/svg" ...>...</svg>`
  - Optional `generated_image.image.b64_json` → pixel-aligned PNG (`1024x1024`)

### 5.2 Gradium Realtime Voice (`server/src/clients/gradium.ts`)
- **Region**: EU endpoints (`GRADIUM_REGION=eu` default; supports `us`).
- **ASR (STT)**: `wss://eu.api.gradium.ai/api/speech/asr` (`x-api-key: GRADIUM_API_KEY`)
  - Browser captures mic audio via `AudioWorklet` / `MediaRecorder`, streams PCM chunks over our WebSocket, server proxies to Gradium ASR and forwards partial + final transcripts back to client.
- **TTS**: `wss://eu.api.gradium.ai/api/speech/tts` (`x-api-key: GRADIUM_API_KEY`)
  - Setup message: `{"type": "setup", "voice_id": "<GRADIUM_VOICE_ID>", "model_name": "default", "output_format": "wav"}`
  - Streams `{"type": "audio", "audio": "<base64>"}` chunks + `{"type": "text", "text": "...", "start_s": 0.2, "stop_s": 0.6}` word timings to client for synced captions & talking buddy animation.

### 5.3 Tavily (`server/src/clients/tavily.ts`)
- **SDK**: `@tavily/core`
- **Call**:
  ```ts
  tvly.search(plan.tavilyQuery, {
    searchDepth: "fast",
    topic: "general",
    maxResults: 4,
    includeAnswer: "basic",
    includeFavicon: true,
  });
  ```
- Streams structured `DidYouKnowCard[]` (`title`, `snippet`, `url`, `favicon`, `answer`) over WebSocket immediately to entertain and educate the kid while Espresso generates, and passes condensed facts to Gemini Stage 4.

### 5.4 ClickHouse Observability (`server/src/clients/clickhouse.ts`)
- **SDK**: `@clickhouse/client`
- **Table DDL** (auto-initialized on server startup when configured):
  ```sql
  CREATE TABLE IF NOT EXISTS pipeline_events (
      event_id UUID DEFAULT generateUUIDv4(),
      session_id String,
      turn_id String,
      stage LowCardinality(String),
      provider LowCardinality(String),
      model String,
      mode LowCardinality(String),
      language LowCardinality(String),
      latency_ms UInt32,
      payload_bytes UInt32,
      status LowCardinality(String),
      error_code String DEFAULT '',
      created_at DateTime64(3) DEFAULT now64(3)
  ) ENGINE = MergeTree()
  ORDER BY (created_at, session_id, stage);
  ```
- **API & UI**:
  - `GET /api/metrics` returns p50/p95 latency per stage, total explorations, mode breakdown (`xray` vs `doodle` vs `diagram` vs `map`), error rate, and the last 20 turn waterfalls.
  - `/observability` tab in the frontend renders live charts + turn waterfall for judges.

### 5.5 Aikido Security Hygiene
- Zero exposed secrets; `.env` gitignored; all API keys server-side only.
- Strict `<iframe sandbox="allow-scripts" srcdoc={...}>` (**never** `allow-same-origin` or `allow-top-navigation`).
- Strict CSP inside generated HTML5 (`default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:`).
- Sanitize raw F13 SVG with `DOMPurify` (SVG profile, forbidding `<script>` / `on*`) before direct preview rendering.
- Zod schema validation + payload size limits (`image <= 6 MB`, `text <= 1000 chars`) on all WebSocket messages.
- Non-root user in `Dockerfile`, pinned `node:22-slim`, minimal runtime deps.

---

## 6. WebSocket Protocol (`shared/src/protocol.ts`)

Single WebSocket endpoint: `wss://<host>/ws` (JSON frames validated with Zod).

### Client → Server
| `type` | Payload | Purpose |
|---|---|---|
| `session.init` | `{ sessionId?, preferredLanguage? }` | Starts/resumes session |
| `image.capture` | `{ turnId, mimeType, imageBase64 }` | Triggers Gemini Vision immediately |
| `audio.start` | `{ turnId, sampleRate, mimeType }` | Opens upstream Gradium ASR stream |
| `audio.chunk` | `{ turnId, audioBase64 }` | Streams mic audio chunk |
| `audio.end` | `{ turnId }` | Signals end of speech → triggers Plan + Fan-out |
| `text.query` | `{ turnId, text, language? }` | Text fallback (skips ASR, runs Plan + Fan-out directly) |
| `part.tap` | `{ turnId, label, context? }` | Kid tapped an SVG label → Gemini Follow-up + Gradium TTS |
| `language.change` | `{ turnId, language }` | Re-runs Espresso with updated `language` code |

### Server → Client
| `type` | Payload | Purpose |
|---|---|---|
| `session.ready` | `{ sessionId, models }` | Confirms connection & active stage models |
| `stage.status` | `{ turnId, stage, state, latencyMs? }` | Drives playful progress indicator |
| `vision.ready` | `{ turnId, mode, summary, subject }` | Photo recognized |
| `asr.partial` | `{ turnId, text }` | Live speech transcript |
| `asr.final` | `{ turnId, text }` | Final speech transcript |
| `plan.ready` | `{ turnId, mode, espressoPrompt, language, voiceIntro }` | Shows what we're creating |
| `tts.audio` | `{ turnId, seq, audioBase64, format }` | Streamed Gradium voice chunk |
| `tts.word` | `{ turnId, word, startS, stopS }` | Word-level caption / lip-sync timing |
| `tts.done` | `{ turnId }` | Speech playback finished |
| `tavily.facts` | `{ turnId, answer?, cards: [{ title, snippet, url, favicon? }] }` | Live *"Did you know?"* feed |
| `svg.raw` | `{ turnId, svg, photoBase64?, labels: string[] }` | Immediate render of Espresso SVG + X-Ray photo |
| `html5.ready` | `{ turnId, html, fallbackLabels: string[] }` | Full interactive HTML5 experience ready |
| `error` | `{ turnId?, stage, message, recoverable }` | Non-fatal error banner / fallback notice |

---

## 7. SVG Inspector & HTML5 Rendering Contract

### 7.1 `svg-inspector.ts` (Solving the 1 MB SVG Token Trap)
Instead of sending a 500 KB SVG to Gemini:
1. Parse the Espresso SVG server-side (`fast-xml-parser` or lightweight regex/DOM parser).
2. Extract a compact JSON summary (~1–2 KB):
   - `viewBox`, `width`, `height`
   - `labels`: array of `{ index, text, x, y }` for every `<text>` node
   - `groupIds`: top-level `<g id="...">` names (if present)
   - `hasPhoto`: boolean (`photo: true` PNG present)
3. Stamp deterministic `data-cm-label="<index>"` attributes onto `<text>` elements in the SVG so Gemini's generated JS can reliably query `[data-cm-label]`.
4. Gemini outputs a self-contained HTML5 document containing:
   - `{{ESPRESSO_SVG}}` inside the main stage container
   - `{{ESPRESSO_PHOTO_DATA_URI}}` inside an aligned overlay `<img>` (if `hasPhoto === true`)
   - Kid-friendly CSS animations, X-Ray opacity slider (if `hasPhoto`), clickable `<text>` labels, 1–2 playful interactive controls (slider/buttons/canvas effects), and a toggleable **Quiz Mode**.
5. Server injects the full SVG and photo via safe function replacement (`template.replace("{{ESPRESSO_SVG}}", () => annotatedSvg)`) and strips any disallowed external URLs/tags.

### 7.2 `iframe ↔ Parent` `postMessage` Contract
Inside the sandboxed HTML5 `<iframe>`:
```js
window.parent.postMessage(
  { source: "curious-minds-stage", type: "speak", label: "Chloroplast", text: "Chloroplasts make food from sunlight!" },
  "*"
);
```
Parent React app listens for `event.data?.source === "curious-minds-stage"` and validates the message with Zod:
- `type: "speak"` → sends `part.tap` over WebSocket (or plays TTS directly via server) so Gradium speaks the explanation!
- `type: "quiz_score"` → celebrates with confetti + encouraging Gradium voice!

---

## 8. Repository Structure

```text
curious-minds/
├── SPEC.md
├── README.md
├── Dockerfile                     # Multi-stage Node 22 slim, non-root, port 8080
├── .env.example
├── .github/
│   └── workflows/
│       └── deploy.yml             # Typecheck + Build + Cloud Run deploy (public)
├── package.json                   # npm workspaces: shared, server, client
├── shared/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       └── protocol.ts            # Zod schemas & shared WS message types
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts               # Fastify + static SPA + /ws + /api/metrics + /healthz
│       ├── config.ts              # Env parsing + per-stage Gemini model resolver
│       ├── pipeline.ts            # Orchestrates parallel turn execution & fallbacks
│       ├── svg-inspector.ts       # Compact SVG summary + deterministic label tagging + injection
│       └── clients/
│           ├── espresso.ts        # F13 Espresso (OpenAI SDK)
│           ├── gradium.ts         # Gradium EU ASR & TTS WebSockets
│           ├── gemini.ts          # Per-stage Vision, Planner, HTML5, Follow-up
│           ├── tavily.ts          # Fast search -> Did You Know cards
│           └── clickhouse.ts      # Async telemetry + metrics queries
└── client/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── App.tsx                # Kid exploration view + /observability toggle
        ├── hooks/
        │   ├── useWebSocket.ts    # Typed WS client with reconnect
        │   ├── useMicStream.ts    # Hold-to-talk PCM audio streaming
        │   └── useAudioPlayer.ts  # Queued playback of Gradium audio chunks + captions
        └── components/
            ├── CameraCapture.tsx  # Live camera snap + file upload + sample demo photos
            ├── VoiceBar.tsx       # Walkie-talkie button + text fallback + language picker
            ├── BuddyBanner.tsx    # Animated curious buddy + Gradium synced captions
            ├── TavilyFeed.tsx     # Live "Did you know?" discovery cards
            ├── StageViewer.tsx    # Progressive SVG/X-Ray fallback -> HTML5 sandboxed iframe
            └── Observability.tsx  # ClickHouse live latency charts & turn waterfall
```

---

## 9. Deployment: GCP Cloud Run via GitHub Actions

- **Public access**: `--allow-unauthenticated` (open to everyone, zero login).
- **Region**: `europe-west3` (Frankfurt — minimal RTT to Berlin & Gradium EU).
- **WebSocket settings**: `--timeout=3600`, `--session-affinity`, `--min-instances=0` (or `1` during live demo to avoid cold starts), `--memory=1Gi`, `--cpu=1`.
- **Single Container**: Multi-stage `Dockerfile` builds `shared` → `client` (Vite static bundle) → `server` (TypeScript → JS) and serves `client/dist` directly from Fastify on `PORT=8080`.
- **GitHub Actions (`.github/workflows/deploy.yml`)**:
  - Triggers on `push` to `main` (and manual `workflow_dispatch`).
  - Runs `npm ci`, `npm run typecheck`, `npm run build`.
  - Authenticates to GCP via `GCP_SA_KEY` GitHub Secret → builds & pushes image to Artifact Registry → deploys to Cloud Run with runtime env vars (`ESPRESSO_API_KEY`, `GRADIUM_API_KEY`, `GEMINI_API_KEY`, `TAVILY_API_KEY`, `CLICKHOUSE_*`, `GEMINI_MODEL_*`).

---

## 10. Build Milestones (Vertical Slices)

1. **Milestone 1 — Skeleton & Deploy Pipeline**: Monorepo workspaces, `shared/protocol.ts`, Fastify + WS + Vite React shell, `Dockerfile`, `.github/workflows/deploy.yml`, `/healthz`.
2. **Milestone 2 — Core AI Pipeline (Text + Image first)**: Gemini Vision + Planner → parallel Tavily + F13 Espresso (`labels: true`, `photo: true`) → `svg-inspector` → Gemini HTML5 → sandboxed `<iframe>` with X-Ray slider.
3. **Milestone 3 — Realtime Voice (Gradium ASR + TTS)**: Hold-to-talk mic streaming → Gradium EU ASR, Gradium EU TTS intro + `part.tap` voice explanations + word-timed captions.
4. **Milestone 4 — ClickHouse Observability & Polish**: Live telemetry inserts + `/observability` dashboard, demo sample photos (for instant stage backup), Aikido scan & README docs.
