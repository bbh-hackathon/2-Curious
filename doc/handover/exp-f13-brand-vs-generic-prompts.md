# Experiment Handoff — F13 Brand & Franchise vs. Generic Prompt A/B Study

> **Source Thread:** [F13 Experiment: Brand & Franchise vs Generic Prompts](t3-thread://v2/f37d3862-cf66-40cd-86fe-82ac4a8ec783/mcp:57bdeae4-e056-47e0-848e-182b2e276530) *(stopped by user due to F13 Espresso latency/rate-limit contention)*  
> **Repo State:** `main` @ `dea465d` (zero repo files modified)  
> **Date:** 2026-11-29  
> **Status:** **5 of 10** prompts completed, saved, and visually inspected; **5 remaining** staged and ready to resume later

---

## 1. Research Question

When a child photographs a real-world branded or character-themed object (e.g., an **Xbox controller**, a **Star Wars R2-D2 Instant Pot**, a **Paw Patrol walkie-talkie**, or an **Apple MacBook Pro**), how does F13 Espresso respond across **three prompt tiers**?

1. **Tier 1 — Generic noun:** e.g. `"a white game controller, front view"` or `"a pressure cooker, front view"`
2. **Tier 2 — Hardware / form-factor brand:** e.g. `"a white Xbox wireless controller, front view"` or `"a white and blue Instant Pot, front view"`
3. **Tier 3 — Licensed character / franchise IP:** e.g. `"a white and blue Star Wars R2-D2 Instant Pot electric pressure cooker, front view"` or `"a blue Paw Patrol Chase toy walkie-talkie with a red antenna"`

All calls run directly against `generateEspressoIllustration` (`labels: true, photo: true, language: "en"`, **no `simplifyPrompt` fallback**) so raw F13 behavior (`200` vs `422`) and visual/label fidelity are observed directly.

---

## 2. Completed Results (5/10 Prompts — Already High-Signal!)

**Artifacts directory:** `/Users/joel/dev/hackathon/dataset/results/brand-experiment/`  
**Structured results so far:** `/Users/joel/dev/hackathon/dataset/results/brand-experiment/results.json`

| # | ID | Tier | Prompt | Status | Latency | Labels | Visual & Label Outcome (Inspected via PNG + SVG) |
| ---: | :--- | :--- | :--- | :--- | ---: | ---: | :--- |
| 1 | `controller-generic` | Tier 1 (Generic) | `"a white game controller, front view"` | `ok` | 41.1s | 15 | Drew a **PlayStation 5 DualSense** (symmetric bottom sticks, touchpad, light strip; labels: `touchpad surround`, `cross/triangle/square/circle face button`, `mute button`). Mismatched the child's actual Xbox controller. |
| 2 | `controller-brand` | Tier 2 (Hardware Brand) | `"a white Xbox wireless controller, front view"` | `ok` | **22.2s** | **18** | Drew a **spot-on white Xbox Series controller** (offset thumbsticks, Xbox logo, green/red/blue/yellow A/B/X/Y buttons; labels: `left/right analog stick`, `left/right trigger`, `A/B/X/Y button`, `D-pad center`). **Faster AND far more faithful.** |
| 3 | `cooker-generic` | Tier 1 (Descriptive Generic) | `"a white and blue electric pressure cooker, front view"` | `ok` | 265.7s* | **16** | Drew a **clean, real electric pressure cooker** with **16 educational appliance labels** (`cooker body`, `lid band`, `base`, `control panel`, `display`, `lid top`, `side handle`, `lid handle`, `lid rim`, `control button`, `foot`, `button indicator`). |
| 4 | `cooker-brand` | Tier 2 + Tier 3 (Brand + Franchise IP) | `"a white and blue Star Wars R2-D2 Instant Pot electric pressure cooker, front view"` | `ok` | 88.4s* | 22 | **HIJACKED BY CHARACTER IP:** F13 drew **R2-D2 the droid with robot legs and a dome head** instead of a pressure cooker! Labels became robot parts (`dome shell`, `dome side panel`, `side arm`, `silver dome light`, `dome blue panel`) — almost zero kitchen appliance education (only `steam release knob` & `steam valve` survived). |
| 5 | `walkie-generic` | Tier 1 (+ Decorative Motif) | `"a blue and red toy walkie-talkie with a puppy face"` | `ok` | 179.5s* | 15 | **DECORATIVE MOTIF STOLE 47% OF LABELS:** Drew a wide toy box dominated by a cartoon dog face; **7 of 15 labels** went to dog anatomy (`puppy face`, `muzzle`, `eye`, `nose`, `mouth`, `eyebrow`, `eye highlight`) instead of walkie-talkie parts (`speaker grille`, `microphone`, `push-to-talk button`, `volume dial`). |

*\*Latencies elevated due to concurrent Wave 3 Espresso batch load running on the same API key.*

### Key Takeaways Already Proven (Actionable Now Without Waiting for Remaining 5 Calls!)
1. **Tier 2 Hardware / Form-Factor Brands HELP F13:** Naming an unmistakable hardware form factor (`Xbox wireless controller`) made F13 generate the exact physical layout AND exact educational button labels (`A/B/X/Y`, offset sticks) instead of guessing a PlayStation DualSense.
2. **Tier 3 Character / Franchise IP HIJACKS F13:** Including `Star Wars R2-D2` turned an electric pressure cooker into a full R2-D2 robot with legs and dome labels.
3. **Decorative Graphics / Cartoon Faces STEAL Educational Labels:** Even without naming `Paw Patrol`, including `"with a puppy face"` caused F13 to spend nearly half the SVG labels on cartoon eyes/nose/muzzle rather than how a walkie-talkie works.

---

## 3. Remaining Prompts (5/10 — Staged Outside Repo)

Scripts already staged under `/Users/joel/dev/hackathon/dataset/results/brand-experiment/`:
- `run-experiment.mts` — original 8-prompt runner (needs skipping IDs already in `results.json`, or a small slice for the remaining 3)
- `run-cooker-control.mts` — already written and ready for the 2 cooker Tier 1/Tier 2 control prompts!

| # | ID | Tier | Prompt | What It Still Answers |
| ---: | :--- | :--- | :--- | :--- |
| 6 | `walkie-brand` | Tier 3 (Franchise IP) | `"a blue Paw Patrol Chase toy walkie-talkie with a red antenna"` | Does F13 reject `Paw Patrol` (`422`), draw a Chase figurine, or ignore it? |
| 7 | `laptop-generic` | Tier 1 (Generic) | `"a gray laptop computer, open"` | Baseline laptop diagram & labels. |
| 8 | `laptop-brand` | Tier 2 (Hardware Brand) | `"a space gray Apple MacBook Pro laptop, open"` | Does naming `Apple MacBook Pro` improve trackpad/port/screen accuracy & labels like `Xbox` did? |
| 9 | `cooker-bare-generic` | Tier 1 (Bare Generic) | `"a pressure cooker, front view"` | Does bare `"pressure cooker"` default to a **stovetop** pot vs. electric multicooker? |
| 10 | `cooker-product-brand` | Tier 2 (Product Brand Only) | `"a white and blue Instant Pot, front view"` | Isolates `"Instant Pot"` without `"Star Wars R2-D2"` — confirms whether Tier 2 product brand cleanly improves the digital multicooker diagram without droid hijacking. |

---

## 4. How to Resume Later (Once F13 Cooldown Ends)

**Operational Rule:** Run strictly **one** F13 Espresso script at a time (no concurrent batch run), with `>= 2s` spacing between calls.

1. Run the 3 unfinished prompts from `run-experiment.mts` (`walkie-brand`, `laptop-generic`, `laptop-brand`) — update `run-experiment.mts` to skip any ID already present in `results.json` (preserving entries 1–5) and append new entries to `results.json`.
2. Run the 2 staged cooker control prompts via:
   ```bash
   cd /Users/joel/dev/hackathon/2-Curious/server
   npx tsx --env-file-if-exists=../.env /Users/joel/dev/hackathon/dataset/results/brand-experiment/run-cooker-control.mts
   ```
3. Visually inspect the 5 newly generated `.png` files + SVG labels.
4. Write the final consolidated report at `/Users/joel/dev/hackathon/dataset/results/brand-experiment/report.md` (including the 4-way Cooker Tier Comparison: `cooker-bare-generic` vs `cooker-generic` vs `cooker-product-brand` vs `cooker-brand`).
