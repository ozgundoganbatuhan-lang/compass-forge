#!/usr/bin/env node
// Generates FICTIONAL demo supplier keys and Ed25519-signed evidence for the KAN-1 (steel), KAN-2 (coffee) and KAN-3 (aluminium) demo issues.
//
//   node scripts/make-demo-evidence.mjs          # reuses demo/private/*.key if present, so registered keys stay valid
//   node scripts/make-demo-evidence.mjs --new    # rotates the demo keys
//   node scripts/make-demo-evidence.mjs --issue TRADE-1   # bind the steel evidence to another issue key (default KAN-1)
//
// Output (demo/):
//   supplier-keys.json                public keys to register in the CBAMVault panel (safe to commit)
//   evidence-KAN-1.json               valid signed CBAM evidence -> panel shows VERIFIED, cost uses 1.85 tCO2e/t
//   evidence-KAN-1-tampered.json      emissions edited after signing -> DIGEST_MISMATCH, EU defaults used
//   evidence-KAN-1-forged.json        emissions edited and digest recomputed -> BAD_SIGNATURE
//   evidence-KAN-1-expired.json       validUntil in the past -> EXPIRED
//   evidence-KAN-1-wrong-key.json     signed by an unregistered key under the registered key ID -> BAD_SIGNATURE
//   evidence-steel-any-issue.json     valid signed CBAM evidence without an issue binding (for any issue with CN 7208 51 20 / TR)
//   evidence-KAN-2-coffee.json        valid signed EUDR evidence (DDS reference + plot geolocation), no emissions
//   evidence-KAN-3-aluminium.json     valid signed CBAM evidence for the KAN-3 test issue (attachment flow, key revocation test)
//   private/*.key                     PRIVATE KEYS - git-ignored, never commit, never upload
//
// Everything here is fictional: suppliers, installations, verifiers, DDS references and coordinates are made up.
import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ed, toHex, fromHex, toBase64 } from '../src/lib/crypto.js';
import { evidenceDigest, signingMessage, EVIDENCE_FORMAT, verifyEvidence, makeRegistryEntry } from '../src/lib/evidence.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'demo');
const priv = join(root, 'private');
mkdirSync(priv, { recursive: true });
const rotate = process.argv.includes('--new');
const issueArg = process.argv.indexOf('--issue');
const ISSUE = issueArg > -1 ? String(process.argv[issueArg + 1] || '') : 'KAN-1';
if (!/^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/.test(ISSUE)) throw new Error(`Invalid issue key: ${ISSUE}`);

function loadOrCreate(name) {
  const file = join(priv, `${name}.ed25519.key`);
  if (!rotate && existsSync(file)) return fromHex(readFileSync(file, 'utf8').trim());
  const sk = ed.utils.randomSecretKey();
  writeFileSync(file, `${toHex(sk)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return sk;
}

const sign = (payload, sk, keyId) => {
  const digest = evidenceDigest(payload);
  return { format: EVIDENCE_FORMAT, keyId, payload, digest, signature: toBase64(ed.sign(signingMessage(digest), sk)) };
};
const write = (name, obj) => writeFileSync(join(root, name), `${JSON.stringify(obj, null, 2)}\n`);

const steelSk = loadOrCreate('demo-anatolia-steel');
const coffeeSk = loadOrCreate('demo-cerrado-coffee');
const aluSk = loadOrCreate('demo-ege-aluminium');
const strangerSk = ed.utils.randomSecretKey(); // never saved

const keys = [
  makeRegistryEntry({ keyId: 'demo-anatolia-steel-2026', supplierId: 'demo-anatolia-steel', supplierName: 'Anatolia Demo Steel (FICTIONAL)', publicKey: toHex(ed.getPublicKey(steelSk)) }, '2026-12-04T00:00:00Z'),
  makeRegistryEntry({ keyId: 'demo-cerrado-coffee-2026', supplierId: 'demo-cerrado-coffee', supplierName: 'Cerrado Demo Coffee (FICTIONAL)', publicKey: toHex(ed.getPublicKey(coffeeSk)) }, '2026-12-04T00:00:00Z'),
  makeRegistryEntry({ keyId: 'demo-ege-aluminium-2026', supplierId: 'demo-ege-aluminium', supplierName: 'Ege Demo Aluminium (FICTIONAL)', publicKey: toHex(ed.getPublicKey(aluSk)) }, '2026-12-04T00:00:00Z'),
];
write('supplier-keys.json', { note: 'FICTIONAL demo keys. Register each entry in the CBAMVault panel (Registered supplier keys).', keys: keys.map(({ keyId, supplierId, supplierName, publicKey }) => ({ keyId, supplierId, supplierName, publicKey })) });

const steel = {
  fictional: true,
  supplierId: 'demo-anatolia-steel',
  supplierName: 'Anatolia Demo Steel (FICTIONAL)',
  installation: 'DEMO-INSTALLATION-001 (fictional, BF/BOF)',
  issueKey: ISSUE,
  cnCode: '72085120',
  originCountry: 'TR',
  actualEmissions: 1.85,
  unit: 'tCO2e per tonne of good (specific embedded emissions, direct + indirect)',
  reportingPeriod: '2026',
  verifier: 'Example Verification Body (FICTIONAL)',
  validFrom: '2026-01-01',
  validUntil: '2027-06-30',
  issuedAt: '2026-12-04T09:00:00Z',
};
const valid = sign(steel, steelSk, keys[0].keyId);
write('evidence-KAN-1.json', valid);
const { issueKey: _unbound, ...anyIssue } = steel;
write('evidence-steel-any-issue.json', sign(anyIssue, steelSk, keys[0].keyId));
write('evidence-KAN-1-tampered.json', { ...valid, payload: { ...steel, actualEmissions: 0.95 } });
const forgedPayload = { ...steel, actualEmissions: 0.95 };
write('evidence-KAN-1-forged.json', { ...valid, payload: forgedPayload, digest: evidenceDigest(forgedPayload) });
write('evidence-KAN-1-expired.json', sign({ ...steel, validFrom: '2025-01-01', validUntil: '2025-12-31', reportingPeriod: '2025' }, steelSk, keys[0].keyId));
write('evidence-KAN-1-wrong-key.json', sign(steel, strangerSk, keys[0].keyId));

const coffee = {
  fictional: true,
  supplierId: 'demo-cerrado-coffee',
  supplierName: 'Cerrado Demo Coffee (FICTIONAL)',
  issueKey: 'KAN-2',
  cnCode: '09011100',
  originCountry: 'BR',
  eudr: {
    ddsReference: 'DEMO-DDS-2026-000001 (FICTIONAL)',
    geolocation: { type: 'Polygon', coordinates: [[[-47.0001, -18.0001], [-46.9990, -18.0001], [-46.9990, -17.9990], [-47.0001, -17.9990], [-47.0001, -18.0001]]] },
    harvestPeriod: '2026-05/2026-08',
    deforestationFreeSince: '2020-12-31',
  },
  validFrom: '2026-06-01',
  validUntil: '2027-12-31',
  issuedAt: '2026-12-04T09:00:00Z',
};
write('evidence-KAN-2-coffee.json', sign(coffee, coffeeSk, keys[1].keyId));

const aluminium = {
  fictional: true,
  supplierId: 'demo-ege-aluminium',
  supplierName: 'Ege Demo Aluminium (FICTIONAL)',
  installation: 'DEMO-INSTALLATION-003 (fictional, primary smelter)',
  issueKey: 'KAN-3',
  cnCode: '76011090',
  originCountry: 'TR',
  actualEmissions: 1.2,
  unit: 'tCO2e per tonne of good (specific embedded emissions)',
  reportingPeriod: '2026',
  verifier: 'Example Verification Body (FICTIONAL)',
  validFrom: '2026-01-01',
  validUntil: '2027-06-30',
  issuedAt: '2026-12-04T09:00:00Z',
};
write('evidence-KAN-3-aluminium.json', sign(aluminium, aluSk, keys[2].keyId));

// Self-check against the same verifier the app runs.
const registry = { keys };
const asOf = '2026-12-04';
const check = (file, expect) => {
  const r = verifyEvidence(JSON.parse(readFileSync(join(root, file), 'utf8')), { registry, asOf, expect });
  console.log(`${file.padEnd(32)} ${r.status.padEnd(9)} ${r.code}`);
};
const kan1 = { cnCode: '7208 51 20', originCountry: 'TR', issueKey: ISSUE };
['evidence-KAN-1.json', 'evidence-steel-any-issue.json', 'evidence-KAN-1-tampered.json', 'evidence-KAN-1-forged.json', 'evidence-KAN-1-expired.json', 'evidence-KAN-1-wrong-key.json'].forEach((f) => check(f, kan1));
check('evidence-KAN-2-coffee.json', { cnCode: '0901 11 00', originCountry: 'Brazil', issueKey: 'KAN-2' });
check('evidence-KAN-3-aluminium.json', { cnCode: '7601 10 90', originCountry: 'TR', issueKey: 'KAN-3' });
console.log(`\nPublic keys: demo/supplier-keys.json\nPrivate keys: demo/private/ (git-ignored; do not commit or share)`);
