# Experiment Handoff — Wave 3 F13 Espresso Batch Verification (Split Hydrogen)

> **Source Thread:** [Wave 3 F13 Espresso Batch Verification (Split Hydrogen)](t3-thread://v2/f37d3862-cf66-40cd-86fe-82ac4a8ec783/mcp:c2aac207-7c37-4f5d-9943-0f723710a745) *(stopped by user due to F13 Espresso latency/rate-limit contention)*  
> **Repo State:** `main` @ `dea465d` (zero repo files modified)  
> **Date:** 2026-11-29  
> **Status:** Paused at **6/25** manifest cases (**5/5** completed Espresso generations succeeded on 1st attempt; `A6` failed under concurrent load; `A7–E4` not yet run)

---

## 1. Objective

Validate the **PRD Milestone 1/2 F13 Espresso acceptance gate (`>= 95%` first-attempt acceptance)** and visually inspect real generated `.svg` + `.png` pairs across all 25 real-world dataset cases in `/Users/joel/dev/hackathon/dataset/manifest.json` using the winning Wave 3 Gemini configuration:

- **Quick Reaction model:** `gemini-3.5-flash-lite`
- **Precision Analyzer model:** `gemini-4-hydrogen`
- **Retake threshold:** `0.45`

---

## 2. Why It Was Paused

Two separate F13 Espresso runs were launched concurrently against the same `ESPRESSO_API_KEY` (this batch verification thread + the Brand vs. Generic A/B experiment thread). Under concurrent load:
- F13 Espresso latencies climbed from ~41–60s to **88–266s** per call.
- `A6-iron-clear` returned `espresso=FAILED` around `01:50` (~3 minutes after `A5`), and the background shell exited right after `A6`.
- Both threads were stopped to let F13 Espresso cool down and avoid further rate limiting.

**Operational Rule When Resuming:** Never run two F13 Espresso scripts/threads concurrently on the same API key. Run strictly **one** sequential Espresso workload at a time (and consider adding a small 1–2s pause between calls if needed).

---

## 3. Completed Results So Far (`A1–A6` of `25`)

**Partial log:** `/Users/joel/dev/hackathon/dataset/results/wave3-espresso-hydrogen.log`  
**Saved artifacts dir:** `/Users/joel/dev/hackathon/dataset/results/espresso-out/`

| # | Manifest ID | Gemini Subject (`conf`, `ms`) | Quick (`ms`) | F13 Status | F13 Latency | Labels | Saved Artifacts |
| ---: | :--- | :--- | ---: | :--- | ---: | ---: | :--- |
| 1 | `A1-bike-clear` | `light blue bicycle` (`0.98`, 3330 ms) | 798 ms | **1st-attempt** | 60.2s | **20** | `A1-bike-clear.svg` (36 KB), `.png` (998 KB) |
| 2 | `A2-toaster-clear` | `grey toaster` (`0.98`, 4849 ms) | 781 ms | **1st-attempt** | 46.8s | **14** | `A2-toaster-clear.svg` (27 KB), `.png` (614 KB) |
| 3 | `A3-backpack-clear` | `blue backpack` (`0.96`, 6269 ms) | 1453 ms | **1st-attempt** | 88.2s | **10** | `A3-backpack-clear.svg` (26 KB), `.png` (1.4 MB) |
| 4 | `A4-banana-clear` | `bunch of yellow bananas` (`0.96`, 3533 ms) | 1289 ms | **1st-attempt** | 53.4s | **4** | `A4-banana-clear.svg` (16 KB), `.png` (1.4 MB) |
| 5 | `A5-controller-clear` | `white game controller` (`0.98`, 3377 ms) | 1826 ms | **1st-attempt** | 93.4s | **13** | `A5-controller-clear.svg` (9.9 KB), `.png` (610 KB) |
| 6 | `A6-iron-clear` | `blue steam iron` (`0.96`, 23389 ms) | 1522 ms | **FAILED** *(concurrent load)* | — | — | *(none)* |

### Extracted Educational Labels from `A1–A5` SVGs (Strong Signal!)
- **`A1-bike-clear.svg` (20):** `front wheel`, `frame`, `basket`, `rear wheel`, `rear fender`, `crankset`, `saddle`, `rear hub`, `handlebar`, `rear rack`, `handlebar grip`, `basket support`, `brake`, `front fender`, `brake lever`, `chain`, `front hub`, `pedal`, `seat post`, `rear light`
- **`A2-toaster-clear.svg` (14):** `toaster body`, `base`, `chrome side trim`, `top housing`, `toasting slot`, `side protrusion`, `slot end cap`, `control lever`, `control knob`, `side housing`, `lever mount`, `slot divider`, `slot end`, `small control tab`
- **`A3-backpack-clear.svg` (10):** `lower front pocket`, `backpack body`, `upper front pocket`, `shoulder strap`, `side zipper`, `main compartment`, `zipper`, `lower pocket zipper`, `upper pocket zipper`, `side mesh pocket`
- **`A4-banana-clear.svg` (4):** `banana peel`, `banana stem`, `crown`, `banana tip`
- **`A5-controller-clear.svg` (13):** `controller body`, `D-pad`, `right analog stick`, `left analog stick`, `right shoulder button`, `left shoulder button`, `X button`, `A button`, `B button`, `Y button`, `right grip`, `left grip`

---

## 4. Remaining Manifest Cases (`A6–E4`, 20 Cases / ~15 Espresso Calls)

- **Bucket A remaining (2):** `A6-iron-clear` (retry), `A7-watch-clear`
- **Bucket B (3):** `B1-remote-in-hand`, `B2-walkie-talkie-in-hand`, `B3-headphones-patterned-bg`
- **Bucket C (9):** `C1-shelf-no-ctx` through `C9-cooker-unmatched-skate` *(note: `C1`/`C7`, `C2`/`C8`, `C3`/`C9` test different contexts for overlapping subjects — if conserving F13 quota on resume, consider deduplicating or running a curated unique-object Espresso subset alongside the full 25-case Gemini run)*
- **Bucket D (2):** `D1-dim-mouse` *(expected retake → skipped by Espresso)*, `D2-off-center-mac`
- **Bucket E (4):** `E1-blank-wall`, `E2-motion-blur`, `E3-blurred`, `E4-hand-on-lens` *(all `expectRetake: true` → 0 Espresso calls)*

---

## 5. How to Resume Later (Once F13 Cooldown Ends)

### Option A — Re-run Clean After Prompt Polish (Recommended if `image-analyzer.ts` Prompts Change)
Once we polish `buildRealWorldObjectPrompt()` / `buildQuickReactionPrompt()` and merge to `main`, run a single-threaded F13 verification (using a deduplicated unique-object manifest to spend ~14 F13 calls instead of 20, or the full 25-case manifest):

```bash
set -o pipefail
npm run test:vision -w server -- \
  --manifest /Users/joel/dev/hackathon/dataset/manifest.json \
  --quick --quick-model gemini-3.5-flash-lite --model gemini-4-hydrogen \
  --espresso --out /Users/joel/dev/hackathon/dataset/results/espresso-out-v2 \
  2>&1 | tee /Users/joel/dev/hackathon/dataset/results/wave3-espresso-hydrogen-v2.log
```

### Option B — Resume Only `A6–E4` Without Re-spending `A1–A5`
1. Slice entries `5..24` (`A6-iron-clear` through `E4-hand-on-lens`) from `/Users/joel/dev/hackathon/dataset/manifest.json` into `/Users/joel/dev/hackathon/dataset/results/manifest-resume-A6-E4.json` (remembering relative `file` paths need `../images/...` if placed inside `results/`).
2. Run `test:vision` with `--out /Users/joel/dev/hackathon/dataset/results/espresso-out` (existing `A1–A5` files remain intact).
3. Merge the `A1–A5` stats from `wave3-espresso-hydrogen.log` with the resumed run into `/Users/joel/dev/hackathon/dataset/results/wave3-espresso-summary.md`.

### Final Goal Before Milestone 1/2 Sign-off
- Confirm `>= 95%` first-attempt F13 acceptance rate.
- Spot-check generated `.png` + `.svg` labels to ensure kids see clear, recognizable object parts.
- Record final measured numbers in `doc/prds/real-world-photo-understanding.prd.md` and mark Milestones 1 & 2 `complete`.
