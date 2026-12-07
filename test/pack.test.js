// Audit pack: the quarter report exported with its raw evidence, chains and keys, re-checked offline by verifyPack()
// (the same code as verifier/ and scripts/verify-pack.mjs). The pack comes from the REAL src/index.js run against the
// in-memory Jira (test/harness), after the "cut our CBAM bill" demo.
import './harness/register.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyPack, packDigest, PACK_FORMAT } from '../src/lib/pack.js';
import { evidenceDigest, signingMessage } from '../src/lib/evidence.js';
import { ed, toBase64, toHex } from '../src/lib/crypto.js';

const app = await import('../src/index.js');
const { packAfterDemo } = await import('./harness/pack-scenario.mjs');
const clone = (x) => JSON.parse(JSON.stringify(x));
/** What an insider who edits the file would also do: recompute the pack digest so the edit is not obvious. */
const reseal = (p) => { const { packDigest: _, ...body } = p; return { ...body, packDigest: packDigest(body) }; };

const { report, pack } = await packAfterDemo(app);

test('pack: the exported report re-checks offline, shipment by shipment and in total', () => {
  assert.equal(pack.format, PACK_FORMAT);
  assert.equal(pack.shipments.length, report.rows.length);
  const r = verifyPack(JSON.stringify(pack));
  assert.equal(r.ok, true, r.problems.join('; '));
  assert.equal(r.digestOk, true);
  assert.equal(r.totals.consistent, report.rows.length);
  assert.equal(r.totals.recomputedEur, report.totals.cbamCostEur);
  assert.equal(r.totals.signed, report.rows.filter((x) => x.emissionsBasis === 'signed-evidence').length);
  assert.equal(r.totals.signed, 8);
  // the tampered aluminium passport is in the pack as it was received, and the recheck agrees it is tampered
  const bad = r.shipments.filter((s) => s.recomputed.evidenceStatus === 'tampered');
  assert.equal(bad.length, 1);
  assert.equal(bad[0].recomputed.evidenceCode, 'DIGEST_MISMATCH');
  assert.equal(r.keys.length, 3);
  for (const k of r.keys) assert.match(k.fingerprint, /^sha256:[0-9a-f]{16}$/);
  // the pack is opt-in: a normal report load does not carry it
  return app.projectReport('KAN', {}).then((plain) => assert.equal(plain.pack, undefined));
});

test('pack: an edited euro figure is caught, even with a recomputed pack digest', () => {
  const p = clone(pack);
  const i = p.shipments.findIndex((s) => s.reported.costEur > 1000);
  p.shipments[i].reported.costEur = Math.round(p.shipments[i].reported.costEur / 2);
  const raw = verifyPack(p);
  assert.equal(raw.ok, false);
  assert.equal(raw.digestOk, false);
  const sealed = verifyPack(reseal(p));
  assert.equal(sealed.digestOk, true);
  assert.equal(sealed.ok, false);
  assert.match(sealed.shipments[i].mismatches.join(' '), /CBAM cost: report says/);
});

test('pack: lowering the emissions inside a signed passport is caught (DIGEST_MISMATCH vs a reported "verified")', () => {
  const p = clone(pack);
  const i = p.shipments.findIndex((s) => s.reported.evidenceStatus === 'verified');
  p.shipments[i].evidence.payload.actualEmissions = 0.5;
  const r = verifyPack(reseal(p));
  assert.equal(r.ok, false);
  assert.equal(r.shipments[i].recomputed.evidenceCode, 'DIGEST_MISMATCH');
  assert.match(r.shipments[i].mismatches.join(' '), /evidence: report says verified, recheck gives tampered/);
});

test('pack: an edited audit-chain entry is caught', () => {
  const p = clone(pack);
  const i = p.shipments.findIndex((s) => s.chain && s.chain.entries.length > 1);
  p.shipments[i].chain.entries[0].actor = 'someone-else';
  const r = verifyPack(reseal(p));
  assert.equal(r.ok, false);
  assert.match(r.shipments[i].mismatches.join(' '), /audit chain: report says intact, recheck gives /);
});

test('pack: a swapped supplier key re-signs consistently, and only the fingerprint shows it (the documented limit)', () => {
  const p = clone(pack);
  const i = p.shipments.findIndex((s) => s.reported.evidenceStatus === 'verified' && s.evidence);
  const keyId = p.shipments[i].evidence.keyId;
  const original = p.supplierKeys.find((k) => k.keyId === keyId).fingerprint;
  const sk = ed.utils.randomSecretKey();
  const k = p.supplierKeys.find((x) => x.keyId === keyId);
  k.publicKey = toHex(ed.getPublicKey(sk));
  const ev = p.shipments[i].evidence;
  ev.digest = evidenceDigest(ev.payload);
  ev.signature = toBase64(ed.sign(signingMessage(ev.digest), sk));
  const listed = verifyPack(reseal(p));
  assert.ok(listed.problems.some((x) => x.includes(`key ${keyId}: listed fingerprint`)), 'a stale listed fingerprint is flagged');
  delete k.fingerprint;
  const r = verifyPack(reseal(p));
  const shown = r.keys.find((x) => x.keyId === keyId).fingerprint;
  assert.notEqual(shown, original, 'the auditor sees a different fingerprint than the supplier publishes');
});

test('pack: CLI exit codes, malformed input, wrong format', () => {
  assert.deepEqual(verifyPack('{').problems, ['not valid JSON']);
  assert.match(verifyPack({ format: 'x' }).problems[0], /not a cbamvault-audit-pack\/v1 file/);
  const dir = mkdtempSync(join(tmpdir(), 'pack-'));
  const good = join(dir, 'good.json');
  const bad = join(dir, 'bad.json');
  writeFileSync(good, JSON.stringify(pack));
  const edited = clone(pack);
  edited.reportedTotalEur += 1;
  writeFileSync(bad, JSON.stringify(edited));
  const out = execFileSync(process.execPath, ['scripts/verify-pack.mjs', good], { encoding: 'utf8' });
  assert.match(out, /^PASS /);
  assert.match(out, /supplier key demo-anatolia-steel-2026 .*fingerprint sha256:/);
  assert.throws(() => execFileSync(process.execPath, ['scripts/verify-pack.mjs', bad], { encoding: 'utf8' }), (e) => e.status === 1 && /FAIL/.test(e.stdout));
});
