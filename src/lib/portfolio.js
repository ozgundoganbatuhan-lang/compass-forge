// Portfolio CBAM bill: "what are we paying now, what would we pay at EU defaults, and which suppliers do we still
// have to ask for signed evidence". Built from the same deterministic engine (estimateCbam) and the same evidence
// verification (verifyEvidence + applyEvidence) as the issue panel; nothing here does its own arithmetic on
// emissions or trusts an unsigned number.
//
// Per CBAM issue three figures are computed with the unchanged engine:
//   currentEur  cost on the basis the app accepts today (signed evidence if it verifies, otherwise EU default + mark-up)
//   defaultEur  cost at EU default values + mark-up (what the importer pays without any supplier data)
//   markupEur   the mark-up part of defaultEur alone (default + mark-up minus default without mark-up). It is the
//               part of the bill that exists only because data is missing; it is reported, never "promised".
// savedEur = defaultEur - currentEur, and it is non-zero only for issues whose evidence verifies.
//
// Pure orchestration: `search` and `evaluate` are injected (Jira in src/index.js, fixtures in the tests).
import { estimateCbam } from './cbam.js';
import { jiraTime } from './attachments.js';

export { jiraTime };

export const PORTFOLIO_MAX_ISSUES = 25; // one JQL page; keeps a live poll well inside Forge's function time limit
export const BULK_REQUEST_MAX = 10; // sub-tasks created per call
const round2 = (n) => Math.round(n * 100) / 100;
export const fmtEur = (n) => `EUR ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The user's JQL restricted to shipments: request sub-tasks are excluded unless the JQL already names issue types.
 * ORDER BY stays at the end. Returns null for an empty or oversized JQL.
 */
export function shipmentsJql(jql) {
  const q = typeof jql === 'string' ? jql.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  if (!q || q.length > 900) return null;
  if (/\bissuetype\b|\btype\s*(=|!=|in\b)/i.test(q)) return q;
  const m = q.match(/^(.*?)\s*(\bORDER\s+BY\b.*)?$/is);
  const where = m[1].trim();
  const order = m[2] ? ` ${m[2].trim()}` : '';
  return where ? `(${where}) AND issuetype not in subTaskIssueTypes()${order}` : `issuetype not in subTaskIssueTypes()${order}`;
}

/** Cost of one CBAM issue on three bases. Returns null for issues that are not CBAM goods or lack inputs. */
export function issueCosts(rawInputs, effectiveInputs) {
  const i = rawInputs || {};
  if (!i.cnCode || !i.originCountry || !i.tonnes) return null;
  const atDefault = { ...i };
  delete atDefault.actualEmissions;
  const d = estimateCbam(atDefault);
  if (!d.ok) return null;
  const current = estimateCbam(effectiveInputs || atDefault);
  if (!current.ok) return null;
  // Same issue with the default value itself as "actual" data: no mark-up, same benchmark, price and de minimis.
  const noMarkup = d.defaults ? estimateCbam({ ...atDefault, actualEmissions: d.defaults.total }) : null;
  const markupEur = noMarkup && noMarkup.ok ? round2(Math.max(0, d.costEur - noMarkup.costEur)) : 0;
  return {
    currentEur: current.costEur,
    defaultEur: d.costEur,
    markupEur,
    savedEur: round2(Math.max(0, d.costEur - current.costEur)),
    currentBasis: current.basis,
    seePerTonne: current.seePerTonne,
    defaultSeePerTonne: d.seePerTonne,
    markup: d.markup,
    price: d.price,
  };
}

/**
 * Action a row needs. 'request' = no signed evidence and no open request; 'waiting' = request open;
 * 'rejected' = evidence on the issue does not verify; 'verified' = signed evidence in use; 'no-supplier' = cannot ask.
 */
export function nextStep(row) {
  if (row.basis === 'signed-evidence') return 'verified';
  if (row.evidenceStatus === 'invalid') return 'rejected';
  if (row.requestStatus === 'requested' || row.requestStatus === 'received') return 'waiting';
  if (!row.supplier) return 'no-supplier';
  return 'request';
}

/**
 * @param {{ jql: string, maxIssues?: number }} args
 * @param {{ search: (jql: string, max: number) => Promise<{ issues: object[], hasMore?: boolean }>,
 *           evaluate: (issue: object) => Promise<{ inputs: object, effective: object, basis: object, evidence: object, request: object }> }} deps
 */
export async function buildPortfolio({ jql, maxIssues = PORTFOLIO_MAX_ISSUES }, { search, evaluate }) {
  const q = typeof jql === 'string' ? jql.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  if (!q || q.length > 1000) return { ok: false, message: 'jql is required (1-1000 characters), e.g. project = TRADE.' };
  const max = Math.min(Math.max(1, Math.floor(Number(maxIssues) || PORTFOLIO_MAX_ISSUES)), PORTFOLIO_MAX_ISSUES);
  const found = await search(q, max);
  const rows = [];
  const skipped = [];
  for (const issue of (found.issues || []).slice(0, max)) {
    let ev;
    try { ev = await evaluate(issue); } catch (e) { skipped.push({ issueKey: issue.key, reason: String(e.message).slice(0, 200) }); continue; }
    // Only verified signed evidence may lower the bill. A self-declared (unsigned) value, which the panel accepts in a
    // project without registered keys, is priced at EU default values here.
    const costs = issueCosts(ev.inputs, ev.basis && ev.basis.source === 'signed-evidence' ? ev.effective : null);
    if (!costs) { skipped.push({ issueKey: issue.key, reason: 'not a CBAM shipment (no CN code, origin or tonnes, or not a CBAM good)' }); continue; }
    const evidence = ev.evidence || { status: 'missing', code: 'EVIDENCE_MISSING' };
    const request = ev.request || { status: 'none' };
    const row = {
      issueKey: issue.key,
      supplier: ev.inputs.supplier || null,
      cnCode: ev.inputs.cnCode,
      originCountry: ev.inputs.originCountry,
      tonnes: ev.inputs.tonnes,
      ...costs,
      basis: ev.basis ? ev.basis.source : 'eu-default',
      evidenceStatus: evidence.status,
      evidenceCode: evidence.code || null,
      evidenceReason: evidence.status === 'invalid' ? evidence.reason || null : null,
      evidenceDigest: evidence.digest || null,
      requestStatus: request.status,
      requestOverdue: !!request.overdue,
      requestDue: request.dueDate || null,
      requestRef: request.ref || null,
    };
    row.next = nextStep(row);
    rows.push(row);
  }
  rows.sort((a, b) => b.defaultEur - a.defaultEur || a.issueKey.localeCompare(b.issueKey));
  const sum = (k, f = () => true) => round2(rows.filter(f).reduce((t, r) => t + r[k], 0));
  const unverified = (r) => r.basis !== 'signed-evidence';
  const totals = {
    issues: rows.length,
    currentEur: sum('currentEur'),
    defaultEur: sum('defaultEur'),
    savedEur: sum('savedEur'),
    atDefaultEur: sum('currentEur', unverified),
    markupAtStakeEur: sum('markupEur', unverified),
    verified: rows.filter((r) => r.next === 'verified').length,
    waiting: rows.filter((r) => r.next === 'waiting').length,
    rejected: rows.filter((r) => r.next === 'rejected').length,
    toRequest: rows.filter((r) => r.next === 'request').length,
    noSupplier: rows.filter((r) => r.next === 'no-supplier').length,
  };
  const plan = rows.filter((r) => r.next === 'request').map((r) => ({ issueKey: r.issueKey, supplier: r.supplier, defaultEur: r.defaultEur, markupEur: r.markupEur }));
  return { ok: true, jql: q, totals, rows, plan, skipped, truncated: !!found.hasMore, summary: portfolioMarkdown({ jql: q, totals, rows, plan, skipped, truncated: !!found.hasMore }) };
}

/** Markdown for Rovo / MCP: one-line verdict, the plan table, rejected evidence verbatim. */
export function portfolioMarkdown({ jql, totals, rows, plan, skipped = [], truncated = false }) {
  const t = totals;
  const rejected = rows.filter((r) => r.next === 'rejected');
  const lines = [
    `**CBAM bill for \`${jql}\`: ${fmtEur(t.currentEur)} now** (${t.issues} CBAM shipment${t.issues === 1 ? '' : 's'}; ${fmtEur(t.defaultEur)} at EU default values; ${fmtEur(t.savedEur)} already saved by verified signed evidence).`,
    `- ${t.verified} on signed evidence, ${t.waiting} waiting for the supplier, ${t.rejected} rejected, ${t.toRequest} not yet requested${t.noSupplier ? `, ${t.noSupplier} without a supplier name` : ''}.`,
    `- ${fmtEur(t.atDefaultEur)} is still priced at EU default values; ${fmtEur(t.markupAtStakeEur)} of it is the default mark-up alone, which applies only because supplier data is missing.`,
  ];
  if (plan.length) {
    lines.push('', '| Issue | Supplier | Cost at EU default | of which mark-up |', '|---|---|---|---|',
      ...plan.map((p) => `| ${p.issueKey} | ${String(p.supplier).replace(/\|/g, '/')} | ${fmtEur(p.defaultEur)} | ${fmtEur(p.markupEur)} |`),
      '', `Next step: request signed evidence from these ${plan.length} supplier issue${plan.length === 1 ? '' : 's'} (request-evidence-bulk with the same JQL).`);
  } else {
    lines.push('', 'Every CBAM shipment is either on signed evidence or already has an open request.');
  }
  for (const r of rejected) lines.push(`- REJECTED ${r.issueKey} (${r.supplier || 'no supplier'}): ${r.evidenceCode} - ${r.evidenceReason || 'evidence does not verify'} EU default values stay in use.`);
  if (skipped.length) lines.push(`- Not counted: ${skipped.length} issue${skipped.length === 1 ? '' : 's'} (${skipped.slice(0, 6).map((s) => s.issueKey).join(', ')}${skipped.length > 6 ? ', …' : ''}): not CBAM shipments, or CN / origin / tonnes missing.${/subTaskIssueTypes\(\)/i.test(jql) ? '' : ' Add `AND issuetype not in subTaskIssueTypes()` to leave out request sub-tasks.'}`);
  if (truncated) lines.push(`- Only the first ${t.issues + skipped.length} issues were read; narrow the JQL to see the rest.`);
  lines.push('A real reduction needs the supplier\'s actual emissions: the size of each saving is known only once signed evidence verifies.');
  return lines.join('\n');
}

/**
 * Opens evidence requests for the plan rows of a portfolio. `requestOne(issueKey)` is injected (Jira sub-task in
 * src/index.js). Sequential, capped, and one failure does not stop the rest.
 * @returns {Promise<{ ok: boolean, created: object[], failed: object[], skipped: object[], summary: string }>}
 */
export async function requestEvidenceBulk(portfolio, { requestOne, limit = BULK_REQUEST_MAX, concurrency = 1 }) {
  if (!portfolio || !portfolio.ok) return { ok: false, message: portfolio?.message || 'No portfolio.' };
  const cap = Math.min(Math.max(1, Math.floor(Number(limit) || BULK_REQUEST_MAX)), BULK_REQUEST_MAX);
  const todo = portfolio.plan.slice(0, cap);
  const created = [];
  const failed = [];
  const one = async (p) => {
    try {
      const r = await requestOne(p.issueKey);
      if (r && r.ok) created.push({ issueKey: p.issueKey, supplier: p.supplier, ref: r.ref, dueDate: r.dueDate, mode: r.mode, note: r.note || null });
      else failed.push({ issueKey: p.issueKey, reason: (r && r.message) || 'request failed' });
    } catch (e) {
      failed.push({ issueKey: p.issueKey, reason: String(e.message).slice(0, 200) });
    }
  };
  // Small batches in parallel keep ten requests inside the function time limit; each touches a different issue.
  const width = Math.min(Math.max(1, Math.floor(Number(concurrency) || 1)), 5);
  for (let i = 0; i < todo.length; i += width) await Promise.all(todo.slice(i, i + width).map(one));
  const order = new Map(todo.map((p, i) => [p.issueKey, i]));
  created.sort((a, b) => order.get(a.issueKey) - order.get(b.issueKey));
  failed.sort((a, b) => order.get(a.issueKey) - order.get(b.issueKey));
  const skipped = [
    ...portfolio.rows.filter((r) => r.next !== 'request').map((r) => ({ issueKey: r.issueKey, reason: r.next })),
    ...portfolio.plan.slice(cap).map((p) => ({ issueKey: p.issueKey, reason: `over the ${cap}-request limit for one call` })),
  ];
  const summary = [
    `**Evidence requested for ${created.length} shipment${created.length === 1 ? '' : 's'}** (${fmtEur(created.reduce((t, c) => t + (todo.find((p) => p.issueKey === c.issueKey)?.defaultEur || 0), 0))} currently priced at EU default values).`,
    ...created.map((c) => `- ${c.issueKey} → ${c.ref} (${c.supplier}), due ${c.dueDate}${c.note ? ` - ${c.note}` : ''}`),
    ...failed.map((f) => `- FAILED ${f.issueKey}: ${f.reason}`),
    ...(skipped.length ? [`Not requested: ${skipped.map((s) => `${s.issueKey} (${s.reason})`).join(', ')}.`] : []),
    'The bill drops only when a supplier\'s signed evidence verifies. Watch it live on the project page "CBAM bill tracker".',
  ].join('\n');
  return { ok: failed.length === 0, created, failed, skipped, summary };
}

/**
 * Which evidence attachment (if any) the live intake should verify for a row with an open request.
 * Candidates are *.evidence.json files on the shipment issue or its request sub-task, created after the request,
 * not yet taken in (lastIntakeId). Pure.
 */
export function intakeCandidate({ attachments = [], requestedAt = null, lastIntakeId = null, pick }) {
  const since = requestedAt ? jiraTime(requestedAt) : null;
  const fresh = attachments.filter((a) => a && (since === null || !a.created || jiraTime(a.created) === null || jiraTime(a.created) >= since));
  const { chosen } = pick(fresh);
  if (!chosen || String(chosen.id) === String(lastIntakeId || '')) return null;
  return chosen;
}

export { diffPortfolio } from './portfolio-diff.js';
