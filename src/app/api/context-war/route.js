import { extractWithLLM } from "@/lib/extractor";
import { parseDeterministically } from "@/lib/fallbackParser";
import { judgeEligibility } from "@/lib/judgeEngine";
import { enforceContract } from "@/lib/validator";

function validateBody(body) {
  if (!body || typeof body !== "object") return "Body must be a JSON object.";
  if (typeof body.case_id !== "string" || !body.case_id.trim()) {
    return "Missing case_id.";
  }
  if (typeof body.question !== "string" || !body.question.trim()) {
    return "Missing question.";
  }
  if (
    !Array.isArray(body.documents) ||
    body.documents.length === 0 ||
    body.documents.length > 100
  ) {
    return "documents must be a non-empty array (max 100).";
  }
  const hasBadDoc = body.documents.some(
    (d) =>
      !d ||
      typeof d.id !== "string" ||
      !d.id.trim() ||
      typeof d.text !== "string"
  );
  if (hasBadDoc) return "Each document must have string id and text.";
  return null;
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const error = validateBody(body);
  if (error) {
    return Response.json({ error }, { status: 400 });
  }

  const wantTrace = new URL(request.url).searchParams.get("trace") === "true";
  const engineMode = process.env.ENGINE_MODE || "hybrid";

  let extracted;
  let modeLabel = "fallback";
  let fallbackError = null;

  if (engineMode !== "rules_only") {
    try {
      const llmRes = await extractWithLLM(body.question, body.documents);
      extracted = llmRes.extracted;
      modeLabel = `llm:${llmRes.model}`;
    } catch (err) {
      fallbackError = err?.message || "LLM unavailable";
      extracted = parseDeterministically(body.question, body.documents);
    }
  } else {
    extracted = parseDeterministically(body.question, body.documents);
    modeLabel = "rules_only";
  }

  const judged = judgeEligibility(extracted, body.documents, modeLabel);
  const strict = enforceContract(
    body.case_id,
    judged.decision,
    judged.evidence,
    body.documents
  );

  if (wantTrace) {
    return Response.json({
      ...strict,
      trace: {
        ...judged.trace,
        ...(fallbackError ? { fallbackError } : {}),
      },
    });
  }

  return Response.json(strict);
}
