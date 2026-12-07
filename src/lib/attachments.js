// Signed supplier evidence delivered as a Jira attachment (<name>.evidence.json) instead of pasted JSON.
// Reading attachments needs only read:jira-work: the attachment list comes with the issue (fields=attachment)
// and the content from GET /rest/api/3/attachment/content/{id}, both as the user.
import { LIMITS } from './validate.js';

export const EVIDENCE_ATTACHMENT = /\.evidence\.json$/i;

/** Milliseconds for ISO or Jira timestamps ("2026-12-05T10:00:00.000+0300"); null when unparseable. */
export function jiraTime(value) {
  if (value === undefined || value === null || value === '') return null;
  const t = Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(t) ? null : t;
}

/**
 * Picks the evidence attachment to use: the newest *.evidence.json that is not larger than the evidence size limit.
 * @param {{ id: string, filename: string, size?: number, created?: string }[]} attachments issue.fields.attachment
 * @returns {{ chosen: object|null, candidates: number, skipped: {filename: string, reason: string}[] }}
 */
export function pickEvidenceAttachment(attachments) {
  const skipped = [];
  const ok = [];
  for (const a of Array.isArray(attachments) ? attachments : []) {
    if (!a || typeof a.filename !== 'string' || !EVIDENCE_ATTACHMENT.test(a.filename)) continue;
    if (!/^[0-9]{1,20}$/.test(String(a.id))) { skipped.push({ filename: a.filename, reason: 'invalid attachment id' }); continue; }
    if (typeof a.size === 'number' && a.size > LIMITS.evidenceBytes) { skipped.push({ filename: a.filename, reason: `larger than ${LIMITS.evidenceBytes} bytes` }); continue; }
    ok.push(a);
  }
  ok.sort((x, y) => (jiraTime(y.created) ?? 0) - (jiraTime(x.created) ?? 0) || Number(y.id) - Number(x.id));
  return { chosen: ok[0] || null, candidates: ok.length + skipped.length, skipped };
}

/**
 * Loads the evidence document from the issue's attachments. `list` and `fetchText` are injected (Jira calls in
 * src/index.js, mocks in tests). The text is NOT trusted here; the caller passes it through parseUntrustedJson
 * and verifyEvidence exactly like pasted evidence.
 * @returns {Promise<{ ok: true, filename: string, attachmentId: string, text: string } | { ok: false, message: string }>}
 */
export async function loadAttachedEvidence({ list, fetchText }) {
  const { chosen, candidates, skipped } = pickEvidenceAttachment(await list());
  if (!chosen) {
    return { ok: false, message: candidates
      ? `No usable evidence attachment: ${skipped.map((s) => `${s.filename} (${s.reason})`).join(', ')}.`
      : 'No attachment named *.evidence.json on this issue. Attach the supplier\'s signed file to the issue first.' };
  }
  const text = await fetchText(String(chosen.id));
  if (typeof text !== 'string' || !text.trim()) return { ok: false, message: `${chosen.filename} is empty.` };
  if (new TextEncoder().encode(text).length > LIMITS.evidenceBytes) return { ok: false, message: `${chosen.filename} is larger than ${LIMITS.evidenceBytes} bytes.` };
  return { ok: true, filename: chosen.filename, attachmentId: String(chosen.id), text };
}
