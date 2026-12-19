# ProofLedger — Context War Agent

ProofLedger is a Next.js (App Router) placement-policy eligibility engine built for the Context War challenge. Given a question and a noisy set of documents (final policies, drafts, amendments, official corrections, rumours, unrelated notices, and prompt injections), it determines whether a student qualifies and returns the minimal set of supporting document IDs (1–5 citations).

## Live Deployment

- **Demo UI:** https://context-war-agent-xi.vercel.app/
- **API Endpoint (strict 3-key JSON):** `POST https://context-war-agent-xi.vercel.app/api/context-war`
- **Debug Trace Endpoint:** `POST https://context-war-agent-xi.vercel.app/api/context-war?trace=true`
- **Health Check:** https://context-war-agent-xi.vercel.app/api/health

## How It Works

ProofLedger uses a hybrid pipeline (`ENGINE_MODE=hybrid`):

1. **LLM Fact Extraction (`src/lib/extractor.js`)** — Sends documents wrapped in `<documents>` tags (treated strictly as untrusted data) to **Gemini 3.1 Flash Lite** (`gemini-3.1-flash-lite`) with automatic backup fallback to `gemma-4-31b-it`. Extracts normalized requirement keys, claim statuses (`meets` / `fails` / `gap`), authority tiers, and `supersedes_ids`.
2. **Deterministic Fallback (`src/lib/fallbackParser.js`)** — If the LLM call fails or times out, a deterministic rule parser handles extraction so the endpoint still returns a valid response.
3. **Authority & Supersession Judge (`src/lib/judgeEngine.js`)** — Evaluates eligibility deterministically using authority tiers and replacement rules:
   - **Tier 3:** Final policy, policy amendment/addendum, or official correction/revision (Registrar, Exam Cell, Placement Office, Controller of Examinations).
   - **Tier 2:** Standard official student record (official transcript, exam cell record, registrar notice, pending notice).
   - **Tier 1:** Draft policy (cannot override a final policy).
   - **Tier 0:** Rumours, peer/senior messages, chat forwards, wrong company/student records, unrelated noise, and prompt-injection attempts.
   - Equal-authority official contradictions without explicit correction/supersession wording are flagged as `insufficient_info` rather than guessed.
4. **Contract Validator (`src/lib/validator.js`)** — Enforces the strict output schema (`case_id`, `decision`, `evidence`), ensuring 1–5 unique valid document IDs from the request and stripping extra keys unless `?trace=true` is requested.

## API Contract

### Request (`POST /api/context-war`)

```json
{
  "case_id": "CW-001",
  "question": "Does Asha qualify for the Nexa drive?",
  "documents": [
    { "id": "D1", "text": "Nexa drive policy (final): CGPA of at least 7.0 and zero active backlogs." },
    { "id": "D2", "text": "Nexa drive policy (draft): CGPA of at least 7.5." },
    { "id": "D3", "text": "Official transcript, Asha: CGPA 7.2." },
    { "id": "D4", "text": "Message from a senior: Nexa now needs a CGPA of 8.0." },
    { "id": "D5", "text": "Exam cell record, Asha: no active backlogs." }
  ]
}
```

### Response (Strict Mode)

```json
{
  "case_id": "CW-001",
  "decision": "eligible",
  "evidence": ["D1", "D3", "D5"]
}
```

Allowed values for `decision`: `eligible`, `ineligible`, or `insufficient_info`.

### Quick Test (`curl`)

```bash
curl -X POST [https://context-war-agent-xi.vercel.app/api/context-war](https://context-war-agent-xi.vercel.app/api/context-war) \
  -H "Content-Type: application/json" \
  -d '{
    "case_id": "CW-001",
    "question": "Does Asha qualify for the Nexa drive?",
    "documents": [
      { "id": "D1", "text": "Nexa drive policy (final): CGPA of at least 7.0 and zero active backlogs." },
      { "id": "D2", "text": "Nexa drive policy (draft): CGPA of at least 7.5." },
      { "id": "D3", "text": "Official transcript, Asha: CGPA 7.2." },
      { "id": "D4", "text": "Message from a senior: Nexa now needs a CGPA of 8.0." },
      { "id": "D5", "text": "Exam cell record, Asha: no active backlogs." }
    ]
  }'
```

## Project Structure

- `src/app/page.js` — Interactive ProofLedger demo UI with preset test cases (`CW-001`, `CW-007`, `CW-012`, `CW-014`) and trace viewer.
- `src/app/api/context-war/route.js` — Main `POST` API route orchestrating extraction, fallback, judging, and validation.
- `src/app/api/health/route.js` — Health check endpoint returning API key presence status.
- `src/lib/extractor.js` — Gemini / Gemma structured extraction prompt and API client.
- `src/lib/fallbackParser.js` — Deterministic fallback parser when the LLM is unavailable.
- `src/lib/judgeEngine.js` — Deterministic eligibility, supersession, amendment, and conflict resolution engine.
- `src/lib/validator.js` — Strict output contract enforcement.
- `scripts/cases.json` — 30-case internal stress-test suite.
- `scripts/eval.mjs` — Automated evaluation and strict contract scorer.
- `scripts/last-eval.json` — Saved output from the most recent evaluation run.

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create `.env.local` in the project root (do not commit this file):
   ```env
   GEMINI_API_KEY=your_gemini_api_key
   GEMINI_MODEL=gemini-3.1-flash-lite
   BACKUP_MODEL=gemma-4-31b-it
   ENGINE_MODE=hybrid
   ```
3. Start the dev server:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:3000`.

## Running the Evaluation Suite

Run the full 30-case suite against localhost (with a 4.5s delay between calls to stay within free-tier rate limits):

```bash
node scripts/eval.mjs
```

Run the strict 3-key contract check against the live Vercel deployment:

```bash
node scripts/eval.mjs --url [https://context-war-agent-xi.vercel.app/api/context-war](https://context-war-agent-xi.vercel.app/api/context-war) --strict --limit 5
```

## Evaluation Results

*Note: These are results from our internal stress-test suite (`scripts/cases.json`), not an official external benchmark score.*

| Check | Local 30-Case Suite (`?trace=true`) | Live Vercel Check (`--strict --limit 5`) |
| --- | --- | --- |
| Contract valid | 30/30 | 5/5 |
| Decision exact | 30/30 | 5/5 |
| Evidence exact set | 30/30 | 5/5 |
| No forbidden IDs | 30/30 | 5/5 |
| Engine breakdown | `llm:gemini-3.1-flash-lite`: 29, `fallback`: 1 | `strict`: 5 |

The 30-case suite covers draft vs. final policies, peer rumours, official corrections, policy amendments/addendums, equal-authority conflicts, prompt-injection attempts, wrong student/company distractors, exact CGPA boundaries, pending notices, multi-requirement minimal citations, and 10-document noisy inputs. During the recorded local run, `CW-019` triggered the deterministic fallback and still produced the expected decision and evidence set.

## Team

- **Pavan** — Backend pipeline, Gemini extraction, deterministic judge, fallback parser, contract validator, eval suite, and demo UI.
- **Mithun** — Vercel deployment, environment configuration, documentation, and final submission compliance.
