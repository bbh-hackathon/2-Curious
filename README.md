# Curious Minds (`2-Curious`)

> **BIG BERLIN HACK (Nov 28–29, 2026)** · **Track:** F13 Espresso (`70% Creativity / 30% Solves a real problem`)

**Curious Minds** is an open, zero-login, voice-and-camera web app for kids (ages 5–10). A child snaps a photo of anything around them—or a drawing they made on paper—and asks a question out loud. Within seconds, their curiosity turns into a **talking, clickable, animated HTML5 vector toy** backed by real facts.

---

## Experience Modes

Kids never have to pick a mode—**Gemini Vision** classifies the captured image automatically:

1. **Real-World X-Ray Mode** *(photos of everyday objects: bicycle, flower, coffee machine, sneaker, toaster, etc.)*
   - Generates a labeled vector diagram via **F13 Espresso** (`labels: true`, `photo: true`).
   - Includes a **Magic X-Ray Slider** fading smoothly between Espresso's pixel-aligned photorealistic PNG and the labeled SVG diagram.
   - Every SVG `<text>` label is tappable (triggers **Gradium TTS** explanations), paired with interactive animations, playful controls (e.g., *Sunlight* or *Pedal Speed* sliders), and a **Quiz Mode**.
2. **Doodle-to-Alive Mode** *(photos of kids' paper drawings: rocket, dinosaur, robot, castle, etc.)*
   - Transforms the drawing into crisp vector art via **F13 Espresso**.
   - **Gemini HTML5** brings it to life with animations, `<canvas>` particle effects (thruster flames, sparkles, rain), interactive action buttons (*"Launch!"*, *"Roar!"*, *"Dance!"*), and voice narration.

### Continuous Curiosity Loop
- Tap any labeled part of the HTML5 stage to hear **Gradium TTS** explain it.
- Ask follow-up voice questions over the same WebSocket (*"What does that red part do?"*, *"Make it faster!"*, *"Say the labels in German!"*).
- Includes a **text input fallback** alongside voice so it works smoothly without a microphone.

---

## Architecture & Pipeline

To eliminate dead air while F13 Espresso renders vector art, the server orchestrates a **parallel fan-out** with progressive WebSocket updates:

1. **Capture & Ask** — Photo bytes go to **Gemini Vision** immediately while mic PCM audio streams live to **Gradium EU ASR**.
2. **Plan** — **Gemini Planner** merges vision context and transcript into a structured plan (`mode`, `espressoPrompt`, `labels`, `photo`, `language`, `tavilyQuery`, `voiceIntro`).
3. **Parallel Fan-Out**
   - **Gradium EU TTS** speaks `voiceIntro` with word-level timings for synced captions.
   - **Tavily Search** (`fast` depth) streams *"Did you know?"* discovery cards live.
   - **F13 Espresso** generates the labeled SVG and aligned X-Ray PNG, rendered immediately as a progressive preview.
4. **Lossless HTML5 Hydration** — `svg-inspector` extracts a compact ~1–2 KB summary and stamps deterministic `data-cm-label` attributes onto `<text>` nodes. **Gemini HTML5** generates a self-contained HTML5 toy around `{{ESPRESSO_SVG}}`, and the server injects the full SVG + PNG in `<1ms` before rendering in a strictly sandboxed `<iframe>`.
5. **Explore & Observe** — Part taps and follow-up voice queries route through **Gemini Follow-up** + **Gradium TTS**, while async span telemetry streams to **ClickHouse Cloud** (viewable at `/observability`).

---

## Partner Stack (6)

| Partner | Role |
|---|---|
| **F13 Espresso** | Text-to-SVG labeled illustrations + pixel-aligned X-Ray PNGs (OpenAI-compatible API) |
| **Gradium (EU)** | Real-time WebSocket ASR (speech-to-text) and TTS with word-level caption timings |
| **Google Gemini** | Per-stage configurable models (`Vision`, `Planner`, `HTML5`, `Follow-up`) via `@google/genai` |
| **Tavily** | Fast web search powering live *"Did you know?"* cards and grounded facts |
| **ClickHouse Cloud** | Async pipeline span telemetry (`pipeline_events`) + `/api/metrics` & `/observability` dashboard |
| **Aikido** | Security hygiene: strict `<iframe sandbox="allow-scripts">`, CSP, DOMPurify SVG sanitization, Zod validation, non-root container |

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

---

## Planned Repository Structure

```text
2-Curious/
├── AGENTS.md                   # Coding agent rules & stack invariants
├── README.md
├── doc/
│   ├── spec/
│   │   └── SPEC.md             # Full technical specification & Mermaid diagrams
│   └── f13-espresso-api.pdf    # F13 Espresso API reference
├── Dockerfile                  # Multi-stage Node 22 slim, non-root, port 8080
├── .github/workflows/          # CI/CD deployment to GCP Cloud Run (europe-west3)
├── shared/                     # Zod schemas & typed WebSocket protocol
├── server/                     # Node 22 + Fastify + ws + partner clients
└── client/                     # React + Vite + HTML5 stage & /observability UI
```

---

## Documentation

- [`doc/spec/SPEC.md`](./doc/spec/SPEC.md) — Complete technical specification, architecture & sequence diagrams, WebSocket protocol, SVG inspector contract, Cloud Run deployment, and build milestones.
- [`doc/f13-espresso-api.pdf`](./doc/f13-espresso-api.pdf) — F13 Espresso API documentation.
- [`AGENTS.md`](./AGENTS.md) — Engineering guidelines, SDK rules, and security invariants for AI coding agents.
