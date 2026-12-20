# PROMPTS.md — AI Usage & Iteration Log (ProofLedger)

## Overview
ProofLedger was built using a standard Next.js (App Router) starter scaffold (`create-next-app`) with AI-assisted planning, code generation, UI debugging, and live testing via Gemini. All core application logic, prompt design, tests, and deployment configuration were reviewed, executed, and verified by our team before submission.

## Stack & Models
- **Framework:** Next.js (App Router) deployed on Vercel
- **Primary LLM:** `gemini-3.1-flash-lite`
- **Backup LLM:** `gemma-4-31b-it`
- **Engine mode:** `hybrid` (LLM extraction + deterministic judge + deterministic fallback parser + contract validator)
- **Pre-built starter:** Default `create-next-app` scaffold; all `/api/context-war`, `/api/health`, `src/lib/*`, `scripts/*`, and ProofLedger UI code were written for this hackathon.

## Key Prompting & Architecture Decisions
1. **System/Role Splitting:** Asked for a step-by-step free-tier roadmap split between Backend/Testing (Pavan) and Deployment/Docs/QA (Mithun) so we could work in parallel without blocking each other.
2. **Prompt-Injection Defense:** Designed `src/lib/extractor.js` to wrap all incoming packet records inside `<documents>` tags and treat document contents strictly as untrusted data, preventing override instructions inside documents from steering the decision or citations.
3. **Hybrid Deterministic Judging:** Instead of asking the LLM to output the final verdict directly, we separated **structured fact extraction** (LLM) from **policy judgment** (`src/lib/judgeEngine.js`):
   - Authority tiers: Tier 3 (final policy, amendment/addendum, official correction), Tier 2 (official student record), Tier 1 (draft policy), Tier 0 (rumours, peer messages, wrong student/company, campus noise, prompt injections).
   - Conflict handling: Equal-authority contradictions without explicit supersession return `insufficient_info` with the policy plus both conflicting records.
   - Contract enforcement (`src/lib/validator.js`): Guarantees exact keys (`case_id`, `decision`, `evidence`), 1–5 distinct valid IDs, and allowed decision labels; `?trace=true` exposes debug traces only when requested.
4. **Fallback Safety:** Added `src/lib/fallbackParser.js` so rate limits, timeouts, or model failures degrade gracefully rather than returning invalid responses.

## Major Bugs Caught & Revisions Made
- **Import resolution & local `.next` cache:** Resolved module import paths to `@/lib/...` after clearing `.next` cache.
- **Unstyled Demo UI (Tailwind missing):** Our first `src/app/page.js` used Tailwind utility classes, which rendered as unstyled HTML because Tailwind was not configured in the starter project. We asked for a zero-install fix and replaced it with self-contained inline styles and a lightweight responsive CSS block.
- **Eval URL formatting:** Caught a double `https://` / pasted `/api/health` path typo in our live `eval.mjs` command before testing Vercel.
- **API key hygiene:** Kept `.env.local` out of Git (`git status` verification before commits) and rotated the Gemini key off screen-share after it appeared during debugging, updating Vercel production env vars accordingly.
- **Production model mismatch:** During live 30-document and 3-case trace tests, output logs showed Vercel was calling `gemini-3.5-flash-lite` while local runs and `README.md` used `gemini-3.1-flash-lite`. We updated Vercel's `GEMINI_MODEL` environment variable to `gemini-3.1-flash-lite`, redeployed, and re-verified the affected cases live.

## Testing & Verification History
- **Local 30-case suite (`node scripts/eval.mjs`):** `30/30` contract valid, `30/30` decision exact, `30/30` evidence exact set (`29` via `llm:gemini-3.1-flash-lite`, `1` caught by `fallback` on `CW-019`).
- **Live strict contract check (`--strict --limit 5`):** `5/5` PASS (`case_id`, `decision`, `evidence` only).
- **Live 30-document packet test (`CW-30DOC-LIVE`):** Passed at full 30-record packet size with `eligible` and minimal evidence `["D8", "D18", "D21"]`, filtering all 27 distractors (draft policy, superseded transcript, wrong student/company, rumours, campus circulars, and prompt injection `D19`). *(Executed while production was on `gemini-3.5-flash-lite`.)*
- **Live 30-case strict sweep (`--strict`):** `30/30` contract valid, `30/30` no forbidden IDs, `27/30` exact decision and evidence (`CW-009`, `CW-022`, `CW-023` flipped due to single-run LLM variance while on `gemini-3.5-flash-lite`).
- **Isolated live trace re-checks (`CW-009`, `CW-022`, `CW-023`):** Passed `3/3` on `gemini-3.5-flash-lite`, and after switching Vercel to `gemini-3.1-flash-lite` and redeploying, passed `3/3` (`100/100` internal proxy score, `{"llm:gemini-3.1-flash-lite": 3}`).

*(Note: Scores above come from our internal `scripts/cases.json` test suite, not Klymb's official grading formula.)*