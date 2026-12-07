// Carbon passport core (passport/src/core.js): what the supplier's browser signs must verify in CBAMVault's own code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as core from '../passport/src/core.js';
import { canonicalJson, ed, toHex } from '../src/lib/crypto.js';
import { verifyEvidence, applyEvidence, makeRegistryEntry, evidenceDigest } from '../src/lib/evidence.js';
import { loadAttachedEvidence } from '../src/lib/attachments.js';
import { parseUntrustedJson } from '../src/lib/validate.js';

const ASOF = '2026-12-04';
const IDENTITY = { keyId: 'anatolia-demo-steel-2026', supplierId: 'anatolia-demo-steel', supplierName: 'Anatolia Demo Steel (FICTIONAL)' };
const FORM = { product: 'Hot-rolled coil', cnCode: '7208 51 20', originCountry: 'TR', tonnes: '100', actualEmissions: '1,85', installation: 'DEMO-INSTALLATION-001', reportingPeriod: '2026', verifier: '', issueKey: 'KAN-1', validFrom: '2026-01-01', validUntil: '2027-06-30' };
const registryOf = (card) => ({ keys: [makeRegistryEntry({ keyId: card.keyId, supplierId: card.supplierId, supplierName: card.supplierName, publicKey: card.publicKey })] });
const expect = { cnCode: '72085120', originCountry: 'TR', issueKey: 'KAN-1' };

test('passport: canonical JSON and digest are byte-identical to the Jira app', async () => {
  const sample = { b: [1, 2.5, { z: null, a: 'ç"\n' }], a: true, 'ı': 'Türkiye', n: 1e21, e: '' };
  assert.equal(core.canonicalJson(sample), canonicalJson(sample));
  assert.equal(await core.evidenceDigest(sample), evidenceDigest(sample));
  assert.throws(() => core.canonicalJson({ x: NaN }));
});

test('passport: a file signed with WebCrypto verifies in CBAMVault; tampering is rejected', async () => {
  const key = await core.generateKey();
  const card = await core.keyCard(key, IDENTITY);
  assert.equal(card.publicKey.length, 64);
  const registry = registryOf(card);
  assert.equal(registry.keys.length, 1);
  assert.equal(card.fingerprint, registry.keys.length && `sha256:${toHex(await core.sha256(key.publicKey)).slice(0, 16)}`);
  assert.equal(core.qrText(card), `cbamvault-key:${IDENTITY.keyId}:${card.fingerprint}`);

  const built = core.buildPayload(FORM, IDENTITY, new Date('2026-12-04T09:00:00Z'));
  assert.equal(built.ok, true);
  assert.equal(built.payload.actualEmissions, 1.85);
  assert.equal(built.payload.cnCode, '72085120');
  assert.equal(built.payload.tonnes, 100);
  const envelope = await core.signEvidence(built.payload, IDENTITY.keyId, key.privateKey);
  assert.equal(core.evidenceFileName(envelope), 'anatolia-demo-steel-fictional-kan-1.evidence.json');
  assert.equal(envelope.format, 'compass-evidence/v1');
  assert.ok(!('verifier' in envelope.payload)); // empty optional fields are not signed as ""

  // importer side: the file arrives as a Jira attachment (mocked), goes through the same untrusted-JSON gate, then verification
  const fileText = JSON.stringify(envelope, null, 2);
  const loaded = await loadAttachedEvidence({ list: async () => [{ id: '10001', filename: core.evidenceFileName(envelope), size: fileText.length, created: '2026-12-04T10:00:00.000+0000' }], fetchText: async (id) => { assert.equal(id, '10001'); return fileText; } });
  assert.equal(loaded.ok, true);
  const parsed = parseUntrustedJson(loaded.text);
  assert.equal(parsed.ok, true);
  const verdict = verifyEvidence(parsed.value, { registry, asOf: ASOF, expect });
  assert.equal(verdict.status, 'verified', verdict.reason);
  assert.equal(verdict.boundToIssue, true);
  assert.equal(verdict.checks.find((c) => c.name === 'registered key').detail.includes(card.fingerprint), true); // Jira shows the fingerprint the QR carries
  const used = applyEvidence({ cnCode: '72085120', originCountry: 'TR', tonnes: 100 }, verdict, { strict: true });
  assert.equal(used.basis.source, 'signed-evidence');
  assert.equal(used.inputs.actualEmissions, 1.85);
  assert.deepEqual(await core.verifyEvidenceFile(envelope, key.publicKey), { ok: true, code: 'VERIFIED' });

  // one digit changed after signing
  const tampered = JSON.parse(fileText); tampered.payload.actualEmissions = 0.85;
  const bad = verifyEvidence(tampered, { registry, asOf: ASOF, expect });
  assert.equal(bad.code, 'DIGEST_MISMATCH');
  assert.equal(applyEvidence({ cnCode: '72085120', originCountry: 'TR', tonnes: 100, actualEmissions: 0.85 }, bad, { strict: true }).basis.source, 'eu-default');
  assert.equal((await core.verifyEvidenceFile(tampered, key.publicKey)).code, 'DIGEST_MISMATCH');
  // digest recomputed by the forger: the signature no longer matches
  const forged = { ...tampered, digest: await core.evidenceDigest(tampered.payload) };
  assert.equal(verifyEvidence(forged, { registry, asOf: ASOF, expect }).code, 'BAD_SIGNATURE');
  assert.equal((await core.verifyEvidenceFile(forged, key.publicKey)).code, 'BAD_SIGNATURE');
  // another supplier's key under the same key ID, and the same file on another importer's issue
  const stranger = await core.generateKey();
  assert.equal(verifyEvidence(await core.signEvidence(built.payload, IDENTITY.keyId, stranger.privateKey), { registry, asOf: ASOF, expect }).code, 'BAD_SIGNATURE');
  assert.equal(verifyEvidence(envelope, { registry, asOf: ASOF, expect: { ...expect, issueKey: 'TRADE-9' } }).code, 'ISSUE_MISMATCH');
  // "travels with the steel": an unbound passport verifies in a second importer's project that registered the same key
  const unbound = await core.signEvidence(core.buildPayload({ ...FORM, issueKey: '' }, IDENTITY).payload, IDENTITY.keyId, key.privateKey);
  for (const issueKey of ['KAN-1', 'TRADE-9']) assert.equal(verifyEvidence(unbound, { registry: registryOf(card), asOf: ASOF, expect: { ...expect, issueKey } }).status, 'verified');
});

test('passport: form validation and key file round trip', async () => {
  const bad = core.buildPayload({ ...FORM, cnCode: '72', originCountry: '1', actualEmissions: '250', tonnes: '-3', issueKey: 'kan-1', validFrom: '2027-01-01', validUntil: '2026-01-01' }, IDENTITY);
  assert.equal(bad.ok, false);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['actualEmissions', 'cnCode', 'issueKey', 'originCountry', 'tonnes', 'validUntil']);
  assert.equal(core.buildPayload({ ...FORM, actualEmissions: '' }, IDENTITY).ok, false);
  assert.match(core.checkIdentity({ ...IDENTITY, keyId: 'a b' }), /Key ID/);
  assert.equal(core.checkIdentity(IDENTITY), null);
  assert.deepEqual(core.suggestIds('Anadolu Demir Çelik A.Ş.', 2026), { supplierId: 'anadolu-demir-celik-a-s', keyId: 'anadolu-demir-celik-a-s-2026' });

  const key = await core.generateKey();
  const file = core.exportKeyFile(key, IDENTITY);
  assert.match(file.warning, /PRIVATE KEY/);
  const again = await core.importKeyFile(JSON.parse(JSON.stringify(file)));
  assert.deepEqual(again.identity, IDENTITY);
  assert.equal(toHex(again.key.publicKey), toHex(key.publicKey));
  // Ed25519 is deterministic: the reloaded key produces the same signature, and noble (used in Jira) accepts it
  const msg = core.signingMessage('sha256:00');
  const sig = await core.sign(again.key.privateKey, msg);
  assert.equal(toHex(sig), toHex(await core.sign(key.privateKey, msg)));
  assert.equal(ed.verify(sig, msg, key.publicKey, { zip215: false }), true);
  await assert.rejects(core.importKeyFile({ ...file, publicKey: '00'.repeat(32) }), /inconsistent/);
  await assert.rejects(core.importKeyFile({ format: 'something-else' }), /Not a cbamvault-passport-key/);
  const card = await core.keyCard(key, IDENTITY);
  assert.ok(!JSON.stringify(card).includes(file.privateKeyPkcs8)); // the public card never carries the private key
});

test('VC interop preview: reproduces the W3C eddsa-jcs-2022 test vector, and maps the evidence to a VC 2.0 credential', async () => {
  // Test vector from https://www.w3.org/TR/vc-di-eddsa/ (appendix "Test Vectors", eddsa-jcs-2022), read 4 Dec 2026.
  const credential = { '@context': ['https://www.w3.org/ns/credentials/v2', 'https://www.w3.org/ns/credentials/examples/v2'], id: 'urn:uuid:58172aac-d8ba-11ed-83dd-0b3aef56cc33', type: ['VerifiableCredential', 'AlumniCredential'], name: 'Alumni Credential', description: 'A minimum viable example of an Alumni Credential.', issuer: 'https://vc.example/issuers/5678', validFrom: '2023-01-01T00:00:00Z', credentialSubject: { id: 'did:example:abcdefgh', alumniOf: 'The School of Examples' } };
  assert.equal(core.toHex(await core.sha256(core.canonicalJson(credential))), '59b7cb6251b8991add1ce0bc83107e3db9dbbab5bd2c28f687db1a03abc92f19');
  const secret = core.base58Decode('z3u2en7t5LR2WtQH5PfFqMqwVHBeXouLzo6haApm8XHqvjxq'.slice(1));
  assert.deepEqual([...secret.slice(0, 2)], [0x80, 0x26]); // multicodec ed25519-priv
  const w3cKey = await core.keyFromSeed(secret.slice(2));
  assert.equal(core.multikey(w3cKey.publicKey), 'z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2');
  const secured = await core.addProof(credential, w3cKey, '2023-02-24T23:36:38Z');
  assert.equal(secured.proof.verificationMethod, 'did:key:z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2#z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2');
  assert.equal(secured.proof.proofValue, 'z2HnFSSPPBzR36zdDgK8PbEHeXbR56YF24jwMpt3R1eHXQzJDMWS93FCzpvJpwTWd3GAVFuUfjoJdcnTMuVor51aX');
  assert.equal(await core.verifyProof(secured), true);
  assert.equal(await core.verifyProof({ ...secured, name: 'Edited' }), false);

  const key = await core.generateKey();
  const envelope = await core.signEvidence(core.buildPayload(FORM, IDENTITY, new Date('2026-12-04T09:00:00Z')).payload, IDENTITY.keyId, key.privateKey);
  const vc = await core.toVerifiableCredential(envelope, key);
  assert.deepEqual(vc['@context'], ['https://www.w3.org/ns/credentials/v2']);
  assert.deepEqual(vc.type, ['VerifiableCredential', 'CarbonPassportCredential']);
  assert.equal(vc.issuer.id, core.didKey(key.publicKey));
  assert.match(vc.issuer.id, /^did:key:z6Mk/);
  assert.equal(vc.validFrom, '2026-01-01T00:00:00Z');
  assert.equal(vc.validUntil, '2027-06-30T23:59:59Z');
  assert.equal(vc.credentialSubject.actualEmissions, 1.85);
  assert.equal(vc.credentialSubject.cnCode, '72085120');
  assert.equal(vc.credentialSubject.evidenceDigest, envelope.digest);
  assert.equal(vc.id, `urn:cbamvault:evidence:${envelope.digest}`);
  assert.deepEqual([vc.proof.type, vc.proof.cryptosuite, vc.proof.proofPurpose, vc.proof.created], ['DataIntegrityProof', 'eddsa-jcs-2022', 'assertionMethod', '2026-12-04T09:00:00Z']);
  assert.equal(await core.verifyProof(vc), true);
  const edited = JSON.parse(JSON.stringify(vc)); edited.credentialSubject.actualEmissions = 0.85;
  assert.equal(await core.verifyProof(edited), false);
  assert.equal(toHex(core.publicKeyFromDidUrl(vc.proof.verificationMethod)), toHex(key.publicKey));
});

test('passport page: self-contained, labelled interop preview, cites the specifications', () => {
  const html = readFileSync(new URL('../passport/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*src="\.\/app\.js")/); // one local script, nothing inline
  assert.doesNotMatch(html, /(src|href)="https?:\/\/(?!www\.w3\.org\/TR|www\.rfc-editor\.org|w3c-ccg\.github\.io)/); // only spec links leave the page
  assert.match(html, /interop preview/i);
  for (const url of Object.values(core.SPEC_URLS)) assert.ok(html.includes(url), url);
  const bundle = readFileSync(new URL('../passport/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(bundle, /\bfetch\(|XMLHttpRequest|localStorage|sendBeacon/); // no network, private key never stored by the page
});
