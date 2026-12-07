// Signed supplier evidence (compass-evidence/v1): a supplier signs its CBAM emissions / EUDR due-diligence data with
// Ed25519; the importer registers the supplier's public key; CBAMVault verifies before trusting any number.
//
// Envelope:
//   { "format": "compass-evidence/v1", "keyId": "...", "payload": {...},
//     "digest": "sha256:<hex of canonical JSON of payload>", "signature": "<base64 Ed25519 over 'compass-evidence/v1\n' + digest>" }
import { canonicalJson, sha256Hex, utf8, decodeBytes, ed25519Verify, toHex } from './crypto.js';
import { parseUntrustedJson, LIMITS } from './validate.js';
import { normaliseCn } from './cbam.js';
import { canonicalCountry } from './countries.js';

export const EVIDENCE_FORMAT = 'compass-evidence/v1';

export const evidenceDigest = (payload) => `sha256:${sha256Hex(canonicalJson(payload))}`;
export const signingMessage = (digest) => utf8(`${EVIDENCE_FORMAT}\n${digest}`);

export const REASONS = {
  EVIDENCE_MISSING: 'No signed supplier evidence is attached to this issue.',
  NO_REGISTRY: 'No supplier public keys are registered for this project, so evidence cannot be verified.',
  MALFORMED: 'Evidence is not a valid compass-evidence/v1 document.',
  TOO_LARGE: 'Evidence document exceeds the size limit.',
  TOO_COMPLEX: 'Evidence document is nested too deeply or has too many fields.',
  FORBIDDEN_KEY: 'Evidence document contains a forbidden key (prototype pollution attempt).',
  UNKNOWN_KEY: 'Evidence is signed with a key that is not registered for this project.',
  KEY_REVOKED: 'The supplier key that signed this evidence has been revoked.',
  DIGEST_MISMATCH: 'Evidence payload does not match its SHA-256 digest: the data was changed after signing.',
  BAD_SIGNATURE: 'Ed25519 signature does not verify against the registered supplier key.',
  SUPPLIER_MISMATCH: 'Evidence payload names a different supplier than the registered key.',
  NOT_YET_VALID: 'Evidence is not valid yet (validFrom is in the future).',
  EXPIRED: 'Evidence has expired (validUntil is in the past).',
  CN_MISMATCH: 'Evidence covers a different CN code than this shipment.',
  ORIGIN_MISMATCH: 'Evidence covers a different country of origin than this shipment.',
  ISSUE_MISMATCH: 'Evidence is bound to a different Jira issue.',
  BAD_EMISSIONS: 'Evidence emissions value is missing or outside 0-100 tCO2e/t.',
};

export const UNBOUND_NOTE = 'not bound, reusable across issues';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** Validates and normalises a supplier key registry ({ keys: [{ keyId, supplierId, supplierName, publicKey, revoked }] }). */
export function normaliseRegistry(raw) {
  const keys = [];
  for (const k of (raw && Array.isArray(raw.keys) ? raw.keys : []).slice(0, LIMITS.registryKeys)) {
    if (!k || typeof k !== 'object') continue;
    if (typeof k.keyId !== 'string' || !/^[A-Za-z0-9._:-]{3,64}$/.test(k.keyId)) continue;
    try { decodeBytes(k.publicKey, 32); } catch { continue; }
    keys.push({
      keyId: k.keyId,
      supplierId: String(k.supplierId || '').slice(0, 64),
      supplierName: String(k.supplierName || '').slice(0, 120),
      publicKey: String(k.publicKey).trim(),
      fingerprint: `sha256:${sha256Hex(decodeBytes(k.publicKey, 32)).slice(0, 16)}`,
      revoked: k.revoked === true,
      addedAt: typeof k.addedAt === 'string' ? k.addedAt.slice(0, 30) : undefined,
    });
  }
  return { version: 1, keys };
}

/** Builds a registry entry; throws a readable error for an invalid key. */
export function makeRegistryEntry({ keyId, supplierId, supplierName, publicKey }, addedAt = new Date().toISOString()) {
  if (typeof keyId !== 'string' || !/^[A-Za-z0-9._:-]{3,64}$/.test(keyId)) throw new Error('Key ID must be 3-64 characters: letters, digits, . _ : -');
  if (typeof supplierId !== 'string' || !/^[A-Za-z0-9._:-]{2,64}$/.test(supplierId)) throw new Error('Supplier ID must be 2-64 characters: letters, digits, . _ : -');
  try { decodeBytes(publicKey, 32); } catch { throw new Error('Public key must be a 32-byte Ed25519 key in hex (64 chars) or base64.'); }
  return { keyId, supplierId, supplierName: String(supplierName || supplierId).slice(0, 120), publicKey: String(publicKey).trim(), revoked: false, addedAt };
}

const fail = (code, checks, extra = {}) => ({ status: code === 'EVIDENCE_MISSING' ? 'missing' : 'invalid', code, reason: REASONS[code], checks, ...extra });

/**
 * Verifies a signed evidence document. Pure and deterministic given `asOf`.
 * @param {unknown} evidence envelope object or JSON string (untrusted)
 * @param {{ registry?: object, asOf?: string|Date, expect?: { cnCode?: string, originCountry?: string, issueKey?: string } }} opts
 * @returns {{ status: 'verified'|'invalid'|'missing', code: string, reason: string, checks: {name: string, ok: boolean, detail?: string}[], keyId?: string, digest?: string, data?: object }}
 */
export function verifyEvidence(evidence, { registry, asOf = new Date(), expect = {} } = {}) {
  const checks = [];
  if (evidence === undefined || evidence === null || evidence === '') return fail('EVIDENCE_MISSING', checks);

  const parsed = parseUntrustedJson(evidence);
  checks.push({ name: 'size & structure', ok: parsed.ok, detail: parsed.ok ? `<= ${LIMITS.evidenceBytes} bytes, no forbidden keys` : parsed.reason });
  if (!parsed.ok) return fail(parsed.code, checks);
  const env = parsed.value;
  const okShape = env && typeof env === 'object' && !Array.isArray(env) && env.format === EVIDENCE_FORMAT
    && typeof env.keyId === 'string' && env.payload && typeof env.payload === 'object' && !Array.isArray(env.payload)
    && typeof env.digest === 'string' && typeof env.signature === 'string';
  checks.push({ name: 'format', ok: !!okShape, detail: okShape ? EVIDENCE_FORMAT : 'expected format, keyId, payload, digest, signature' });
  if (!okShape) return fail('MALFORMED', checks);
  const { payload } = env;
  const base = { keyId: env.keyId, digest: env.digest };

  const reg = normaliseRegistry(registry);
  if (!reg.keys.length) return fail('NO_REGISTRY', checks, base);
  const key = reg.keys.find((k) => k.keyId === env.keyId);
  checks.push({ name: 'registered key', ok: !!key && !key.revoked, detail: key ? `${key.keyId} (${key.supplierName}, ${key.fingerprint})${key.revoked ? ' REVOKED' : ''}` : `${env.keyId} not registered` });
  if (!key) return fail('UNKNOWN_KEY', checks, base);
  if (key.revoked) return fail('KEY_REVOKED', checks, base);

  let recomputed;
  try { recomputed = evidenceDigest(payload); } catch { return fail('MALFORMED', checks, base); }
  const digestOk = recomputed === env.digest;
  checks.push({ name: 'SHA-256 digest', ok: digestOk, detail: digestOk ? recomputed : `stated ${env.digest.slice(0, 23)}..., computed ${recomputed.slice(0, 23)}...` });
  if (!digestOk) return fail('DIGEST_MISMATCH', checks, base);

  let sigOk = false;
  try { sigOk = ed25519Verify(decodeBytes(env.signature, 64), signingMessage(env.digest), decodeBytes(key.publicKey, 32)); } catch { sigOk = false; }
  checks.push({ name: 'Ed25519 signature', ok: sigOk, detail: sigOk ? `valid for ${key.keyId}` : 'does not verify' });
  if (!sigOk) return fail('BAD_SIGNATURE', checks, base);

  if (key.supplierId && payload.supplierId !== key.supplierId) {
    checks.push({ name: 'supplier identity', ok: false, detail: `payload ${String(payload.supplierId)} vs key ${key.supplierId}` });
    return fail('SUPPLIER_MISMATCH', checks, base);
  }
  checks.push({ name: 'supplier identity', ok: true, detail: key.supplierId || 'n/a' });

  const today = day(asOf);
  const from = DATE.test(String(payload.validFrom)) ? payload.validFrom : null;
  const until = DATE.test(String(payload.validUntil)) ? payload.validUntil : null;
  if (!from || !until) { checks.push({ name: 'validity period', ok: false, detail: 'validFrom / validUntil must be YYYY-MM-DD' }); return fail('MALFORMED', checks, base); }
  if (today < from) { checks.push({ name: 'validity period', ok: false, detail: `${from} to ${until}, today ${today}` }); return fail('NOT_YET_VALID', checks, base); }
  if (today > until) { checks.push({ name: 'validity period', ok: false, detail: `${from} to ${until}, today ${today}` }); return fail('EXPIRED', checks, base); }
  checks.push({ name: 'validity period', ok: true, detail: `${from} to ${until}` });

  // Binding to this shipment: CN code (prefix match either way, >= 4 digits), origin country, optional issue key.
  if (expect.issueKey && payload.issueKey && payload.issueKey !== expect.issueKey) {
    checks.push({ name: 'issue binding', ok: false, detail: `${payload.issueKey} vs ${expect.issueKey}` });
    return fail('ISSUE_MISMATCH', checks, base);
  }
  // Evidence without an issueKey is valid for ANY issue with the same CN code and origin. That is allowed (one
  // installation-level statement can cover many shipments) but it is said out loud, never implied to be bound.
  const boundToIssue = typeof payload.issueKey === 'string' && payload.issueKey.length > 0;
  checks.push({ name: 'issue binding', ok: true, detail: boundToIssue ? `bound to ${payload.issueKey}` : UNBOUND_NOTE });
  const evCn = payload.cnCode ? normaliseCn(String(payload.cnCode)) : '';
  if (expect.cnCode) {
    const shipCn = normaliseCn(String(expect.cnCode));
    const cnOk = evCn.length >= 4 && (shipCn.startsWith(evCn) || evCn.startsWith(shipCn));
    checks.push({ name: 'CN code binding', ok: cnOk, detail: `evidence ${evCn || 'none'} / shipment ${shipCn}` });
    if (!cnOk) return fail('CN_MISMATCH', checks, base);
  }
  if (expect.originCountry) {
    const a = canonicalCountry(String(payload.originCountry || ''));
    const b = canonicalCountry(String(expect.originCountry));
    const oOk = !!a && a === b;
    checks.push({ name: 'origin binding', ok: oOk, detail: `evidence ${a || payload.originCountry || 'none'} / shipment ${b || expect.originCountry}` });
    if (!oOk) return fail('ORIGIN_MISMATCH', checks, base);
  }

  const e = payload.actualEmissions;
  const emissions = typeof e === 'number' && Number.isFinite(e) && e >= 0 && e <= 100 ? e : null;
  const eudr = payload.eudr && typeof payload.eudr === 'object' ? payload.eudr : null;
  if (emissions === null && !eudr) { checks.push({ name: 'evidence content', ok: false, detail: 'no actualEmissions and no eudr block' }); return fail('BAD_EMISSIONS', checks, base); }
  checks.push({ name: 'evidence content', ok: true, detail: [emissions !== null ? `${emissions} tCO2e/t` : null, eudr ? 'EUDR due diligence' : null].filter(Boolean).join(' + ') });

  const geo = eudr && eudr.geolocation && typeof eudr.geolocation === 'object' ? eudr.geolocation : null;
  return {
    status: 'verified',
    code: 'VERIFIED',
    reason: `Signed by ${key.supplierName} (${key.keyId}), digest and signature verified, valid until ${until}.`,
    checks,
    ...base,
    boundToIssue,
    warnings: boundToIssue ? [] : [`This evidence is ${UNBOUND_NOTE}: the supplier did not sign an issue key, so the same file verifies on any shipment with this CN code and origin.`],
    data: {
      supplierId: payload.supplierId,
      supplierName: typeof payload.supplierName === 'string' ? payload.supplierName.slice(0, 120) : key.supplierName,
      installation: typeof payload.installation === 'string' ? payload.installation.slice(0, 120) : undefined,
      actualEmissions: emissions,
      reportingPeriod: typeof payload.reportingPeriod === 'string' ? payload.reportingPeriod.slice(0, 40) : undefined,
      verifier: typeof payload.verifier === 'string' ? payload.verifier.slice(0, 120) : undefined,
      validFrom: from,
      validUntil: until,
      eudr: eudr ? {
        ddsReference: typeof eudr.ddsReference === 'string' ? eudr.ddsReference.slice(0, 80) : undefined,
        geolocationType: geo && typeof geo.type === 'string' ? geo.type.slice(0, 20) : undefined,
        plots: geo && Array.isArray(geo.coordinates) ? (geo.type === 'Point' ? 1 : geo.coordinates.length) : 0,
      } : undefined,
    },
  };
}

/**
 * Decides which emissions feed the (unchanged) deterministic CBAM engine.
 * - verified signed evidence with emissions -> actual emissions from the evidence
 * - evidence present but invalid            -> EU default values (any typed "actual" value is ignored)
 * - no evidence, strict project (keys registered) -> EU default values
 * - no evidence, no key registry (legacy)   -> a typed value is used but labelled self-declared, unsigned
 * @returns {{ inputs: object, basis: { source: 'signed-evidence'|'eu-default'|'self-declared', reason: string } }}
 */
export function applyEvidence(inputs, evidenceResult, { strict = false } = {}) {
  const out = { ...inputs };
  const typed = out.actualEmissions;
  const ev = evidenceResult || { status: 'missing', code: 'EVIDENCE_MISSING', reason: REASONS.EVIDENCE_MISSING };
  if (ev.status === 'verified' && ev.data && typeof ev.data.actualEmissions === 'number') {
    out.actualEmissions = ev.data.actualEmissions;
    return { inputs: out, basis: { source: 'signed-evidence', reason: ev.reason } };
  }
  if (ev.status === 'invalid' || strict) {
    delete out.actualEmissions;
    const why = ev.status === 'verified' ? 'Verified evidence carries no emissions value (EUDR only).' : ev.reason;
    return { inputs: out, basis: { source: 'eu-default', reason: `${why} EU default values with mark-up are used${typed !== undefined ? ` (typed value ${typed} tCO2e/t ignored)` : ''}.` } };
  }
  if (typed !== undefined) return { inputs: out, basis: { source: 'self-declared', reason: `Emissions ${typed} tCO2e/t are self-declared and unsigned. Register the supplier key and attach signed evidence to rely on them.` } };
  return { inputs: out, basis: { source: 'eu-default', reason: `${ev.reason} EU default values with mark-up are used.` } };
}

export const shortHash = (h) => (h ? `${String(h).replace(/^sha256:/, '').slice(0, 12)}…` : 'n/a');
export { toHex };
