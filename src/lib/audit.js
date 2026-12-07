// Tamper-evident audit trail: every calculation / save / comment / evidence change appends a hash-chained entry.
//   payloadHash = SHA-256(canonical JSON of the payload: inputs, result summary, evidence status)
//   hash        = SHA-256(canonical JSON of { v, seq, ts, actor, action, issueKey, payloadHash, prevHash })
// The chain lives in a Jira issue property (visible to anyone who can browse the issue). Its head (seq + hash) is
// also anchored in Forge app storage, which users cannot write through the Jira REST API, so a consistent rewrite of
// the whole property (recomputing every hash) is still detected.
import { canonicalJson, sha256Hex } from './crypto.js';

export const GENESIS = '0'.repeat(64);
export const MAX_ENTRIES = 40; // keeps the property well below Jira's 32,768-character limit
const ACTIONS = new Set(['calculate', 'save-inputs', 'comment', 'evidence-attached', 'evidence-removed', 'evidence-requested', 'key-registered', 'key-revoked', 'rovo-comment', 'chain-reanchored']);
/** Actions that are not re-recorded when nothing changed since the last entry (same action, same payload hash). */
const DEDUPE = new Set(['calculate', 'save-inputs']);

export const payloadHash = (payload) => sha256Hex(canonicalJson(payload ?? {}));
export const entryHash = (e) => sha256Hex(canonicalJson({ v: 1, seq: e.seq, ts: e.ts, actor: e.actor, action: e.action, issueKey: e.issueKey, payloadHash: e.payloadHash, prevHash: e.prevHash }));

export const emptyChain = (issueKey) => ({ version: 1, issueKey, prunedHead: null, entries: [] });

/** Returns a new chain with one entry appended (input chain is not mutated). Oldest entries are pruned beyond maxEntries. */
export function appendEntry(chain, { action, issueKey, payload, actor = 'unknown', ts = new Date().toISOString() }, { maxEntries = MAX_ENTRIES } = {}) {
  if (!ACTIONS.has(action)) throw new Error(`unknown audit action ${action}`);
  const base = chain && Array.isArray(chain.entries) ? chain : emptyChain(issueKey);
  const last = base.entries[base.entries.length - 1];
  const entry = {
    seq: last ? last.seq + 1 : (base.prunedHead ? base.prunedHead.seq + 1 : 1),
    ts,
    actor: String(actor).slice(0, 128),
    action,
    issueKey,
    payload,
    payloadHash: payloadHash(payload),
    prevHash: last ? last.hash : (base.prunedHead ? base.prunedHead.hash : GENESIS),
  };
  entry.hash = entryHash(entry);
  let entries = [...base.entries, entry];
  let { prunedHead } = base;
  if (entries.length > maxEntries) {
    const dropped = entries.slice(0, entries.length - maxEntries);
    prunedHead = { seq: dropped[dropped.length - 1].seq, hash: dropped[dropped.length - 1].hash };
    entries = entries.slice(entries.length - maxEntries);
  }
  return { chain: { version: 1, issueKey: base.issueKey || issueKey, prunedHead, entries }, entry };
}

export const headOf = (chain) => {
  const e = chain && chain.entries && chain.entries[chain.entries.length - 1];
  return e ? { seq: e.seq, hash: e.hash } : null;
};

/** True when the anchored (seq, hash) is an entry of this chain (or its pruned head): the chain only grew past it. */
export function anchorIsAncestor(chain, anchor) {
  if (!chain || !anchor) return false;
  if (chain.prunedHead && chain.prunedHead.seq === anchor.seq && chain.prunedHead.hash === anchor.hash) return true;
  return (chain.entries || []).some((e) => e.seq === anchor.seq && e.hash === anchor.hash);
}

/**
 * True when the last entry already records exactly this (action, payload): nothing changed, so no new entry is needed.
 * Only for read-like actions (calculate, save-inputs); comments, evidence and key changes are always recorded.
 */
export function isDuplicateOfHead(chain, action, payload) {
  if (!DEDUPE.has(action)) return false;
  const last = chain && Array.isArray(chain.entries) ? chain.entries[chain.entries.length - 1] : null;
  return !!last && last.action === action && last.payloadHash === payloadHash(payload);
}

/**
 * Recovery for an 'unanchored' chain (the anchor write failed after the property write). Appends a
 * 'chain-reanchored' entry that records the old anchor, the range of entries it did not cover, who accepted them
 * and why. Refuses every other state: a tampered or recomputed chain can never be re-anchored.
 * The caller must check that the actor is a project administrator and must then write the new anchor.
 * @returns {{ ok: true, chain: object, entry: object } | { ok: false, reason: string }}
 */
export function reanchorEntry(chain, anchor, { issueKey, note, actor, ts } = {}) {
  const verdict = verifyChain(chain, { anchor, issueKey });
  if (verdict.status !== 'unanchored') return { ok: false, reason: `Re-anchoring is only possible for an unanchored chain; this chain is ${verdict.status}.` };
  const text = String(note ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 10) return { ok: false, reason: 'An audit note of at least 10 characters is required (what happened, and why the entries are accepted).' };
  const payload = { previousAnchor: { seq: anchor.seq, hash: anchor.hash }, acceptedEntries: verdict.unanchored, note: text.slice(0, 300) };
  const { chain: next, entry } = appendEntry(chain, { action: 'chain-reanchored', issueKey, payload, actor, ...(ts ? { ts } : {}) });
  return { ok: true, chain: next, entry };
}

/**
 * Verifies a chain: every payload hash, every entry hash, every link, sequence numbers, and (if given) the head
 * against the app-storage anchor.
 * @returns {{ ok: boolean, status: 'intact'|'empty'|'tampered'|'rewritten'|'unanchored'|'missing', length: number, head: object|null, anchor: object|null, problems: {seq: number|null, reason: string}[] }}
 */
export function verifyChain(chain, { anchor = null, issueKey } = {}) {
  const problems = [];
  const entries = chain && Array.isArray(chain.entries) ? chain.entries : null;
  if (!entries || entries.length === 0) {
    if (anchor) return { ok: false, status: 'missing', length: 0, head: null, anchor, problems: [{ seq: anchor.seq, reason: `audit property is missing or empty, but app storage anchors entry #${anchor.seq}` }] };
    return { ok: true, status: 'empty', length: 0, head: null, anchor, problems };
  }
  let prev = chain.prunedHead ? chain.prunedHead.hash : GENESIS;
  let expectedSeq = chain.prunedHead ? chain.prunedHead.seq + 1 : 1;
  for (const e of entries) {
    const seq = e && Number.isInteger(e.seq) ? e.seq : null;
    if (!e || typeof e !== 'object') { problems.push({ seq, reason: 'entry is not an object' }); continue; }
    if (seq !== expectedSeq) problems.push({ seq, reason: `sequence gap: expected #${expectedSeq}` });
    if (issueKey && e.issueKey !== issueKey) problems.push({ seq, reason: `entry belongs to ${e.issueKey}, not ${issueKey}` });
    let ph = null;
    try { ph = payloadHash(e.payload); } catch { ph = null; }
    if (ph !== e.payloadHash) problems.push({ seq, reason: 'payload was edited (payload hash mismatch)' });
    let h = null;
    try { h = entryHash(e); } catch { h = null; }
    if (h !== e.hash) problems.push({ seq, reason: 'entry was edited (entry hash mismatch)' });
    if (e.prevHash !== prev) problems.push({ seq, reason: 'broken link: prevHash does not match the previous entry' });
    prev = e.hash;
    expectedSeq = (seq ?? expectedSeq) + 1;
  }
  const head = headOf(chain);
  let status = problems.length ? 'tampered' : 'intact';
  let unanchored = null;
  if (!problems.length && anchor && (anchor.seq !== head.seq || anchor.hash !== head.hash)) {
    if (anchor.seq > head.seq) {
      status = 'rewritten';
      problems.push({ seq: head.seq, reason: `entries after #${head.seq} were removed (app storage anchors #${anchor.seq})` });
    } else if (anchorIsAncestor(chain, anchor)) {
      // The anchored entry is still in the chain, unchanged, and newer entries follow it. Either the anchor write
      // failed after the property write, or entries were appended outside the app. Not provable either way.
      status = 'unanchored';
      unanchored = { from: anchor.seq + 1, to: head.seq };
      problems.push({ seq: anchor.seq + 1, reason: `entries #${anchor.seq + 1}-#${head.seq} are not covered by the app storage anchor (#${anchor.seq}): the anchor write failed, or they were added outside the app` });
    } else {
      status = 'rewritten';
      problems.push({ seq: head.seq, reason: `chain head differs from the app storage anchor (#${anchor.seq} ${anchor.hash.slice(0, 12)}…): the history was recomputed` });
    }
  }
  return { ok: problems.length === 0, status, length: entries.length, head, anchor, problems, ...(unanchored ? { unanchored } : {}) };
}

/** Compact, non-sensitive payload for an audit entry: the inputs (so the deterministic result can be recomputed) and the result summary. */
export function auditPayload({ inputs, result, evidence, basis, extra }) {
  const cbam = result && result.cbam;
  return {
    inputs: inputs || {},
    result: result ? {
      overallRisk: result.overallRisk,
      cbamCostEur: cbam && cbam.ok ? cbam.costEur ?? null : null,
      certificates: cbam && cbam.ok ? cbam.certificates ?? null : null,
      seePerTonne: cbam && cbam.ok ? cbam.seePerTonne ?? null : null,
      eudrInScope: result.eudr ? !!result.eudr.inScope : null,
    } : null,
    emissionsBasis: basis ? basis.source : null,
    evidence: evidence ? { status: evidence.status, code: evidence.code, keyId: evidence.keyId ?? null, digest: evidence.digest ?? null } : null,
    ...(extra ? { extra } : {}),
  };
}
