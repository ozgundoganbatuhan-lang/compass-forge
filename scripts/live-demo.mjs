#!/usr/bin/env node
// Live-site helper for the "cut our CBAM bill" demo on a real Jira site (for example the Forge demo site).
// It plays two roles that are not the app: the person who files shipment issues, and the suppliers who send
// signed carbon passports. CBAMVault itself (Rovo actions, bill tracker) runs on Atlassian as deployed.
//
//   export JIRA_BASE=https://<site>.atlassian.net JIRA_EMAIL=<you> JIRA_API_TOKEN=<token> PROJECT=KAN
//   node scripts/live-demo.mjs keys      # supplier key cards to register in the CBAMVault panel (Supplier keys tab)
//   node scripts/live-demo.mjs seed      # creates the 12 FICTIONAL demo issues; signs the 3 "already signed" ones
//   node scripts/live-demo.mjs answer    # next supplier attaches its signed passport to its request sub-task
//   node scripts/live-demo.mjs answer --all --every 8   # all suppliers, one every 8 s (one file is tampered)
//
// Private keys: demo/private/*.ed25519.key (git-ignored; created on first use). State: demo/private/live-demo.json.
// Everything is fictional. The API token is read from the environment and never written to disk.
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ed, toHex, fromHex } from '../src/lib/crypto.js';
import { evidenceFileName } from '../src/lib/request.js';
import { SUPPLIERS, SHIPMENTS, ARRIVALS, signWith } from '../test/harness/scenario.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const priv = join(root, 'demo/private');
const statePath = process.env.LIVE_DEMO_STATE || join(priv, 'live-demo.json');
const [cmd = 'help', ...rest] = process.argv.slice(2);
const flag = (n) => rest.includes(n);
const opt = (n, d) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : d; };

const KEY_FILES = { steel: 'demo-anatolia-steel.ed25519.key', alu: 'demo-ege-aluminium.ed25519.key', cement: 'demo-marmara-cement.ed25519.key' };
function secretKey(s) {
  mkdirSync(priv, { recursive: true });
  const f = join(priv, KEY_FILES[s]);
  if (!existsSync(f)) { writeFileSync(f, `${toHex(ed.utils.randomSecretKey())}\n`); chmodSync(f, 0o600); }
  return fromHex(readFileSync(f, 'utf8').trim());
}
const loadState = () => (existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null);

function jiraEnv() {
  const { JIRA_BASE, JIRA_EMAIL, JIRA_API_TOKEN } = process.env;
  if (!JIRA_BASE || !JIRA_EMAIL || !JIRA_API_TOKEN) throw new Error('Set JIRA_BASE, JIRA_EMAIL and JIRA_API_TOKEN.');
  return { base: JIRA_BASE.replace(/\/$/, ''), auth: `Basic ${Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64')}` };
}
async function jira(method, path, body, headers = {}) {
  const { base, auth } = jiraEnv();
  const res = await fetch(`${base}${path}`, { method, headers: { Authorization: auth, Accept: 'application/json', ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const adf = (lines) => ({ type: 'doc', version: 1, content: lines.map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })) });

async function attach(issueKey, filename, text) {
  const form = new FormData();
  form.append('file', new Blob([text], { type: 'application/json' }), filename);
  return jira('POST', `/rest/api/3/issue/${encodeURIComponent(issueKey)}/attachments`, form, { 'X-Atlassian-Token': 'no-check' });
}

const commands = {
  keys() {
    const cards = Object.entries(SUPPLIERS).map(([s, sup]) => ({ keyId: sup.keyId, supplierId: sup.supplierId, supplierName: sup.supplierName, publicKey: toHex(ed.getPublicKey(secretKey(s))) }));
    console.log('Register each key once in the CBAMVault panel > Supplier keys (project administrator):\n');
    console.log(JSON.stringify(cards, null, 2));
  },
  async seed() {
    const project = process.env.PROJECT || 'KAN';
    if (loadState() && !flag('--force')) throw new Error(`${statePath} exists; the demo issues were already created. Use --force to create a new set.`);
    const keys = [];
    for (const sh of SHIPMENTS) {
      const sup = SUPPLIERS[sh.s];
      const { key } = await jira('POST', '/rest/api/3/issue', { fields: { project: { key: project }, issuetype: { name: 'Task' }, summary: `[Demo] ${sh.goods} - ${sup.supplierName}`, description: adf([`Supplier: ${sup.supplierName}`, `CN: ${sh.cn}`, 'Origin: TR', `Tonnes: ${sh.t}`, 'Year: 2026', 'Quarter: 3']) } });
      keys.push(key);
      if (sh.signed) {
        const env = signWith(secretKey(sh.s), sh, key);
        await attach(key, evidenceFileName(sup.supplierName), JSON.stringify(env, null, 2));
      }
      console.log(`${key}  ${sh.goods}, ${sh.t} t${sh.signed ? '  (signed passport attached: open the issue panel > Use attached evidence once)' : ''}`);
    }
    for (const [summary, lines] of [['[Demo] Green coffee - Cerrado Demo Coffee (FICTIONAL)', ['Supplier: Cerrado Demo Coffee (FICTIONAL)', 'CN: 0901 11 00', 'Origin: Brazil', 'Tonnes: 20']], ['[Demo] Q4 supplier review meeting notes', ['Agenda only, no shipment data.']]]) {
      const { key } = await jira('POST', '/rest/api/3/issue', { fields: { project: { key: project }, issuetype: { name: 'Task' }, summary, description: adf(lines) } });
      keys.push(key);
      console.log(`${key}  ${summary}`);
    }
    mkdirSync(priv, { recursive: true });
    writeFileSync(statePath, JSON.stringify({ project, keys, answered: 0 }, null, 2));
    console.log(`\nNext: register the keys (node scripts/live-demo.mjs keys), then ask the Rovo agent "Cut our CBAM bill for project = ${project}".`);
  },
  async answer() {
    const st = loadState();
    if (!st) throw new Error('Run seed first.');
    const every = Number(opt('--every', 0)) * 1000;
    do {
      if (st.answered >= ARRIVALS.length) { console.log('All scripted suppliers have answered (the 650 t cement supplier never does).'); break; }
      const a = ARRIVALS[st.answered];
      const sh = SHIPMENTS[a.index];
      const issueKey = st.keys[a.index];
      let target = issueKey;
      try { target = (await jira('GET', `/rest/api/3/issue/${issueKey}/properties/compass-evidence-request`)).value.subtaskKey || issueKey; } catch { throw new Error(`${issueKey} has no evidence request yet. Ask the agent to request evidence first.`); }
      const env = signWith(secretKey(sh.s), sh, issueKey, { tamper: !!a.tamper });
      await attach(target, evidenceFileName(SUPPLIERS[sh.s].supplierName), JSON.stringify(env, null, 2));
      st.answered += 1;
      writeFileSync(statePath, JSON.stringify(st, null, 2));
      console.log(`${SUPPLIERS[sh.s].supplierName}: passport for ${issueKey} attached to ${target}${a.tamper ? '  (EDITED AFTER SIGNING: expect DIGEST_MISMATCH)' : ''}`);
      if (flag('--all') && every) await new Promise((r) => setTimeout(r, every));
    } while (flag('--all'));
  },
  help() { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 14).join('\n')); },
};

try {
  await (commands[cmd] || commands.help)();
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
