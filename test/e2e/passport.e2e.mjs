// End to end: a supplier creates a carbon passport in a real browser (Playwright, Chromium), the file is "attached"
// to a Jira issue (mocked attachment API) and verified by CBAMVault's panel logic; a tampered copy is rejected.
//   npm run test:e2e        (needs playwright-core and a Chromium from `npx playwright install chromium`)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { verifyEvidence, applyEvidence, makeRegistryEntry } from '../../src/lib/evidence.js';
import { loadAttachedEvidence } from '../../src/lib/attachments.js';
import { parseUntrustedJson } from '../../src/lib/validate.js';
import { supplierCheck } from '../../src/lib/supplier.js';
import { requestStatus, buildRequest } from '../../src/lib/request.js';
import { verifyProof } from '../../passport/src/core.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const page_url = pathToFileURL(join(root, 'passport', 'index.html')).href;
const shot = process.env.PASSPORT_SCREENSHOTS; // optional: directory for screenshots

test('carbon passport: browser-signed file verifies in CBAMVault; tampering is caught', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'passport-e2e-'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(page_url); // opened from the file system: no server
    const grab = async (selector) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(selector)]); const p = join(dir, d.suggestedFilename()); await d.saveAs(p); return { name: d.suggestedFilename(), path: p, json: JSON.parse(readFileSync(p, 'utf8')) }; };

    // supplier: identity, key
    await page.fill('#supplierName', 'Anatolia Demo Steel (FICTIONAL)');
    assert.equal(await page.inputValue('#keyId'), `anatolia-demo-steel-fictional-${new Date().getUTCFullYear()}`);
    assert.equal(await page.isDisabled('#sign'), true);
    await page.click('#generate');
    await page.waitForSelector('#keyCard:not([hidden])');
    const card = await grab('#downloadKeyCard');
    assert.match(card.name, /\.key-card\.json$/);
    assert.equal(card.json.fingerprint, await page.textContent('#fingerprint'));
    assert.equal(await page.getAttribute('#qr', 'data-text'), `cbamvault-key:${card.json.keyId}:${card.json.fingerprint}`);
    assert.ok((await page.locator('#qr svg path').getAttribute('d')).length > 500);
    assert.ok(!JSON.stringify(card.json).toLowerCase().includes('private'));

    // supplier: shipment, sign, download
    await page.click('#sign');
    assert.ok((await page.locator('#formErrors li').count()) >= 3); // empty form is refused
    for (const [id, v] of Object.entries({ product: 'Hot-rolled coil', cnCode: '7208 51 20', originCountry: 'TR', tonnes: '100', actualEmissions: '1.85', installation: 'DEMO-INSTALLATION-001 (fictional)', issueKey: 'KAN-1', validFrom: '2026-01-01', validUntil: '2027-06-30' })) await page.fill(`#${id}`, v);
    await page.click('#sign');
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#selfCheck'), /self-check passed/);
    if (shot) await page.screenshot({ path: join(shot, '30-carbon-passport-signed.jpg'), type: 'jpeg', quality: 88, fullPage: true });
    const evidence = await grab('#downloadEvidence');
    assert.equal(evidence.name, 'anatolia-demo-steel-fictional-kan-1.evidence.json');

    // importer: the administrator registers the key card once; the file arrives as an issue attachment (mocked Jira)
    const registry = { keys: [makeRegistryEntry(card.json)] };
    const fileText = readFileSync(evidence.path, 'utf8');
    const attachment = { id: '10042', filename: evidence.name, size: Buffer.byteLength(fileText), created: '2026-12-04T12:00:00.000+0000' };
    const loaded = await loadAttachedEvidence({ list: async () => [attachment], fetchText: async () => fileText });
    assert.equal(loaded.ok, true);
    const expect = { cnCode: '7208 51 20', originCountry: 'TR', issueKey: 'KAN-1' };
    const verdict = verifyEvidence(parseUntrustedJson(loaded.text).value, { registry, asOf: '2026-12-04', expect });
    assert.equal(verdict.status, 'verified', verdict.reason);
    assert.deepEqual(verdict.checks.filter((c) => !c.ok), []);
    const signed = applyEvidence({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 100, quarter: 3 }, verdict, { strict: true });
    const defaults = applyEvidence({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 100, quarter: 3 }, null, { strict: true });
    assert.equal(signed.basis.source, 'signed-evidence');
    const cost = supplierCheck(signed.inputs).cbam.costEur;
    assert.ok(cost < supplierCheck(defaults.inputs).cbam.costEur); // the passport is worth money to the importer
    // an open evidence request on the issue flips to "verified"
    const { request } = buildRequest({ issueKey: 'KAN-1', supplier: 'Anatolia Demo Steel (FICTIONAL)', dueDate: '2026-12-18' }, new Date('2026-12-04T08:00:00Z'));
    assert.equal(requestStatus(request, { evidence: verdict, attachment, asOf: '2026-12-05' }).status, 'verified');

    // tampering: one digit edited in the file
    const tampered = JSON.parse(fileText); tampered.payload.actualEmissions = 0.85;
    const rejected = verifyEvidence(tampered, { registry, asOf: '2026-12-04', expect });
    assert.equal(rejected.code, 'DIGEST_MISMATCH');
    assert.equal(applyEvidence({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 100, actualEmissions: 0.85 }, rejected, { strict: true }).basis.source, 'eu-default');
    // and the supplier's own page says the same
    await page.setInputFiles('#checkFile', { name: 'tampered.evidence.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(tampered)) });
    await page.waitForFunction(() => /DIGEST/.test(document.getElementById('checkResult').textContent));
    await page.setInputFiles('#checkFile', evidence.path);
    await page.waitForFunction(() => /VERIFIED/.test(document.getElementById('checkResult').textContent));

    // interop preview: the VC downloads and its eddsa-jcs-2022 proof verifies outside the page
    await page.click('#tabVc');
    assert.match(await page.textContent('#vcCheck'), /proof verifies/);
    if (shot) await page.screenshot({ path: join(shot, '31-carbon-passport-vc-preview.jpg'), type: 'jpeg', quality: 88, fullPage: true });
    const vc = await grab('#downloadVc');
    assert.equal(await verifyProof(vc.json), true);
    assert.equal(vc.json.credentialSubject.evidenceDigest, evidence.json.digest);
    vc.json.credentialSubject.actualEmissions = 0.85;
    assert.equal(await verifyProof(vc.json), false);

    // the private key round-trips through its file, and the page made no network request at all
    const keyFile = await grab('#downloadKeyFile');
    await page.reload();
    await page.setInputFiles('#loadKey', keyFile.path);
    await page.waitForSelector('#keyCard:not([hidden])');
    assert.equal(await page.textContent('#fingerprint'), card.json.fingerprint);
    assert.deepEqual(requests.filter((u) => !u.startsWith('file://')), []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
