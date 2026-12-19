function validateBody(body) {
  if (!body || typeof body !== "object") return "Body must be a JSON object.";
  if (typeof body.case_id !== "string" || !body.case_id.trim()) {
    return "Missing case_id.";
  }
  if (typeof body.question !== "string" || !body.question.trim()) {
    return "Missing question.";
  }
  if (!Array.isArray(body.documents) || body.documents.length === 0) {
    return "documents must be a non-empty array.";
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

  return Response.json({
    case_id: body.case_id,
    decision: "insufficient_info",
    evidence: [body.documents[0].id],
  });
}