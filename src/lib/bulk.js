// Bulk check over a JQL filter: one deterministic supplier check per issue, rolled up per supplier.
// Pure orchestration: `search` (Jira JQL search) and `evaluate` (per-issue inputs + evidence) are injected, so the
// same code runs against Jira in src/index.js and against mocks in the tests. Read-only: no audit entries, no comments.
import { supplierCheck } from './supplier.js';

export const BULK_MAX_ISSUES = 25; // keeps one invocation well inside Forge's function time limit
const ORDER = { none: 0, exempt: 0, low: 1, medium: 2, high: 3 };
const round2 = (n) => Math.round(n * 100) / 100;
const eur = (n) => `EUR ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Bounded JQL string: printable, 1-1000 characters. Returns null when unusable. */
export function cleanJql(jql) {
  if (typeof jql !== 'string') return null;
  const s = jql.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return s.length >= 1 && s.length <= 1000 ? s : null;
}

/**
 * @param {{ jql: string, maxIssues?: number }} args
 * @param {{ search: (jql: string, max: number) => Promise<{ issues: object[], hasMore?: boolean }>,
 *           evaluate: (issue: object) => Promise<{ inputs: object, basis?: { source: string }, evidenceStatus?: string }> }} deps
 */
export async function bulkSupplierCheck({ jql, maxIssues = BULK_MAX_ISSUES }, { search, evaluate }) {
  const q = cleanJql(jql);
  if (!q) return { ok: false, message: 'jql is required (1-1000 characters), e.g. project = TRADE AND status != Done.' };
  const max = Math.min(Math.max(1, Math.floor(Number(maxIssues) || BULK_MAX_ISSUES)), BULK_MAX_ISSUES);
  const found = await search(q, max);
  const issues = (found.issues || []).slice(0, max);
  const rows = [];
  const skipped = [];
  for (const issue of issues) {
    let ev;
    try { ev = await evaluate(issue); } catch (e) { skipped.push({ issueKey: issue.key, reason: e.message }); continue; }
    const i = ev.inputs || {};
    if (!i.cnCode || !i.originCountry || !i.tonnes) { skipped.push({ issueKey: issue.key, reason: 'missing CN code, origin or tonnes' }); continue; }
    const r = supplierCheck(i);
    const cbam = r.cbam && r.cbam.ok ? r.cbam : null;
    rows.push({
      issueKey: issue.key,
      supplier: i.supplier || '(no supplier name)',
      cnCode: i.cnCode,
      originCountry: i.originCountry,
      tonnes: i.tonnes,
      cbamCostEur: cbam ? cbam.costEur ?? 0 : 0,
      cbamEurPerTonne: cbam ? cbam.eurPerTonne ?? null : null,
      cbamApplies: !!cbam,
      eudrInScope: !!(r.eudr && r.eudr.inScope),
      overallRisk: r.overallRisk,
      emissionsBasis: ev.basis ? ev.basis.source : 'eu-default',
      evidenceStatus: ev.evidenceStatus || 'missing',
    });
  }
  const bySupplier = new Map();
  for (const row of rows) {
    const s = bySupplier.get(row.supplier) || { supplier: row.supplier, issues: [], tonnes: 0, cbamTonnes: 0, cbamCostEur: 0, eudrIssues: 0, worstRisk: 'none', bases: new Set() };
    s.issues.push(row.issueKey);
    s.tonnes += row.tonnes;
    if (row.cbamApplies) { s.cbamTonnes += row.tonnes; s.cbamCostEur += row.cbamCostEur; }
    if (row.eudrInScope) s.eudrIssues += 1;
    if ((ORDER[row.overallRisk] ?? 0) > (ORDER[s.worstRisk] ?? 0)) s.worstRisk = row.overallRisk;
    s.bases.add(row.emissionsBasis);
    bySupplier.set(row.supplier, s);
  }
  const suppliers = [...bySupplier.values()]
    .map((s) => ({ supplier: s.supplier, issues: s.issues, tonnes: round2(s.tonnes), cbamCostEur: round2(s.cbamCostEur), cbamEurPerTonne: s.cbamTonnes ? round2(s.cbamCostEur / s.cbamTonnes) : null, eudrIssues: s.eudrIssues, worstRisk: s.worstRisk, emissionsBasis: [...s.bases].sort() }))
    .sort((a, b) => b.cbamCostEur - a.cbamCostEur || a.supplier.localeCompare(b.supplier));
  const totalEur = round2(suppliers.reduce((t, s) => t + s.cbamCostEur, 0));
  const table = [
    '| Supplier | Issues | Tonnes | CBAM exposure | EUR/t | EUDR issues | Worst risk | Emissions basis |',
    '|---|---|---|---|---|---|---|---|',
    ...suppliers.map((s) => `| ${s.supplier.replace(/\|/g, '/')} | ${s.issues.join(', ')} | ${s.tonnes} | ${eur(s.cbamCostEur)} | ${s.cbamEurPerTonne === null ? 'n/a' : eur(s.cbamEurPerTonne)} | ${s.eudrIssues} | ${s.worstRisk.toUpperCase()} | ${s.emissionsBasis.join(', ')} |`),
  ].join('\n');
  const summary = [
    `**CBAM exposure for ${rows.length} issue${rows.length === 1 ? '' : 's'} (${suppliers.length} supplier${suppliers.length === 1 ? '' : 's'}): ${eur(totalEur)}**`,
    table,
    ...(skipped.length ? [`Skipped: ${skipped.map((s) => `${s.issueKey} (${s.reason})`).join('; ')}`] : []),
    ...(found.hasMore || (found.issues || []).length > max ? [`Only the first ${max} issues were checked; narrow the JQL to see the rest.`] : []),
    'Indicative estimates from published EU figures; per-issue cards carry the notes and sources.',
  ].join('\n');
  return { ok: true, jql: q, checked: rows.length, totalCbamCostEur: totalEur, suppliers, issues: rows, skipped, truncated: !!found.hasMore, summary };
}
