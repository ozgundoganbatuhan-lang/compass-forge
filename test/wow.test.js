// "Cut our CBAM bill" end to end: the REAL src/index.js (Rovo action handlers + project page resolvers) against an
// in-memory Jira (test/harness). Plan -> bulk evidence requests -> suppliers attach signed passports -> live intake
// verifies each one -> the bill drops by exactly the engine's figure; a tampered passport is rejected and moves nothing.
import './harness/register.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateCbam } from '../src/lib/cbam.js';
import { diffPortfolio, issueCosts, intakeCandidate, requestEvidenceBulk, buildPortfolio, nextStep, jiraTime, portfolioMarkdown } from '../src/lib/portfolio.js';
import { pickEvidenceAttachment } from '../src/lib/attachments.js';

const { seed, supplierAnswers, SHIPMENTS, ARRIVALS, JQL } = await import('./harness/scenario.mjs');
const jira = await import('./harness/jira.mjs');
const app = await import('../src/index.js');
const ctx = { extension: { project: { key: 'KAN' } }, accountId: 'demo-admin' };
const load = (intake = true) => app.panelResolver.portfolioLoad({ payload: { jql: JQL, intake }, context: ctx });
const round2 = (n) => Math.round(n * 100) / 100;

/** Independent expectation: the engine called directly, per shipment, on the basis the evidence allows. */
const cost = (sh, actual) => estimateCbam({ cnCode: sh.cn, originCountry: 'TR', tonnes: sh.t, importYear: 2026, quarter: 3, ...(actual !== undefined ? { actualEmissions: actual } : {}) }).costEur;
const expectedBill = (signedIdx) => round2(SHIPMENTS.reduce((t, sh, i) => t + cost(sh, signedIdx.has(i) ? sh.actual : undefined), 0));

test('wow: plan -> bulk requests -> signed passports drop the bill -> tampered passport rejected', async () => {
  const keys = await seed();
  const signed = new Set(SHIPMENTS.map((s, i) => (s.signed ? i : -1)).filter((i) => i >= 0));

  // 1. Rovo: "cut our CBAM bill" -> read-only plan
  const plan = await app.planExposureReductionAction({ jql: JQL });
  assert.equal(plan.ok, true);
  assert.equal(plan.totals.issues, 10); // coffee (EUDR only) and the meeting note are not CBAM shipments
  assert.equal(plan.totals.verified, 3);
  assert.equal(plan.totals.toRequest, 7);
  assert.equal(plan.totals.currentEur, expectedBill(signed));
  assert.equal(plan.totals.defaultEur, expectedBill(new Set()));
  assert.equal(plan.plan.length, 7);
  assert.match(plan.summary, /Next step: request signed evidence from these 7 supplier issues/);
  assert.equal(jira.requestLog().filter((l) => !l.startsWith('GET')).length, 0, 'the plan writes nothing');

  // 2. Rovo (after the user confirms): bulk requests -> one sub-task per shipment, audit entry each
  const bulk = await app.requestEvidenceBulkAction({ jql: JQL, confirmed: true }, { principal: { accountId: 'demo-admin' } });
  assert.equal(bulk.ok, true, bulk.summary);
  assert.equal(bulk.created.length, 7);
  for (const c of bulk.created) {
    const sub = jira.getIssue(c.ref);
    assert.equal(sub.parent, c.issueKey);
    assert.match(sub.summary, /^Evidence requested from /);
    assert.equal(jira.getIssue(c.issueKey).properties['compass-evidence-request'].subtaskKey, c.ref);
    const chain = await app.verifyAuditChainAction({ issueKey: c.issueKey });
    assert.equal(chain.status, 'intact');
  }
  const again = await app.requestEvidenceBulkAction({ jql: JQL, confirmed: true }, {});
  assert.equal(again.created.length, 0, 'no duplicate requests');

  // 3. Live page before any answer: same bill, 7 waiting
  let prev = await load();
  assert.equal(prev.totals.currentEur, expectedBill(signed));
  assert.equal(prev.totals.waiting, 7);

  // 4. Suppliers answer one by one; each poll verifies what arrived
  for (const arrival of ARRIVALS) {
    const { issueKey, tampered } = supplierAnswers(keys, arrival);
    const next = await load();
    assert.equal(next.intake.length, 1);
    const events = diffPortfolio(prev, next);
    const row = next.rows.find((r) => r.issueKey === issueKey);
    if (tampered) {
      assert.equal(row.evidenceCode, 'DIGEST_MISMATCH');
      assert.equal(row.next, 'rejected');
      assert.equal(next.totals.currentEur, prev.totals.currentEur, 'a tampered passport does not move the bill');
      assert.deepEqual(events.map((e) => [e.type, e.issueKey, e.code, e.deltaEur]), [['rejected', issueKey, 'DIGEST_MISMATCH', 0]]);
    } else {
      signed.add(arrival.index);
      const sh = SHIPMENTS[arrival.index];
      const drop = round2(cost(sh, sh.actual) - cost(sh));
      assert.ok(drop < 0);
      assert.equal(row.basis, 'signed-evidence');
      assert.equal(next.totals.currentEur, expectedBill(signed));
      assert.equal(round2(next.totals.currentEur - prev.totals.currentEur), drop);
      assert.deepEqual(events.map((e) => [e.type, e.issueKey, e.deltaEur]), [['verified', issueKey, drop]]);
    }
    prev = next;
  }

  // 5. End state: 8 signed, 1 rejected, 1 still waiting; nothing is taken in twice
  assert.equal(prev.totals.verified, 8);
  assert.equal(prev.totals.rejected, 1);
  assert.equal(prev.totals.waiting, 1);
  assert.equal(prev.totals.savedEur, round2(prev.totals.defaultEur - prev.totals.currentEur));
  const idle = await load();
  assert.equal(idle.intake.length, 0);
  assert.equal(idle.totals.currentEur, prev.totals.currentEur);
  const tamperedKey = keys[ARRIVALS.find((a) => a.tamper).index];
  const ev = await app.verifySupplierEvidenceAction({ issueKey: tamperedKey });
  assert.equal(ev.code, 'DIGEST_MISMATCH');
  for (const k of keys.slice(0, 10)) assert.equal((await app.verifyAuditChainAction({ issueKey: k })).status === 'tampered', false);
  const finalPlan = await app.planExposureReductionAction({ jql: JQL });
  assert.match(finalPlan.summary, new RegExp(`REJECTED ${tamperedKey} .*DIGEST_MISMATCH`));
  assert.equal(finalPlan.plan.length, 0);
  // read-only page load (intake off) writes nothing
  const before = jira.requestLog().length;
  await load(false);
  assert.equal(jira.requestLog().slice(before).filter((l) => !l.startsWith('GET')).length, 0);
});

test('wow: a forged passport (valid-looking signature from an unregistered key) is rejected with BAD_SIGNATURE', async () => {
  const keys = await seed();
  await app.requestEvidenceBulkAction({ jql: JQL, confirmed: true }, {});
  await load();
  const { ed, toBase64 } = await import('../src/lib/crypto.js');
  const { evidenceDigest, signingMessage } = await import('../src/lib/evidence.js');
  const { signEvidence } = await import('./harness/scenario.mjs');
  const env = signEvidence(SHIPMENTS[2], keys[2]);
  env.payload = { ...env.payload, actualEmissions: 0.1 };
  env.digest = evidenceDigest(env.payload); // forger recomputes the digest but has no supplier private key
  env.signature = toBase64(ed.sign(signingMessage(env.digest), ed.utils.randomSecretKey()));
  const sub = jira.getIssue(keys[2]).properties['compass-evidence-request'].subtaskKey;
  const before = await load();
  jira.attach(sub, 'anatolia-demo-steel-fictional.evidence.json', JSON.stringify(env));
  const after = await load();
  const row = after.rows.find((r) => r.issueKey === keys[2]);
  assert.equal(row.evidenceCode, 'BAD_SIGNATURE');
  assert.equal(after.totals.currentEur, before.totals.currentEur);
});

test('portfolio: costs per issue, next step, request cap, intake candidate, markdown', async () => {
  const sh = { cnCode: '72085120', originCountry: 'TR', tonnes: 100, importYear: 2026, quarter: 3 };
  const c = issueCosts(sh, { ...sh, actualEmissions: 1.85 });
  assert.equal(c.defaultEur, 10990.13); // pinned engine figure, same as the panel screenshots
  assert.equal(c.currentEur, estimateCbam({ ...sh, actualEmissions: 1.85 }).costEur);
  assert.equal(c.savedEur, round2(c.defaultEur - c.currentEur));
  assert.ok(c.markupEur > 0 && c.markupEur < c.defaultEur);
  assert.equal(issueCosts({ ...sh, actualEmissions: 0.1 }, { ...sh }).defaultEur, 10990.13, 'an unsigned typed value never lowers the default figure');
  assert.equal(issueCosts({ cnCode: '09011100', originCountry: 'BR', tonnes: 20 }, {}), null);
  assert.equal(nextStep({ basis: 'signed-evidence' }), 'verified');
  assert.equal(nextStep({ basis: 'eu-default', evidenceStatus: 'invalid' }), 'rejected');
  assert.equal(nextStep({ basis: 'eu-default', evidenceStatus: 'missing', requestStatus: 'requested' }), 'waiting');
  assert.equal(nextStep({ basis: 'eu-default', evidenceStatus: 'missing', requestStatus: 'none', supplier: null }), 'no-supplier');

  const issues = Array.from({ length: 14 }, (_, i) => ({ key: `T-${i + 1}` }));
  const p = await buildPortfolio({ jql: 'project = T' }, { search: async () => ({ issues }), evaluate: async () => ({ inputs: { ...sh, supplier: 'X' }, effective: sh, basis: { source: 'eu-default' }, evidence: { status: 'missing' }, request: { status: 'none' } }) });
  assert.equal(p.plan.length, 14);
  const calls = [];
  const r = await requestEvidenceBulk(p, { requestOne: async (k) => { calls.push(k); return k === 'T-3' ? { ok: false, message: 'no permission' } : { ok: true, ref: `S-${k}`, dueDate: '2026-12-19', mode: 'subtask' }; } });
  assert.equal(calls.length, 10, 'at most 10 sub-tasks per call');
  assert.equal(r.created.length, 9);
  assert.deepEqual(r.failed, [{ issueKey: 'T-3', reason: 'no permission' }]);
  assert.match(r.summary, /over the 10-request limit/);
  assert.equal((await buildPortfolio({ jql: '' }, { search: async () => ({ issues }), evaluate: async () => ({}) })).ok, false);

  const pick = pickEvidenceAttachment;
  const att = [{ id: '5', filename: 'a.evidence.json', created: '2026-12-05T09:00:00.000+0300' }, { id: '6', filename: 'notes.txt', created: '2026-12-05T12:00:00.000+0000' }];
  assert.equal(intakeCandidate({ attachments: att, requestedAt: '2026-12-05T05:59:00.000Z', pick }).id, '5'); // 09:00+03 = 06:00Z, after the request
  assert.equal(intakeCandidate({ attachments: att, requestedAt: '2026-12-05T06:01:00.000Z', pick }), null, 'older files are not taken in');
  assert.equal(intakeCandidate({ attachments: att, requestedAt: null, lastIntakeId: '5', pick }), null, 'each file once');
  assert.equal(jiraTime('2026-12-05T09:00:00.000+0300'), Date.parse('2026-12-05T06:00:00Z'));
  const md = portfolioMarkdown({ jql: 'project = T', totals: { ...p.totals }, rows: [{ ...p.rows[0], next: 'rejected', evidenceCode: 'DIGEST_MISMATCH', evidenceReason: 'changed after signing.' }], plan: [] });
  assert.match(md, /REJECTED T-\d+ \(X\): DIGEST_MISMATCH/);
  assert.match(md, /A real reduction needs the supplier's actual emissions/);
});

test('wiring: bill tracker page, two new actions, resolvers and the agent prompt', async () => {
  const { readFileSync } = await import('node:fs');
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  assert.match(manifest, /- key: compass-cbam-bill-tracker\n\s+resource: portfolio\n\s+resolver:\n\s+function: panel-resolver\n\s+title: CBAM bill tracker/);
  assert.match(manifest, /- key: portfolio\n\s+path: static\/portfolio/);
  assert.match(manifest, /- key: request-evidence-bulk\n(.*\n){2}\s+actionVerb: CREATE/);
  assert.match(manifest, /- key: plan-exposure-reduction\n(.*\n){2}\s+actionVerb: GET/);
  assert.match(manifest, /- Cut our CBAM bill\n/);
  const prompt = readFileSync(new URL('../static/agent/prompt.md', import.meta.url), 'utf8');
  assert.match(prompt, /only after a yes call request-evidence-bulk/);
  assert.match(prompt, /Never promise or estimate a saving before evidence verifies/);
  assert.equal(typeof app.panelResolver.portfolioLoad, 'function');
  assert.equal(typeof app.panelResolver.portfolioRequest, 'function');
  const ui = readFileSync(new URL('../src/portfolio-ui/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(ui, /innerHTML|insertAdjacentHTML|document\.write|setAttribute\('style'|style:/);
  assert.ok(readFileSync(new URL('../static/portfolio/app.js', import.meta.url), 'utf8').includes('portfolioLoad'));
  const html = readFileSync(new URL('../static/portfolio/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*src=)|style=|https?:\/\//);
});

test('intake: a passport the supplier sends unasked (attached to the shipment) is verified too; sub-tasks are never shipments', async () => {
  const keys = await seed();
  const { signEvidence } = await import('./harness/scenario.mjs');
  const before = await load();
  jira.attach(keys[1], 'anatolia-demo-steel-fictional.evidence.json', JSON.stringify(signEvidence(SHIPMENTS[1], keys[1])));
  const after = await load();
  assert.equal(after.intake.length, 1);
  assert.equal(after.rows.find((r) => r.issueKey === keys[1]).basis, 'signed-evidence');
  assert.ok(after.totals.currentEur < before.totals.currentEur);
  // an evidence file on a non-shipment issue (no CN / origin / tonnes) is ignored
  jira.attach(keys[11], 'x.evidence.json', JSON.stringify(signEvidence(SHIPMENTS[3], keys[11])));
  assert.equal((await load()).intake.length, 0);
  assert.equal(jira.getIssue(keys[11]).properties['compass-supplier-evidence'], undefined);
});

test('review fixes: unsigned values never lower the bill; read-only viewers burn no file; deleted sub-task; confirmation; JQL; diff', async () => {
  const { kvs } = await import('@forge/kvs');
  const { shipmentsJql } = await import('../src/lib/portfolio.js');
  const { requestStatus } = await import('../src/lib/request.js');
  // 1. No supplier keys registered (non-strict): a self-declared 0.1 tCO2e/t is labelled, but priced at EU default
  let keys = await seed();
  await kvs.delete('registry#KAN');
  jira.getIssue(keys[1]).properties['compass-cbam-inputs'] = { actualEmissions: 0.1 };
  const p = await load(false);
  const row = p.rows.find((r) => r.issueKey === keys[1]);
  assert.equal(row.basis, 'self-declared');
  assert.equal(row.currentEur, row.defaultEur);
  assert.equal(p.totals.savedEur, 0);
  assert.equal(p.registeredKeys, 0);
  // 2. A viewer without Edit issues: the file is reported, not stored, and still taken in later by an editor
  keys = await seed();
  await app.requestEvidenceBulkAction({ jql: JQL, confirmed: true }, {});
  const { issueKey } = supplierAnswers(keys, ARRIVALS[0]);
  jira.setReadOnly(true);
  const ro = await load();
  assert.equal(ro.intake[0].ok, false);
  assert.match(ro.intake[0].message, /Edit issues/);
  assert.equal(await kvs.get(`intake#${issueKey}`), undefined);
  jira.setReadOnly(false);
  const rw = await load();
  assert.equal(rw.rows.find((r) => r.issueKey === issueKey).basis, 'signed-evidence');
  // 3. A deleted request sub-task does not break intake for the others
  const other = ARRIVALS[2];
  jira.deleteIssue(jira.getIssue(keys[ARRIVALS[3].index]).properties['compass-evidence-request'].subtaskKey);
  supplierAnswers(keys, other);
  assert.equal((await load()).rows.find((r) => r.issueKey === keys[other.index]).basis, 'signed-evidence');
  // 4. The bulk write needs confirmed: true (MCP clients get no Rovo confirmation dialog)
  const refused = await app.requestEvidenceBulkAction({ jql: JQL }, {});
  assert.equal(refused.ok, false);
  assert.match(refused.message, /confirmed: true/);
  // 5. JQL: sub-tasks left out, ORDER BY kept, explicit issue types respected, empty refused
  assert.equal(shipmentsJql('project = TRADE ORDER BY created ASC'), '(project = TRADE) AND issuetype not in subTaskIssueTypes() ORDER BY created ASC');
  assert.equal(shipmentsJql('project = TRADE AND issuetype = Task'), 'project = TRADE AND issuetype = Task');
  assert.equal(shipmentsJql('  '), null);
  assert.equal((await app.planExposureReductionAction({ jql: '' })).ok, false);
  // 6. Any other move of the bill is explained in the feed, never shown as a verified saving
  const before = await load(false);
  getIssueText(keys[3], 'Tonnes: 300', 'Tonnes: 150');
  const after = await load(false);
  const ev = diffPortfolio(before, after);
  assert.deepEqual(ev.map((e) => [e.type, e.issueKey, e.reason]), [['changed', keys[3], 'shipment inputs edited']]);
  // 7. Jira timestamps with an offset are compared as times, not strings
  const req = { dueDate: '2026-12-31', requestedAt: '2026-12-05T06:30:00.000Z', supplier: 'X', fileName: 'x.evidence.json' };
  assert.equal(requestStatus(req, { evidence: { status: 'missing' }, attachment: { created: '2026-12-05T09:00:00.000+0300' }, asOf: new Date('2026-12-06') }).status, 'requested'); // 06:00Z, before the request
  assert.equal(requestStatus(req, { evidence: { status: 'missing' }, attachment: { created: '2026-12-05T09:45:00.000+0300' }, asOf: new Date('2026-12-06') }).status, 'received');
});

function getIssueText(key, from, to) {
  const issue = jira.getIssue(key);
  issue.description = issue.description.replace(from, to);
}
