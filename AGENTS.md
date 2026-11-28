# AGENTS.md — Curious Minds (`2-Curious`)

Engineering guidelines and architectural invariants for AI coding agents and contributors working on **Curious Minds**, a zero-login, voice-and-camera web app for kids (ages 5–10) built for **BIG BERLIN HACK 2026** (F13 Espresso track).

> **Canonical references:** Read `doc/spec/SPEC.md` (full architecture, WebSocket protocol, partner contracts, and milestones) and `doc/f13-espresso-api.pdf` before modifying pipeline logic or API clients.

---

## 1. Tech Stack & Monorepo Layout

- **Runtime:** Node.js 22 (ESM, `"type": "module"`), strict TypeScript across all workspaces
- **Monorepo:** npm workspaces (`shared`, `server`, `client`)
- **Backend (`server/`):** Fastify + `@fastify/websocket` (`ws`) + `@fastify/static`
- **Protocol & Validation (`shared/`):** Zod discriminated unions (`shared/src/protocol.ts`)
- **Frontend (`client/`):** React + Vite + TypeScript + HTML5 sandboxed stage + `dompurify`
- **Partners (6):** F13 Espresso (`openai` SDK), Gradium EU ASR/TTS (WS), Google Gemini (`@google/genai`), Tavily (`@tavily/core`), ClickHouse Cloud (`@clickhouse/client`), Aikido (security hygiene)
- **Deployment:** Single multi-stage Docker container (`node:22-slim`, non-root, port `8080`) on GCP Cloud Run (`europe-west3`) via GitHub Actions

```text
2-Curious/
├── AGENTS.md
├── README.md
├── doc/
│   ├── spec/
│   │   └── SPEC.md              # Architecture, WS protocol, partner contracts
│   └── f13-espresso-api.pdf     # F13 Espresso API specification
├── shared/src/protocol.ts       # Single source of truth for WS Zod schemas & types
├── server/src/
│   ├── index.ts                 # Fastify + static SPA + /ws + /api/metrics + /healthz
│   ├── config.ts                # Zod env validation + getModelForStage(stage)
│   ├── pipeline.ts              # Parallel turn orchestration & fallbacks
│   ├── svg-inspector.ts         # Compact SVG summary, label tagging, lossless injection
│   └── clients/                 # espresso.ts, gradium.ts, gemini.ts, tavily.ts, clickhouse.ts
└── client/src/
    ├── App.tsx
    ├── hooks/                   # useWebSocket.ts, useMicStream.ts, useAudioPlayer.ts
    └── components/              # CameraCapture, VoiceBar, BuddyBanner, TavilyFeed, StageViewer, Observability
```

---

## 2. Standard Commands & Verification

Run commands from the repository root:

```bash
npm ci                  # Install workspace dependencies
npm run typecheck       # Typecheck shared -> server -> client
npm run build           # Build shared -> client -> server
npm run dev             # Local dev servers
```

**Before finishing any code change:**
1. Run `npm run typecheck` and `npm run build` (and any test suite once added) and verify they pass.
2. Confirm no secrets, `.env` files, or API keys are staged or committed.
3. Update `.env.example` whenever adding or renaming environment variables, and keep `doc/spec/SPEC.md` in sync when protocol messages change.

---

## 3. TypeScript & Shared Protocol Rules

- Keep `"strict": true` enabled in all `tsconfig.json` files. Avoid `any`; use `unknown` and narrow with Zod.
- Define **all** Client→Server and Server→Client WebSocket frames in `shared/src/protocol.ts` using `z.discriminatedUnion("type", [...])` and export inferred types (`z.infer<typeof ...>`). Never duplicate message types in `server/` or `client/`.
- Validate every untrusted boundary with Zod: incoming WS frames, iframe `postMessage` events, Gemini structured JSON responses, and process environment variables in `server/src/config.ts`.
- Prefer explicit return types on exported functions and small, focused modules aligned with the directory structure above.

---

## 4. Backend Rules (Node 22 + Fastify + WebSockets)

- **Plugin registration order:** Register `@fastify/websocket` **before** declaring routes, with an explicit payload ceiling (e.g., `options: { maxPayload: 10 * 1024 * 1024 }` to accommodate base64-encoded images up to 6 MB raw).
- **Modern `@fastify/websocket` handler signature:** In v10+, the handler receives `(socket, req)` directly—**do not** use legacy `connection.socket`.
- **Payload limits & error recovery:** Enforce `image <= 6 MB` and `text <= 1000 chars` per frame. Return structured recoverable `{ type: "error", turnId, stage, message, recoverable: true }` frames rather than crashing the connection.
- **Lifecycle cleanup:** Always close upstream Gradium WebSocket streams and cancel pending timers/controllers when the client socket emits `close` or `error`.
- **Cloud Run readiness:** Bind Fastify to host `"0.0.0.0"` on `Number(process.env.PORT ?? 8080)`, expose `GET /healthz`, expose `GET /api/metrics`, and serve `client/dist` with SPA fallback via `@fastify/static`.

---

## 5. Frontend Rules (React + Vite + HTML5 Stage)

- Use functional components and custom hooks; always clean up `WebSocket`, `MediaStream`, `AudioContext`, and `window.addEventListener("message", ...)` listeners in `useEffect` cleanup functions.
- **Zero client secrets:** Never expose API keys or partner credentials via `VITE_*` variables. All external AI/search/telemetry calls go through `server/`.
- **Sandboxed HTML5 Stage (Non-Negotiable Security Rule):**
  - Render generated HTML5 exclusively via `<iframe sandbox="allow-scripts" srcdoc={html} />`.
  - **NEVER** add `allow-same-origin`, `allow-top-navigation`, `allow-forms`, or `allow-popups`.
  - Validate every `postMessage` event from the iframe (requiring `event.data?.source === "curious-minds-stage"`) with Zod before sending `part.tap` or triggering TTS.
- **Raw SVG Fallback Preview:** Sanitize raw F13 Espresso SVG with `DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ["script", "foreignObject"], FORBID_ATTR: ["onload", "onerror", "onclick"] })` before rendering in the DOM.
- **Mobile-First & Touch UX (Phones & Tablets First):**
  - Kids primarily hold phones and tablets: design all views mobile-first (`360px`–`430px` portrait up to desktop), use `100dvh` (not `100vh`), enable `viewport-fit=cover`, and apply `env(safe-area-inset-*)` padding for notched displays.
  - **Kid-sized touch targets:** Keep primary buttons, camera/mic controls, stage actions, and X-Ray slider hit areas at least `48px × 48px` with `touch-action: manipulation` (and `user-select: none` on hold-to-talk buttons to avoid long-press text selection).
  - **Zero iOS auto-zoom & horizontal overflow:** Keep form inputs/selects at `font-size >= 16px` on mobile and prevent horizontal scroll (`overflow-x: clip`).
  - **Stage-first layout & bottom thumb dock:** On narrow viewports (`<= 860px`), prioritize the Buddy Banner and Interactive Stage above the fold, keep camera + voice/text controls in a thumb-reachable sticky bottom dock, and collapse technical pipeline logs by default.
  - **Touch-friendly generated HTML5 stages:** Ensure Gemini Stage 4 (`html5`) outputs responsive layouts (`max-width: 100%`, fluid SVG scaling, `pointerdown`/`click` handlers, and `>= 44px` tap targets) that work smoothly on touchscreens.
- **Accessibility & Resilience:** Always keep the **text input fallback** working alongside push-to-talk voice, and provide built-in sample demo photos in `CameraCapture.tsx` for mic-less or camera-less environments.

---

## 6. Partner SDK & Pipeline Invariants

### 6.1 Google Gemini (`@google/genai`)
- **Use the current unified SDK:** Import `{ GoogleGenAI, Type }` from `"@google/genai"` and call `ai.models.generateContent({ model, contents, config })`. **Never** use the deprecated `@google/generative-ai` package or `getGenerativeModel()`.
- **Per-stage model resolution:** Route every Gemini call through `getModelForStage(stage)` in `server/src/config.ts`:
  - `GEMINI_MODEL_DEFAULT` (fallback: `gemini-2.5-flash`)
  - `GEMINI_MODEL_VISION`, `GEMINI_MODEL_PLANNER`, `GEMINI_MODEL_HTML5`, `GEMINI_MODEL_FOLLOWUP`
  - Never hardcode a model string inside client callers.
- **Structured outputs & vision:** Use `config: { responseMimeType: "application/json", responseJsonSchema: ... }` for Vision and Planner stages and validate parsed JSON with Zod. Pass captured photos as `{ inlineData: { mimeType, data: base64 } }`.

### 6.2 F13 Espresso (`openai` SDK)
- Configure `new OpenAI({ baseURL: "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1", apiKey: config.ESPRESSO_API_KEY, timeout: 300_000, maxRetries: 0 })`.
- Pass `model: "espresso"` with `labels`, `language`, and `photo` per `doc/f13-espresso-api.pdf`.
- **Graceful retries:**
  - On `422 unsupported_request`: retry once via Gemini Planner with a simplified concrete drawable noun.
  - On `429 rate_limit_exceeded`: respect `Retry-After` (max 2 req/sec per key) with a single backoff retry.

### 6.3 SVG Inspector & Lossless Injection (Zero Token Trap)
- **Never send full raw F13 SVGs to Gemini.**
- In `server/src/svg-inspector.ts`, parse the SVG server-side to produce a ~1–2 KB summary (`viewBox`, `width`, `height`, `labels: { index, text, x, y }[]`, `groupIds`, `hasPhoto`) and stamp deterministic `data-cm-label="<index>"` attributes onto `<text>` elements.
- Prompt Gemini HTML5 to output a self-contained HTML5 document containing `{{ESPRESSO_SVG}}` and (when `hasPhoto`) `{{ESPRESSO_PHOTO_DATA_URI}}`, plus a strict CSP meta tag:
  `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:;`
- **Safe injection:** Always inject SVG/PNG using a replacer function—`template.replace("{{ESPRESSO_SVG}}", () => annotatedSvg)`—so special `String.prototype.replace` patterns (`$&`, `$$`, `$'`) inside SVG/base64 payloads never corrupt the output. Strip any disallowed external URLs/tags before emitting `html5.ready`.

### 6.4 Gradium Realtime Voice (EU Default)
- Default to `GRADIUM_REGION=eu` (supporting `us`), authenticating with header `x-api-key: GRADIUM_API_KEY`.
- Proxy browser PCM audio chunks to `wss://eu.api.gradium.ai/api/speech/asr` and stream `asr.partial` / `asr.final` back to the client.
- Stream TTS from `wss://eu.api.gradium.ai/api/speech/tts` and forward both `tts.audio` chunks and `tts.word` timings for synced captions.

### 6.5 Tavily (`@tavily/core`) & ClickHouse (`@clickhouse/client`)
- **Tavily:** Call `tvly.search(query, { searchDepth: "fast", topic: "general", maxResults: 4, includeAnswer: "basic", includeFavicon: true })`. Must be **non-blocking**; log and skip cleanly if unavailable.
- **ClickHouse:** Perform fire-and-forget async inserts into `pipeline_events` recording the **exact resolved model string** for every stage. Never block or fail a user turn if ClickHouse is unconfigured or unreachable.

### 6.6 Parallel Fan-Out & Demo-Proofing
- Trigger Gemini Vision immediately on `image.capture` while the child is still speaking (parallel with Gradium ASR).
- Once Planner finishes, fan out **Gradium TTS**, **Tavily**, and **F13 Espresso** in parallel (`Promise.allSettled`) to eliminate dead air.
- Emit `svg.raw` immediately when F13 completes so the UI renders the X-Ray/SVG preview right away; if Gemini HTML5 fails or times out, keep the interactive raw SVG fallback active.

---

## 7. Security, Docker & CI/CD (Aikido Hygiene)

- Never commit `.env`, credentials, PATs, or GCP service account keys.
- Multi-stage `Dockerfile` must pin `node:22-slim`, install minimal production dependencies, run as a **non-root user**, and listen on `8080`.
- Cloud Run (`europe-west3`) deployment requires `--allow-unauthenticated`, `--timeout=3600`, and `--session-affinity` for long-lived WebSockets.
- GitHub Actions CI must run `npm ci`, `npm run typecheck`, and `npm run build` before building and deploying the container.
