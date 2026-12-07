// "Cut our CBAM bill" demo scenario, shared by test/wow.test.js and scripts/demo-harness.mjs.
// Everything is FICTIONAL: suppliers, installations, keys and emissions values are made up for the demo.
// Keys are generated fresh per run (Ed25519, @noble/ed25519); the public keys are registered in the fake app
// storage exactly as the panel's "Register key" stores them, the private keys stay in this process.
import { ed, toHex, toBase64 } from '../../src/lib/crypto.js';
import { evidenceDigest, signingMessage, EVIDENCE_FORMAT, makeRegistryEntry } from '../../src/lib/evidence.js';
import { evidenceFileName } from '../../src/lib/request.js';
import { reset, addIssue, attach, getIssue } from './jira.mjs';

export const PROJECT = 'KAN';
export const JQL = `project = ${PROJECT}`;
export const DEMO_JQL = `project = ${PROJECT} AND issuetype not in subTaskIssueTypes()`;

export const SUPPLIERS = {
  steel: { keyId: 'demo-anatolia-steel-2026', supplierId: 'demo-anatolia-steel', supplierName: 'Anatolia Demo Steel (FICTIONAL)', installation: 'DEMO-STEEL-01 (fictional, BF/BOF + EAF)' },
  alu: { keyId: 'demo-ege-aluminium-2026', supplierId: 'demo-ege-aluminium', supplierName: 'Ege Demo Aluminium (FICTIONAL)', installation: 'DEMO-ALU-01 (fictional smelter)' },
  cement: { keyId: 'demo-marmara-cement-2026', supplierId: 'demo-marmara-cement', supplierName: 'Marmara Demo Cement (FICTIONAL)', installation: 'DEMO-CEM-01 (fictional kiln)' },
};

// One row per shipment issue. `actual` = the emissions the supplier will sign (tCO2e/t, fictional).
// `signed: true` = signed evidence was already on the issue before the demo starts.
export const SHIPMENTS = [
  { s: 'steel', goods: 'Hot-rolled coil', cn: '7208 51 20', t: 100, actual: 1.85, signed: true },
  { s: 'steel', goods: 'Coated flat steel', cn: '7210 49 00', t: 250, actual: 1.72 },
  { s: 'steel', goods: 'Rebar', cn: '7214 20 00', t: 400, actual: 1.45 },
  { s: 'steel', goods: 'Billets', cn: '7207 11 11', t: 300, actual: 1.6 },
  { s: 'alu', goods: 'Primary aluminium ingot', cn: '7601 10 00', t: 120, actual: 1.2, signed: true },
  { s: 'alu', goods: 'Aluminium plate', cn: '7606 12 99', t: 80, actual: 2.1 },
  { s: 'alu', goods: 'Primary aluminium ingot', cn: '7601 10 00', t: 200, actual: 1.25 },
  { s: 'cement', goods: 'Portland cement', cn: '2523 29 00', t: 400, actual: 0.79 },
  { s: 'cement', goods: 'Portland cement', cn: '2523 29 00', t: 650, actual: 0.81 },
  { s: 'steel', goods: 'Hot-rolled coil', cn: '7208 51 20', t: 180, actual: 1.85, signed: true },
];

// Order in which suppliers answer during the demo. `tamper` = the file is edited after signing (lower emissions).
export const ARRIVALS = [
  { index: 2 }, // rebar (400 t): the largest steel shipment answers first
  { index: 5, tamper: true }, // aluminium plate: someone lowered 2.1 to 0.9 after signing -> DIGEST_MISMATCH
  { index: 1 },
  { index: 7 },
  { index: 3 },
  { index: 6 },
  // index 8 (650 t cement) never answers: the request stays open
];

const keys = new Map();
const keyFor = (s) => {
  if (!keys.has(s)) { const sk = ed.utils.randomSecretKey(); keys.set(s, { sk, pk: toHex(ed.getPublicKey(sk)) }); }
  return keys.get(s);
};

/** Signed compass-evidence/v1 envelope, exactly the format the carbon passport page produces. */
export function signEvidence(shipment, issueKey, opts = {}) {
  return signWith(keyFor(shipment.s).sk, shipment, issueKey, opts);
}

/** Same as signEvidence with an explicit private key (scripts/live-demo.mjs keeps its keys in demo/private). */
export function signWith(secretKey, shipment, issueKey, { tamper = false } = {}) {
  const sup = SUPPLIERS[shipment.s];
  const payload = {
    fictional: true,
    supplierId: sup.supplierId,
    supplierName: sup.supplierName,
    installation: sup.installation,
    issueKey,
    cnCode: shipment.cn.replace(/\s/g, ''),
    originCountry: 'TR',
    actualEmissions: shipment.actual,
    unit: 'tCO2e per tonne of good (specific embedded emissions, direct + indirect)',
    reportingPeriod: '2026',
    verifier: 'Example Verification Body (FICTIONAL)',
    validFrom: '2026-01-01',
    validUntil: '2027-12-31',
  };
  const digest = evidenceDigest(payload);
  const env = { format: EVIDENCE_FORMAT, keyId: sup.keyId, payload, digest, signature: toBase64(ed.sign(signingMessage(digest), secretKey)) };
  if (tamper) env.payload = { ...payload, actualEmissions: 0.9 }; // edited after signing; digest and signature untouched
  return env;
}

/** Fresh fake Jira + app storage with the 12 demo issues and the three registered supplier keys. */
export async function seed() {
  reset();
  keys.clear();
  const { kvs } = await import('@forge/kvs');
  await kvs.set(`registry#${PROJECT}`, { version: 1, keys: Object.values(SUPPLIERS).map((sup) => ({ ...makeRegistryEntry({ ...sup, publicKey: keyFor(Object.keys(SUPPLIERS).find((k) => SUPPLIERS[k] === sup)).pk }), addedBy: 'demo-admin' })) });
  const issueKeys = [];
  for (const sh of SHIPMENTS) {
    const sup = SUPPLIERS[sh.s];
    const key = addIssue({
      project: PROJECT,
      summary: `[Demo] ${sh.goods} - ${sup.supplierName}`,
      description: [`Supplier: ${sup.supplierName}`, `CN: ${sh.cn}`, 'Origin: TR', `Tonnes: ${sh.t}`, 'Year: 2026', 'Quarter: 3'].join('\n'),
    });
    issueKeys.push(key);
    if (sh.signed) getIssue(key).properties['compass-supplier-evidence'] = signEvidence(sh, key);
  }
  issueKeys.push(addIssue({ project: PROJECT, summary: '[Demo] Green coffee - Cerrado Demo Coffee (FICTIONAL)', description: 'Supplier: Cerrado Demo Coffee (FICTIONAL)\nCN: 0901 11 00\nOrigin: Brazil\nTonnes: 20' }));
  issueKeys.push(addIssue({ project: PROJECT, summary: '[Demo] Q4 supplier review meeting notes', description: 'Agenda only, no shipment data.' }));
  return issueKeys;
}

/**
 * The supplier answers request `arrival`: signs evidence for its shipment and attaches the file to the request
 * sub-task it received (as the signing instructions say). Returns the attachment and the sub-task key.
 */
export function supplierAnswers(issueKeys, arrival) {
  const sh = SHIPMENTS[arrival.index];
  const issueKey = issueKeys[arrival.index];
  const request = getIssue(issueKey).properties['compass-evidence-request'];
  if (!request) throw new Error(`no evidence request on ${issueKey}`);
  const target = request.subtaskKey || issueKey;
  const env = signEvidence(sh, issueKey, { tamper: !!arrival.tamper });
  const file = attach(target, evidenceFileName(SUPPLIERS[sh.s].supplierName), JSON.stringify(env, null, 2));
  return { issueKey, target, file, tampered: !!arrival.tamper };
}
