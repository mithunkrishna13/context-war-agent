function unique(arr) {
  return [...new Set(arr.filter(Boolean))];
}

function buildSupersededSet(items) {
  const edges = new Map();
  const byId = new Map(items.map((x) => [x.id, x]));
  for (const item of items) {
    if ((item.authority_tier ?? 0) < 2) continue;
    for (const target of item.supersedes_ids || []) {
      if (target === item.id || !byId.has(target)) continue;
      const targetItem = byId.get(target);
      if ((item.authority_tier ?? 0) >= (targetItem.authority_tier ?? 0)) {
        if (!edges.has(item.id)) edges.set(item.id, new Set());
        edges.get(item.id).add(target);
      }
    }
  }

  const superseded = new Set();
  for (const [winner, losers] of edges.entries()) {
    for (const loser of losers) {
      const mutual = edges.get(loser)?.has(winner);
      if (!mutual) superseded.add(loser);
    }
  }
  return superseded;
}

function pickMinimalCover(requiredKeys, meetsByKey) {
  const uncovered = new Set(requiredKeys);
  const chosen = [];
  while (uncovered.size > 0) {
    let bestDoc = null;
    let bestCover = [];
    for (const key of uncovered) {
      for (const entry of meetsByKey.get(key) || []) {
        const covered = [...uncovered].filter((k) =>
          (meetsByKey.get(k) || []).some((e) => e.id === entry.id)
        );
        if (
          covered.length > bestCover.length ||
          (covered.length === bestCover.length &&
            bestDoc &&
            entry.tier > bestDoc.tier)
        ) {
          bestDoc = entry;
          bestCover = covered;
        }
      }
    }
    if (!bestDoc || bestCover.length === 0) break;
    chosen.push(bestDoc.id);
    for (const k of bestCover) uncovered.delete(k);
  }
  return unique(chosen);
}

export function judgeEligibility(extracted, documents, mode = "llm") {
  const validIds = new Set(documents.map((d) => d.id));
  const rawPolicies = (extracted?.policies || []).filter((p) =>
    validIds.has(p?.id)
  );
  const rawAssessments = (extracted?.assessments || []).filter((a) =>
    validIds.has(a?.id)
  );
  const ignored = [];

  const hasFinalPolicy = rawPolicies.some(
    (p) => p.role === "policy_final" || p.role === "policy_amendment"
  );
  let candidatePolicies = rawPolicies.filter((p) => {
    if ((p.authority_tier ?? 0) <= 0) {
      ignored.push({ id: p.id, why: p.reason || "Low authority/noise policy" });
      return false;
    }
    if (hasFinalPolicy && p.role === "policy_draft") {
      ignored.push({ id: p.id, why: "Draft policy replaced by final policy" });
      return false;
    }
    return true;
  });

  const supersededPolicies = buildSupersededSet(candidatePolicies);
  const activePolicies = candidatePolicies.filter((p) => {
    if (supersededPolicies.has(p.id)) {
      ignored.push({ id: p.id, why: "Superseded by newer final policy" });
      return false;
    }
    return true;
  });

  if (!hasFinalPolicy || activePolicies.length === 0) {
    const fallbackId = rawPolicies[0]?.id || documents[0].id;
    return {
      decision: "insufficient_info",
      evidence: [fallbackId],
      trace: {
        mode,
        reason: "No final authoritative policy found for this drive.",
        kept: [fallbackId],
        ignored,
      },
    };
  }

  activePolicies.sort((a, b) => {
    const amendA = a.is_amendment || a.role === "policy_amendment" ? 1 : 0;
    const amendB = b.is_amendment || b.role === "policy_amendment" ? 1 : 0;
    if (amendA !== amendB) return amendA - amendB;
    if ((a.authority_tier ?? 0) !== (b.authority_tier ?? 0)) {
      return (a.authority_tier ?? 0) - (b.authority_tier ?? 0);
    }
    return String(a.date_iso || "").localeCompare(String(b.date_iso || ""));
  });

  const reqMap = new Map();
  for (const policy of activePolicies) {
    for (const req of policy.requirements || []) {
      const key = String(req?.key || "").trim().toLowerCase();
      if (!key) continue;
      reqMap.set(key, { key, rule: req.rule || key, policyId: policy.id });
    }
  }

  const requiredKeys = [...reqMap.keys()];
  const activePolicyIds = unique(
    requiredKeys.length > 0
      ? requiredKeys.map((k) => reqMap.get(k).policyId)
      : [activePolicies[activePolicies.length - 1].id]
  );

  if (requiredKeys.length === 0) {
    return {
      decision: "insufficient_info",
      evidence: activePolicyIds.slice(0, 5),
      trace: {
        mode,
        reason: "Policy found, but no clear eligibility criteria extracted.",
        kept: activePolicyIds.slice(0, 5),
        ignored,
      },
    };
  }

  const supersededDocs = buildSupersededSet([
    ...activePolicies,
    ...rawAssessments,
  ]);
  const activeAssessments = rawAssessments.filter((a) => {
    if (a.role === "rumour_or_noise" || a.role === "other_entity") {
      ignored.push({ id: a.id, why: a.reason || "Rumour or unrelated record" });
      return false;
    }
    if ((a.authority_tier ?? 0) <= 0) {
      ignored.push({ id: a.id, why: a.reason || "Unverified source (tier 0)" });
      return false;
    }
    if (supersededDocs.has(a.id)) {
      ignored.push({ id: a.id, why: "Replaced by official correction" });
      return false;
    }
    return true;
  });

  const claimsByKey = new Map(requiredKeys.map((k) => [k, []]));
  for (const doc of activeAssessments) {
    for (const claim of doc.claims || []) {
      const key = String(claim?.req_key || "").trim().toLowerCase();
      if (!claimsByKey.has(key)) continue;
      claimsByKey.get(key).push({
        id: doc.id,
        tier: doc.authority_tier ?? 2,
        role: doc.role,
        status: claim.status,
        detail: claim.detail || "",
      });
    }
  }

  const disqualifiers = [];
  const conflicts = [];
  const missing = [];
  const meetsByKey = new Map();

  for (const key of requiredKeys) {
    const all = claimsByKey.get(key) || [];
    const factClaims = all.filter(
      (c) => c.status === "meets" || c.status === "fails"
    );

    if (factClaims.length === 0) {
      const gapDocs = all.filter((c) => c.status === "gap");
      missing.push({ key, gapDocId: gapDocs[0]?.id || null });
      continue;
    }

    const maxTier = Math.max(...factClaims.map((c) => c.tier));
    const topClaims = factClaims.filter((c) => c.tier === maxTier);
    const meets = topClaims.filter((c) => c.status === "meets");
    const fails = topClaims.filter((c) => c.status === "fails");

    if (meets.length > 0 && fails.length > 0) {
      conflicts.push({ key, meetId: meets[0].id, failId: fails[0].id });
    } else if (fails.length > 0) {
      disqualifiers.push({ key, doc: fails[0] });
    } else {
      meetsByKey.set(key, meets);
    }
  }

  if (disqualifiers.length > 0) {
    const chosen = disqualifiers[0];
    const policyForKey = reqMap.get(chosen.key)?.policyId;
    const basePolicies = policyForKey ? [policyForKey] : activePolicyIds;
    const evidence = unique([...basePolicies, chosen.doc.id]).slice(0, 5);
    return {
      decision: "ineligible",
      evidence,
      trace: {
        mode,
        reason: `Disqualified on "${chosen.key}" (${chosen.doc.detail || "requirement not met"}).`,
        kept: evidence,
        ignored,
      },
    };
  }

  if (conflicts.length > 0) {
    const c = conflicts[0];
    const policyForKey = reqMap.get(c.key)?.policyId;
    const basePolicies = policyForKey ? [policyForKey] : activePolicyIds;
    const evidence = unique([...basePolicies, c.meetId, c.failId]).slice(0, 5);
    return {
      decision: "insufficient_info",
      evidence,
      trace: {
        mode,
        reason: `Conflicting equal-authority records on "${c.key}" (${c.meetId} vs ${c.failId}).`,
        kept: evidence,
        ignored,
      },
    };
  }

  if (missing.length > 0) {
    const gapIds = unique(missing.map((m) => m.gapDocId)).slice(
      0,
      5 - activePolicyIds.length
    );
    const evidence = unique([...activePolicyIds, ...gapIds]).slice(0, 5);
    const missingNames = missing.map((m) => m.key).join(", ");
    return {
      decision: "insufficient_info",
      evidence,
      trace: {
        mode,
        reason: `Missing conclusive evidence for: ${missingNames}.`,
        kept: evidence,
        ignored,
      },
    };
  }

  const proofDocs = pickMinimalCover(requiredKeys, meetsByKey);
  const evidence = unique([...activePolicyIds, ...proofDocs]).slice(0, 5);
  return {
    decision: "eligible",
    evidence,
    trace: {
      mode,
      reason: `All ${requiredKeys.length} requirement(s) met under active final policy.`,
      kept: evidence,
      ignored,
    },
  };
}