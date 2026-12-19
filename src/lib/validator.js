const ALLOWED_DECISIONS = new Set([
  "eligible",
  "ineligible",
  "insufficient_info",
]);

export function enforceContract(caseId, decision, evidence, documents) {
  const validIds = new Set(documents.map((d) => d.id));
  const safeDecision = ALLOWED_DECISIONS.has(decision)
    ? decision
    : "insufficient_info";

  const seen = new Set();
  const cleaned = [];
  if (Array.isArray(evidence)) {
    for (const raw of evidence) {
      if (typeof raw !== "string") continue;
      const id = raw.trim();
      if (!validIds.has(id) || seen.has(id)) continue;
      seen.add(id);
      cleaned.push(id);
      if (cleaned.length === 5) break;
    }
  }

  if (cleaned.length === 0 && documents.length > 0) {
    cleaned.push(documents[0].id);
  }

  return {
    case_id: caseId,
    decision: safeDecision,
    evidence: cleaned,
  };
}