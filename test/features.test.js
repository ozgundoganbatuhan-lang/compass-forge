import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ed, toHex, toBase64 } from '../src/lib/crypto.js';
import { verifyEvidence, applyEvidence, evidenceDigest, signingMessage, makeRegistryEntry, EVIDENCE_FORMAT, UNBOUND_NOTE } from '../src/lib/evidence.js';
import { appendEntry, verifyChain, headOf, isDuplicateOfHead, reanchorEntry, auditPayload, GENESIS, entryHash, payloadHash } from '../src/lib/audit.js';
import { pickEvidenceAttachment, loadAttachedEvidence } from '../src/lib/attachments.js';
import { bulkSupplierCheck, cleanJql, BULK_MAX_ISSUES } from '../src/lib/bulk.js';
import { parseUntrustedJson, LIMITS } from '../src/lib/validate.js';
import { supplierCheck, parseInputsFromText } from '../src/lib/supplier.js';

const ASOF = '2026-12-04';
const sk = ed.utils.randomSecretKey();
const registry = { keys: [makeRegistryEntry({ keyId: 'demo-key-1', supplierId: 'demo-steel', supplierName: 'Demo Steel (fictional)', publicKey: toHex(ed.getPublicKey(sk)) })] };
const basePayload = { supplierId: 'demo-steel', cnCode: '7208 51 20', originCountry: 'TR', actualEmissions: 1.85, validFrom: '2026-01-01', validUntil: '2027-06-30' };
const sign = (payload) => { const digest = evidenceDigest(payload); return { format: EVIDENCE_FORMAT, keyId: 'demo-key-1', payload, digest, signature: toBase64(ed.sign(signingMessage(digest), sk)) }; };
const build = (n, action = 'comment') => { let chain = null; for (let i = 0; i < n; i += 1) ({ chain } = appendEntry(chain, { action, issueKey: 'KAN-1', payload: { i }, actor: 'acc-1', ts: `2026-12-04T10:00:0${i}Z` })); return chain; };

test('key revocation has its own audit action', () => {
  const { chain, entry } = appendEntry(build(1), { action: 'key-revoked', issueKey: 'KAN-1', payload: { projectKey: 'KAN', keyId: 'demo-key-1' }, actor: 'admin-1' });
  assert.equal(entry.action, 'key-revoked');
  assert.equal(verifyChain(chain, { anchor: headOf(chain) }).status, 'intact');
  const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const revoke = src.slice(src.indexOf("resolver.define('revokeKey'"), src.indexOf("resolver.define('reanchorChain'"));
  assert.match(revoke, /recordAudit\(issueKey, 'key-revoked'/);
  assert.doesNotMatch(revoke, /'key-registered'/);
});

test('unbound evidence verifies but says "not bound, reusable across issues"; bound evidence does not', () => {
  const unbound = verifyEvidence(sign(basePayload), { registry, asOf: ASOF, expect: { cnCode: '72085120', originCountry: 'TR', issueKey: 'KAN-7' } });
  assert.equal(unbound.status, 'verified');
  assert.equal(unbound.boundToIssue, false);
  assert.equal(unbound.checks.find((c) => c.name === 'issue binding').detail, UNBOUND_NOTE);
  assert.match(unbound.warnings[0], /not bound, reusable across issues/);
  // the same unbound file also verifies on a different issue with the same CN and origin (documented limit)
  assert.equal(verifyEvidence(sign(basePayload), { registry, asOf: ASOF, expect: { cnCode: '72085120', originCountry: 'TR', issueKey: 'KAN-99' } }).status, 'verified');
  const bound = verifyEvidence(sign({ ...basePayload, issueKey: 'KAN-7' }), { registry, asOf: ASOF, expect: { cnCode: '72085120', originCountry: 'TR', issueKey: 'KAN-7' } });
  assert.equal(bound.boundToIssue, true);
  assert.deepEqual(bound.warnings, []);
  assert.equal(bound.checks.find((c) => c.name === 'issue binding').detail, 'bound to KAN-7');
  assert.equal(verifyEvidence(sign({ ...basePayload, issueKey: 'KAN-7' }), { registry, asOf: ASOF, expect: { cnCode: '72085120', originCountry: 'TR', issueKey: 'KAN-99' } }).code, 'ISSUE_MISMATCH');
});

test('an unchanged recalculation is not written to the audit chain again', () => {
  const r = supplierCheck({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 100, quarter: 3, asOf: ASOF });
  const payload = auditPayload({ inputs: { cnCode: '72085120', tonnes: 100 }, result: r, basis: { source: 'eu-default' }, evidence: { status: 'missing', code: 'EVIDENCE_MISSING' } });
  const { chain } = appendEntry(null, { action: 'calculate', issueKey: 'KAN-1', payload, actor: 'acc-1' });
  assert.equal(isDuplicateOfHead(chain, 'calculate', JSON.parse(JSON.stringify(payload))), true);
  assert.equal(isDuplicateOfHead(chain, 'calculate', { ...payload, inputs: { cnCode: '72085120', tonnes: 250 } }), false); // inputs changed
  assert.equal(isDuplicateOfHead(chain, 'save-inputs', payload), false); // different action
  assert.equal(isDuplicateOfHead(null, 'calculate', payload), false);
  // comments, evidence and key changes are always recorded, even with an identical payload
  const { chain: c2 } = appendEntry(chain, { action: 'comment', issueKey: 'KAN-1', payload, actor: 'acc-1' });
  assert.equal(isDuplicateOfHead(c2, 'comment', payload), false);
});

test('unanchored chain (anchor write failed) is reported and can be re-anchored with a logged note; tampering cannot', () => {
  const chain = build(3);
  const staleAnchor = { seq: chain.entries[1].seq, hash: chain.entries[1].hash }; // property has #3, anchor still says #2
  const v = verifyChain(chain, { anchor: staleAnchor, issueKey: 'KAN-1' });
  assert.equal(v.status, 'unanchored');
  assert.equal(v.ok, false);
  assert.deepEqual(v.unanchored, { from: 3, to: 3 });

  assert.match(reanchorEntry(chain, staleAnchor, { issueKey: 'KAN-1', note: 'short', actor: 'admin-1' }).reason, /at least 10 characters/);
  const r = reanchorEntry(chain, staleAnchor, { issueKey: 'KAN-1', note: 'Storage outage on 4 Dec; entry #3 matches the posted comment.', actor: 'admin-1' });
  assert.equal(r.ok, true);
  assert.equal(r.entry.action, 'chain-reanchored');
  assert.equal(r.entry.actor, 'admin-1');
  assert.deepEqual(r.entry.payload.previousAnchor, staleAnchor);
  assert.deepEqual(r.entry.payload.acceptedEntries, { from: 3, to: 3 });
  assert.equal(verifyChain(r.chain, { anchor: headOf(r.chain), issueKey: 'KAN-1' }).status, 'intact');
  assert.equal(r.chain.entries.length, 4); // nothing removed: the acceptance is one more entry

  // intact chain: nothing to re-anchor
  assert.equal(reanchorEntry(chain, headOf(chain), { issueKey: 'KAN-1', note: 'no reason at all here', actor: 'admin-1' }).ok, false);
  // edited entry: tampered, refused
  const edited = JSON.parse(JSON.stringify(chain)); edited.entries[0].payload.i = 99;
  assert.match(reanchorEntry(edited, staleAnchor, { issueKey: 'KAN-1', note: 'please accept this chain', actor: 'admin-1' }).reason, /tampered/);
  // history recomputed with valid hashes: the anchored entry is no longer in the chain, refused
  const rewritten = JSON.parse(JSON.stringify(chain)); rewritten.entries[0].payload.i = 99;
  let prev = GENESIS;
  for (const e of rewritten.entries) { e.prevHash = prev; e.payloadHash = payloadHash(e.payload); e.hash = entryHash(e); prev = e.hash; }
  assert.equal(verifyChain(rewritten, { anchor: staleAnchor }).status, 'rewritten');
  assert.match(reanchorEntry(rewritten, staleAnchor, { issueKey: 'KAN-1', note: 'please accept this chain', actor: 'admin-1' }).reason, /rewritten/);
  // truncated below the anchor: refused
  const truncated = JSON.parse(JSON.stringify(chain)); truncated.entries.pop();
  assert.equal(reanchorEntry(truncated, headOf(chain), { issueKey: 'KAN-1', note: 'please accept this chain', actor: 'admin-1' }).ok, false);
});

test('evidence from an issue attachment (*.evidence.json): newest usable file, same verification as pasted evidence', async () => {
  const good = JSON.stringify(sign({ ...basePayload, issueKey: 'KAN-1' }));
  const attachments = [
    { id: '10001', filename: 'invoice.pdf', size: 90000, created: '2026-12-01T10:00:00.000+0000' },
    { id: '10002', filename: 'old.evidence.json', size: 600, created: '2026-11-01T10:00:00.000+0000' },
    { id: '10003', filename: 'Anatolia-2026.EVIDENCE.json', size: good.length, created: '2026-12-03T10:00:00.000+0000' },
    { id: '10004', filename: 'huge.evidence.json', size: LIMITS.evidenceBytes + 1, created: '2026-12-04T10:00:00.000+0000' },
    { id: '../../x', filename: 'bad-id.evidence.json', size: 10, created: '2026-12-05T10:00:00.000+0000' },
  ];
  const pick = pickEvidenceAttachment(attachments);
  assert.equal(pick.chosen.id, '10003');
  assert.deepEqual(pick.skipped.map((s) => s.filename).sort(), ['bad-id.evidence.json', 'huge.evidence.json']);

  const fetched = [];
  const loaded = await loadAttachedEvidence({ list: async () => attachments, fetchText: async (id) => { fetched.push(id); return good; } });
  assert.equal(loaded.ok, true);
  assert.deepEqual(fetched, ['10003']); // exactly one content request, for the chosen file
  const parsed = parseUntrustedJson(loaded.text);
  const verdict = verifyEvidence(parsed.value, { registry, asOf: ASOF, expect: { cnCode: '72085120', originCountry: 'TR', issueKey: 'KAN-1' } });
  assert.equal(verdict.status, 'verified');
  assert.equal(applyEvidence({ cnCode: '72085120' }, verdict, { strict: true }).basis.source, 'signed-evidence');

  assert.match((await loadAttachedEvidence({ list: async () => [attachments[0]], fetchText: async () => good })).message, /No attachment named \*\.evidence\.json/);
  assert.match((await loadAttachedEvidence({ list: async () => [attachments[3]], fetchText: async () => good })).message, /No usable evidence attachment/);
  assert.equal((await loadAttachedEvidence({ list: async () => [attachments[2]], fetchText: async () => 'x'.repeat(LIMITS.evidenceBytes + 5) })).ok, false); // size re-checked on the real content
  // a tampered attachment is loaded but fails verification like any other evidence
  const tampered = JSON.parse(good); tampered.payload.actualEmissions = 0.5;
  assert.equal(verifyEvidence(tampered, { registry, asOf: ASOF }).code, 'DIGEST_MISMATCH');

  // read:jira-work is enough: only GET requests are made for attachments, and the manifest has no extra scope
  const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(src, /attachment\/content\/\$\{attachmentId\}\?redirect=false/);
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  assert.deepEqual([...manifest.split(/^permissions:\s*$/m)[1].split(/^\S/m)[0].matchAll(/^\s+-\s+([a-z:-]+)\s*$/gm)].map((m) => m[1]).sort(), ['read:jira-work', 'storage:app', 'write:jira-work']);
});

test('check-suppliers-by-jql: per-supplier exposure table from a mocked JQL search', async () => {
  const issues = [
    { key: 'TRADE-1', text: 'Supplier: Example Steel Mill\nCN: 7208 51 20\nOrigin: TR\nTonnes: 100\nQuarter: 3' },
    { key: 'TRADE-2', text: 'Supplier: Example Steel Mill\nCN: 7208 51 20\nOrigin: TR\nTonnes: 250\nQuarter: 3' },
    { key: 'TRADE-3', text: 'Supplier: Example Coffee Co-op\nCN: 0901 11 00\nOrigin: Brazil\nTonnes: 20' },
    { key: 'TRADE-4', text: 'Just a meeting note, no shipment data' },
  ];
  const calls = [];
  const deps = {
    search: async (jql, max) => { calls.push({ jql, max }); return { issues, hasMore: false }; },
    evaluate: async (issue) => ({ inputs: { ...parseInputsFromText(issue.text), asOf: ASOF }, basis: { source: 'eu-default' }, evidenceStatus: 'missing' }),
  };
  const r = await bulkSupplierCheck({ jql: ' project = TRADE ', maxIssues: 500 }, deps);
  assert.deepEqual(calls, [{ jql: 'project = TRADE', max: BULK_MAX_ISSUES }]); // trimmed and capped
  assert.equal(r.ok, true);
  assert.equal(r.checked, 3);
  assert.deepEqual(r.skipped, [{ issueKey: 'TRADE-4', reason: 'missing CN code, origin or tonnes' }]);
  const steel = r.suppliers[0];
  assert.equal(steel.supplier, 'Example Steel Mill');
  assert.deepEqual(steel.issues, ['TRADE-1', 'TRADE-2']);
  assert.equal(steel.tonnes, 350);
  assert.equal(steel.cbamCostEur, 38465.46); // 10,990.13 + 27,475.33, the two single-issue results
  assert.equal(steel.cbamEurPerTonne, 109.9);
  assert.equal(steel.worstRisk, 'high');
  const coffee = r.suppliers[1];
  assert.equal(coffee.cbamCostEur, 0);
  assert.equal(coffee.eudrIssues, 1);
  assert.equal(r.totalCbamCostEur, 38465.46);
  assert.match(r.summary, /\| Example Steel Mill \| TRADE-1, TRADE-2 \| 350 \| EUR 38,465\.46 \| EUR 109\.90 \| 0 \| HIGH \| eu-default \|/);

  assert.equal((await bulkSupplierCheck({ jql: '' }, deps)).ok, false);
  assert.equal(cleanJql('x'.repeat(1001)), null);
  const failing = await bulkSupplierCheck({ jql: 'project = TRADE' }, { ...deps, evaluate: async (i) => { if (i.key === 'TRADE-1') throw new Error('Cannot read'); return deps.evaluate(i); } });
  assert.equal(failing.skipped[0].reason, 'Cannot read'); // one unreadable issue does not sink the whole table
  const truncated = await bulkSupplierCheck({ jql: 'project = TRADE', maxIssues: 2 }, { ...deps, search: async () => ({ issues, hasMore: true }) });
  assert.equal(truncated.checked, 2);
  assert.match(truncated.summary, /Only the first 2 issues were checked/);
});

test('manifest: ten actions, listed identically for the agent, the skill and MCP; display names use the new product name', () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const actionKeys = [...manifest.split(/^  action:\s*$/m)[1].split(/^  function:\s*$/m)[0].matchAll(/^    - key: ([a-z-]+)$/gm)].map((m) => m[1]).sort();
  assert.equal(actionKeys.length, 10);
  assert.ok(actionKeys.includes('plan-exposure-reduction') && actionKeys.includes('request-evidence-bulk'));
  assert.ok(actionKeys.includes('check-suppliers-by-jql'));
  const list = (header, indent) => {
    const out = [];
    for (const line of manifest.split(header)[1].split('\n')) {
      const m = line.match(new RegExp(`^ {${indent}}- ([a-z-]+)$`));
      if (!m) break; // the list ends at the first line that is not an item
      out.push(m[1]);
    }
    return out.sort();
  };
  assert.deepEqual(list('\n      actions:\n', 8), actionKeys);
  assert.deepEqual(list('\n        tools:\n', 10), actionKeys);
  assert.deepEqual(list('\n      tools:\n', 8), actionKeys);
  const skill = readFileSync(new URL('../skills/cbam-eudr-supplier-check/SKILL.md', import.meta.url), 'utf8');
  assert.deepEqual(skill.match(/^allowed-tools: (.+)$/m)[1].split(' ').sort(), actionKeys);
  assert.doesNotMatch(manifest, /Compass/);
  assert.match(manifest, /title: CBAMVault/);
  assert.match(manifest, /title: Self-declared emissions \(unsigned\)/);
  assert.doesNotMatch(manifest, /title: Verified emissions/);
  // every action's function has an exported handler
  const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  for (const h of [...manifest.matchAll(/handler: index\.([A-Za-z]+)/g)].map((m) => m[1])) assert.match(src, new RegExp(`export (async function|const) ${h}\\b`));
});
