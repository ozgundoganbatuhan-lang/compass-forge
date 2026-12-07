#!/usr/bin/env node
// Re-checks a CBAMVault audit pack offline, without Jira: node scripts/verify-pack.mjs <pack.json>
// Exit code 0 = every shipment matches the report, 1 = something does not, 2 = unreadable file.
import { readFileSync } from 'node:fs';
import { verifyPack } from '../src/lib/pack.js';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/verify-pack.mjs <cbamvault-...-audit-pack.json>'); process.exit(2); }
let text;
try { text = readFileSync(file, 'utf8'); } catch (e) { console.error(e.message); process.exit(2); }
const r = verifyPack(text);
if (!r.shipments.length && !r.ok) { console.error(`FAIL ${r.problems.join('; ')}`); process.exit(2); }
console.log(`${r.ok ? 'PASS' : 'FAIL'} ${file}: project ${r.projectKey}, generated ${r.generatedAt}`);
console.log(`  pack digest ${r.digestOk ? 'matches' : 'DOES NOT MATCH'}; ${r.totals.consistent}/${r.totals.shipments} shipments match the report; ${r.totals.signed} on verified signed evidence; ${r.totals.chainsIntact} audit chains intact`);
console.log(`  total: report €${r.totals.reportedEur}, recomputed €${r.totals.recomputedEur}`);
for (const k of r.keys) console.log(`  supplier key ${k.keyId} (${k.supplierName}) fingerprint ${k.fingerprint}${k.revoked ? ' REVOKED' : ''}: compare with the supplier's published fingerprint`);
for (const s of r.shipments) {
  const c = s.recomputed;
  console.log(`  ${s.consistent ? 'ok ' : 'BAD'} ${s.issueKey}: ${c.basis}, evidence ${c.evidenceStatus}${c.evidenceCode && c.evidenceStatus !== 'verified' && c.evidenceStatus !== 'unsigned' ? ` (${c.evidenceCode})` : ''}, chain ${c.chainStatus}, €${c.costEur ?? '–'}`);
  for (const m of s.mismatches) console.log(`      ${m}`);
}
for (const p of r.problems) console.log(`  problem: ${p}`);
process.exit(r.ok ? 0 : 1);
