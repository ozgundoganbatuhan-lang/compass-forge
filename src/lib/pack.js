// Audit pack: the CBAM quarter report in a form anyone can re-check WITHOUT Jira and without trusting CBAMVault.
//
// For every shipment row of the report the pack carries the raw material the number was computed from: the shipment
// inputs, the supplier's signed evidence envelope as stored on the issue, the audit chain and its anchor, plus the
// project's public supplier keys (with fingerprints) and the figures the report showed. verifyPack() re-runs the same
// open-source checks offline: Ed25519 signature + digest + binding of each evidence file, the SHA-256 audit chain
// against its anchor, and the CBAM engine on the basis the evidence allows, and compares every result with what the
// report claimed. Used by the static verifier page (verifier/), `node scripts/verify-pack.mjs` and the tests.
//
// Trust model, honestly: the pack proves internal consistency (signatures, chains and euro figures agree with the
// open engine). Which public key belongs to which supplier is still the importer's claim: compare each fingerprint
// with the one the supplier publishes (the carbon passport prints it as a QR code). The pack digest detects edits in
// transit; it is not a signature by the importer.
import { canonicalJson, sha256Hex } from './crypto.js';
import { verifyEvidence, applyEvidence, normaliseRegistry } from './evidence.js';
import { verifyChain } from './audit.js';
import { supplierCheck } from './supplier.js';
import { sanitizeInputs } from './validate.js';

export const PACK_FORMAT = 'cbamvault-audit-pack/v1';
export const PACK_MAX_SHIPMENTS = 100;
export const PACK_MAX_BYTES = 4_000_000;

const round2 = (n) => Math.round(Number(n) * 100) / 100;
/** Same whitelist and bounds as every other input path (src/lib/validate.js); the issue key travels separately. */
const pickInputs = (i) => { const { issueKey, ...rest } = sanitizeInputs(i && typeof i === 'object' ? i : {}).inputs; return rest; };

export const packDigest = (body) => `sha256:${sha256Hex(canonicalJson(body))}`;

/**
 * @param {{ projectKey: string, filters?: object, generatedAt?: string, registry: object,
 *           shipments: { issueKey: string, inputs: object, evidence: object|null, chain: object|null, anchor: object|null,
 *                        reported: { basis: string, evidenceStatus: string, evidenceCode: string|null, chainStatus: string,
 *                                    certificates: number|null, costEur: number|null } }[] }} args
 */
export function buildPack({ projectKey, filters = {}, generatedAt = new Date().toISOString(), registry, shipments }) {
  const reg = normaliseRegistry(registry);
  const body = {
    format: PACK_FORMAT,
    projectKey,
    generatedAt,
    filters,
    engine: 'CBAMVault deterministic engine (src/lib), MIT; EU default values: Implementing Regulation 2025/2621 as replaced by 2026/1740; benchmarks: 2025/2620',
    trustNote: 'Compare every supplier key fingerprint with the one the supplier publishes before trusting a verified result.',
    supplierKeys: reg.keys.map(({ keyId, supplierId, supplierName, publicKey, fingerprint, revoked }) => ({ keyId, supplierId, supplierName, publicKey, fingerprint, revoked })),
    shipments: shipments.slice(0, PACK_MAX_SHIPMENTS).map((s) => ({
      issueKey: s.issueKey,
      inputs: pickInputs(s.inputs),
      evidence: s.evidence ?? null,
      chain: s.chain ?? null,
      anchor: s.anchor ?? null,
      reported: {
        basis: s.reported.basis,
        evidenceStatus: s.reported.evidenceStatus,
        evidenceCode: s.reported.evidenceCode ?? null,
        chainStatus: s.reported.chainStatus,
        certificates: s.reported.certificates ?? null,
        costEur: s.reported.costEur ?? null,
      },
    })),
  };
  const totalEur = round2(body.shipments.reduce((t, s) => t + (Number(s.reported.costEur) || 0), 0));
  body.reportedTotalEur = totalEur;
  return { ...body, packDigest: packDigest(body) };
}

/** Evidence status as the report classifies it (kept local so the verifier bundle stays small). */
const evidenceClass = (e) => {
  if (!e || e.status === 'missing') return 'unsigned';
  if (e.status === 'verified') return 'verified';
  if (e.code === 'DIGEST_MISMATCH' || e.code === 'BAD_SIGNATURE') return 'tampered';
  if (e.code === 'EXPIRED') return 'expired';
  return 'invalid';
};

/**
 * Re-checks a pack offline. Never throws on bad input; returns { ok, problems, shipments, totals }.
 * @param {unknown} raw pack object or JSON string (untrusted)
 */
export function verifyPack(raw) {
  let pack = raw;
  if (typeof raw === 'string') {
    if (raw.length > PACK_MAX_BYTES) return { ok: false, problems: [`pack larger than ${PACK_MAX_BYTES} bytes`], shipments: [] };
    try { pack = JSON.parse(raw); } catch { return { ok: false, problems: ['not valid JSON'], shipments: [] }; }
  }
  if (!pack || typeof pack !== 'object' || pack.format !== PACK_FORMAT || !Array.isArray(pack.shipments)) {
    return { ok: false, problems: [`not a ${PACK_FORMAT} file`], shipments: [] };
  }
  if (pack.shipments.length > PACK_MAX_SHIPMENTS) return { ok: false, problems: [`more than ${PACK_MAX_SHIPMENTS} shipments`], shipments: [] };
  const problems = [];
  const { packDigest: claimed, ...body } = pack;
  const digestOk = claimed === packDigest(body);
  if (!digestOk) problems.push('pack digest does not match its content (edited after export)');
  const registry = normaliseRegistry({ keys: Array.isArray(pack.supplierKeys) ? pack.supplierKeys : [] });
  for (const k of pack.supplierKeys || []) {
    const n = registry.keys.find((x) => x.keyId === k.keyId);
    if (n && k.fingerprint && n.fingerprint !== k.fingerprint) problems.push(`key ${k.keyId}: listed fingerprint ${k.fingerprint} is not the fingerprint of its public key (${n.fingerprint})`);
  }
  const strict = registry.keys.length > 0;
  const asOf = typeof pack.generatedAt === 'string' ? pack.generatedAt : undefined;
  const shipments = pack.shipments.map((s) => {
    const issueKey = String(s?.issueKey ?? '');
    const inputs = pickInputs(s?.inputs);
    const rep = s?.reported || {};
    const evidence = verifyEvidence(s?.evidence ?? null, { registry, asOf, expect: { cnCode: inputs.cnCode, originCountry: inputs.originCountry, issueKey } });
    const { inputs: effective, basis } = applyEvidence(inputs, evidence, { strict });
    const r = supplierCheck(effective);
    const cbam = r.cbam && r.cbam.ok ? r.cbam : null;
    const costEur = cbam ? cbam.costEur ?? 0 : null;
    const chain = verifyChain(s?.chain ?? null, { anchor: s?.anchor ?? null, issueKey });
    const recomputed = { basis: basis.source, evidenceStatus: evidenceClass(evidence), evidenceCode: evidence.code || null, chainStatus: chain.status, certificates: cbam ? cbam.certificates : null, costEur };
    const mismatches = [];
    if (recomputed.evidenceStatus !== rep.evidenceStatus) mismatches.push(`evidence: report says ${rep.evidenceStatus}, recheck gives ${recomputed.evidenceStatus}${evidence.code ? ` (${evidence.code})` : ''}`);
    if (recomputed.basis !== rep.basis) mismatches.push(`emissions basis: report says ${rep.basis}, recheck gives ${recomputed.basis}`);
    if (recomputed.chainStatus !== rep.chainStatus) mismatches.push(`audit chain: report says ${rep.chainStatus}, recheck gives ${recomputed.chainStatus}`);
    if ((costEur === null) !== (rep.costEur === null || rep.costEur === undefined) || (costEur !== null && round2(costEur) !== round2(rep.costEur))) {
      mismatches.push(`CBAM cost: report says €${rep.costEur ?? '–'}, the engine gives €${costEur ?? '–'}`);
    }
    const key = evidence.keyId ? registry.keys.find((k) => k.keyId === evidence.keyId) : null;
    return {
      issueKey, reported: rep, recomputed, consistent: mismatches.length === 0, mismatches,
      evidenceReason: evidence.reason, digest: evidence.digest || null,
      key: key ? { keyId: key.keyId, supplierName: key.supplierName, fingerprint: key.fingerprint, revoked: key.revoked } : null,
      chainLength: chain.length || 0,
    };
  });
  const inconsistent = shipments.filter((x) => !x.consistent).length;
  if (inconsistent) problems.push(`${inconsistent} of ${shipments.length} shipment(s) do not match the report`);
  const recomputedTotal = round2(shipments.reduce((t, x) => t + (Number(x.recomputed.costEur) || 0), 0));
  if (round2(pack.reportedTotalEur) !== recomputedTotal) problems.push(`total: report says €${pack.reportedTotalEur}, recheck gives €${recomputedTotal}`);
  return {
    ok: problems.length === 0,
    problems,
    digestOk,
    projectKey: pack.projectKey,
    generatedAt: pack.generatedAt,
    keys: registry.keys.map(({ keyId, supplierName, fingerprint, revoked }) => ({ keyId, supplierName, fingerprint, revoked })),
    shipments,
    totals: {
      shipments: shipments.length,
      consistent: shipments.length - inconsistent,
      reportedEur: round2(pack.reportedTotalEur),
      recomputedEur: recomputedTotal,
      signed: shipments.filter((x) => x.recomputed.basis === 'signed-evidence').length,
      chainsIntact: shipments.filter((x) => x.recomputed.chainStatus === 'intact').length,
    },
  };
}
