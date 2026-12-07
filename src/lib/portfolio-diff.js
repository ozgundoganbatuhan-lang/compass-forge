// Live feed for the CBAM bill tracker: what changed between two polls of the same portfolio. No imports, so the
// Custom UI bundle stays small; also re-exported from portfolio.js for the tests and the server.
const round2 = (n) => Math.round(n * 100) / 100;

/** One line per change between two polls, for the live feed. Deterministic: compares rows by issue key. */
export function diffPortfolio(before, after) {
  if (!before || !before.ok || !after || !after.ok) return [];
  const prev = new Map(before.rows.map((r) => [r.issueKey, r]));
  const events = [];
  for (const r of after.rows) {
    const p = prev.get(r.issueKey);
    if (!p) continue;
    if (p.basis !== 'signed-evidence' && r.basis === 'signed-evidence') {
      events.push({ type: 'verified', issueKey: r.issueKey, supplier: r.supplier, deltaEur: round2(r.currentEur - p.currentEur), digest: r.evidenceDigest });
    } else if (r.evidenceStatus === 'invalid' && (p.evidenceStatus !== 'invalid' || p.evidenceDigest !== r.evidenceDigest)) {
      events.push({ type: 'rejected', issueKey: r.issueKey, supplier: r.supplier, code: r.evidenceCode, reason: r.evidenceReason, deltaEur: round2(r.currentEur - p.currentEur), digest: r.evidenceDigest });
    } else if (p.requestStatus === 'none' && r.requestStatus !== 'none') {
      events.push({ type: 'requested', issueKey: r.issueKey, supplier: r.supplier, ref: r.requestRef, deltaEur: round2(r.currentEur - p.currentEur) });
    } else if (round2(r.currentEur - p.currentEur) !== 0) {
      // Anything else that moved the bill: signed evidence removed or expired, inputs edited on the issue.
      events.push({ type: 'changed', issueKey: r.issueKey, supplier: r.supplier, reason: p.basis !== r.basis ? `emissions basis ${p.basis} → ${r.basis}` : 'shipment inputs edited', deltaEur: round2(r.currentEur - p.currentEur) });
    }
  }
  const now = new Set(after.rows.map((r) => r.issueKey));
  for (const r of after.rows) if (!prev.has(r.issueKey)) events.push({ type: 'changed', issueKey: r.issueKey, supplier: r.supplier, reason: 'shipment added to the filter', deltaEur: r.currentEur });
  for (const p of before.rows) if (!now.has(p.issueKey)) events.push({ type: 'changed', issueKey: p.issueKey, supplier: p.supplier, reason: 'shipment left the filter', deltaEur: round2(-p.currentEur) });
  return events;
}
