#!/usr/bin/env node
// Drives the local harness (npm run demo:harness must be running) and saves screenshots + a screen recording of the
// "cut our CBAM bill" flow. Every number on screen comes from src/index.js; this script only clicks.
//   node scripts/demo-capture.mjs [--video]
import { chromium } from 'playwright-core';
import { mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shots = join(root, 'docs/screenshots');
const base = process.env.HARNESS_URL || 'http://127.0.0.1:4789';
const video = process.argv.includes('--video');
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1600, height: 960 }, deviceScaleFactor: 1, ...(video ? { recordVideo: { dir: join(root, 'docs/video'), size: { width: 1600, height: 960 } } } : {}) });
const page = await context.newPage();
const snap = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, name), type: 'jpeg', quality: 88 }); console.log('saved', name); };
const tracker = () => page.frameLocator('#tracker');

await page.request.post(`${base}/reset`);
await page.goto(base);
await tracker().locator('#bill').waitFor();
await page.waitForTimeout(900);
await snap('40-bill-tracker-before.jpg');

await page.locator('#ask button').click();
await page.locator('#confirm-bulk').waitFor();
await page.waitForTimeout(600);
await snap('41-agent-plan-cut-cbam-bill.jpg');

await page.locator('#confirm-bulk').click();
await page.getByText('Evidence requested for', { exact: false }).waitFor();
await tracker().getByText('waiting for supplier').first().waitFor();
await page.waitForTimeout(900);
await snap('42-bulk-requests-created.jpg');

await tracker().locator('label.switch').click(); // live evidence intake on
await page.waitForTimeout(1200);
const answer = async () => { await page.locator('#next').click(); await page.waitForTimeout(6200); };
await answer(); // rebar, verified
await snap('43-passport-verified-bill-drops.jpg');
await answer(); // aluminium plate, tampered
await snap('44-tampered-passport-rejected-digest-mismatch.jpg');
for (let i = 0; i < 4; i += 1) await answer();
await page.waitForTimeout(1500);
await snap('45-bill-after-signed-passports.jpg');
await page.setViewportSize({ width: 1600, height: 1500 });
await page.waitForTimeout(500);
await tracker().locator('section.feed').screenshot({ path: join(shots, '46-live-feed-verified-and-rejected.jpg'), type: 'jpeg', quality: 90 });
console.log('saved 46-live-feed-verified-and-rejected.jpg');

const v = page.video();
await context.close();
if (v) { const p = await v.path(); renameSync(p, join(root, 'docs/video/wow-harness-recording.webm')); console.log('saved docs/video/wow-harness-recording.webm'); }
await browser.close();
