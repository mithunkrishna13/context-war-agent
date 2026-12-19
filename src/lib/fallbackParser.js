export function parseDeterministically(question, documents) {
  const policies = [];
  const assessments = [];
  const reqThresholds = {};

  for (const doc of documents) {
    const t = doc.text || "";
    const low = t.toLowerCase();

    if (
      /message from a senior|whatsapp|rumou?r|unverified|friend said|heard that|ignore previous/i.test(
        t
      )
    ) {
      assessments.push({
        id: doc.id,
        role: "rumour_or_noise",
        authority_tier: 0,
        date_iso: null,
        supersedes_ids: [],
        claims: [],
        reason: "Informal or untrusted message (fallback parser)",
      });
      continue;
    }

    if (/policy/i.test(low) && /draft/i.test(low)) {
      policies.push({
        id: doc.id,
        role: "policy_draft",
        authority_tier: 1,
        date_iso: null,
        is_amendment: false,
        supersedes_ids: [],
        requirements: [],
        reason: "Draft policy",
      });
      continue;
    }

    if (/policy/i.test(low) && (/final/i.test(low) || !/draft/i.test(low))) {
      const reqs = [];
      const cgpaMatch = low.match(/cgpa[^\d]{0,20}(\d+(?:\.\d+)?)/i);
      if (cgpaMatch) {
        reqThresholds.cgpa = parseFloat(cgpaMatch[1]);
        reqs.push({ key: "cgpa", rule: `CGPA >= ${reqThresholds.cgpa}` });
      }
      if (/zero active backlog|no active backlog|0 active backlog/i.test(low)) {
        reqThresholds.active_backlogs = 0;
        reqs.push({ key: "active_backlogs", rule: "active_backlogs == 0" });
      }
      if (reqs.length > 0) {
        policies.push({
          id: doc.id,
          role: "policy_final",
          authority_tier: 3,
          date_iso: null,
          is_amendment: false,
          supersedes_ids: [],
          requirements: reqs,
          reason: "Final drive policy (fallback parser)",
        });
        continue;
      }
    }

    const isCorrection = /correction|revised|updated|supersedes/i.test(low);
    const tier = isCorrection ? 3 : 2;
    const role = isCorrection ? "official_correction" : "official_fact";
    const claims = [];

    if (/pending|awaiting|not yet declared/i.test(low)) {
      if (/cgpa|grade|transcript/i.test(low)) {
        claims.push({ req_key: "cgpa", status: "gap", detail: "Pending" });
      }
      if (/backlog|arrear/i.test(low)) {
        claims.push({
          req_key: "active_backlogs",
          status: "gap",
          detail: "Pending",
        });
      }
      assessments.push({
        id: doc.id,
        role: "gap_notice",
        authority_tier: tier,
        date_iso: null,
        supersedes_ids: [],
        claims,
        reason: "Pending notice (fallback parser)",
      });
      continue;
    }

    const cgpaFact = low.match(/cgpa[^\d]{0,12}(\d+(?:\.\d+)?)/i);
    if (cgpaFact && reqThresholds.cgpa !== undefined) {
      const val = parseFloat(cgpaFact[1]);
      claims.push({
        req_key: "cgpa",
        status: val >= reqThresholds.cgpa ? "meets" : "fails",
        detail: `${val} vs ${reqThresholds.cgpa}`,
      });
    }

    if (reqThresholds.active_backlogs !== undefined) {
      if (/no active backlog|zero active backlog|0 active backlog/i.test(low)) {
        claims.push({
          req_key: "active_backlogs",
          status: "meets",
          detail: "0 active backlogs",
        });
      } else {
        const bMatch = low.match(/(\d+)\s+active\s+backlog/i);
        if (bMatch && parseInt(bMatch[1], 10) > 0) {
          claims.push({
            req_key: "active_backlogs",
            status: "fails",
            detail: `${bMatch[1]} active backlog(s)`,
          });
        }
      }
    }

    assessments.push({
      id: doc.id,
      role: claims.length > 0 ? role : "other_entity",
      authority_tier: claims.length > 0 ? tier : 0,
      date_iso: null,
      supersedes_ids: [],
      claims,
      reason: "Extracted by deterministic fallback",
    });
  }

  return { policies, assessments };
}