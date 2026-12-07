#!/usr/bin/env node
// LOCAL HARNESS for the "cut our CBAM bill" flow, for development, recording and judges without a Rovo site.
//
//   npm run demo:harness            -> http://127.0.0.1:4789
//
// What is real: src/index.js (the same Rovo action handlers and project-page resolvers that are deployed), the CBAM
// engine, Ed25519/SHA-256 verification, the audit chain, the bill tracker UI (src/portfolio-ui, bundled here with a
// stand-in for @forge/bridge). What is NOT real: Jira and app storage are in-memory fakes (test/harness), the
// suppliers, keys and emissions are fictional, and the left pane only replays the two action calls a Rovo agent
// makes; it is not Atlassian Rovo and no language model runs here.
import '../test/harness/register.mjs';
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 4789);
const scenario = await import('../test/harness/scenario.mjs');
const jira = await import('../test/harness/jira.mjs');
const app = await import('../src/index.js');

const out = mkdtempSync(join(tmpdir(), 'cbamvault-harness-'));
await build({ entryPoints: [join(root, 'src/portfolio-ui/main.js')], bundle: true, format: 'iife', target: 'es2020', outfile: join(out, 'app.js'), alias: { '@forge/bridge': join(root, 'scripts/harness-ui/bridge-shim.js') }, logLevel: 'error' });

let keys = await scenario.seed();
let arrivals = 0;
const ctx = { extension: { project: { key: scenario.PROJECT } }, accountId: 'demo-admin' };

const body = (req) => new Promise((resolve) => { let s = ''; req.on('data', (c) => { s += c; }); req.on('end', () => resolve(s ? JSON.parse(s) : {})); });
const send = (res, status, data, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(type === 'application/json' ? JSON.stringify(data) : data); };
const file = (p) => readFileSync(join(root, p));

const routes = {
  'GET /': (req, res) => send(res, 200, file('scripts/harness-ui/index.html'), 'text/html; charset=utf-8'),
  'GET /harness.css': (req, res) => send(res, 200, file('scripts/harness-ui/harness.css'), 'text/css'),
  'GET /harness.js': (req, res) => send(res, 200, file('scripts/harness-ui/harness.js'), 'text/javascript'),
  'GET /tracker/': (req, res) => send(res, 200, file('static/portfolio/index.html'), 'text/html; charset=utf-8'),
  'GET /tracker/styles.css': (req, res) => send(res, 200, file('static/portfolio/styles.css'), 'text/css'),
  'GET /tracker/app.js': (req, res) => send(res, 200, readFileSync(join(out, 'app.js')), 'text/javascript'),
  'POST /invoke': async (req, res) => {
    const { name, payload } = await body(req);
    const fn = app.panelResolver[name];
    if (!fn || !['portfolioLoad', 'portfolioRequest'].includes(name)) return send(res, 404, { ok: false, message: `no resolver ${name}` });
    return send(res, 200, await fn({ payload: { ...payload, jql: payload?.jql || scenario.DEMO_JQL }, context: ctx }));
  },
  'POST /action': async (req, res) => {
    const { action, payload } = await body(req);
    const fns = { 'plan-exposure-reduction': app.planExposureReductionAction, 'request-evidence-bulk': app.requestEvidenceBulkAction, 'verify-supplier-evidence': app.verifySupplierEvidenceAction };
    if (!fns[action]) return send(res, 404, { ok: false, message: `no action ${action}` });
    return send(res, 200, await fns[action](payload, { principal: { accountId: 'demo-admin' } }));
  },
  'POST /supplier/next': async (req, res) => {
    if (arrivals >= scenario.ARRIVALS.length) return send(res, 200, { done: true });
    try {
      const a = scenario.ARRIVALS[arrivals];
      const r = scenario.supplierAnswers(keys, a);
      arrivals += 1;
      return send(res, 200, { done: arrivals >= scenario.ARRIVALS.length, issueKey: r.issueKey, target: r.target, filename: r.file.filename, tampered: r.tampered, supplier: scenario.SUPPLIERS[scenario.SHIPMENTS[a.index].s].supplierName });
    } catch (e) {
      return send(res, 409, { ok: false, message: e.message });
    }
  },
  'POST /reset': async (req, res) => { keys = await scenario.seed(); arrivals = 0; send(res, 200, { ok: true, issues: keys.length }); },
  'GET /state': (req, res) => send(res, 200, { jql: scenario.DEMO_JQL, arrivals, total: scenario.ARRIVALS.length, issues: jira.allIssues().length }),
};

// Jira REST pass-through to the in-memory Jira, so scripts/live-demo.mjs can be tried against the harness
// (JIRA_BASE=http://127.0.0.1:4789). Attachment upload is multipart, as on Jira Cloud.
async function rest(req, res, path) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const m = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/attachments$/);
  if (m && req.method === 'POST') {
    const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body: raw }).formData();
    const f = form.get('file');
    const a = jira.attach(decodeURIComponent(m[1]), f.name, await f.text());
    return send(res, 200, [a]);
  }
  const r = await jira.handle(req.url, { method: req.method, body: raw.length ? raw.toString('utf8') : undefined });
  res.writeHead(r.status, { 'Content-Type': 'application/json' });
  res.end(await r.text());
}

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path.startsWith('/rest/api/3/')) { try { await rest(req, res, path); } catch (e) { send(res, 500, { message: e.message }); } return; }
  const h = routes[`${req.method} ${path}`];
  try {
    if (h) await h(req, res);
    else send(res, 404, 'not found', 'text/plain');
  } catch (e) {
    send(res, 500, { ok: false, message: e.message });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`CBAMVault local harness: http://127.0.0.1:${PORT}  (in-memory Jira, fictional data)`));
