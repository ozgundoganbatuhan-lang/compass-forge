import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ed, toHex, toBase64, fromBase64, canonicalJson } from '../src/lib/crypto.js';
import { verifyEvidence, applyEvidence, evidenceDigest, signingMessage, makeRegistryEntry, EVIDENCE_FORMAT } from '../src/lib/evidence.js';
import { appendEntry, verifyChain, headOf, auditPayload, GENESIS, entryHash, payloadHash } from '../src/lib/audit.js';
import { sanitizeInputs, parseUntrustedJson, capText, LIMITS } from '../src/lib/validate.js';
import { supplierCheck } from '../src/lib/supplier.js';
import { SECURITY } from '../src/lib/security.js';

const ASOF = '2026-12-04';
const sk = ed.utils.randomSecretKey();
const pk = ed.getPublicKey(sk);
const registry = { keys: [makeRegistryEntry({ keyId: 'demo-key-1', supplierId: 'demo-steel', supplierName: 'Demo Steel (fictional)', publicKey: toHex(pk) })] };

const basePayload = {
  supplierId: 'demo-steel', supplierName: 'Demo Steel (fictional)', issueKey: 'KAN-1', cnCode: '7208 51 20', originCountry: 'TR',
  actualEmissions: 1.85, validFrom: '2026-01-01', validUntil: '2027-06-30', reportingPeriod: '2026',
};
function sign(payload, secret = sk, keyId = 'demo-key-1') {
  const digest = evidenceDigest(payload);
  return { format: EVIDENCE_FORMAT, keyId, payload, digest, signature: toBase64(ed.sign(signingMessage(digest), secret)) };
}
const expect = { cnCode: '72085120', originCountry: 'Türkiye', issueKey: 'KAN-1' };

test('base64 and canonical JSON helpers round-trip and sort keys', () => {
  const bytes = Uint8Array.from([0, 1, 2, 250, 251, 252, 253]);
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  assert.equal(canonicalJson({ b: 1, a: [true, null, 'x'], c: { z: 1, y: 2 } }), '{"a":[true,null,"x"],"b":1,"c":{"y":2,"z":1}}');
  assert.throws(() => canonicalJson({ a: Infinity }));
});

test('Ed25519 evidence: valid signature is verified and its emissions are used', () => {
  const ev = sign(basePayload);
  const r = verifyEvidence(ev, { registry, asOf: ASOF, expect });
  assert.equal(r.status, 'verified', r.reason);
  assert.equal(r.data.actualEmissions, 1.85);
  assert.ok(r.checks.every((c) => c.ok));
  // also accepted as a JSON string, and with a hex signature
  assert.equal(verifyEvidence(JSON.stringify(ev), { registry, asOf: ASOF, expect }).status, 'verified');
  const { inputs, basis } = applyEvidence({ cnCode: '72085120', originCountry: 'TR', tonnes: 100, quarter: 3, actualEmissions: 0.1 }, r, { strict: true });
  assert.equal(basis.source, 'signed-evidence');
  assert.equal(inputs.actualEmissions, 1.85); // the signed value wins over a typed value
  const card = supplierCheck({ ...inputs, asOf: ASOF });
  assert.equal(card.cbam.basis, 'actual');
  assert.equal(card.cbam.seePerTonne, 1.85);
});

test('Ed25519 evidence: tampered payload (digest updated) fails the signature', () => {
  const ev = sign(basePayload);
  const payload = { ...ev.payload, actualEmissions: 0.5 };
  const forged = { ...ev, payload, digest: evidenceDigest(payload) };
  const r = verifyEvidence(forged, { registry, asOf: ASOF, expect });
  assert.equal(r.status, 'invalid');
  assert.equal(r.code, 'BAD_SIGNATURE');
  // a flipped signature byte also fails
  const sig = fromBase64(ev.signature); sig[10] ^= 1;
  assert.equal(verifyEvidence({ ...ev, signature: toBase64(sig) }, { registry, asOf: ASOF, expect }).code, 'BAD_SIGNATURE');
});

test('Ed25519 evidence: digest mismatch is reported before the signature check', () => {
  const ev = sign(basePayload);
  const r = verifyEvidence({ ...ev, payload: { ...ev.payload, actualEmissions: 0.5 } }, { registry, asOf: ASOF, expect });
  assert.equal(r.code, 'DIGEST_MISMATCH');
  assert.equal(r.checks.find((c) => c.name === 'SHA-256 digest').ok, false);
});

test('Ed25519 evidence: expired and not-yet-valid evidence fall back to EU defaults', () => {
  const expired = verifyEvidence(sign({ ...basePayload, validUntil: '2026-06-30' }), { registry, asOf: ASOF, expect });
  assert.equal(expired.code, 'EXPIRED');
  const future = verifyEvidence(sign({ ...basePayload, validFrom: '2027-01-01' }), { registry, asOf: ASOF, expect });
  assert.equal(future.code, 'NOT_YET_VALID');
  const { inputs, basis } = applyEvidence({ cnCode: '72085120', originCountry: 'TR', tonnes: 100, actualEmissions: 1.2 }, expired, { strict: false });
  assert.equal(basis.source, 'eu-default');
  assert.equal(inputs.actualEmissions, undefined); // invalid evidence voids typed values too
  assert.match(basis.reason, /expired/);
  assert.equal(supplierCheck({ ...inputs, quarter: 3, asOf: ASOF }).cbam.costEur, 10990.13); // unchanged default-value result
});

test('Ed25519 evidence: wrong key, unknown key, revoked key and missing registry', () => {
  const otherSk = ed.utils.randomSecretKey();
  assert.equal(verifyEvidence(sign(basePayload, otherSk), { registry, asOf: ASOF, expect }).code, 'BAD_SIGNATURE');
  assert.equal(verifyEvidence(sign(basePayload, sk, 'nope'), { registry, asOf: ASOF, expect }).code, 'UNKNOWN_KEY');
  const revoked = { keys: [{ ...registry.keys[0], revoked: true }] };
  assert.equal(verifyEvidence(sign(basePayload), { registry: revoked, asOf: ASOF, expect }).code, 'KEY_REVOKED');
  assert.equal(verifyEvidence(sign(basePayload), { registry: null, asOf: ASOF, expect }).code, 'NO_REGISTRY');
  assert.equal(verifyEvidence(undefined, { registry, asOf: ASOF }).status, 'missing');
});

test('evidence is bound to supplier, CN code, origin and issue', () => {
  assert.equal(verifyEvidence(sign({ ...basePayload, supplierId: 'someone-else' }), { registry, asOf: ASOF, expect }).code, 'SUPPLIER_MISMATCH');
  assert.equal(verifyEvidence(sign({ ...basePayload, cnCode: '7601' }), { registry, asOf: ASOF, expect }).code, 'CN_MISMATCH');
  assert.equal(verifyEvidence(sign({ ...basePayload, originCountry: 'CN' }), { registry, asOf: ASOF, expect }).code, 'ORIGIN_MISMATCH');
  assert.equal(verifyEvidence(sign({ ...basePayload, issueKey: 'KAN-2' }), { registry, asOf: ASOF, expect }).code, 'ISSUE_MISMATCH');
  assert.equal(verifyEvidence(sign({ ...basePayload, cnCode: '7208' }), { registry, asOf: ASOF, expect }).status, 'verified'); // heading-level evidence covers the subheading
});

test('strict mode ignores unsigned emissions; legacy mode labels them self-declared', () => {
  const missing = verifyEvidence(null, { registry, asOf: ASOF });
  const strict = applyEvidence({ actualEmissions: 1.9 }, missing, { strict: true });
  assert.equal(strict.basis.source, 'eu-default');
  assert.equal(strict.inputs.actualEmissions, undefined);
  const legacy = applyEvidence({ actualEmissions: 1.9 }, missing, { strict: false });
  assert.equal(legacy.basis.source, 'self-declared');
  assert.equal(legacy.inputs.actualEmissions, 1.9);
});

test('evidence size, depth and prototype-pollution limits', () => {
  const big = sign({ ...basePayload, note: 'x'.repeat(LIMITS.evidenceBytes) });
  assert.equal(verifyEvidence(big, { registry, asOf: ASOF }).code, 'TOO_LARGE');
  assert.equal(verifyEvidence('{"format":"compass-evidence/v1","__proto__":{"polluted":true}}', { registry, asOf: ASOF }).code, 'FORBIDDEN_KEY');
  assert.equal({}.polluted, undefined);
  let deep = {}; const root = deep; for (let i = 0; i < 10; i += 1) { deep.a = {}; deep = deep.a; }
  assert.equal(verifyEvidence({ format: EVIDENCE_FORMAT, payload: root }, { registry, asOf: ASOF }).code, 'TOO_COMPLEX');
  assert.equal(verifyEvidence('{not json', { registry, asOf: ASOF }).code, 'MALFORMED');
  assert.equal(verifyEvidence({ format: 'other' }, { registry, asOf: ASOF }).code, 'MALFORMED');
  assert.equal(parseUntrustedJson('{"constructor":{"prototype":{}}}').code, 'FORBIDDEN_KEY');
  assert.throws(() => makeRegistryEntry({ keyId: 'k1x', supplierId: 's1', publicKey: 'abcd' }), /32-byte/);
});

test('audit chain: append and verify', () => {
  let chain = null;
  const ts = (i) => `2026-12-04T10:00:0${i}Z`;
  for (let i = 0; i < 3; i += 1) ({ chain } = appendEntry(chain, { action: 'calculate', issueKey: 'KAN-1', payload: { i }, actor: 'acc-1', ts: ts(i) }));
  assert.equal(chain.entries.length, 3);
  assert.equal(chain.entries[0].prevHash, GENESIS);
  assert.equal(chain.entries[1].prevHash, chain.entries[0].hash);
  assert.equal(chain.entries[2].hash, entryHash(chain.entries[2]));
  const v = verifyChain(chain, { anchor: headOf(chain), issueKey: 'KAN-1' });
  assert.equal(v.status, 'intact');
  assert.equal(v.ok, true);
  assert.equal(verifyChain(null).status, 'empty');
  // deterministic: same inputs give the same hashes
  let again = null;
  for (let i = 0; i < 3; i += 1) ({ chain: again } = appendEntry(again, { action: 'calculate', issueKey: 'KAN-1', payload: { i }, actor: 'acc-1', ts: ts(i) }));
  assert.equal(headOf(again).hash, headOf(chain).hash);
  assert.throws(() => appendEntry(chain, { action: 'drop-table', issueKey: 'KAN-1', payload: {} }));
});

test('audit chain: detects edited payloads, edited entries, deletions and recomputed history', () => {
  let chain = null;
  for (let i = 0; i < 4; i += 1) ({ chain } = appendEntry(chain, { action: 'comment', issueKey: 'KAN-1', payload: { costEur: 1000 + i }, actor: 'acc-1', ts: `2026-12-04T10:00:0${i}Z` }));
  const anchor = headOf(chain);
  const clone = () => JSON.parse(JSON.stringify(chain));

  const edited = clone(); edited.entries[1].payload.costEur = 1;
  assert.equal(verifyChain(edited, { anchor }).status, 'tampered');
  assert.match(verifyChain(edited, { anchor }).problems[0].reason, /payload was edited/);

  const actor = clone(); actor.entries[2].actor = 'someone-else';
  assert.match(verifyChain(actor, { anchor }).problems.map((p) => p.reason).join(), /entry hash mismatch/);

  const removed = clone(); removed.entries.splice(1, 1);
  assert.equal(verifyChain(removed, { anchor }).status, 'tampered');

  const truncated = clone(); truncated.entries.pop();
  const t = verifyChain(truncated, { anchor });
  assert.equal(t.status, 'rewritten');
  assert.match(t.problems[0].reason, /removed/);

  // attacker recomputes every hash after editing: internally consistent, but the app-storage anchor catches it
  const rewritten = clone();
  rewritten.entries[0].payload.costEur = 1;
  let prev = GENESIS;
  for (const e of rewritten.entries) { e.prevHash = prev; e.payloadHash = payloadHash(e.payload); e.hash = entryHash(e); prev = e.hash; }
  assert.equal(verifyChain(rewritten).status, 'intact'); // without the anchor it would pass...
  assert.equal(verifyChain(rewritten, { anchor }).status, 'rewritten'); // ...with it, it does not

  assert.equal(verifyChain({ entries: [] }, { anchor }).status, 'missing');
  assert.equal(verifyChain(chain, { anchor, issueKey: 'KAN-9' }).status, 'tampered');
});

test('audit chain: pruning keeps the link to the dropped history', () => {
  let chain = null;
  for (let i = 0; i < 7; i += 1) ({ chain } = appendEntry(chain, { action: 'calculate', issueKey: 'KAN-1', payload: { i } }, { maxEntries: 5 }));
  assert.equal(chain.entries.length, 5);
  assert.equal(chain.entries[0].seq, 3);
  assert.equal(chain.prunedHead.seq, 2);
  assert.equal(verifyChain(chain, { anchor: headOf(chain) }).status, 'intact');
  const r = supplierCheck({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 100, quarter: 3, asOf: ASOF });
  const p = auditPayload({ inputs: { cnCode: '72085120' }, result: r, basis: { source: 'eu-default' }, evidence: { status: 'missing', code: 'EVIDENCE_MISSING' } });
  assert.equal(p.result.cbamCostEur, 10990.13);
  assert.ok(JSON.stringify(chain).length < 32768);
});

test('input validation whitelists fields, bounds numbers and drops forbidden keys', () => {
  const raw = JSON.parse('{"__proto__":{"admin":true},"cnCode":"7208 51 20","originCountry":"TR","tonnes":"1,5","importYear":"2027","quarter":7,"actualEmissions":-1,"supplier":"ACME\\u0000 Steel","evil":"x","operatorSize":"Large","issueKey":"KAN-1"}');
  const { inputs, rejected } = sanitizeInputs(raw);
  assert.deepEqual(inputs, { cnCode: '7208 51 20', originCountry: 'TR', tonnes: 1.5, importYear: 2027, supplier: 'ACME Steel', operatorSize: 'large', issueKey: 'KAN-1' });
  assert.deepEqual(rejected.map((r) => r.field).sort(), ['__proto__', 'actualEmissions', 'quarter']);
  assert.equal({}.admin, undefined);
  assert.deepEqual(sanitizeInputs({ tonnes: 'NaN', cnCode: '72;DROP', originCountry: '<script>' }).inputs, {});
  assert.equal(sanitizeInputs({ supplier: 'x'.repeat(500) }).rejected[0].reason, 'longer than 120 characters');
  assert.equal(sanitizeInputs({ issueKey: 'kan-1/../../x' }).inputs.issueKey, undefined);
  assert.deepEqual(sanitizeInputs(null), { inputs: {}, rejected: [] });
  const t = capText('a'.repeat(LIMITS.descriptionChars + 10));
  assert.equal(t.truncated, true);
  assert.equal(t.text.length, LIMITS.descriptionChars);
});

test('declared scopes match manifest.yml and there is no egress', () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const block = manifest.split(/^permissions:\s*$/m)[1].split(/^\S/m)[0];
  const scopes = [...block.matchAll(/^\s+-\s+([a-z:-]+)\s*$/gm)].map((m) => m[1]);
  assert.deepEqual(scopes.sort(), SECURITY.scopes.map((s) => s.scope).sort());
  assert.doesNotMatch(block, /external|fetch|backend/);
  assert.equal(SECURITY.egress, 'none');
  const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bfetch\(|asApp\(\)/); // no egress, and every Jira call runs as the user
});
