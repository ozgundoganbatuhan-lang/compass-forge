// Carbon passport core: runs in the supplier's browser (and in Node for the tests). No dependencies, no network.
// Produces the same compass-evidence/v1 envelope that CBAMVault for Jira verifies (src/lib/evidence.js):
//   digest    = "sha256:" + hex(SHA-256(canonical JSON of payload))
//   signature = base64(Ed25519("compass-evidence/v1\n" + digest))
// and, as an interop preview, a W3C Verifiable Credential 2.0 secured with a Data Integrity proof (eddsa-jcs-2022):
//   https://www.w3.org/TR/vc-data-model-2.0/        Verifiable Credentials Data Model v2.0
//   https://www.w3.org/TR/vc-data-integrity/        Verifiable Credential Data Integrity 1.0
//   https://www.w3.org/TR/vc-di-eddsa/#eddsa-jcs-2022   Data Integrity EdDSA Cryptosuites v1.0, eddsa-jcs-2022
//   https://www.rfc-editor.org/rfc/rfc8785          JSON Canonicalization Scheme (JCS)
//   https://w3c-ccg.github.io/did-key-spec/         did:key method (Ed25519 public key as z6Mk…)
const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();

export const EVIDENCE_FORMAT = 'compass-evidence/v1';
export const VC_CONTEXT = 'https://www.w3.org/ns/credentials/v2';
export const SPEC_URLS = {
  vcdm: 'https://www.w3.org/TR/vc-data-model-2.0/',
  dataIntegrity: 'https://www.w3.org/TR/vc-data-integrity/',
  eddsaJcs: 'https://www.w3.org/TR/vc-di-eddsa/#eddsa-jcs-2022',
  jcs: 'https://www.rfc-editor.org/rfc/rfc8785',
  didKey: 'https://w3c-ccg.github.io/did-key-spec/',
};

/** RFC 8785 canonical JSON for the value types used here: keys sorted by UTF-16 code units, no whitespace. Same output as src/lib/crypto.js. */
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('non-finite number in canonical JSON');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  throw new Error(`unsupported type in canonical JSON: ${typeof value}`);
}

// ---------- bytes ----------
export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export function fromHex(hex) {
  if (typeof hex !== 'string' || hex.length % 2 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error('invalid hex');
  return Uint8Array.from(hex.match(/../g) || [], (h) => parseInt(h, 16));
}
export const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
export const fromBase64 = (s) => Uint8Array.from(atob(String(s).trim()), (c) => c.charCodeAt(0));

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = `1${out}`; }
  return out;
}
export function base58Decode(text) {
  let n = 0n;
  for (const c of String(text)) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error('invalid base58');
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
  for (const c of String(text)) { if (c !== '1') break; bytes.unshift(0); }
  return Uint8Array.from(bytes);
}

export const sha256 = async (input) => new Uint8Array(await subtle.digest('SHA-256', typeof input === 'string' ? enc.encode(input) : input));

// ---------- Ed25519 (WebCrypto) ----------
const PKCS8_PREFIX = fromHex('302e020100300506032b657004220420'); // PKCS#8 wrapper of a 32-byte Ed25519 seed (RFC 8410)

/** True when this browser's WebCrypto can generate Ed25519 keys (Chrome 137+, Firefox 129+, Safari 17+). */
export async function ed25519Supported() {
  try { await subtle.generateKey({ name: 'Ed25519' }, false, ['sign']); return true; } catch { return false; }
}

async function keyFromPkcs8(pkcs8) {
  const privateKey = await subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, true, ['sign']);
  const jwk = await subtle.exportKey('jwk', privateKey);
  const publicKey = fromBase64(jwk.x.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(jwk.x.length / 4) * 4, '='));
  return { privateKey, publicKey, pkcs8: new Uint8Array(pkcs8) };
}

export async function generateKey() {
  const pair = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  return keyFromPkcs8(await subtle.exportKey('pkcs8', pair.privateKey));
}

export const keyFromSeed = (seed) => {
  if (seed.length !== 32) throw new Error('Ed25519 seed must be 32 bytes');
  return keyFromPkcs8(Uint8Array.from([...PKCS8_PREFIX, ...seed]));
};

export const sign = async (privateKey, message) => new Uint8Array(await subtle.sign({ name: 'Ed25519' }, privateKey, message));

export async function verify(publicKey, signature, message) {
  try {
    const key = await subtle.importKey('raw', publicKey, { name: 'Ed25519' }, false, ['verify']);
    return await subtle.verify({ name: 'Ed25519' }, key, signature, message);
  } catch { return false; }
}

/** Same fingerprint as the CBAMVault key registry shows: "sha256:" + first 16 hex characters of SHA-256(public key). */
export const fingerprint = async (publicKey) => `sha256:${toHex(await sha256(publicKey)).slice(0, 16)}`;

// ---------- Key file (private, stays with the supplier) and key card (public, goes to the importer) ----------
export const KEY_FILE_FORMAT = 'cbamvault-passport-key/v1';
const ID = /^[A-Za-z0-9._:-]{2,64}$/;
const slug = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');
export const suggestIds = (supplierName, year = new Date().getUTCFullYear()) => { const s = slug(supplierName) || 'supplier'; return { supplierId: s, keyId: `${s}-${year}` }; };

export function checkIdentity({ keyId, supplierId, supplierName }) {
  if (!/^[A-Za-z0-9._:-]{3,64}$/.test(String(keyId || ''))) return 'Key ID must be 3-64 characters: letters, digits, . _ : -';
  if (!ID.test(String(supplierId || ''))) return 'Supplier ID must be 2-64 characters: letters, digits, . _ : -';
  if (!String(supplierName || '').trim()) return 'Supplier name is required.';
  return null;
}

export const exportKeyFile = (key, identity) => ({
  format: KEY_FILE_FORMAT,
  warning: 'PRIVATE KEY. Keep this file secret. Never send it to a customer and never attach it to Jira.',
  keyId: identity.keyId, supplierId: identity.supplierId, supplierName: identity.supplierName,
  publicKey: toHex(key.publicKey),
  privateKeyPkcs8: toBase64(key.pkcs8),
});

export async function importKeyFile(file) {
  if (!file || file.format !== KEY_FILE_FORMAT || typeof file.privateKeyPkcs8 !== 'string') throw new Error(`Not a ${KEY_FILE_FORMAT} file.`);
  const key = await keyFromPkcs8(fromBase64(file.privateKeyPkcs8));
  if (file.publicKey && String(file.publicKey).toLowerCase() !== toHex(key.publicKey)) throw new Error('Key file is inconsistent: the public key does not belong to the private key.');
  return { key, identity: { keyId: file.keyId, supplierId: file.supplierId, supplierName: file.supplierName } };
}

/** What the importer's project administrator registers in Jira (CBAMVault panel, Supplier keys tab). Public data only. */
export async function keyCard(key, identity) {
  return { format: 'cbamvault-key-card/v1', keyId: identity.keyId, supplierId: identity.supplierId, supplierName: identity.supplierName, publicKey: toHex(key.publicKey), fingerprint: await fingerprint(key.publicKey) };
}
/** QR text: the fingerprint to compare by phone or on paper before the key is trusted, plus the key ID it belongs to. */
export const qrText = (card) => `cbamvault-key:${card.keyId}:${card.fingerprint}`;

// ---------- Evidence ----------
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const number = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').trim().replace(',', '.')));

/**
 * Validates the form and builds the payload the supplier signs. Mirrors CBAMVault's own bounds
 * (emissions 0-100 tCO2e/t, CN 4-10 digits, dates YYYY-MM-DD).
 * @returns {{ ok: true, payload: object } | { ok: false, errors: Record<string, string> }}
 */
export function buildPayload(form, identity, issuedAt = new Date()) {
  const errors = {};
  const cn = String(form.cnCode ?? '').replace(/[\s.]/g, '');
  if (!/^\d{4,10}$/.test(cn)) errors.cnCode = 'CN code: 4 to 10 digits, e.g. 7208 51 20.';
  const origin = text(form.originCountry, 60);
  if (!/^[\p{L}' .()/-]{2,60}$/u.test(origin)) errors.originCountry = 'Country of origin: a name or ISO-2 code, e.g. TR.';
  const emissions = number(form.actualEmissions);
  if (!Number.isFinite(emissions) || emissions < 0 || emissions > 100 || String(form.actualEmissions ?? '').trim() === '') errors.actualEmissions = 'Embedded emissions: a number from 0 to 100 tCO2e per tonne.';
  const tonnes = String(form.tonnes ?? '').trim() === '' ? null : number(form.tonnes);
  if (tonnes !== null && !(Number.isFinite(tonnes) && tonnes > 0 && tonnes <= 10_000_000)) errors.tonnes = 'Tonnes: a positive number.';
  const issueKey = text(form.issueKey, 61);
  if (issueKey && !/^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/.test(issueKey)) errors.issueKey = 'Jira issue key looks like TRADE-12 (leave empty for evidence that is not bound to one shipment).';
  for (const f of ['validFrom', 'validUntil']) {
    const d = String(form[f] ?? '');
    if (!DATE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) errors[f] = 'Date as YYYY-MM-DD.';
  }
  if (!errors.validFrom && !errors.validUntil && form.validUntil < form.validFrom) errors.validUntil = 'Valid until must not be before valid from.';
  if (Object.keys(errors).length) return { ok: false, errors };
  const opt = (v, max) => text(v, max) || undefined;
  return {
    ok: true,
    payload: {
      supplierId: identity.supplierId,
      supplierName: text(identity.supplierName, 120),
      installation: opt(form.installation, 120),
      product: opt(form.product, 120),
      issueKey: issueKey || undefined,
      cnCode: cn,
      originCountry: origin,
      tonnes: tonnes ?? undefined,
      actualEmissions: emissions,
      unit: 'tCO2e per tonne of good (specific embedded emissions, direct + indirect)',
      reportingPeriod: opt(form.reportingPeriod, 40),
      verifier: opt(form.verifier, 120),
      validFrom: form.validFrom,
      validUntil: form.validUntil,
      issuedAt: (issuedAt instanceof Date ? issuedAt : new Date(issuedAt)).toISOString(),
    },
  };
}

export const evidenceDigest = async (payload) => `sha256:${toHex(await sha256(canonicalJson(payload)))}`;
export const signingMessage = (digest) => enc.encode(`${EVIDENCE_FORMAT}\n${digest}`);

export async function signEvidence(payload, keyId, privateKey) {
  const clean = JSON.parse(JSON.stringify(payload)); // drops undefined, exactly what the file will contain
  const digest = await evidenceDigest(clean);
  return { format: EVIDENCE_FORMAT, keyId, payload: clean, digest, signature: toBase64(await sign(privateKey, signingMessage(digest))) };
}

/** Local self-check of an envelope against one public key: digest, then signature. CBAMVault does more (registry, dates, CN, origin, issue). */
export async function verifyEvidenceFile(envelope, publicKey) {
  if (!envelope || envelope.format !== EVIDENCE_FORMAT || typeof envelope.payload !== 'object' || typeof envelope.digest !== 'string' || typeof envelope.signature !== 'string') return { ok: false, code: 'MALFORMED' };
  if ((await evidenceDigest(envelope.payload)) !== envelope.digest) return { ok: false, code: 'DIGEST_MISMATCH' };
  let sig;
  try { sig = fromBase64(envelope.signature); } catch { return { ok: false, code: 'BAD_SIGNATURE' }; }
  return (await verify(publicKey, sig, signingMessage(envelope.digest))) ? { ok: true, code: 'VERIFIED' } : { ok: false, code: 'BAD_SIGNATURE' };
}

export const evidenceFileName = (envelope) => `${slug(envelope.payload.supplierName) || 'supplier'}${envelope.payload.issueKey ? `-${String(envelope.payload.issueKey).toLowerCase()}` : ''}.evidence.json`;

// ---------- W3C Verifiable Credential 2.0 view (interop preview) ----------
const ED25519_PUB = [0xed, 0x01]; // multicodec ed25519-pub
export const multikey = (publicKey) => `z${base58Encode(Uint8Array.from([...ED25519_PUB, ...publicKey]))}`;
export const didKey = (publicKey) => `did:key:${multikey(publicKey)}`;
export function publicKeyFromDidUrl(didUrl) {
  const m = /^did:key:(z[1-9A-HJ-NP-Za-km-z]+)(#\1)?$/.exec(String(didUrl));
  if (!m) throw new Error('verificationMethod is not a did:key URL');
  const bytes = base58Decode(m[1].slice(1));
  if (bytes.length !== 34 || bytes[0] !== ED25519_PUB[0] || bytes[1] !== ED25519_PUB[1]) throw new Error('did:key is not an Ed25519 key');
  return bytes.slice(2);
}

/** eddsa-jcs-2022 hash data: SHA-256(JCS(proof options)) followed by SHA-256(JCS(unsecured document)). */
async function hashData(document, proofOptions) {
  const out = new Uint8Array(64);
  out.set(await sha256(canonicalJson(proofOptions)), 0);
  out.set(await sha256(canonicalJson(document)), 32);
  return out;
}

/** Adds a DataIntegrityProof (eddsa-jcs-2022) to an unsecured document. `created` is an XML dateTime string. */
export async function addProof(document, key, created) {
  const did = didKey(key.publicKey);
  const options = { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', created, verificationMethod: `${did}#${did.slice(8)}`, proofPurpose: 'assertionMethod', ...(document['@context'] ? { '@context': document['@context'] } : {}) };
  const proofValue = `z${base58Encode(await sign(key.privateKey, await hashData(document, options)))}`;
  return { ...document, proof: { ...options, proofValue } };
}

/** Verifies a DataIntegrityProof (eddsa-jcs-2022) whose verificationMethod is a did:key. */
export async function verifyProof(secured) {
  try {
    const { proof, ...document } = secured;
    if (!proof || proof.type !== 'DataIntegrityProof' || proof.cryptosuite !== 'eddsa-jcs-2022' || typeof proof.proofValue !== 'string' || proof.proofValue[0] !== 'z') return false;
    if (proof['@context'] && canonicalJson(proof['@context']) !== canonicalJson(document['@context'])) return false;
    const { proofValue, ...options } = proof;
    return await verify(publicKeyFromDidUrl(proof.verificationMethod), base58Decode(proofValue.slice(1)), await hashData(document, options));
  } catch { return false; }
}

/**
 * Maps a signed compass-evidence/v1 envelope to a VC 2.0 credential and signs it with the same key.
 * The credential repeats the evidence digest, so the two documents can be matched; CBAMVault for Jira verifies the
 * evidence file, not this credential.
 */
export async function toVerifiableCredential(envelope, key) {
  const { validFrom, validUntil, issuedAt, supplierName, ...claims } = envelope.payload;
  const document = {
    '@context': [VC_CONTEXT],
    id: `urn:cbamvault:evidence:${envelope.digest}`,
    type: ['VerifiableCredential', 'CarbonPassportCredential'],
    name: 'Carbon passport (interop preview)',
    issuer: { id: didKey(key.publicKey), name: supplierName },
    validFrom: `${validFrom}T00:00:00Z`,
    validUntil: `${validUntil}T23:59:59Z`,
    credentialSubject: { type: 'CbamShipmentEvidence', ...claims, evidenceFormat: envelope.format, evidenceKeyId: envelope.keyId, evidenceDigest: envelope.digest },
  };
  return addProof(document, key, `${String(issuedAt).slice(0, 19)}Z`);
}
