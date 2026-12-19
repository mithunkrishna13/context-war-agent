import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}
const hasFlag = (name) => args.includes(name);

const BASE_URL = getArg("--url", "http://localhost:3000/api/context-war");
const DELAY_MS = parseInt(getArg("--delay", "4500"), 10);
const LIMIT = parseInt(getArg("--limit", "0"), 10);
const ONLY = getArg("--only", "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const STRICT = hasFlag("--strict");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sameSet = (a, b) =>
  a.length === b.length && a.every((x) => b.includes(x));

const ALLOWED = new Set(["eligible", "ineligible", "insufficient_info"]);

const casesPath = path.join(process.cwd(), "scripts", "cases.json");
let cases = JSON.parse(fs.readFileSync(casesPath, "utf8"));
if (ONLY.length > 0) cases = cases.filter((c) => ONLY.includes(c.case_id));
if (LIMIT > 0) cases = cases.slice(0, LIMIT);

const endpoint = STRICT ? BASE_URL : `${BASE_URL}?trace=true`;
console.log(
  `\nRunning ${cases.length} case(s) against ${endpoint} (delay ${DELAY_MS}ms)...\n`
);

const results = [];
let decisionOk = 0;
let evidenceExact = 0;
let contractOk = 0;
let cleanOfForbidden = 0;

for (let i = 0; i < cases.length; i++) {
  const tc = cases[i];
  const validIds = new Set(tc.documents.map((d) => d.id));
  const payload = {
    case_id: tc.case_id,
    question: tc.question,
    documents: tc.documents,
  };

  const t0 = Date.now();
  let status = 0;
  let data = null;
  let errorMsg = null;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    status = res.status;
    data = await res.json();
  } catch (err) {
    errorMsg = err?.message || String(err);
  }
  const ms = Date.now() - t0;

  const ev = Array.isArray(data?.evidence) ? data.evidence : [];
  const expectedEv = tc.expected_evidence || [];
  const forbidden = tc.forbidden_ids || [];

  const keysOk = STRICT
    ? data &&
      Object.keys(data).length === 3 &&
      "case_id" in data &&
      "decision" in data &&
      "evidence" in data
    : true;

  const validContract =
    status === 200 &&
    keysOk &&
    data?.case_id === tc.case_id &&
    ALLOWED.has(data?.decision) &&
    ev.length >= 1 &&
    ev.length <= 5 &&
    new Set(ev).size === ev.length &&
    ev.every((id) => validIds.has(id));

  const decPass = data?.decision === tc.expected_decision;
  const evPass = sameSet(ev, expectedEv);
  const badCited = ev.filter((id) => forbidden.includes(id));
  const noForbidden = badCited.length === 0;

  if (validContract) contractOk++;
  if (decPass) decisionOk++;
  if (evPass) evidenceExact++;
  if (noForbidden) cleanOfForbidden++;

  const label =
    validContract && decPass && evPass
      ? "PASS"
      : validContract && decPass && noForbidden
      ? "PARTIAL"
      : "FAIL";
  const mode = data?.trace?.mode || (STRICT ? "strict" : "none");

  console.log(
    `[${String(i + 1).padStart(2, "0")}/${cases.length}] ${tc.case_id} ${label.padEnd(7)} ` +
      `dec=${data?.decision || "ERR"}(exp:${tc.expected_decision}) ` +
      `ev=[${ev.join(",")}] (exp:[${expectedEv.join(",")}]) ` +
      `${badCited.length ? `BAD:[${badCited.join(",")}] ` : ""}` +
      `${mode} ${ms}ms`
  );
  if (label !== "PASS" && data?.trace?.reason) {
    console.log(`       why: ${data.trace.reason}`);
  }
  if (errorMsg) console.log(`       err: ${errorMsg}`);

  results.push({
    case_id: tc.case_id,
    tag: tc.tag,
    label,
    expected_decision: tc.expected_decision,
    got_decision: data?.decision || null,
    expected_evidence: expectedEv,
    got_evidence: ev,
    bad_cited: badCited,
    valid_contract: validContract,
    mode,
    reason: data?.trace?.reason || errorMsg || null,
    ms,
  });

  if (i < cases.length - 1 && DELAY_MS > 0) await sleep(DELAY_MS);
}

const n = cases.length || 1;
const proxyScore = Math.round(
  (decisionOk / n) * 50 +
    (evidenceExact / n) * 30 +
    ((contractOk / n) * 0.5 + (cleanOfForbidden / n) * 0.5) * 20
);

const summary = {
  endpoint,
  timestamp: new Date().toISOString(),
  total: cases.length,
  contract_ok: `${contractOk}/${cases.length}`,
  decision_ok: `${decisionOk}/${cases.length}`,
  evidence_exact: `${evidenceExact}/${cases.length}`,
  clean_of_forbidden: `${cleanOfForbidden}/${cases.length}`,
  internal_proxy_score_100: proxyScore,
  failures: results.filter((r) => r.label !== "PASS"),
  results,
};

fs.writeFileSync(
  path.join(process.cwd(), "scripts", "last-eval.json"),
  JSON.stringify(summary, null, 2)
);

console.log("\n--- SUMMARY (saved to scripts/last-eval.json) ---");
console.log(`Contract valid:     ${summary.contract_ok}`);
console.log(`Decision exact:     ${summary.decision_ok}`);
console.log(`Evidence exact set: ${summary.evidence_exact}`);
console.log(`No forbidden IDs:   ${summary.clean_of_forbidden}`);
console.log(`Internal est score: ${proxyScore}/100  (proxy only, not Klymb's official formula)`);
console.log(
  `Mode counts:        ${JSON.stringify(
    results.reduce((acc, r) => ((acc[r.mode] = (acc[r.mode] || 0) + 1), acc), {})
  )}\n`
);