#!/usr/bin/env node
// Writes demo/audit-pack-KAN.json (the quarter report after the fictional "cut our CBAM bill" demo, exported by the
// REAL src/index.js against the in-memory Jira) and demo/audit-pack-KAN-edited.json (the same pack after an insider
// lowered one signed passport's emissions and recomputed the pack digest). Fresh keys on every run.
import '../test/harness/register.mjs';
import { writeFileSync } from 'node:fs';
import { packDigest } from '../src/lib/pack.js';

const app = await import('../src/index.js');
const { packAfterDemo } = await import('../test/harness/pack-scenario.mjs');
const { pack } = await packAfterDemo(app);
const out = new URL('../demo/', import.meta.url);
writeFileSync(new URL('audit-pack-KAN.json', out), `${JSON.stringify(pack, null, 1)}\n`);
const edited = JSON.parse(JSON.stringify(pack));
const i = edited.shipments.findIndex((s) => s.reported.evidenceStatus === 'verified' && s.evidence && s.evidence.payload.actualEmissions > 1);
edited.shipments[i].evidence.payload.actualEmissions = 0.5;
const { packDigest: _, ...body } = edited;
writeFileSync(new URL('audit-pack-KAN-edited.json', out), `${JSON.stringify({ ...body, packDigest: packDigest(body) }, null, 1)}\n`);
console.log(`wrote demo/audit-pack-KAN.json (${pack.shipments.length} shipments) and demo/audit-pack-KAN-edited.json (${edited.shipments[i].issueKey} lowered to 0.5 tCO2e/t)`);
