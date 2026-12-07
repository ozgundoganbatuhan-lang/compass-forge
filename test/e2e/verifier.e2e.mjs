// End to end: an auditor opens verifier/index.html from the file system (no server, no Jira), loads the demo audit
// pack and the insider-edited copy, and sees "consistent" vs the exact mismatches. No network request is made.
//   npm run test:e2e        (regenerate the packs first with `node scripts/make-demo-pack.mjs` if src/lib changed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../../', import.meta.url));
const url = pathToFileURL(join(root, 'verifier', 'index.html')).href;
const shots = process.env.VERIFIER_SCREENSHOTS; // optional: directory for screenshots

test('audit pack verifier: the demo pack is consistent, the edited pack is caught, offline', async () => {
  const browser = await chromium.launch();
  try {
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      const requests = [];
      const errors = [];
      page.on('request', (r) => { if (!r.url().startsWith('file:')) requests.push(r.url()); });
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(url);
      await page.setInputFiles('#pack', join(root, 'demo', 'audit-pack-KAN.json'));
      await page.waitForSelector('#result:not([hidden])');
      assert.match(await page.textContent('#verdict'), /^Consistent: all 11 shipments match the report\. 8 rest on verified supplier signatures/);
      assert.equal(await page.locator('#keys tbody tr').count(), 3);
      assert.equal(await page.locator('#ships tbody tr.bad').count(), 0);
      if (shots && viewport.width > 1000) await page.screenshot({ path: join(shots, '47-audit-pack-verified.jpg'), fullPage: true, quality: 85 });
      await page.setInputFiles('#pack', join(root, 'demo', 'audit-pack-KAN-edited.json'));
      await page.waitForFunction(() => document.querySelector('#verdict').textContent.startsWith('Not consistent'));
      assert.equal(await page.locator('#ships tbody tr.bad').count(), 1);
      const bad = await page.textContent('#ships tbody tr.bad');
      assert.match(bad, /DIGEST_MISMATCH/);
      assert.match(bad, /report says verified, recheck gives tampered/);
      assert.match(await page.textContent('#problems'), /total: report says/);
      if (shots && viewport.width > 1000) await page.screenshot({ path: join(shots, '48-audit-pack-edited-caught.jpg'), fullPage: true, quality: 85 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `no horizontal page scroll at ${viewport.width}px (tables scroll inside their box): ${overflow}`);
      assert.deepEqual(requests, [], 'the verifier makes no network request');
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
