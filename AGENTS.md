# AGENTS.md — Curious Minds (`2-Curious`)

Engineering guidelines and architectural invariants for AI coding agents and contributors working on **Curious Minds**, a zero-login, voice-and-camera web app for kids (ages 5–10) built for **BIG BERLIN HACK 2026** (F13 Espresso track).

> **Canonical references:** Read `doc/spec/SPEC.md` (full architecture, WebSocket protocol, partner contracts, and milestones) and `doc/f13-espresso-api.pdf` before modifying pipeline logic or API clients.

---

## 1. Tech Stack & Monorepo Layout

- **Runtime:** Node.js 22 (ESM, `"type": "module"`), strict TypeScript across all workspaces
- **Monorepo:** npm workspaces (`shared`, `server`, `client`)
- **Backend (`server/`):** Fastify + `@fastify/websocket` (`ws`) + `@fastify/static` + `fast-xml-parser` (read-only SVG inspection)
- **Protocol & Validation (`shared/`):** Zod discriminated unions (`shared/src/protocol.ts`)
- **Frontend (`client/`):** React 19 + Vite + TypeScript + `dompurify` + Non-Destructive 5-Layer Gamified Stage (`motion`, `react-zoom-pan-pinch`, `roughjs`, `perfect-freehand`, `canvas-confetti`, `lucide-react`) + optional sandboxed HTML5 `<iframe>`
- **Partners (6):** F13 Espresso (`openai` SDK), Gradium EU ASR/TTS (WS), Google Gemini (`@google/genai`), Tavily (`@tavily/core`), ClickHouse Cloud (`@clickhouse/client`), Aikido (security hygiene)
- **Deployment:** Single multi-stage Docker container (`node:22-slim`, non-root, port `8080`) on GCP Cloud Run (`europe-west3`) via GitHub Actions or `scripts/deploy-cloudrun.sh`

```text
2-Curious/
├── AGENTS.md
├── README.md
├── doc/
│   ├── spec/
│   │   ├── SPEC.md                  # Original pre-build specification (v1, kept immutable)
│   │   └── SPEC-v2.md               # As-built architecture, WS protocol & deviations from v1
│   ├── backend-architecture.gif     # Auto-generated animated backend pipeline GIF (via npm run workflow:gif)
│   └── f13-espresso-api.pdf         # F13 Espresso API specification
├── scripts/
│   ├── deploy-cloudrun.sh           # Local Cloud Run build, push & env-sync script
│   └── generate-workflow-gif.mjs    # Captures /workflow?capture=1 into doc/ & client/public/ GIFs
├── shared/src/protocol.ts           # Single source of truth for WS Zod schemas & StageBlueprint types
├── server/src/
│   ├── index.ts                     # Fastify + static SPA + /ws + /api/metrics + /api/stage/* + /healthz
│   ├── config.ts                    # Zod env validation + getModelForStage(stage)
│   ├── svg-inspector.ts             # Strictly read-only F13 SVG label & viewBox extractor (fast-xml-parser)
│   ├── stage-blueprint.ts           # Post-F13 Gemini StageBlueprint JSON generator (+ instant fallback)
│   ├── dev-samples.ts               # Built-in F13-style sample SVGs & aligned X-Ray PNGs for local lab
│   ├── clients/                     # Thin partner SDK adapters: espresso.ts, gemini.ts, gradium.ts, clickhouse.ts
│   ├── services/                    # Independent, framework-agnostic pipeline services (e.g. image-analysis/)
│   └── scripts/                     # Dev/eval CLI runners (typechecked, excluded from prod dist/)
└── client/
    ├── public/backend-architecture.gif  # Served at /backend-architecture.gif (synced with doc/)
    └── src/
        ├── App.tsx                  # Mobile-first split studio + /workflow + /observability routes
        ├── hooks/                   # useWebSocket.ts, useMicStream.ts, useAudioPlayer.ts
        └── components/
            ├── BackendWorkflow.tsx  # Interactive animated backend pipeline hosted at /workflow
            ├── CameraCapture.tsx    # Camera snap + upload + 4 built-in demo photos
            ├── Observability.tsx    # ClickHouse live latency charts & turn waterfall
            ├── StageViewer.tsx      # Primary GamifiedStage + optional legacy sandboxed iframe toggle
            └── stage/               # 5-Layer Non-Destructive Gamified Toy World
            ├── GamifiedStage.tsx    # Treasure Pop, Spy X-Ray, Mystery Blitz, Story Tour, Magic Studio
            ├── XRayArtLayer.tsx     # Immutable DOMPurify SVG + white-backed aligned PNG + getBBox/getCTM
            ├── RoughHighlightLayer.tsx  # Hand-drawn roughjs highlights & Story Tour spotlight mask
            ├── ParticleCanvas.tsx   # 60fps Canvas ambient & superpower particle bursts
            ├── TraceOverlay.tsx     # perfect-freehand rainbow crayon + sticker stamper overlay
            ├── CuriousBuddy.tsx     # Animated expressive mascot reacting to every move
            ├── ExplorerPassport.tsx # Persistent localStorage Explorer Rank & Trophy Book modal
            └── soundFx.ts           # Zero-asset Web Audio API procedural sound synth
```

---

## 2. Standard Commands & Verification

Run commands from the repository root:

```bash
npm ci                  # Install workspace dependencies
npm run typecheck       # Typecheck shared -> server -> client
npm run build           # Build shared -> client -> server
npm test                # Run Vitest unit tests across workspaces
npm run dev             # Local dev servers
npm run start           # Run built server (auto-loads .env if present)
npm run workflow:gif    # Regenerate doc/backend-architecture.gif & client/public/backend-architecture.gif from /workflow?capture=1
```

**Before finishing any code change:**
1. Run `npm run typecheck`, `npm test`, and `npm run build` and verify they pass.
2. Confirm no secrets, `.env` files, or API keys are staged or committed.
3. Update `.env.example` whenever adding or renaming environment variables.
4. **Architecture Sync Rule (Mandatory):** Whenever you make **any architectural change** in the repository—such as adding, removing, or modifying backend routes, WebSocket frames (`shared/src/protocol.ts`), partner clients (`server/src/clients/`), independent pipeline services (`server/src/services/`), model routing (`server/src/config.ts`), telemetry/caching flows, or frontend stage layers—you **MUST** update all of the following in the same change:
   - **`README.md`**: Update architecture descriptions, partner/framework tables, HTTP/WS endpoints, and repository tree.
   - **`doc/spec/SPEC-v2.md`** (and **`AGENTS.md`**): Update the as-built specification and deviations table (keep `doc/spec/SPEC.md` untouched as the original v1 baseline).
   - **`client/src/components/BackendWorkflow.tsx`**: Update the live interactive `/workflow` pipeline visualizer (`https://curious-minds-544068092530.europe-west3.run.app/workflow`) so every node, edge, wire frame, and waterfall span reflects the real architecture.
   - **Workflow GIF (`doc/backend-architecture.gif` & `client/public/backend-architecture.gif`)**: Run `npm run build && npm run workflow:gif` to regenerate both GIF files directly from `/workflow?capture=1` so the README GIF and hosted `/workflow` page never drift.

---

## 3. TypeScript & Shared Protocol Rules

- Keep `"strict": true` enabled in all `tsconfig.json` files. Avoid `any`; use `unknown` and narrow with Zod.
- Define **all** Client→Server and Server→Client WebSocket frames (including `stage.blueprint` and `StageBlueprintSchema`) in `shared/src/protocol.ts` using `z.discriminatedUnion("type", [...])` and export inferred types (`z.infer<typeof ...>`). Never duplicate message types in `server/` or `client/`.
- Validate every untrusted boundary with Zod: incoming WS frames, iframe `postMessage` events, `/api/stage/render` payloads, Gemini structured JSON responses, and process environment variables in `server/src/config.ts`.
- Prefer explicit return types on exported functions and small, focused modules aligned with the directory structure above.

---

## 4. Backend Rules (Node 22 + Fastify + WebSockets)

- **Plugin registration order:** Register `@fastify/websocket` **before** declaring routes, with an explicit payload ceiling (`options: { maxPayload: 10 * 1024 * 1024 }` and Fastify `bodyLimit: 10 * 1024 * 1024` to accommodate base64-encoded images up to 6 MB raw and large F13 SVGs).
- **Modern `@fastify/websocket` handler signature:** In v10+, the handler receives `(socket, req)` directly—**do not** use legacy `connection.socket`.
- **Payload limits & error recovery:** Enforce `image <= 6 MB` and `text <= 1000 chars` per frame. Return structured recoverable `{ type: "error", turnId, stage, message, recoverable: true }` frames rather than crashing the connection.
- **Lifecycle cleanup:** Always abort active `AbortController`s, close upstream Gradium WebSocket streams, and cancel pending timers when the client socket emits `close` or `error`.
- **Cloud Run readiness:** Bind Fastify to host `"0.0.0.0"` on `Number(process.env.PORT ?? 8080)`, expose `GET /healthz` (and `/api/health`), expose `GET /api/metrics`, and serve `client/dist` with SPA fallback via `@fastify/static`.
- **Independent Pipeline Services (`server/src/services/<name>/`):**
  - Place new standalone pipeline capabilities (e.g. `image-analysis/`, future `image-generation/`) in their own folder under `server/src/services/<name>/` rather than flat in `server/src/`.
  - **Public barrel (`index.ts`):** Every service exposes a single `index.ts` barrel; external callers (routes, pipeline orchestrators, CLI scripts) must import only from `services/<name>/index.js`, never internal files.
  - **Internal layout:** Split non-trivial services into focused modules (`schemas.ts`, `prompts.ts`, `<core>.ts`) with colocated offline Vitest tests (`<name>.test.ts`).
  - **Framework neutrality & DI:** Services must not import `fastify`, `ws`, or connection state. Accept plain typed inputs + optional `AbortSignal` and optional `deps?` for external SDK calls so `npm test` runs offline without API keys.
  - **`clients/` vs `services/`:** Keep `server/src/clients/` for thin external vendor/SDK adapters (auth, transport, retries); keep domain prompts, Zod schemas, heuristics, and fallbacks inside `services/`.
  - **CLI & benchmark harnesses:** Place live evaluation scripts in `server/src/scripts/` (excluded from production `server/dist/` via `server/tsconfig.build.json`, while still checked by `npm run typecheck`).

---

## 5. Frontend Rules (React 19 + Vite + Non-Destructive Gamified Stage)

- Use functional components and custom hooks; always clean up `WebSocket`, `MediaStream`, `AudioContext`, `ResizeObserver`, `requestAnimationFrame`, and `window.addEventListener("message", ...)` listeners in `useEffect` cleanup functions.
- **Zero client secrets:** Never expose API keys or partner credentials via `VITE_*` variables. All external AI/search/telemetry calls go through `server/`.
- **Non-Destructive Immutable F13 Art Layer (Non-Negotiable Rule):**
  - Never mutate, recolor, rewrite, or strip vector paths/text inside F13 Espresso's `<svg>`.
  - Sanitize raw F13 Espresso SVG strictly with `DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ["script", "foreignObject"], FORBID_ATTR: ["onload", "onerror", "onclick"] })` before mounting in Layer 2 (`XRayArtLayer.tsx`).
  - Measure `<text>` coordinates strictly read-only via `getBBox()` + `getCTM()` relative to the root `<svg>` `viewBox` so all interactive Treasure Orbs, `roughjs` highlights, Mystery Blitz `?` vault tiles, Spy X-Ray locks, and `perfect-freehand` tracing live on sibling overlay layers aligned 1:1.
  - Because real F13 `photo: true` PNGs return with transparent backgrounds, always render the aligned PNG inside a white-backed masked wrapper (`.stage-photo-mask-wrap`) so the Spy X-Ray Radar Beam, Split Curtain, and Fade Slider cleanly mask SVG labels outside the beam.
  - Keep `react-zoom-pan-pinch` art frames explicitly sized to the measured SVG `aspectRatio` (never percentage-only inside `fit-content`), and avoid imperative DOM-mutating SVG libraries like `SVG.js` that conflict with React 19.
- **Sandboxed HTML5 Stage (Non-Negotiable Security Rule when `html5.ready` is rendered):**
  - Render any generated raw HTML5 exclusively via `<iframe sandbox="allow-scripts" srcdoc={html} />`.
  - **NEVER** add `allow-same-origin`, `allow-top-navigation`, `allow-forms`, or `allow-popups`.
  - Validate every `postMessage` event from the iframe (requiring `event.data?.source === "curious-minds-stage"`) with Zod before sending `part.tap` or triggering TTS.
- **Mobile-First & Touch UX (Phones & Tablets First):**
  - Kids primarily hold phones and tablets: design all views mobile-first (`360px`–`430px` portrait up to desktop), use `100dvh` (not `100vh`), enable `viewport-fit=cover`, and apply `env(safe-area-inset-*)` padding for notched displays.
  - **Kid-sized touch targets:** Keep primary buttons, camera/mic controls, stage actions, and X-Ray slider hit areas at least `48px × 48px` with `touch-action: manipulation` (and `user-select: none` on hold-to-talk buttons to avoid long-press text selection).
  - **Zero iOS auto-zoom & horizontal overflow:** Keep form inputs/selects at `font-size >= 16px` on mobile and prevent horizontal scroll (`overflow-x: clip`, `min-width: 0` on flex shells).
  - **Stage-first layout & bottom thumb dock:** On narrow viewports (`<= 860px`), prioritize the Buddy Mascot and Interactive Stage above the fold, keep camera + voice/text controls in a thumb-reachable sticky bottom dock, and collapse technical pipeline logs by default.
- **Accessibility & Resilience:** Always keep the **text input fallback** working alongside push-to-talk voice, and keep built-in sample demo photos in `CameraCapture.tsx` plus F13 sample worlds for mic-less or camera-less environments.

---

## 6. Partner SDK & Pipeline Invariants

### 6.1 Google Gemini (`@google/genai`)
- **Use the current unified SDK:** Import `{ GoogleGenAI }` from `"@google/genai"` and call `ai.models.generateContent({ model, contents, config })`. **Never** use the deprecated `@google/generative-ai` package or `getGenerativeModel()`.
- **Per-stage model resolution:** Route every Gemini call through `getModelForStage(stage)` in `server/src/config.ts`:
  - `GEMINI_MODEL_DEFAULT` (fallback: `gemini-3.8-flash` — note `gemini-2.5-flash` returns `404 NOT_FOUND` for new keys)
  - `GEMINI_MODEL_VISION`, `GEMINI_MODEL_PLANNER`, `GEMINI_MODEL_HTML5`, `GEMINI_MODEL_FOLLOWUP`
  - Never hardcode a model string inside client callers.
- **Structured outputs & vision:** Use `config: { responseMimeType: "application/json", responseJsonSchema: ..., thinkingConfig: { thinkingBudget: 0 } }` for Vision, Planner, and Stage Blueprint stages and validate parsed JSON with Zod. Pass captured photos as `{ inlineData: { mimeType, data: base64 } }`.

### 6.2 F13 Espresso (`openai` SDK)
- Configure `new OpenAI({ baseURL: "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1", apiKey: config.ESPRESSO_API_KEY, timeout: 300_000, maxRetries: 0 })`.
- Pass `model: "espresso"` with `labels`, `language`, and `photo` per `doc/f13-espresso-api.pdf`. Always null-check `generated_image?.image?.b64_json` since `photo` is best-effort.
- **Graceful retries:**
  - On `422 unsupported_request`: retry once via Gemini Planner (`simplifyEspressoPrompt`) with a simplified concrete drawable noun.
  - On `429 rate_limit_exceeded`: respect `Retry-After` (max 2 req/sec per key) with a single backoff retry.

### 6.3 Read-Only SVG Inspector & Gemini Gamified Stage Blueprint (Zero Token Trap)
- **Never send full raw F13 SVGs to Gemini.**
- In `server/src/svg-inspector.ts`, parse the SVG strictly read-only with `fast-xml-parser` to extract a ~1–2 KB `SvgInspectionSummary` (`viewBox`, `width`, `height`, deduplicated `<text>`/`<tspan>` labels with coordinates, top-level `groupIds`, `byteLength`, `hasPhoto`) without mutating a single byte of the SVG.
- In `server/src/stage-blueprint.ts`, pass only the compact summary + subject + question + optional Tavily facts to Gemini (`getModelForStage("html5")`) to generate a strict Zod-validated `StageBlueprint` JSON (`hotspots`, `tourSteps`, `quizQuestions`, `toyActions`, `badges`, world palette, particle preset) emitted as `stage.blueprint`.
- Always provide an instant deterministic fallback blueprint if `GEMINI_API_KEY` is unset or Gemini fails/times out, and merge any labels Gemini omitted so every F13 `<text>` label remains interactive.

### 6.4 Gradium Realtime Voice (EU Default)
- Default to `GRADIUM_REGION=eu` (supporting `us`), authenticating with header `x-api-key: GRADIUM_API_KEY`.
- Proxy browser PCM audio chunks to `wss://eu.api.gradium.ai/api/speech/asr` and stream `asr.partial` / `asr.final` back to the client.
- Stream TTS from `wss://eu.api.gradium.ai/api/speech/tts` and forward both `tts.audio` chunks and `tts.word` timings for synced captions.

### 6.5 Tavily (`@tavily/core`) & ClickHouse (`@clickhouse/client`)
- **Tavily:** Call `tvly.search(query, { searchDepth: "fast", topic: "general", maxResults: 4, includeAnswer: "basic", includeFavicon: true })`. Must be **non-blocking**; log and skip cleanly if unavailable.
- **ClickHouse:** Perform fire-and-forget async inserts via `recordPipelineEvent` into `pipeline_events` recording the **exact resolved model string** for every stage. Never block or fail a user turn if ClickHouse is unconfigured or unreachable.

### 6.6 Parallel Fan-Out & Demo-Proofing
- Trigger Gemini Vision immediately on `image.capture` while the child is still speaking (parallel with Gradium ASR).
- Once Planner finishes, fan out **Gradium TTS**, **Tavily**, and **F13 Espresso** in parallel (`Promise.allSettled`) to eliminate dead air.
- Emit `svg.raw` immediately when F13 completes so the UI renders the untouched F13 SVG + Spy X-Ray + clickable hotspots right away, then hydrate seamlessly when `stage.blueprint` arrives.

---

## 7. Security, Docker & CI/CD (Aikido Hygiene)

- Never commit `.env`, credentials, PATs, or GCP service account keys.
- Multi-stage `Dockerfile` must pin `node:22-slim`, install minimal production dependencies, run as a **non-root user**, and listen on `8080`.
- Cloud Run (`europe-west3`) deployment requires `--allow-unauthenticated`, `--timeout=3600`, and `--session-affinity` for long-lived WebSockets.
- GitHub Actions CI must run `npm ci`, `npm run typecheck`, and `npm run build` before building and deploying the container.
