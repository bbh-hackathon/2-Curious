# Real-World Photo Understanding & Quick Reaction

## Problem
Curious children ages 5–10 want to point a phone or tablet camera at everyday real-world objects and immediately learn how they work through interactive labelled illustrations. However, text-driven vector illustration engines cannot read raw photos directly and take several seconds to generate each picture. Without an instant playful response and accurate, context-aware object identification, kids lose interest during silent waits or receive illustrations of the wrong item (or failed generations) when photos are cluttered or ambiguous.

## Evidence
- Direct observation of the creator's own children showing frequent, spontaneous curiosity about everyday real-world objects they encounter.
- Documented platform constraints of the target vector illustration service: text-only input, multi-second non-streaming generation, and rejection of conversational or non-concrete prompts.
- Assumption — exact child wait-time tolerance and ideal retake phrasing need validation via live prototype testing.

## Users
- **Primary**: Children ages 5–10 using a phone or tablet camera to explore everyday real-world objects around them, optionally adding a short spoken or typed question about a specific item in the photo.
- **Not for**: Adults doing technical photo editing, multi-object scene cataloging, or children attempting to animate hand-drawn paper doodles.

## Hypothesis
We believe **a two-step real-world photo understanding flow—an immediate, lightweight playful reaction paired with an accurate, context-aware object identifier that produces illustration-ready prompts** will **eliminate silent wait drop-off and reliably turn everyday photos into accurate labelled illustrations** for **curious children ages 5–10**.
We'll know we're right when **the playful reaction is ready within ~1.5 seconds of capture, at least 90% of tested real-world photos (with and without child context) identify the intended object, and at least 95% of resulting illustration requests succeed without rejection** *(targets TBD — needs validation via prototype evaluation)*.

## Success Metrics
| Metric | Target | How measured |
|---|---|---|
| Time to initial playful reaction | ≤ 1.5s *(TBD — validate via prototype)* | Latency from photo capture to quick reaction ready |
| Intended subject accuracy | ≥ 90% across single-object and cluttered scenes | Manual evaluation across a real-world test photo set (with & without child context) |
| First-attempt illustration acceptance rate | ≥ 95% | Share of generated prompts accepted without an unsupported-request rejection |
| Unusable photo retake rate | 100% on blank, dark, or severely blurry test photos | Evaluation against intentionally unreadable test photos |

## Scope
**MVP** — A standalone, independently testable real-world photo understanding capability with two distinct behaviors:
1. **Immediate Quick Reaction (photo only):** Triggered as soon as the photo is captured to return a brief, playful, low-precision remark spoken aloud right away to keep the child engaged while heavier analysis and illustration run.
2. **Precision Subject Identification (photo + optional child context):** Identifies the single main foreground real-world object—or, when the child provides context, the closest visible real-world object matching their words (falling back to the main visible subject if unmatched)—and produces:
   - a clean canonical object noun,
   - a brief factual visual description of the chosen object,
   - an illustration-ready single-object prompt (plus a simpler backup prompt for rejection recovery),
   - a kid-friendly fun-facts search query, and
   - an explicit retake signal asking the child to take another photo when the image is too blurry, dark, or unclear to recognize.

**Out of scope**
- Kids' paper drawings and doodles — deferred to avoid conflating real-world object recognition with hand-drawn fantasy interpretation.
- Multi-object scenes or illustrating multiple subjects at once — labelled illustrations require one concrete subject per request.
- Multi-language UI and translation workflows beyond English for v1 — deferred to keep hackathon MVP scope focused.
- Multi-turn conversational editing of a previously generated illustration — illustration generation is stateless and single-shot.
- User accounts, authentication, or persistent storage of children's photos — zero-login, child-safe experience by design.

## Delivery Milestones
<!-- Business outcomes, not engineering tasks. /plan turns each into a plan. -->
<!-- Status: pending | in-progress | complete -->

| # | Milestone | Outcome | Status | Plan |
|---|---|---|---|---|
| 1 | Standalone Real-World Subject Analyzer | Given a real-world photo and optional child context, the system reliably returns the intended concrete object noun, factual description, illustration-ready prompt, backup prompt, and fun-facts query—or asks the child to retake an unreadable photo—verified on real test photos. | pending | [real-world-photo-understanding.plan.md](../plans/real-world-photo-understanding.plan.md) |
| 2 | Immediate Quick Reaction | The moment a child captures a photo, the system produces a low-latency playful spoken reaction so there is no awkward silence while heavier work runs. | pending | [real-world-photo-understanding.plan.md](../plans/real-world-photo-understanding.plan.md) |
| 3 | End-to-End Photo-to-Illustration Handoff | Captured real-world photos flow smoothly from immediate reaction and precision subject identification into labelled illustration generation, with automatic backup-prompt recovery on rejection and friendly retake guidance for unreadable shots. | pending | — |

## Open Questions
- [ ] What confidence threshold best separates "ask the child to retake" from "proceed with the best visible match" on borderline blurry or dimly lit photos?
- [ ] What is the acceptable latency ceiling for the precision analysis step during a live demo?
- [ ] When a child snaps a photo and starts speaking afterward, how long should the precision step wait for spoken context before proceeding with photo-only analysis?
- [ ] Should the friendly retake prompt be delivered over the same spoken voice channel as the quick reaction?

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Quick reaction mentions something noticeably different from the final illustrated object | Medium | Medium | Keep the quick reaction intentionally playful and broad rather than making overly specific claims before precision analysis completes. |
| Cluttered backgrounds or hands cause the wrong object to be chosen | High | Medium | Focus selection on the prominent foreground object by default, and prioritize the closest visible match whenever child context is provided. |
| Illustration service rejects a prompt as unsupported | Medium | High | Restrict prompts to one concrete real-world object without conversational wording, and always produce a simpler backup prompt for automatic recovery. |
| Child snaps a blocked-lens, dark, or severely blurry photo | High | Medium | Detect unreadable images before triggering illustration generation and return an encouraging retake prompt. |
| Latency spikes during live hackathon demo | Medium | High | Fire the lightweight quick reaction immediately to mask wait time, and benchmark with real photos before presenting. |

---
*Status: DRAFT — requirements only. Implementation planning pending via /plan.*
