// Supplier evidence request: the importer asks the supplier for a signed <name>.evidence.json and tracks the answer.
// A request is a Jira sub-task (or, where the project has no sub-task type, a comment) with a due date and signing
// instructions, plus a small issue property. The status is never stored: it is derived from the evidence on the issue,
// so "verified" always means the same cryptographic verification as everywhere else in the app.
import { EVIDENCE_FORMAT } from './evidence.js';
import { jiraTime } from './attachments.js';

export const REQUEST_KEY = 'compass-evidence-request';
export const REQUEST_MODES = ['subtask', 'comment'];
export const DEFAULT_DUE_DAYS = 14;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** A real calendar date, today or later, at most two years ahead. Empty input means today + 14 days. */
export function cleanDueDate(value, asOf = new Date()) {
  const today = day(asOf);
  if (value === undefined || value === null || value === '') {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + DEFAULT_DUE_DAYS);
    return { ok: true, dueDate: day(d) };
  }
  const s = String(value).trim();
  if (!DATE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`)) || day(new Date(`${s}T00:00:00Z`)) !== s) return { ok: false, reason: 'Due date must be a calendar date, YYYY-MM-DD.' };
  if (s < today) return { ok: false, reason: `Due date ${s} is in the past.` };
  if (s > `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`) return { ok: false, reason: 'Due date must be within two years.' };
  return { ok: true, dueDate: s };
}

/** File name the supplier is asked to use: lower-case slug of the supplier name + ".evidence.json". */
export function evidenceFileName(supplier) {
  const slug = clean(supplier, 120).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');
  return `${slug || 'supplier'}.evidence.json`;
}

/** The unsigned payload the supplier fills in. Values in <angle brackets> are placeholders; nothing here is trusted. */
export function evidenceTemplate({ issueKey, cnCode, originCountry }) {
  return {
    supplierId: '<your supplier ID, as registered with the importer>',
    supplierName: '<legal name>',
    installation: '<installation name or ID>',
    issueKey,
    cnCode: cnCode || '<CN code, 8 digits>',
    originCountry: originCountry || '<country of origin, ISO-2>',
    actualEmissions: '<number: specific embedded emissions, tCO2e per tonne, direct + indirect>',
    reportingPeriod: '<e.g. 2026>',
    verifier: '<accredited verifier, if any>',
    validFrom: '<YYYY-MM-DD>',
    validUntil: '<YYYY-MM-DD>',
  };
}

export const SIGNING_STEPS = [
  `Fill in the payload below. Keep "issueKey" as it is: it binds the evidence to this shipment.`,
  'Compute the digest: "sha256:" + SHA-256 (hex) of the canonical JSON of the payload (keys sorted, no whitespace).',
  `Sign the UTF-8 text "${EVIDENCE_FORMAT}" + line feed + digest with your Ed25519 private key (RFC 8032). The signature is base64.`,
  `Save { "format": "${EVIDENCE_FORMAT}", "keyId": "<your key ID>", "payload": {…}, "digest": "sha256:…", "signature": "…" } as a file whose name ends in .evidence.json (max 16 KB).`,
  'Send the file back, or attach it to this Jira issue. Never send the private key. Your public key must be registered once by a project administrator.',
];

/**
 * Builds the stored request record. Pure: no clock, no Jira.
 * @returns {{ ok: true, request: object } | { ok: false, message: string }}
 */
export function buildRequest({ issueKey, supplier, cnCode, originCountry, dueDate, mode = 'subtask', actor = 'unknown', evidenceDigest = null }, asOf = new Date()) {
  const name = clean(supplier, 120);
  if (!name) return { ok: false, message: 'Supplier name is required to request evidence. Fill in "Supplier" in the panel first.' };
  if (!REQUEST_MODES.includes(mode)) return { ok: false, message: 'Request type must be subtask or comment.' };
  const due = cleanDueDate(dueDate, asOf);
  if (!due.ok) return { ok: false, message: due.reason };
  return {
    ok: true,
    request: {
      version: 1,
      issueKey,
      supplier: name,
      cnCode: cnCode ? clean(cnCode, 24) : null,
      originCountry: originCountry ? clean(originCountry, 60) : null,
      dueDate: due.dueDate,
      mode,
      fileName: evidenceFileName(name),
      requestedAt: asOf instanceof Date ? asOf.toISOString() : String(asOf),
      requestedBy: clean(actor, 128),
      // Digest of the evidence that was on the issue when the request was made (a renewal). The same file coming
      // back does not count as "received".
      previousDigest: evidenceDigest ? clean(evidenceDigest, 80) : null,
    },
  };
}

export const requestTitle = (request) => `Evidence requested from ${request.supplier}`;

// ---------- Atlassian Document Format ----------
const txt = (text, marks) => ({ type: 'text', text: String(text), ...(marks ? { marks } : {}) });
const para = (...content) => ({ type: 'paragraph', content });
const strong = [{ type: 'strong' }];

/** Body of the sub-task or comment: who, what, by when, and how to sign. */
export function requestAdf(request) {
  const template = { format: EVIDENCE_FORMAT, keyId: '<your key ID>', payload: evidenceTemplate(request), digest: 'sha256:<hex>', signature: '<base64 Ed25519 signature>' };
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'panel', attrs: { panelType: 'info' }, content: [
        para(txt(requestTitle(request), strong)),
        para(txt(`Shipment ${request.issueKey}${request.cnCode ? ` · CN ${request.cnCode}` : ''}${request.originCountry ? ` · origin ${request.originCountry}` : ''} · due `), txt(request.dueDate, strong)),
      ] },
      para(txt('Please send signed emissions evidence for this shipment as a file named '), txt(request.fileName, [{ type: 'code' }]), txt('. Unsigned figures cannot be used: until verified evidence arrives, EU default values with mark-up apply.')),
      { type: 'orderedList', attrs: { order: 1 }, content: SIGNING_STEPS.map((s) => ({ type: 'listItem', content: [para(txt(s))] })) },
      { type: 'codeBlock', attrs: { language: 'json' }, content: [txt(JSON.stringify(template, null, 2))] },
      para(txt('Status in the CBAMVault panel: requested → received → verified. Created by CBAMVault for Jira.', [{ type: 'em' }])),
    ],
  };
}

/**
 * Status of a request, derived from the evidence on the issue.
 *   none      no request was made
 *   requested request made, no (new) evidence on the issue yet
 *   received  a *.evidence.json attachment is waiting, or new evidence is on the issue but does not verify
 *   verified  new evidence is on the issue and verifies
 * @param {object|null} request stored request record
 * @param {{ evidence?: { status: string, code?: string, digest?: string }, attachment?: { created?: string }|null, asOf?: Date|string }} state
 */
export function requestStatus(request, { evidence, attachment = null, asOf = new Date() } = {}) {
  if (!request || typeof request !== 'object' || !DATE.test(String(request.dueDate))) return { status: 'none', overdue: false, detail: 'No evidence request on this issue.' };
  const ev = evidence || { status: 'missing' };
  const isNew = ev.status !== 'missing' && (!request.previousDigest || ev.digest !== request.previousDigest);
  const created = attachment ? jiraTime(attachment.created) : null;
  const asked = jiraTime(request.requestedAt);
  const waiting = !!attachment && (created === null || asked === null || created >= asked);
  let status = 'requested';
  let detail = `Waiting for ${request.fileName} from ${request.supplier}.`;
  if (isNew && ev.status === 'verified') {
    status = 'verified';
    detail = 'Signed evidence received and verified.';
  } else if (isNew) {
    status = 'received';
    detail = `Evidence received but not verified (${ev.code || ev.status}). EU default values stay in use.`;
  } else if (waiting) {
    status = 'received';
    detail = 'An evidence file is attached to the issue. Click "Use attached evidence" to verify it.';
  }
  const overdue = status === 'requested' && day(asOf) > request.dueDate;
  if (overdue) detail = `Overdue since ${request.dueDate}. ${detail}`;
  return { status, overdue, dueDate: request.dueDate, supplier: request.supplier, mode: request.mode, ref: request.subtaskKey || (request.commentId ? `comment ${request.commentId}` : null), requestedAt: request.requestedAt, fileName: request.fileName, detail };
}

/**
 * Creates the request in Jira. Jira calls are injected (src/index.js as the user, mocks in tests).
 * A sub-task that cannot be created (no sub-task type, parent is itself a sub-task, create screen rejects it)
 * falls back to a comment, and the result says so.
 * @param {object} request from buildRequest
 * @param {{ findSubtaskType: () => Promise<string|null>, createSubtask: (fields: object) => Promise<{ key: string }>, postComment: (adf: object) => Promise<string> }} deps
 */
export async function createEvidenceRequest(request, { findSubtaskType, createSubtask, postComment }) {
  const adf = requestAdf(request);
  let fallback = null;
  if (request.mode === 'subtask') {
    try {
      const typeId = await findSubtaskType();
      if (!typeId) fallback = 'this project has no sub-task issue type';
      else {
        const base = { summary: requestTitle(request).slice(0, 250), description: adf, issuetype: { id: String(typeId) }, parent: { key: request.issueKey } };
        let created;
        try { created = await createSubtask({ ...base, duedate: request.dueDate }); } catch (e) {
          // The due date field is often missing from the create screen. The date is in the description as well.
          if (!/duedate/i.test(String(e.message))) throw e;
          created = await createSubtask(base);
          return { ok: true, request: { ...request, subtaskKey: created.key, dueDateOnSubtask: false }, note: 'the sub-task has no Due date field on its create screen; the date is in its description' };
        }
        return { ok: true, request: { ...request, subtaskKey: created.key, dueDateOnSubtask: true } };
      }
    } catch (e) {
      fallback = String(e.message).slice(0, 200);
    }
  }
  const commentId = await postComment(adf);
  return { ok: true, request: { ...request, mode: 'comment', commentId: String(commentId) }, ...(fallback ? { note: `sub-task not created (${fallback}); a comment was posted instead` } : {}) };
}
