// CBAM quarter report (project page) and supplier evidence request, against mocked Jira calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ed, toHex, toBase64 } from '../src/lib/crypto.js';
import { verifyEvidence, applyEvidence, evidenceDigest, signingMessage, makeRegistryEntry, EVIDENCE_FORMAT } from '../src/lib/evidence.js';
import { appendEntry, verifyChain, headOf } from '../src/lib/audit.js';
import { parseInputsFromText } from '../src/lib/supplier.js';
import { sanitizeInputs } from '../src/lib/validate.js';
import { buildReport, toCsv, toDraftXml, csvCell, classifyEvidence, cleanFilters, projectJql, reportFileName, xmlExclusion, XSD_CITED, XSD_NAMESPACE, DRAFT_LABEL, CODES, REPORT_MAX_ISSUES, REPORT_PAGE, CSV_COLUMNS } from '../src/lib/report.js';
import { buildRequest, cleanDueDate, createEvidenceRequest, requestStatus, requestAdf, evidenceFileName, requestTitle, REQUEST_KEY } from '../src/lib/request.js';
import { iso2Of } from '../src/lib/countries.js';

const ASOF = new Date('2026-12-04T10:00:00Z');
const sk = ed.utils.randomSecretKey();
const registry = { keys: [makeRegistryEntry({ keyId: 'demo-key-1', supplierId: 'demo-steel', supplierName: 'Demo Steel (fictional)', publicKey: toHex(ed.getPublicKey(sk)) })] };
const sign = (payload) => { const digest = evidenceDigest(payload); return { format: EVIDENCE_FORMAT, keyId: 'demo-key-1', payload, digest, signature: toBase64(ed.sign(signingMessage(digest), sk)) }; };
const steel = { supplierId: 'demo-steel', cnCode: '72085120', originCountry: 'TR', actualEmissions: 1.85, validFrom: '2026-01-01', validUntil: '2027-06-30' };
const chainOf = (issueKey, n) => { let chain = null; for (let i = 0; i < n; i += 1) ({ chain } = appendEntry(chain, { action: 'calculate', issueKey, payload: { i }, actor: 'acc-1', ts: `2026-12-04T10:00:0${i}Z` })); return chain; };

const desc = (lines) => ({ type: 'doc', content: lines.map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })) });
const text = (issue) => `${issue.fields.summary}\n${issue.fields.description.content.map((p) => p.content[0].text).join('\n')}`;
const issue = (key, lines, properties = {}) => ({ key, fields: { summary: `[Demo] ${key}`, description: desc(lines), project: { key: 'KAN' }, attachment: [] }, properties });

// Fictional project: verified steel, tampered steel, expired steel, unsigned aluminium, EUDR-only coffee, an incomplete issue.
const tampered = sign({ ...steel, issueKey: 'KAN-2' }); tampered.payload = { ...tampered.payload, actualEmissions: 0.4 };
const chain1 = chainOf('KAN-1', 3);
const chain2 = chainOf('KAN-2', 2); const edited = JSON.parse(JSON.stringify(chain2)); edited.entries[0].payload.i = 99;
const ISSUES = [
  issue('KAN-1', ['Supplier: Anatolia Demo Steel (FICTIONAL)', 'CN: 7208 51 20', 'Origin: TR', 'Tonnes: 100', 'Quarter: 3'], { 'compass-supplier-evidence': sign({ ...steel, issueKey: 'KAN-1', installation: 'DEMO-INSTALLATION-001' }), 'compass-audit-chain': chain1, [REQUEST_KEY]: { version: 1, issueKey: 'KAN-1', supplier: 'Anatolia Demo Steel (FICTIONAL)', dueDate: '2026-12-18', mode: 'subtask', subtaskKey: 'KAN-9', fileName: 'x.evidence.json', requestedAt: '2026-12-01T09:00:00.000Z', previousDigest: null } }),
  issue('KAN-2', ['Supplier: Anatolia Demo Steel (FICTIONAL)', 'CN: 7208 51 20', 'Origin: TR', 'Tonnes: 40', 'Quarter: 3'], { 'compass-supplier-evidence': tampered, 'compass-audit-chain': edited }),
  issue('KAN-3', ['Supplier: =HYPERLINK("http://evil.example","Steel, Old & Co")', 'CN: 7208 51 20', 'Origin: Türkiye', 'Tonnes: 10', 'Quarter: 4'], { 'compass-supplier-evidence': sign({ ...steel, validUntil: '2026-06-30' }) }),
  issue('KAN-4', ['Supplier: Ege Demo Aluminium (FICTIONAL)', 'CN: 7601 10 90', 'Origin: TR', 'Tonnes: 25', 'Quarter: 3'], { [REQUEST_KEY]: { version: 1, issueKey: 'KAN-4', supplier: 'Ege Demo Aluminium (FICTIONAL)', dueDate: '2026-11-20', mode: 'comment', commentId: '10042', fileName: 'ege.evidence.json', requestedAt: '2026-11-06T09:00:00.000Z', previousDigest: null } }),
  issue('KAN-5', ['Supplier: Cerrado Demo Coffee (FICTIONAL)', 'CN: 0901 11 00', 'Origin: Brazil', 'Tonnes: 20']),
  issue('KAN-6', ['Just a note, no shipment data']),
];
const anchors = { 'KAN-1': headOf(chain1), 'KAN-2': headOf(chain2) };
const clean = (raw) => sanitizeInputs(raw).inputs;

/** The same per-issue evaluation as projectReport() in src/index.js, with Jira and app storage replaced by fixtures. */
const deps = (issues = ISSUES, calls = []) => ({
  now: () => ASOF,
  search: async (jql, max, pageToken) => {
    calls.push({ jql, max, pageToken });
    const start = pageToken ? Number(pageToken) : 0;
    const page = issues.slice(start, start + max);
    return { issues: page, nextPageToken: start + max < issues.length ? String(start + max) : null };
  },
  evaluate: async (i) => {
    const inputs = { ...clean(parseInputsFromText(text(i))), ...clean(i.properties['compass-cbam-inputs'] || {}) };
    const evidence = verifyEvidence(i.properties['compass-supplier-evidence'] ?? null, { registry, asOf: ASOF, expect: { cnCode: inputs.cnCode, originCountry: inputs.originCountry, issueKey: i.key } });
    const { inputs: effective, basis } = applyEvidence(inputs, evidence, { strict: true });
    const chain = verifyChain(i.properties['compass-audit-chain'] ?? null, { anchor: anchors[i.key] || null, issueKey: i.key });
    return { inputs: effective, basis, evidence, chain, request: requestStatus(i.properties[REQUEST_KEY] ?? null, { evidence, asOf: ASOF }) };
  },
});

test('report: one row per shipment with CN, origin, tonnes, signed vs default emissions, evidence and audit-chain status', async () => {
  const calls = [];
  const r = await buildReport({ projectKey: 'KAN' }, deps(ISSUES, calls));
  assert.equal(r.ok, true);
  assert.equal(calls[0].jql, 'project = "KAN" ORDER BY created ASC');
  assert.deepEqual(r.rows.map((x) => x.issueKey), ['KAN-1', 'KAN-2', 'KAN-3', 'KAN-4', 'KAN-5']);
  assert.deepEqual(r.skipped, [{ issueKey: 'KAN-6', reason: 'missing CN code, origin or tonnes' }]);
  const [k1, k2, k3, k4, k5] = r.rows;
  // verified: the signed 1.85 is used, and the default it replaces is still shown
  assert.equal(k1.evidenceStatus, 'verified');
  assert.equal(k1.emissionsBasis, 'signed-evidence');
  assert.equal(k1.seePerTonne, 1.85);
  assert.equal(k1.signedSeePerTonne, 1.85);
  assert.ok(k1.defaultSeePerTonne > 1.85);
  assert.equal(k1.embeddedEmissions, 185);
  assert.equal(k1.originIso2, 'TR');
  assert.equal(k1.chainStatus, 'intact');
  assert.equal(k1.chainLength, 3);
  assert.equal(k1.requestStatus, 'verified');
  // tampered: digest mismatch, EU default with mark-up is used, the edited audit chain is reported
  assert.equal(k2.evidenceStatus, 'tampered');
  assert.equal(k2.evidenceCode, 'DIGEST_MISMATCH');
  assert.equal(k2.emissionsBasis, 'eu-default');
  assert.equal(k2.signedSeePerTonne, null);
  assert.equal(k2.seePerTonne, k2.defaultSeePerTonne);
  assert.equal(k2.chainStatus, 'tampered');
  // expired
  assert.equal(k3.evidenceStatus, 'expired');
  assert.equal(k3.emissionsBasis, 'eu-default');
  assert.equal(k3.chainStatus, 'empty');
  // unsigned, with an overdue request
  assert.equal(k4.evidenceStatus, 'unsigned');
  assert.equal(k4.requestStatus, 'requested');
  assert.equal(k4.requestOverdue, true);
  // EUDR-only issue: listed, but not a CBAM good and not in the totals
  assert.equal(k5.cbamApplies, false);
  assert.equal(k5.eudrInScope, true);
  assert.deepEqual(r.totals.evidence, { verified: 1, tampered: 1, expired: 1, unsigned: 2, invalid: 0 });
  assert.equal(r.totals.cbamIssues, 4);
  assert.equal(r.totals.tonnes, 175);
  assert.equal(r.totals.signedTonnes, 100);
  assert.equal(r.totals.chainProblems, 1);
  assert.equal(r.totals.openRequests, 1);
  assert.equal(r.totals.cbamCostEur, Math.round((k1.cbamCostEur + k2.cbamCostEur + k3.cbamCostEur + k4.cbamCostEur) * 100) / 100);
});

test('report filters: quarter, year, evidence status; invalid filter values mean "all"', async () => {
  const q3 = await buildReport({ projectKey: 'KAN', year: 2026, quarter: 3 }, deps());
  assert.deepEqual(q3.rows.map((x) => x.issueKey), ['KAN-1', 'KAN-2', 'KAN-4']);
  assert.deepEqual((await buildReport({ projectKey: 'KAN', quarter: '4' }, deps())).rows.map((x) => x.issueKey), ['KAN-3']);
  assert.deepEqual((await buildReport({ projectKey: 'KAN', quarter: 'none' }, deps())).rows.map((x) => x.issueKey), ['KAN-5']);
  assert.deepEqual((await buildReport({ projectKey: 'KAN', status: 'tampered' }, deps())).rows.map((x) => x.issueKey), ['KAN-2']);
  assert.deepEqual((await buildReport({ projectKey: 'KAN', quarter: 3, status: 'unsigned' }, deps())).rows.map((x) => x.issueKey), ['KAN-4']);
  assert.equal((await buildReport({ projectKey: 'KAN', year: 2027 }, deps())).rows.length, 0);
  assert.deepEqual(cleanFilters({ year: '1999', quarter: '9', status: 'drop table' }), { year: null, quarter: null, status: null });
  assert.deepEqual(q3.available, ['2026-3', '2026-4', '2026-none']);
  assert.equal(reportFileName(q3, 'csv'), 'cbamvault-KAN-2026-Q3-DRAFT.csv');
  assert.equal((await buildReport({ projectKey: 'KAN"; DROP' }, deps())).ok, false);
  assert.equal(projectJql('KAN'), 'project = "KAN" ORDER BY created ASC');
});

test('report pages through the JQL search and stops at the issue cap', async () => {
  const many = Array.from({ length: REPORT_MAX_ISSUES + 30 }, (_, n) => issue(`KAN-${n + 1}`, ['Supplier: Bulk Demo', 'CN: 7208 51 20', 'Origin: TR', 'Tonnes: 1', 'Quarter: 1']));
  const calls = [];
  const r = await buildReport({ projectKey: 'KAN' }, deps(many, calls));
  assert.equal(calls.length, REPORT_MAX_ISSUES / REPORT_PAGE);
  assert.deepEqual(calls.map((c) => c.pageToken), [undefined, '25', '50', '75']);
  assert.equal(r.rows.length, REPORT_MAX_ISSUES);
  assert.equal(r.truncated, true);
  // one issue failing does not sink the report
  const d = deps(ISSUES.slice(0, 2));
  const evaluate = d.evaluate; d.evaluate = async (i) => { if (i.key === 'KAN-1') throw new Error('boom'); return evaluate(i); };
  const partial = await buildReport({ projectKey: 'KAN' }, d);
  assert.deepEqual(partial.skipped, [{ issueKey: 'KAN-1', reason: 'boom' }]);
  assert.equal(partial.rows.length, 1);
});

test('CSV: header + one line per row, RFC 4180 quoting, spreadsheet formulas neutralised', async () => {
  const r = await buildReport({ projectKey: 'KAN' }, deps());
  const csv = toCsv(r);
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines.length, 6);
  assert.equal(lines[0], CSV_COLUMNS.map(([n]) => n).join(','));
  for (const col of ['cn_code', 'origin_country', 'tonnes', 'see_signed_tco2e_per_t', 'see_default_with_markup_tco2e_per_t', 'embedded_emissions_tco2e', 'evidence_status', 'audit_chain_status', 'evidence_request_status']) assert.ok(lines[0].split(',').includes(col), col);
  assert.match(lines[1], /^KAN-1,Anatolia Demo Steel \(FICTIONAL\),72085120,Türkiye,TR,100,2026,Q3,yes,signed-evidence,1\.85,1\.85,/);
  assert.match(lines[1], /,verified,VERIFIED,demo-key-1,sha256:[0-9a-f]{64},2027-06-30,intact,3,#3 sha256:[0-9a-f]{64},verified,2026-12-18$/);
  assert.match(lines[2], /,tampered,DIGEST_MISMATCH,/);
  assert.match(lines[3], /^KAN-3,"'=HYPERLINK\(""http:\/\/evil\.example"",""Steel, Old & Co""\)",/); // quoted, and not a formula
  assert.match(lines[4], /,unsigned,EVIDENCE_MISSING,,,,empty,0,,requested \(overdue\),2026-11-20$/);
  assert.match(lines[5], /^KAN-5,.*,no,eu-default,,,,,,,,,unsigned,/);
  assert.equal(csvCell('+1'), "'+1");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell(-5), '-5'); // real numbers stay numbers
  assert.equal(csvCell('a\nb'), '"a\nb"');
  assert.equal(csvCell(null), '');
});

test('XML draft: only cited QReport element names, in schema order, with the draft label; app data stays in the annex', async () => {
  const r = await buildReport({ projectKey: 'KAN' }, deps());
  const xml = toDraftXml(r);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<!-- DRAFT STRUCTURE, VERIFY AGAINST THE CURRENT XSD BEFORE FILING\./);
  assert.ok(xml.includes(`<Notice>${DRAFT_LABEL}</Notice>`));
  assert.match(DRAFT_LABEL, /^Draft structure, verify against the current XSD before filing\.$/);
  const reports = [...xml.matchAll(/<QReport xmlns="([^"]+)">([\s\S]*?)<\/QReport>/g)];
  assert.deepEqual(reports.map((m) => m[1]), [XSD_NAMESPACE, XSD_NAMESPACE]);
  assert.deepEqual(reports.map((m) => [m[2].match(/<Year>(\d+)</)[1], m[2].match(/<ReportingPeriod>(\w+)</)[1]]), [['2026', 'Q3'], ['2026', 'Q4']]);
  // every element inside QReport is cited from QReport_18.30.xsd, under the right parent and in the schema's order
  const allowed = new Set(Object.values(XSD_CITED).flat());
  for (const [, , body] of reports) {
    const stack = ['QReport'];
    const seen = { QReport: [] };
    for (const [, close, name] of body.matchAll(/<(\/?)([A-Za-z]+)[^>]*>/g)) {
      if (close) { if (stack[stack.length - 1] === name && XSD_CITED[name]) stack.pop(); continue; }
      assert.ok(allowed.has(name), `uncited element ${name}`);
      const parent = stack[stack.length - 1];
      assert.ok(XSD_CITED[parent].includes(name), `${name} is not a child of ${parent} in the cited schema`);
      const order = seen[parent] || (seen[parent] = []);
      if (order.length) assert.ok(XSD_CITED[parent].indexOf(name) >= XSD_CITED[parent].indexOf(order[order.length - 1]), `${name} out of order in ${parent}`);
      order.push(name);
      if (XSD_CITED[name]) { stack.push(name); seen[name] = []; }
    }
    assert.deepEqual(stack, ['QReport']);
  }
  const q3 = reports[0][2];
  assert.equal(q3.match(/<ImportedGood>/g).length, 3);
  assert.ok(q3.includes('<HsCode>720851</HsCode>') && q3.includes('<CnCode>72085120</CnCode>') && q3.includes('<Country>TR</Country>'));
  assert.ok(q3.includes(`<NetMass>100</NetMass>`) && q3.includes(`<MeasurementUnit>${CODES.tonnes}</MeasurementUnit>`));
  // signed row: actual data (01), 1.85; default rows: estimated (02) + TOM03 and the published default, not the marked-up value
  const goods = q3.split('<ImportedGood>').slice(1);
  assert.ok(goods[0].includes('<DeterminationType>01</DeterminationType>') && goods[0].includes('<SpecificEmbeddedEmissions>1.85</SpecificEmbeddedEmissions>'));
  assert.ok(!goods[0].includes('ApplicableReportingTypeMethodology'));
  assert.ok(goods[1].includes('<DeterminationType>02</DeterminationType>') && goods[1].includes('<ApplicableReportingTypeMethodology>TOM03</ApplicableReportingTypeMethodology>'));
  assert.ok(goods[1].includes(`<SpecificEmbeddedEmissions>${r.rows[1].defaultDirect}</SpecificEmbeddedEmissions>`));
  assert.match(goods[1], /evidence TAMPERED \(DIGEST_MISMATCH\)/);
  assert.match(goods[1], /audit chain tampered/);
  // untrusted text is escaped; the coffee issue is annex-only
  assert.ok(xml.includes('=HYPERLINK(&quot;http://evil.example&quot;,&quot;Steel, Old &amp; Co&quot;)'));
  assert.doesNotMatch(xml, /Steel, Old & Co/);
  assert.ok(xml.includes('<Shipment issueKey="KAN-5" excludedFromQReport="not a CBAM good">'));
  assert.equal(xml.match(/<Shipment /g).length, 5);
  assert.match(xml, /<Evidence status="verified" code="VERIFIED" keyId="demo-key-1" digest="sha256:[0-9a-f]{64}" validUntil="2027-06-30"\/>/);
  assert.match(xml, /<AuditChain status="tampered" entries="2"/);
  assert.match(xml, /<EvidenceRequest status="requested" overdue="true" due="2026-11-20"\/>/);
  assert.match(xml, /taxation-customs\.ec\.europa\.eu/);
  assert.equal(xmlExclusion({ cbamApplies: true, quarter: null, cnCode: '72085120', originIso2: 'TR' }), 'no quarter on the issue');
  assert.equal(xmlExclusion({ cbamApplies: true, quarter: 1, cnCode: '7208', originIso2: 'TR' }), 'CN code has fewer than 8 digits');
});

test('evidence classes and ISO-2 lookup', () => {
  assert.equal(classifyEvidence(null), 'unsigned');
  assert.equal(classifyEvidence({ status: 'missing', code: 'EVIDENCE_MISSING' }), 'unsigned');
  assert.equal(classifyEvidence({ status: 'verified', code: 'VERIFIED' }), 'verified');
  assert.equal(classifyEvidence({ status: 'invalid', code: 'BAD_SIGNATURE' }), 'tampered');
  assert.equal(classifyEvidence({ status: 'invalid', code: 'EXPIRED' }), 'expired');
  assert.equal(classifyEvidence({ status: 'invalid', code: 'KEY_REVOKED' }), 'invalid');
  assert.equal(iso2Of('Türkiye'), 'TR');
  assert.equal(iso2Of('turkey'), 'TR');
  assert.equal(iso2Of('br'), 'BR');
  assert.equal(iso2Of('Atlantis'), null);
});

// ---------------- Supplier evidence request ----------------
const REQ = { issueKey: 'KAN-1', supplier: 'Anatolia Demir Çelik A.Ş. (FICTIONAL)', cnCode: '72085120', originCountry: 'TR', dueDate: '2026-12-18', actor: 'acc-1' };

test('evidence request: validated record, due date rules, supplier file name', () => {
  const b = buildRequest(REQ, ASOF);
  assert.equal(b.ok, true);
  assert.deepEqual(b.request, { version: 1, issueKey: 'KAN-1', supplier: 'Anatolia Demir Çelik A.Ş. (FICTIONAL)', cnCode: '72085120', originCountry: 'TR', dueDate: '2026-12-18', mode: 'subtask', fileName: 'anatolia-demir-celik-a-s-fictional.evidence.json', requestedAt: '2026-12-04T10:00:00.000Z', requestedBy: 'acc-1', previousDigest: null });
  assert.equal(requestTitle(b.request), 'Evidence requested from Anatolia Demir Çelik A.Ş. (FICTIONAL)');
  assert.match(buildRequest({ ...REQ, supplier: '  ' }, ASOF).message, /Supplier name is required/);
  assert.match(buildRequest({ ...REQ, dueDate: '2026-12-03' }, ASOF).message, /in the past/);
  assert.match(buildRequest({ ...REQ, dueDate: '2026-02-30' }, ASOF).message, /calendar date/);
  assert.match(buildRequest({ ...REQ, dueDate: '18.12.2026' }, ASOF).message, /calendar date/);
  assert.match(buildRequest({ ...REQ, dueDate: '2029-01-01' }, ASOF).message, /two years/);
  assert.equal(buildRequest({ ...REQ, mode: 'email' }, ASOF).ok, false);
  assert.deepEqual(cleanDueDate('', ASOF), { ok: true, dueDate: '2026-12-18' }); // default: 14 days
  assert.equal(evidenceFileName('???'), 'supplier.evidence.json');
  assert.match(evidenceFileName('x'.repeat(200)), /^x{40}\.evidence\.json$/);
  assert.equal(evidenceFileName('Anatolia Demir Celik A.S. (fictional demo supplier, Iskenderun)'), 'anatolia-demir-celik-a-s-fictional-demo.evidence.json'); // no dash left by the 40-char cut
});

test('evidence request: sub-task with due date and signing instructions (mocked Jira)', async () => {
  const { request } = buildRequest(REQ, ASOF);
  const calls = [];
  const r = await createEvidenceRequest(request, {
    findSubtaskType: async () => '10003',
    createSubtask: async (fields) => { calls.push(fields); return { key: 'KAN-7' }; },
    postComment: async () => { throw new Error('must not comment'); },
  });
  assert.equal(r.ok, true);
  assert.equal(r.request.subtaskKey, 'KAN-7');
  assert.equal(r.request.mode, 'subtask');
  assert.equal(r.note, undefined);
  const [fields] = calls;
  assert.equal(fields.summary, 'Evidence requested from Anatolia Demir Çelik A.Ş. (FICTIONAL)');
  assert.deepEqual(fields.parent, { key: 'KAN-1' });
  assert.deepEqual(fields.issuetype, { id: '10003' });
  assert.equal(fields.duedate, '2026-12-18');
  const body = JSON.stringify(fields.description);
  for (const s of ['anatolia-demir-celik-a-s-fictional.evidence.json', 'compass-evidence/v1', 'Ed25519', 'sha256:', '2026-12-18', 'KAN-1', '72085120', 'Never send the private key']) assert.ok(body.includes(s), s);
  // the template the supplier fills in carries the issue binding and the shipment's CN and origin
  const template = JSON.parse(requestAdf(request).content.find((n) => n.type === 'codeBlock').content[0].text);
  assert.equal(template.format, 'compass-evidence/v1');
  assert.equal(template.payload.issueKey, 'KAN-1');
  assert.equal(template.payload.cnCode, '72085120');
  assert.equal(template.payload.originCountry, 'TR');
});

test('evidence request: falls back when the due date field or the sub-task type is missing; comment mode', async () => {
  const { request } = buildRequest(REQ, ASOF);
  // create screen without Due date: retried without it, and the result says so
  const tries = [];
  const noDue = await createEvidenceRequest(request, {
    findSubtaskType: async () => '10003',
    createSubtask: async (fields) => { tries.push(fields); if ('duedate' in fields) throw new Error('cannot create sub-task (400): {"errors":{"duedate":"Field \'duedate\' cannot be set."}}'); return { key: 'KAN-8' }; },
    postComment: async () => { throw new Error('must not comment'); },
  });
  assert.equal(tries.length, 2);
  assert.equal(noDue.request.subtaskKey, 'KAN-8');
  assert.equal(noDue.request.dueDateOnSubtask, false);
  assert.match(noDue.note, /no Due date field/);
  // no sub-task type in the project: a comment instead, reported honestly
  const comments = [];
  const noType = await createEvidenceRequest(request, { findSubtaskType: async () => null, createSubtask: async () => { throw new Error('unreachable'); }, postComment: async (adf) => { comments.push(adf); return 10050; } });
  assert.equal(noType.request.mode, 'comment');
  assert.equal(noType.request.commentId, '10050');
  assert.equal(noType.request.subtaskKey, undefined);
  assert.match(noType.note, /no sub-task issue type.*comment was posted instead/);
  assert.equal(comments[0].type, 'doc');
  // Jira refuses the sub-task (e.g. the parent is itself a sub-task): comment instead
  const refused = await createEvidenceRequest(request, { findSubtaskType: async () => '10003', createSubtask: async () => { throw new Error('cannot create sub-task (400): parent is a sub-task'); }, postComment: async () => '10051' });
  assert.equal(refused.request.mode, 'comment');
  assert.match(refused.note, /parent is a sub-task/);
  // explicit comment mode never touches issue types
  const direct = await createEvidenceRequest({ ...request, mode: 'comment' }, { findSubtaskType: async () => { throw new Error('unreachable'); }, createSubtask: async () => { throw new Error('unreachable'); }, postComment: async () => '10052' });
  assert.equal(direct.request.commentId, '10052');
  assert.equal(direct.note, undefined);
  // if the comment also fails, the error surfaces (nothing is recorded as requested)
  await assert.rejects(createEvidenceRequest({ ...request, mode: 'comment' }, { postComment: async () => { throw new Error('Cannot comment on KAN-1 (403)'); } }), /403/);
});

test('evidence request status: requested -> received -> verified, overdue, renewal', () => {
  const { request } = buildRequest(REQ, ASOF);
  const stored = { ...request, subtaskKey: 'KAN-7' };
  const missing = { status: 'missing', code: 'EVIDENCE_MISSING' };
  assert.equal(requestStatus(null, { evidence: missing }).status, 'none');
  assert.equal(requestStatus({ junk: true }, { evidence: missing }).status, 'none');
  const requested = requestStatus(stored, { evidence: missing, asOf: ASOF });
  assert.deepEqual([requested.status, requested.overdue, requested.ref, requested.dueDate], ['requested', false, 'KAN-7', '2026-12-18']);
  assert.equal(requestStatus(stored, { evidence: missing, asOf: '2026-12-18' }).overdue, false); // due day itself is not overdue
  const late = requestStatus(stored, { evidence: missing, asOf: '2026-12-19' });
  assert.equal(late.overdue, true);
  assert.match(late.detail, /^Overdue since 2026-12-18/);
  // a file attached after the request, not loaded yet
  const waiting = requestStatus(stored, { evidence: missing, attachment: { created: '2026-12-05T08:00:00.000+0000' }, asOf: ASOF });
  assert.equal(waiting.status, 'received');
  assert.match(waiting.detail, /Use attached evidence/);
  assert.equal(requestStatus(stored, { evidence: missing, attachment: { created: '2026-11-01T08:00:00.000+0000' }, asOf: ASOF }).status, 'requested'); // older file
  // evidence on the issue: verified, or received-but-invalid (never "verified" without the signature check)
  const good = verifyEvidence(sign({ ...steel, issueKey: 'KAN-1' }), { registry, asOf: ASOF, expect: { cnCode: '72085120', originCountry: 'TR', issueKey: 'KAN-1' } });
  assert.equal(requestStatus(stored, { evidence: good, asOf: '2027-01-01' }).status, 'verified');
  assert.equal(requestStatus(stored, { evidence: good, asOf: '2027-01-01' }).overdue, false);
  const bad = verifyEvidence(tampered, { registry, asOf: ASOF, expect: { cnCode: '72085120', originCountry: 'TR', issueKey: 'KAN-2' } });
  const received = requestStatus(stored, { evidence: bad, asOf: ASOF });
  assert.equal(received.status, 'received');
  assert.match(received.detail, /DIGEST_MISMATCH/);
  // renewal: the expired file that was already there does not count; a new one does
  const renewal = { ...stored, previousDigest: good.digest };
  assert.equal(requestStatus(renewal, { evidence: good, asOf: ASOF }).status, 'requested');
  const fresh = verifyEvidence(sign({ ...steel, issueKey: 'KAN-1', validUntil: '2028-06-30' }), { registry, asOf: ASOF, expect: { cnCode: '72085120', originCountry: 'TR', issueKey: 'KAN-1' } });
  assert.equal(requestStatus(renewal, { evidence: fresh, asOf: ASOF }).status, 'verified');
});

test('wiring: resolvers, audit action, manifest module and scopes for the two features', () => {
  const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const req = src.slice(src.indexOf('async function openEvidenceRequest'), src.indexOf('// ---------------- Project page'));
  assert.match(req, /putIssueProperty\(issueKey, REQUEST_KEY, created\.request\)/);
  assert.match(req, /recordAudit\(issueKey, 'evidence-requested'/);
  const { entry } = appendEntry(null, { action: 'evidence-requested', issueKey: 'KAN-1', payload: { supplier: 'x', dueDate: '2026-12-18' }, actor: 'acc-1' });
  assert.equal(entry.action, 'evidence-requested');
  // the report resolver is read-only: no property writes, no comments, no audit entries
  const rep = src.slice(src.indexOf('// ---------------- Project page: CBAM quarter report'), src.indexOf('// ---------------- Project page: CBAM bill tracker'));
  assert.match(rep, /resolver\.define\('reportLoad'/);
  assert.doesNotMatch(rep, /putIssueProperty|postComment|recordAudit|kvs\.set|method: '(POST|PUT|DELETE)'/);
  // project page module -> Custom UI resource -> committed bundle
  assert.match(manifest, /jira:projectPage:\n\s+- key: compass-cbam-quarter-report\n\s+resource: report\n\s+resolver:\n\s+function: panel-resolver\n\s+title: CBAM quarter report/);
  assert.match(manifest, /- key: report\n\s+path: static\/report/);
  const html = readFileSync(new URL('../static/report/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*src=)|style=|https?:\/\//); // no inline script or style, nothing loaded from another host
  assert.ok(readFileSync(new URL('../static/report/app.js', import.meta.url), 'utf8').includes('reportLoad'));
  const ui = readFileSync(new URL('../src/report-ui/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(ui, /innerHTML|insertAdjacentHTML|document\.write/);
  assert.match(ui, /Draft structure, verify against the current XSD before filing\./);
  // still the same three scopes
  assert.deepEqual([...manifest.split(/^permissions:\s*$/m)[1].split(/^\S/m)[0].matchAll(/^\s+-\s+([a-z:-]+)\s*$/gm)].map((m) => m[1]).sort(), ['read:jira-work', 'storage:app', 'write:jira-work']);
});
