import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { estimateCbam, lookupDefaultValue } from './lib/cbam.js';
import { checkEudr } from './lib/eudr.js';
import { supplierCheck, parseInputsFromText, toAdfComment, toMarkdown } from './lib/supplier.js';
import { sanitizeInputs, capText, parseUntrustedJson } from './lib/validate.js';
import { verifyEvidence, applyEvidence, normaliseRegistry, makeRegistryEntry, shortHash } from './lib/evidence.js';
import { appendEntry, verifyChain, headOf, auditPayload, isDuplicateOfHead, reanchorEntry } from './lib/audit.js';
import { loadAttachedEvidence, pickEvidenceAttachment } from './lib/attachments.js';
import { bulkSupplierCheck } from './lib/bulk.js';
import { SECURITY } from './lib/security.js';
import { REQUEST_KEY, buildRequest, createEvidenceRequest, requestStatus, requestTitle } from './lib/request.js';
import { buildReport, toCsv, toDraftXml, reportFileName } from './lib/report.js';
import { buildPack } from './lib/pack.js';
import { buildPortfolio, requestEvidenceBulk, intakeCandidate, shipmentsJql, BULK_REQUEST_MAX } from './lib/portfolio.js';

const PROPERTY_KEY = 'compass-cbam-inputs';
const EVIDENCE_KEY = 'compass-supplier-evidence';
const AUDIT_KEY = 'compass-audit-chain';
const registryKey = (projectKey) => `registry#${projectKey}`;
const anchorKey = (issueKey) => `audit-anchor#${issueKey}`;
const intakeKey = (issueKey) => `intake#${issueKey}`; // id of the last evidence attachment the live intake stored
const claimKey = (issueKey) => `intake-claim#${issueKey}`; // short-lived claim so two open pages do not store the same file twice
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** Rovo/MCP/panel inputs: whitelisted, bounded, typed. Invalid values are dropped (see sanitizeInputs). */
export function cleanInputs(raw = {}) {
  return sanitizeInputs(raw).inputs;
}

function adfToText(node, depth = 0) {
  if (!node || depth > 40) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (Array.isArray(node.content) ? node.content : []).map((n) => adfToText(n, depth + 1)).join(node.type === 'doc' ? '\n' : '');
  return ['paragraph', 'heading', 'listItem', 'tableRow'].includes(node.type) ? `${inner}\n` : inner;
}

// ---------------- Jira helpers (always asUser: the user's Jira permissions apply) ----------------
async function readIssue(issueKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,project,attachment`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Cannot read issue ${issueKey} (${res.status})`);
  const json = await res.json();
  const { text, truncated } = capText(`${json.fields?.summary || ''}\n${adfToText(json.fields?.description)}`);
  return { key: json.key, projectKey: json.fields?.project?.key || String(json.key).split('-')[0], summary: json.fields?.summary || '', text, truncated, attachments: Array.isArray(json.fields?.attachment) ? json.fields.attachment : [] };
}

async function getIssueProperty(issueKey, key) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/properties/${key}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null; // 404 = not set
  const json = await res.json();
  return json.value ?? null;
}

async function putIssueProperty(issueKey, key, value) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/properties/${key}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(value) });
  if (!res.ok) throw new Error(`Cannot write ${key} on ${issueKey} (${res.status})`);
}

async function deleteIssueProperty(issueKey, key) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/properties/${key}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(`Cannot delete ${key} on ${issueKey} (${res.status})`);
}

/** Attachment body as text. redirect=false makes Jira return the content itself, so no other host is contacted. */
async function readAttachmentText(attachmentId) {
  const res = await api.asUser().requestJira(route`/rest/api/3/attachment/content/${attachmentId}?redirect=false`, { headers: { Accept: '*/*' } });
  if (!res.ok) throw new Error(`Cannot read attachment ${attachmentId} (${res.status})`);
  return res.text();
}

/** JQL search (read-only, as the user): issue fields plus the two issue properties the check needs. */
async function searchIssues(jql, max, pageToken, { fields = 'summary,description,project', properties = `${PROPERTY_KEY},${EVIDENCE_KEY}` } = {}) {
  const res = await api.asUser().requestJira(pageToken
    ? route`/rest/api/3/search/jql?jql=${jql}&maxResults=${max}&fields=${fields}&properties=${properties}&nextPageToken=${pageToken}`
    : route`/rest/api/3/search/jql?jql=${jql}&maxResults=${max}&fields=${fields}&properties=${properties}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`JQL search failed (${res.status}). Check the JQL and your permissions.`);
  const json = await res.json();
  return { issues: Array.isArray(json.issues) ? json.issues : [], hasMore: json.isLast === false || !!json.nextPageToken, nextPageToken: json.nextPageToken || null };
}

/** Id of the project's sub-task issue type, or null when the project has none (team-managed projects often do not). */
async function findSubtaskType(projectKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`cannot read issue types of ${projectKey} (${res.status})`);
  const json = await res.json();
  const type = (json.issueTypes || json.values || []).find((t) => t && t.subtask === true);
  return type ? String(type.id) : null;
}

async function createSubtask(projectKey, fields) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ fields: { project: { key: projectKey }, ...fields } }) });
  if (!res.ok) throw new Error(`cannot create sub-task (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  return { key: json.key };
}

async function isProjectAdmin(projectKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return false;
  const json = await res.json();
  return json.permissions?.ADMINISTER_PROJECTS?.havePermission === true;
}

async function canEditIssues(projectKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=EDIT_ISSUES`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return false;
  const json = await res.json();
  return json.permissions?.EDIT_ISSUES?.havePermission === true;
}

/** Attachments of several issues in one call; keys that no longer exist are reported by Jira, not fatal. */
async function bulkAttachments(keys) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ issueIdsOrKeys: keys, fields: ['attachment'] }) });
  if (!res.ok) throw new Error(`bulk fetch failed (${res.status})`);
  const json = await res.json();
  return new Map((json.issues || []).map((i) => [i.key, Array.isArray(i.fields?.attachment) ? i.fields.attachment : []]));
}

async function postComment(issueKey, adf) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ body: adf }) });
  if (!res.ok) throw new Error(`Cannot comment on ${issueKey} (${res.status}): ${await res.text()}`);
  const json = await res.json();
  return json.id;
}

// ---------------- Trust layer: key registry, evidence, audit chain ----------------
async function readRegistry(projectKey) {
  return normaliseRegistry(await kvs.get(registryKey(projectKey)));
}

/** Evidence verdict + which emissions feed the engine. Strict mode once a project has registered supplier keys. */
async function evaluateTrust(issueKey, projectKey, inputs) {
  const [registry, evidenceRaw] = await Promise.all([readRegistry(projectKey), getIssueProperty(issueKey, EVIDENCE_KEY)]);
  const evidence = verifyEvidence(evidenceRaw, { registry, expect: { cnCode: inputs.cnCode, originCountry: inputs.originCountry, issueKey } });
  const { inputs: effective, basis } = applyEvidence(inputs, evidence, { strict: registry.keys.length > 0 });
  return { registry, evidence, basis, effective };
}

async function readChainState(issueKey) {
  const [chain, anchor] = await Promise.all([getIssueProperty(issueKey, AUDIT_KEY), kvs.get(anchorKey(issueKey))]);
  return { chain, anchor: anchor || null, verdict: verifyChain(chain, { anchor: anchor || null, issueKey }) };
}

/** Prepares the next audit entry. Refuses to extend a chain that fails verification (that would launder a rewrite). */
async function prepareAudit(issueKey, action, payload, actor) {
  const { chain, verdict } = await readChainState(issueKey);
  if (!verdict.ok) return { blocked: true, reason: `Audit chain is ${verdict.status}; no new entries are appended until it is investigated.`, verdict };
  if (isDuplicateOfHead(chain, action, payload)) {
    const last = chain.entries[chain.entries.length - 1];
    return { blocked: false, duplicate: true, entry: last };
  }
  const { chain: next, entry } = appendEntry(chain, { action, issueKey, payload, actor });
  return { blocked: false, next, entry };
}

async function commitAudit(issueKey, prepared) {
  if (prepared.blocked) return { recorded: false, reason: prepared.reason };
  if (prepared.duplicate) return { recorded: false, unchanged: true, seq: prepared.entry.seq, hash: prepared.entry.hash, reason: `unchanged since audit entry #${prepared.entry.seq}` };
  try {
    await putIssueProperty(issueKey, AUDIT_KEY, prepared.next);
  } catch (e) {
    return { recorded: false, reason: e.message };
  }
  // The property is written; now the anchor. One retry, because a failure here leaves the chain 'unanchored'
  // (entry present, anchor one step behind) and needs an administrator's re-anchor to continue.
  const head = headOf(prepared.next);
  try {
    await kvs.set(anchorKey(issueKey), head);
  } catch {
    try { await kvs.set(anchorKey(issueKey), head); } catch (e) {
      return { recorded: true, anchored: false, seq: prepared.entry.seq, hash: prepared.entry.hash, reason: `entry written but the anchor update failed (${e.message}); a project administrator can re-anchor the chain` };
    }
  }
  return { recorded: true, anchored: true, seq: prepared.entry.seq, hash: prepared.entry.hash };
}

async function recordAudit(issueKey, action, payload, actor) {
  try { return await commitAudit(issueKey, await prepareAudit(issueKey, action, payload, actor)); } catch (e) { return { recorded: false, reason: e.message }; }
}

function publicRegistry(registry) {
  return registry.keys.map(({ keyId, supplierId, supplierName, fingerprint, revoked, addedAt }) => ({ keyId, supplierId, supplierName, fingerprint, revoked, addedAt }));
}

function securitySummary(trust, chainVerdict) {
  return {
    ...SECURITY,
    evidenceStatus: trust ? trust.evidence.status : 'n/a',
    emissionsBasis: trust ? trust.basis.source : 'n/a',
    chainStatus: chainVerdict ? chainVerdict.status : 'n/a',
    strictMode: trust ? trust.registry.keys.length > 0 : false,
  };
}

const trustView = (trust) => ({
  evidence: trust.evidence,
  basis: trust.basis,
  keys: publicRegistry(trust.registry),
});

/** Trust block appended to the Jira comment: emissions basis, evidence digest, audit entry hash. */
function trustAdf(trust, entry) {
  const t = (text, marks) => ({ type: 'text', text: String(text), ...(marks ? { marks } : {}) });
  const p = (...c) => ({ type: 'paragraph', content: c });
  const ev = trust.evidence;
  const lines = [
    p(t('Emissions basis: ', [{ type: 'strong' }]), t(`${trust.basis.source} - ${trust.basis.reason}`)),
    p(t('Supplier evidence: ', [{ type: 'strong' }]), t(ev.status === 'verified' ? `VERIFIED (${ev.keyId}, ${shortHash(ev.digest)}${ev.boundToIssue === false ? ', not bound to this issue' : ''})` : `${ev.status.toUpperCase()} (${ev.code})`)),
  ];
  if (entry) lines.push(p(t('Audit entry: ', [{ type: 'strong' }]), t(`#${entry.seq} sha256:${entry.hash}`, [{ type: 'code' }])));
  return { type: 'panel', attrs: { panelType: ev.status === 'verified' ? 'success' : 'note' }, content: lines };
}

/** Inputs for an issue: text parsed from summary/description, overridden by values saved from the panel, overridden by explicit inputs. */
async function resolveIssueInputs(issueKey, explicit = {}) {
  const issue = await readIssue(issueKey);
  const parsed = cleanInputs(parseInputsFromText(issue.text));
  const saved = cleanInputs((await getIssueProperty(issueKey, PROPERTY_KEY)) || {});
  const inputs = { ...parsed, ...saved, ...cleanInputs(explicit) };
  const trust = await evaluateTrust(issueKey, issue.projectKey, inputs);
  return { issue, parsed, saved, inputs, trust };
}

const ready = (i) => i.cnCode && i.originCountry && i.tonnes;

/** Evidence request status for the panel and the report: derived from the stored request and the evidence verdict. */
function requestView(request, evidence, attachments) {
  return requestStatus(request, { evidence, attachment: pickEvidenceAttachment(attachments).chosen });
}

// ---------------- Issue panel resolver ----------------
const resolver = new Resolver();

const panelContext = (context) => ({
  issueKey: context.extension.issue.key,
  projectKey: context.extension.project?.key || String(context.extension.issue.key).split('-')[0],
  actor: context.accountId || 'unknown',
});

resolver.define('load', async ({ context }) => {
  const { issueKey } = panelContext(context);
  const { issue, parsed, saved, inputs, trust } = await resolveIssueInputs(issueKey);
  const [{ verdict }, request] = await Promise.all([readChainState(issueKey), getIssueProperty(issueKey, REQUEST_KEY)]);
  return {
    issueKey, parsed, saved, inputs, descriptionTruncated: issue.truncated,
    request: requestView(request, trust.evidence, issue.attachments),
    result: ready(trust.effective) ? supplierCheck(trust.effective) : null,
    trust: trustView(trust), chain: verdict, security: securitySummary(trust, verdict),
    evidenceAttachment: pickEvidenceAttachment(issue.attachments).chosen?.filename || null,
  };
});

async function panelRun(context, rawInputs, action) {
  const { issueKey, projectKey, actor } = panelContext(context);
  const { inputs, rejected } = sanitizeInputs(rawInputs);
  const trust = await evaluateTrust(issueKey, projectKey, inputs);
  const result = supplierCheck(trust.effective);
  const payload = auditPayload({ inputs: trust.effective, result, evidence: trust.evidence, basis: trust.basis });
  return { issueKey, actor, inputs, rejected, trust, result, payload, action };
}

resolver.define('calculate', async ({ payload, context }) => {
  const r = await panelRun(context, payload.inputs);
  const audit = await recordAudit(r.issueKey, 'calculate', r.payload, r.actor);
  const { verdict } = await readChainState(r.issueKey);
  return { result: r.result, rejected: r.rejected, trust: trustView(r.trust), audit, chain: verdict, security: securitySummary(r.trust, verdict) };
});

resolver.define('save', async ({ payload, context }) => {
  const r = await panelRun(context, payload.inputs);
  await putIssueProperty(r.issueKey, PROPERTY_KEY, r.inputs);
  const audit = await recordAudit(r.issueKey, 'save-inputs', r.payload, r.actor);
  const { verdict } = await readChainState(r.issueKey);
  return { saved: true, result: r.result, rejected: r.rejected, trust: trustView(r.trust), audit, chain: verdict, security: securitySummary(r.trust, verdict) };
});

resolver.define('comment', async ({ payload, context }) => {
  const r = await panelRun(context, payload.inputs);
  const prepared = await prepareAudit(r.issueKey, 'comment', r.payload, r.actor);
  const adf = toAdfComment(r.result);
  adf.content.push(trustAdf(r.trust, prepared.blocked ? null : prepared.entry));
  const commentId = await postComment(r.issueKey, adf);
  const audit = await commitAudit(r.issueKey, prepared);
  const { verdict } = await readChainState(r.issueKey);
  return { commentId, result: r.result, rejected: r.rejected, trust: trustView(r.trust), audit, chain: verdict, security: securitySummary(r.trust, verdict) };
});

resolver.define('attachEvidence', async ({ payload, context }) => {
  const { issueKey, actor } = panelContext(context);
  const parsed = parseUntrustedJson(payload.evidenceJson);
  if (!parsed.ok) return { ok: false, message: `Evidence rejected: ${parsed.reason}` };
  if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) return { ok: false, message: 'Evidence must be a JSON object.' };
  await putIssueProperty(issueKey, EVIDENCE_KEY, parsed.value);
  const audit = await recordAudit(issueKey, 'evidence-attached', { keyId: String(parsed.value.keyId ?? '').slice(0, 64), digest: String(parsed.value.digest ?? '').slice(0, 80) }, actor);
  return { ok: true, audit };
});

/** Untrusted evidence text from an attachment -> issue property + audit entry. Verification happens on every read. */
async function storeAttachedEvidence(issueKey, actor, loaded, source = 'attachment') {
  const parsed = parseUntrustedJson(loaded.text);
  if (!parsed.ok) return { ok: false, message: `${loaded.filename} rejected: ${parsed.reason}` };
  if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) return { ok: false, message: `${loaded.filename} must contain a JSON object.` };
  await putIssueProperty(issueKey, EVIDENCE_KEY, parsed.value);
  const audit = await recordAudit(issueKey, 'evidence-attached', { keyId: String(parsed.value.keyId ?? '').slice(0, 64), digest: String(parsed.value.digest ?? '').slice(0, 80), source, filename: loaded.filename.slice(0, 120), attachmentId: loaded.attachmentId }, actor);
  return { ok: true, audit, filename: loaded.filename };
}

// Evidence delivered as an issue attachment (*.evidence.json). Same untrusted-JSON checks and same verification as pasted evidence.
resolver.define('useAttachedEvidence', async ({ context }) => {
  const { issueKey, actor } = panelContext(context);
  const issue = await readIssue(issueKey);
  const loaded = await loadAttachedEvidence({ list: async () => issue.attachments, fetchText: readAttachmentText });
  if (!loaded.ok) return { ok: false, message: loaded.message };
  return storeAttachedEvidence(issueKey, actor, loaded);
});

resolver.define('removeEvidence', async ({ context }) => {
  const { issueKey, actor } = panelContext(context);
  await deleteIssueProperty(issueKey, EVIDENCE_KEY);
  const audit = await recordAudit(issueKey, 'evidence-removed', {}, actor);
  return { ok: true, audit };
});

// Asks the supplier for signed evidence: a sub-task (or a comment) with the due date and signing instructions.
// The request is stored as an issue property and recorded in the audit chain.
/** Opens one evidence request (sub-task, or comment fallback), stores it and records it in the audit chain. */
async function openEvidenceRequest({ issueKey, projectKey, actor, inputs = {}, dueDate, mode = 'subtask', subtaskTypeFor = null }) {
  const issue = await readIssue(issueKey);
  const merged = { ...cleanInputs(parseInputsFromText(issue.text)), ...cleanInputs((await getIssueProperty(issueKey, PROPERTY_KEY)) || {}), ...inputs };
  const trust = await evaluateTrust(issueKey, projectKey, merged);
  const built = buildRequest({ issueKey, supplier: merged.supplier, cnCode: merged.cnCode, originCountry: merged.originCountry, dueDate, mode: mode === 'comment' ? 'comment' : 'subtask', actor, evidenceDigest: trust.evidence.status !== 'missing' ? trust.evidence.digest || null : null });
  if (!built.ok) return { ok: false, message: built.message };
  const created = await createEvidenceRequest(built.request, {
    findSubtaskType: () => (subtaskTypeFor ? subtaskTypeFor(projectKey) : findSubtaskType(projectKey)),
    createSubtask: (fields) => createSubtask(projectKey, fields),
    postComment: (adf) => postComment(issueKey, adf),
  });
  await putIssueProperty(issueKey, REQUEST_KEY, created.request);
  const r = created.request;
  const audit = await recordAudit(issueKey, 'evidence-requested', { supplier: r.supplier, dueDate: r.dueDate, mode: r.mode, ref: r.subtaskKey || r.commentId || null }, actor);
  return { ok: true, audit, title: requestTitle(r), ref: r.subtaskKey || `comment ${r.commentId}`, mode: r.mode, dueDate: r.dueDate, note: created.note || null };
}

resolver.define('requestEvidence', async ({ payload, context }) => {
  const { issueKey, projectKey, actor } = panelContext(context);
  const { inputs } = sanitizeInputs(payload?.inputs);
  return openEvidenceRequest({ issueKey, projectKey, actor, inputs, dueDate: payload?.dueDate, mode: payload?.mode });
});

// ---------------- Project page: CBAM quarter report ----------------
const REPORT_PROPERTIES = `${PROPERTY_KEY},${EVIDENCE_KEY},${AUDIT_KEY},${REQUEST_KEY}`;

/** Read-only report over every issue of the project the user can see. Same verification as the panel, per issue. */
export async function projectReport(projectKey, filters = {}, { withPack = false } = {}) {
  let registry;
  const raw = new Map(); // issueKey -> what the audit pack needs to re-check the row offline
  const report = await buildReport({ projectKey, ...filters }, {
    search: (jql, max, pageToken) => searchIssues(jql, max, pageToken, { fields: 'summary,description,project,attachment', properties: REPORT_PROPERTIES }),
    evaluate: async (issue) => {
      registry = registry || await readRegistry(projectKey);
      const { text } = capText(`${issue.fields?.summary || ''}\n${adfToText(issue.fields?.description)}`);
      const inputs = { ...cleanInputs(parseInputsFromText(text)), ...cleanInputs(issue.properties?.[PROPERTY_KEY] || {}) };
      const evidence = verifyEvidence(issue.properties?.[EVIDENCE_KEY] ?? null, { registry, expect: { cnCode: inputs.cnCode, originCountry: inputs.originCountry, issueKey: issue.key } });
      const { inputs: effective, basis } = applyEvidence(inputs, evidence, { strict: registry.keys.length > 0 });
      const anchor = (await kvs.get(anchorKey(issue.key))) || null;
      const chain = verifyChain(issue.properties?.[AUDIT_KEY] ?? null, { anchor, issueKey: issue.key });
      raw.set(issue.key, { inputs, evidence: issue.properties?.[EVIDENCE_KEY] ?? null, chain: issue.properties?.[AUDIT_KEY] ?? null, anchor });
      return { inputs: effective, basis, evidence, chain, request: requestView(issue.properties?.[REQUEST_KEY] ?? null, evidence, issue.fields?.attachment) };
    },
  });
  if (!report.ok) return report;
  const pack = withPack && buildPack({
    projectKey,
    filters: report.filters,
    generatedAt: report.generatedAt,
    registry: registry || { keys: [] },
    shipments: report.rows.map((r) => ({
      issueKey: r.issueKey,
      ...raw.get(r.issueKey),
      reported: { basis: r.emissionsBasis, evidenceStatus: r.evidenceStatus, evidenceCode: r.evidenceCode, chainStatus: r.chainStatus, certificates: r.certificates, costEur: r.cbamCostEur },
    })),
  });
  return {
    ...report,
    csv: { name: reportFileName(report, 'csv'), text: toCsv(report) },
    xml: { name: reportFileName(report, 'xml'), text: toDraftXml(report) },
    ...(pack ? { pack: { name: reportFileName(report, 'json').replace(/\.json$/, '-audit-pack.json'), text: JSON.stringify(pack, null, 1) } } : {}),
  };
}

resolver.define('reportLoad', async ({ payload, context }) => {
  const projectKey = context.extension?.project?.key;
  if (!projectKey) return { ok: false, message: 'This page must be opened from a Jira project.' };
  try {
    return await projectReport(String(projectKey), { year: payload?.year, quarter: payload?.quarter, status: payload?.status }, { withPack: payload?.pack === true });
  } catch (e) {
    return { ok: false, message: e.message };
  }
});

// ---------------- Project page: CBAM bill tracker (portfolio, bulk requests, live evidence intake) ----------------
const PORTFOLIO_PROPERTIES = `${PROPERTY_KEY},${EVIDENCE_KEY},${REQUEST_KEY}`;
const INTAKE_PER_POLL = 5;

/** Same per-issue evaluation as the panel and the report: parsed text, saved inputs, verified evidence, request status. */
function issueEvaluator() {
  const registries = new Map();
  const registryFor = async (projectKey) => {
    if (!registries.has(projectKey)) registries.set(projectKey, await readRegistry(projectKey));
    return registries.get(projectKey);
  };
  const evaluate = async (issue) => {
    const projectKey = issue.fields?.project?.key || String(issue.key).split('-')[0];
    const { text } = capText(`${issue.fields?.summary || ''}\n${adfToText(issue.fields?.description)}`);
    const inputs = { ...cleanInputs(parseInputsFromText(text)), ...cleanInputs(issue.properties?.[PROPERTY_KEY] || {}) };
    const registry = await registryFor(projectKey);
    const evidence = verifyEvidence(issue.properties?.[EVIDENCE_KEY] ?? null, { registry, expect: { cnCode: inputs.cnCode, originCountry: inputs.originCountry, issueKey: issue.key } });
    const { inputs: effective, basis } = applyEvidence(inputs, evidence, { strict: registry.keys.length > 0 });
    const rawRequest = issue.properties?.[REQUEST_KEY] ?? null;
    return { inputs, effective, basis, evidence, rawRequest, request: requestView(rawRequest, evidence, issue.fields?.attachment) };
  };
  /** Active supplier keys across the projects evaluated so far (0 = nothing can verify yet). */
  evaluate.registeredKeys = () => [...registries.values()].reduce((t, r) => t + r.keys.filter((k) => !k.revoked).length, 0);
  return evaluate;
}

const portfolioSearch = (jql, max) => searchIssues(jql, max, null, { fields: 'summary,description,project,attachment', properties: PORTFOLIO_PROPERTIES });

/**
 * Live intake: for shipments with an open request (or with no evidence at all), verifies the newest *.evidence.json the
 * supplier attached to the shipment or to its request sub-task (once per attachment). Writes only the evidence property and an audit entry;
 * whether the bill drops is decided by verifyEvidence on the next read, exactly as in the panel.
 */
async function intakeEvidence(issues, evaluate, actor) {
  const taken = [];
  // Writing evidence needs Edit issues; a read-only viewer sees the bill but never takes files in.
  const editable = new Map();
  const mayEdit = async (projectKey) => {
    if (!editable.has(projectKey)) editable.set(projectKey, await canEditIssues(projectKey));
    return editable.get(projectKey);
  };
  // Attachments of the request sub-tasks, in one call instead of one GET per sub-task.
  const subKeys = [...new Set(issues.map((i) => i.properties?.[REQUEST_KEY]?.subtaskKey).filter((k) => typeof k === 'string' && /^[A-Z][A-Z0-9_]*-\d+$/.test(k)))].slice(0, 25);
  let subAttachments = new Map();
  if (subKeys.length) {
    try { subAttachments = await bulkAttachments(subKeys); } catch { /* sub-task files are then picked up on the next poll */ }
  }
  for (const issue of issues) {
    if (taken.length >= INTAKE_PER_POLL) break;
    try {
      const ev = await evaluate(issue);
      const req = ev.rawRequest;
      if (ev.basis.source === 'signed-evidence') continue; // a shipment already on signed evidence keeps it
      // Without a request, only a shipment that has no evidence yet takes in a file (evidence the supplier sent unasked).
      // Request sub-tasks themselves carry no CN / origin / tonnes, so they are never treated as shipments.
      if (!req && (ev.evidence.status !== 'missing' || !ready(ev.inputs))) continue;
      const attachments = (Array.isArray(issue.fields?.attachment) ? issue.fields.attachment : []).concat(req && subAttachments.get(req.subtaskKey) || []);
      const last = await kvs.get(intakeKey(issue.key));
      const chosen = intakeCandidate({ attachments, requestedAt: req ? req.requestedAt : null, lastIntakeId: last, pick: pickEvidenceAttachment });
      if (!chosen) continue;
      const projectKey = issue.fields?.project?.key || String(issue.key).split('-')[0];
      if (!(await mayEdit(projectKey))) { taken.push({ issueKey: issue.key, filename: chosen.filename, ok: false, permission: false, message: `You need the Edit issues permission in ${projectKey} to take in supplier evidence.` }); continue; }
      const claim = await kvs.get(claimKey(issue.key));
      if (claim && claim.id === String(chosen.id) && Date.now() - Number(claim.at) < 60000) continue; // another open page is storing this file
      await kvs.set(claimKey(issue.key), { id: String(chosen.id), at: Date.now() });
      const loaded = await loadAttachedEvidence({ list: async () => [chosen], fetchText: readAttachmentText });
      const stored = loaded.ok ? await storeAttachedEvidence(issue.key, actor, loaded, 'live-intake') : loaded;
      // The file counts as taken in once stored, or once it is known to be unusable (bad JSON, too large); never on a Jira error.
      await kvs.set(intakeKey(issue.key), String(chosen.id));
      taken.push({ issueKey: issue.key, filename: chosen.filename, ok: !!stored.ok, message: stored.message || null });
    } catch (e) {
      taken.push({ issueKey: issue.key, ok: false, message: String(e.message).slice(0, 200) });
    }
  }
  return taken;
}

/** Portfolio over a JQL filter; with `intake`, first verifies newly arrived supplier evidence. */
export async function portfolioFor(rawJql, { intake = false, actor = 'unknown' } = {}) {
  const jql = shipmentsJql(rawJql);
  if (!jql) return { ok: false, message: 'Give a JQL filter with a project clause, e.g. project = TRADE.' };
  let evaluate = issueEvaluator();
  let intakeLog = [];
  if (intake) {
    const found = await portfolioSearch(jql, 25);
    intakeLog = await intakeEvidence(found.issues, evaluate, actor);
    if (intakeLog.some((i) => i.ok)) evaluate = issueEvaluator();
  }
  const portfolio = await buildPortfolio({ jql }, { search: portfolioSearch, evaluate });
  return { ...portfolio, intake: intakeLog, registeredKeys: evaluate.registeredKeys() };
}

const friendly = (e) => (/\(400\)/.test(String(e.message)) ? 'Jira rejected the JQL. Use a filter with a project clause, e.g. project = TRADE.' : e.message);

const pageJql = (context, jql) => {
  const projectKey = context.extension?.project?.key;
  // Default: the project's issues; shipmentsJql() leaves out the evidence-request sub-tasks.
  const q = typeof jql === 'string' && jql.trim() ? jql.trim() : (projectKey ? `project = "${projectKey}" ORDER BY created ASC` : '');
  return q;
};

resolver.define('portfolioLoad', async ({ payload, context }) => {
  try {
    return await portfolioFor(pageJql(context, payload?.jql), { intake: payload?.intake === true, actor: context.accountId || 'unknown' });
  } catch (e) {
    return { ok: false, message: friendly(e) };
  }
});

/** Bulk evidence requests for every CBAM shipment that has no signed evidence and no open request. */
export async function bulkRequestFor(rawJql, { actor = 'unknown', dueDate, limit } = {}) {
  const jql = shipmentsJql(rawJql);
  if (!jql) return { ok: false, message: 'Give a JQL filter with a project clause, e.g. project = TRADE.' };
  const portfolio = await buildPortfolio({ jql }, { search: portfolioSearch, evaluate: issueEvaluator() });
  const types = new Map(); // one issue-type lookup per project, shared by the parallel requests
  const subtaskTypeFor = (projectKey) => { if (!types.has(projectKey)) types.set(projectKey, findSubtaskType(projectKey)); return types.get(projectKey); };
  return requestEvidenceBulk(portfolio, {
    limit,
    concurrency: 3,
    requestOne: (issueKey) => openEvidenceRequest({ issueKey, projectKey: String(issueKey).split('-')[0], actor, dueDate, subtaskTypeFor }),
  });
}

resolver.define('portfolioRequest', async ({ payload, context }) => {
  try {
    return await bulkRequestFor(pageJql(context, payload?.jql), { actor: context.accountId || 'unknown', dueDate: payload?.dueDate });
  } catch (e) {
    return { ok: false, message: friendly(e) };
  }
});

resolver.define('registerKey', async ({ payload, context }) => {
  const { issueKey, projectKey, actor } = panelContext(context);
  if (!(await isProjectAdmin(projectKey))) return { ok: false, message: `Only project administrators of ${projectKey} can register supplier keys.` };
  let entry;
  try { entry = makeRegistryEntry(payload.key || {}); } catch (e) { return { ok: false, message: e.message }; }
  const raw = (await kvs.get(registryKey(projectKey))) || { version: 1, keys: [] };
  const keys = Array.isArray(raw.keys) ? raw.keys : [];
  if (keys.some((k) => k.keyId === entry.keyId)) return { ok: false, message: `Key ID ${entry.keyId} already exists. Key IDs are never overwritten; revoke it and register a new key ID.` };
  if (keys.length >= 50) return { ok: false, message: 'Registry is full (50 keys).' };
  await kvs.set(registryKey(projectKey), { version: 1, keys: [...keys, { ...entry, addedBy: actor }] });
  const audit = await recordAudit(issueKey, 'key-registered', { projectKey, keyId: entry.keyId, supplierId: entry.supplierId, publicKey: entry.publicKey }, actor);
  return { ok: true, audit, keys: publicRegistry(normaliseRegistry({ keys: [...keys, entry] })) };
});

resolver.define('revokeKey', async ({ payload, context }) => {
  const { issueKey, projectKey, actor } = panelContext(context);
  if (!(await isProjectAdmin(projectKey))) return { ok: false, message: `Only project administrators of ${projectKey} can revoke supplier keys.` };
  const raw = (await kvs.get(registryKey(projectKey))) || { version: 1, keys: [] };
  const keyId = String(payload.keyId ?? '').slice(0, 64);
  const existing = Array.isArray(raw.keys) ? raw.keys : [];
  const target = existing.find((k) => k.keyId === keyId);
  if (!target) return { ok: false, message: `Key ID ${keyId || '(empty)'} is not registered for ${projectKey}.` };
  if (target.revoked) return { ok: false, message: `Key ID ${keyId} is already revoked.` };
  const keys = existing.map((k) => (k.keyId === keyId ? { ...k, revoked: true, revokedAt: new Date().toISOString(), revokedBy: actor } : k));
  await kvs.set(registryKey(projectKey), { version: 1, keys });
  const audit = await recordAudit(issueKey, 'key-revoked', { projectKey, keyId, supplierId: String(target.supplierId || '').slice(0, 64) }, actor);
  return { ok: true, audit, keys: publicRegistry(normaliseRegistry({ keys })) };
});

// Recovery when the anchor write failed after the property write ('unanchored'). Administrators only, note required,
// and the acceptance itself becomes an audit entry. Tampered or recomputed chains cannot be re-anchored (see audit.js).
resolver.define('reanchorChain', async ({ payload, context }) => {
  const { issueKey, projectKey, actor } = panelContext(context);
  if (!(await isProjectAdmin(projectKey))) return { ok: false, message: `Only project administrators of ${projectKey} can re-anchor the audit chain.` };
  const { chain, anchor } = await readChainState(issueKey);
  const r = reanchorEntry(chain, anchor, { issueKey, note: payload?.note, actor });
  if (!r.ok) return { ok: false, message: r.reason };
  await putIssueProperty(issueKey, AUDIT_KEY, r.chain);
  await kvs.set(anchorKey(issueKey), headOf(r.chain));
  const { verdict } = await readChainState(issueKey);
  return { ok: true, chain: verdict, audit: { recorded: true, seq: r.entry.seq, hash: r.entry.hash } };
});

resolver.define('verifyChain', async ({ context }) => {
  const { issueKey } = panelContext(context);
  const { verdict } = await readChainState(issueKey);
  return { chain: verdict };
});

export const panelResolver = resolver.getDefinitions();

// ---------------- Rovo actions / MCP tools ----------------
function issueKeyFrom(payload) {
  // Rovo passes the current issue as payload.context.jira.issueKey (Forge "action" module reference, checked 4 Dec 2026).
  const k = payload.issueKey || payload.context?.jira?.issueKey || null;
  return k && sanitizeInputs({ issueKey: k }).inputs.issueKey ? String(k).trim() : null;
}

async function withIssueFallback(payload) {
  const explicit = cleanInputs(payload);
  const key = issueKeyFrom(payload);
  if (key) {
    const { inputs, trust } = await resolveIssueInputs(key, explicit);
    return { inputs: trust.effective, trust, issueKey: key };
  }
  const { inputs, basis } = applyEvidence(explicit, null, { strict: false });
  return { inputs, trust: { basis, evidence: { status: 'missing', code: 'EVIDENCE_MISSING' } }, issueKey: null };
}

const basisLine = (trust) => `- Emissions basis: ${trust.basis.source} (${trust.basis.reason})`;

export async function estimateCbamAction(payload) {
  const { inputs, trust } = await withIssueFallback(payload);
  const r = estimateCbam(inputs);
  return r.ok ? { summary: `${toMarkdown(supplierCheck(inputs)).split('\n').slice(0, 3).join('\n')}\n${basisLine(trust)}`, emissionsBasis: trust.basis, result: r } : r;
}

export async function checkEudrAction(payload) {
  const { inputs } = await withIssueFallback(payload);
  return checkEudr(inputs);
}

export async function supplierRiskAction(payload) {
  const { inputs, trust } = await withIssueFallback(payload);
  const r = supplierCheck(inputs);
  return { summary: `${toMarkdown(r)}\n${basisLine(trust)}`, emissionsBasis: trust.basis, evidenceStatus: trust.evidence.status, result: r };
}

export async function lookupDefaultAction(payload) {
  const p = cleanInputs(payload);
  return lookupDefaultValue(p.cnCode, p.originCountry);
}

export async function postCommentAction(payload, context) {
  const { inputs, trust, issueKey } = await withIssueFallback(payload);
  if (!issueKey) return { ok: false, message: 'issueKey is required to post a comment.' };
  if (!ready(inputs)) {
    return { ok: false, message: `Missing inputs for ${issueKey}: need cnCode, originCountry and tonnes (in the action call, the CBAMVault panel, or the issue description).` };
  }
  const r = supplierCheck(inputs);
  const prepared = await prepareAudit(issueKey, 'rovo-comment', auditPayload({ inputs, result: r, evidence: trust.evidence, basis: trust.basis }), context?.principal?.accountId || 'rovo');
  const adf = toAdfComment(r);
  adf.content.push(trustAdf(trust, prepared.blocked ? null : prepared.entry));
  const commentId = await postComment(issueKey, adf);
  const audit = await commitAudit(issueKey, prepared);
  return { ok: true, issueKey, commentId, audit, summary: `${toMarkdown(r)}\n${basisLine(trust)}` };
}

export async function verifyAuditChainAction(payload) {
  const issueKey = issueKeyFrom(payload);
  if (!issueKey) return { ok: false, message: 'issueKey is required, e.g. TRADE-12.' };
  const { verdict } = await readChainState(issueKey);
  const head = verdict.head ? `#${verdict.head.seq} sha256:${verdict.head.hash.slice(0, 16)}…` : 'none';
  const summary = [
    `**Audit chain for ${issueKey}: ${verdict.status.toUpperCase()}** (${verdict.length} entries, head ${head}${verdict.anchor ? ', anchored in app storage' : ''})`,
    ...verdict.problems.map((p) => `- entry #${p.seq ?? '?'}: ${p.reason}`),
  ].join('\n');
  return { ok: verdict.ok, issueKey, status: verdict.status, length: verdict.length, head: verdict.head, problems: verdict.problems, summary };
}

export async function verifySupplierEvidenceAction(payload) {
  const issueKey = issueKeyFrom(payload);
  if (!issueKey) return { ok: false, message: 'issueKey is required, e.g. TRADE-12.' };
  const { trust } = await resolveIssueInputs(issueKey);
  const ev = trust.evidence;
  const summary = [
    `**Supplier evidence for ${issueKey}: ${ev.status.toUpperCase()}** (${ev.code}) - ${ev.reason}`,
    ...ev.checks.map((c) => `- ${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.detail ? `: ${c.detail}` : ''}`),
    ...(ev.warnings || []).map((w) => `- WARNING ${w}`),
    basisLine(trust),
  ].join('\n');
  return { ok: ev.status === 'verified', issueKey, status: ev.status, code: ev.code, reason: ev.reason, checks: ev.checks, warnings: ev.warnings ?? [], boundToIssue: ev.boundToIssue ?? null, emissionsBasis: trust.basis, data: ev.data ?? null, summary };
}

/** Per-supplier CBAM/EUDR exposure for the issues matched by a JQL filter. Read-only; runs as the user. */
export async function checkSuppliersByJqlAction(payload) {
  const registries = new Map();
  const registryFor = async (projectKey) => {
    if (!registries.has(projectKey)) registries.set(projectKey, await readRegistry(projectKey));
    return registries.get(projectKey);
  };
  try {
    return await bulkSupplierCheck({ jql: payload?.jql, maxIssues: payload?.maxIssues }, {
      search: searchIssues,
      evaluate: async (issue) => {
        const projectKey = issue.fields?.project?.key || String(issue.key).split('-')[0];
        const { text } = capText(`${issue.fields?.summary || ''}\n${adfToText(issue.fields?.description)}`);
        const inputs = { ...cleanInputs(parseInputsFromText(text)), ...cleanInputs(issue.properties?.[PROPERTY_KEY] || {}) };
        const registry = await registryFor(projectKey);
        const evidence = verifyEvidence(issue.properties?.[EVIDENCE_KEY] ?? null, { registry, expect: { cnCode: inputs.cnCode, originCountry: inputs.originCountry, issueKey: issue.key } });
        const { inputs: effective, basis } = applyEvidence(inputs, evidence, { strict: registry.keys.length > 0 });
        return { inputs: effective, basis, evidenceStatus: evidence.status };
      },
    });
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

/** Rovo "cut our CBAM bill", step 1: read-only plan. What the bill is now, at EU defaults, and whom to ask. */
export async function planExposureReductionAction(payload) {
  try {
    const jql = shipmentsJql(payload?.jql);
    if (!jql) return { ok: false, message: 'Give a JQL filter with a project clause, e.g. project = TRADE.' };
    const p = await buildPortfolio({ jql }, { search: portfolioSearch, evaluate: issueEvaluator() });
    if (!p.ok) return p;
    return { ok: true, jql: p.jql, totals: p.totals, plan: p.plan, rejected: p.rows.filter((r) => r.next === 'rejected').map((r) => ({ issueKey: r.issueKey, code: r.evidenceCode, reason: r.evidenceReason })), summary: p.summary };
  } catch (e) {
    return { ok: false, message: friendly(e) };
  }
}

/** Rovo "cut our CBAM bill", step 2: one evidence-request sub-task per shipment in the plan (at most 10 per call). */
export async function requestEvidenceBulkAction(payload, context) {
  // MCP clients get no Rovo confirmation dialog, so the write needs an explicit confirmed: true from the caller.
  if (payload?.confirmed !== true) return { ok: false, message: 'Not confirmed. Show the plan (plan-exposure-reduction), ask the user, and call again with confirmed: true only after they agree.' };
  try {
    const r = await bulkRequestFor(payload?.jql, { actor: context?.principal?.accountId || 'rovo', dueDate: payload?.dueDate, limit: payload?.maxRequests ?? BULK_REQUEST_MAX });
    return r;
  } catch (e) {
    return { ok: false, message: friendly(e) };
  }
}
