// CBAM quarter report for a Jira project: one row per issue (shipment), built from the same deterministic check,
// evidence verification and audit-chain verification as the issue panel. Exports CSV and a draft XML.
//
// Pure orchestration: `search` (JQL, paged) and `evaluate` (per-issue inputs, evidence verdict, chain verdict,
// request status) are injected, so the same code runs against Jira in src/index.js and against mocks in the tests.
// Read-only: no audit entries, no comments, no property writes.
//
// XML: element names, their order and the code values are taken from the Commission's published schema
//   "CBAM Quarterly report structure XSD and stypes.xsd", QReport_18.30.xsd + "Report Structure ver 18.30.xlsx"
//   https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-archive_en  (read 4 Dec 2026)
// That schema is the TRANSITIONAL-period quarterly report (2023-2025). We found no published XSD for the
// definitive-period annual CBAM declaration, so the output is a draft structure, not a filing.
import { supplierCheck } from './supplier.js';
import { iso2Of } from './countries.js';

export const REPORT_MAX_ISSUES = 100; // 4 pages of 25; keeps one invocation inside Forge's function time limit
export const REPORT_PAGE = 25;
export const DRAFT_LABEL = 'Draft structure, verify against the current XSD before filing.';
export const XSD_NAMESPACE = 'http://xmlns.ec.eu/BusinessObjects/CBAM/Types/V1';
export const XSD_SOURCE = {
  label: 'CBAM Quarterly report structure XSD and "stypes.xsd" (QReport_18.30.xsd, 10 Sep 2024), European Commission, CBAM archive',
  url: 'https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-archive_en',
  file: 'https://taxation-customs.ec.europa.eu/document/download/b473e58d-655b-4d21-a4ef-144d48e9877a_en?filename=CBAM%20XSD%20version%2018.30.zip',
  structure: 'https://taxation-customs.ec.europa.eu/document/download/d3cc400c-ce53-43df-87ed-2b4bcaed4bb9_en?filename=Report%20Structure%20ver%2018.30.xlsx',
  checked: '2026-12-04',
};

/** Every QReport element the draft emits: parent type in QReport_18.30.xsd -> child elements, in schema order. */
export const XSD_CITED = {
  QReport: ['ReportingPeriod', 'Year', 'Remarks', 'ImportedGood'],
  ImportedGood: ['ItemNumber', 'CommodityCode', 'OriginCountry', 'MeasureImported', 'Remarks', 'GoodsEmissions'],
  CommodityCode: ['HsCode', 'CnCode', 'CommodityDetails'],
  CommodityDetails: ['Description'],
  OriginCountry: ['Country'],
  MeasureImported: ['NetMass', 'MeasurementUnit'],
  Remarks: ['AdditionalInformation'],
  GoodsEmissions: ['SequenceNumber', 'ProductionCountry', 'ProducedMeasure', 'DirectEmissions', 'IndirectEmissions', 'RemarksEmissions'],
  ProducedMeasure: ['NetMass', 'MeasurementUnit'],
  DirectEmissions: ['DeterminationType', 'ApplicableReportingTypeMethodology', 'SpecificEmbeddedEmissions', 'MeasurementUnit'],
  IndirectEmissions: ['SpecificEmbeddedEmissions', 'MeasurementUnit'],
  RemarksEmissions: ['SequenceNumber', 'AdditionalInformation'],
};
/** Mandatory in the XSD but not produced here: the declarant fills these in the CBAM Registry. */
export const XSD_OMITTED = ['SubmissionDate', 'Declarant', 'Signatures', 'ImportedGood/ImportedQuantity (Procedure, ImportArea, MeasureProcedureImported)', 'GoodsEmissions/ProdMethodQualifyingParams', 'DirectEmissions/ApplicableReportingTypeMethodology (supplier-signed values only)', 'IndirectEmissions/DeterminationType', 'IndirectEmissions/ElectricitySource'];
/** Code-list values from "Report Structure ver 18.30.xlsx" (sheets CL Reporting Period, CL Type of measurement unit, CLType of m.unit for emiss, CL Type of determination, CL Type of app Rep Method). */
export const CODES = {
  period: (q) => `Q${q}`,
  tonnes: '01',
  emissionsUnit: 'EMU1',
  determination: { actual: '01', estimated: '02' }, // 01 Actual data; 02 Estimated values including default values
  methodology: { defaults: 'TOM03' }, // TOM03 Default values made available and published by the Commission
};

export const EVIDENCE_CLASSES = ['verified', 'tampered', 'expired', 'unsigned', 'invalid'];
const TAMPER_CODES = new Set(['DIGEST_MISMATCH', 'BAD_SIGNATURE']);

/**
 * Evidence status for the report. `invalid` covers every other failed check (unknown or revoked key, wrong CN,
 * origin or issue, not yet valid, malformed); the code column says which.
 */
export function classifyEvidence(evidence) {
  if (!evidence || evidence.status === 'missing') return 'unsigned';
  if (evidence.status === 'verified') return 'verified';
  if (TAMPER_CODES.has(evidence.code)) return 'tampered';
  if (evidence.code === 'EXPIRED') return 'expired';
  return 'invalid';
}

export const projectJql = (projectKey) => `project = "${projectKey}" ORDER BY created ASC`;

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
const PROJECT = /^[A-Z][A-Z0-9_]{0,49}$/;

/** year: 2026-2050 or null (all). quarter: 1-4, 'none' (shipments without a quarter) or null (all). status: an evidence class or null. */
export function cleanFilters(raw = {}) {
  const y = Number(raw.year);
  const q = raw.quarter === 'none' ? 'none' : Number(raw.quarter);
  return {
    year: Number.isInteger(y) && y >= 2026 && y <= 2050 ? y : null,
    quarter: q === 'none' || (Number.isInteger(q) && q >= 1 && q <= 4) ? q : null,
    status: EVIDENCE_CLASSES.includes(raw.status) ? raw.status : null,
  };
}

/**
 * @param {{ projectKey: string, year?: number, quarter?: number|'none', status?: string }} args
 * @param {{ search: (jql: string, max: number, pageToken?: string) => Promise<{ issues: object[], nextPageToken?: string|null }>,
 *           evaluate: (issue: object) => Promise<{ inputs: object, basis?: object, evidence?: object, chain?: object, request?: object }>,
 *           now?: () => Date }} deps
 */
export async function buildReport(args, { search, evaluate, now = () => new Date() }) {
  const projectKey = String(args?.projectKey ?? '');
  if (!PROJECT.test(projectKey)) return { ok: false, message: 'A valid Jira project key is required.' };
  const filters = cleanFilters(args);
  const issues = [];
  let token;
  let truncated = false;
  for (;;) {
    const page = await search(projectJql(projectKey), REPORT_PAGE, token);
    issues.push(...(page.issues || []));
    token = page.nextPageToken || null;
    if (!token || !(page.issues || []).length) break;
    if (issues.length >= REPORT_MAX_ISSUES) { truncated = true; break; }
  }
  if (issues.length > REPORT_MAX_ISSUES) { issues.length = REPORT_MAX_ISSUES; truncated = true; }

  const rows = [];
  const skipped = [];
  for (const issue of issues) {
    let ev;
    try { ev = await evaluate(issue); } catch (e) { skipped.push({ issueKey: issue.key, reason: String(e.message).slice(0, 160) }); continue; }
    const i = ev.inputs || {};
    if (!i.cnCode || !i.originCountry || !i.tonnes) { skipped.push({ issueKey: issue.key, reason: 'missing CN code, origin or tonnes' }); continue; }
    const r = supplierCheck(i);
    const cbam = r.cbam && r.cbam.ok ? r.cbam : null;
    const evidence = ev.evidence || { status: 'missing', code: 'EVIDENCE_MISSING' };
    const basis = ev.basis ? ev.basis.source : 'eu-default';
    const chain = ev.chain || { status: 'empty', length: 0, head: null };
    const defaultSee = cbam && cbam.defaults ? round(cbam.defaults.total * (1 + markupOf(cbam)), 4) : null;
    rows.push({
      issueKey: issue.key,
      supplier: i.supplier || '(no supplier name)',
      cnCode: cbam ? cbam.input.cn : String(i.cnCode).replace(/\D/g, ''),
      originCountry: cbam ? cbam.input.country : String(i.originCountry),
      originIso2: iso2Of(i.originCountry),
      tonnes: Number(i.tonnes),
      year: cbam ? cbam.input.year : (Number(i.importYear) || 2026),
      quarter: Number(i.quarter) >= 1 && Number(i.quarter) <= 4 ? Number(i.quarter) : null,
      cbamApplies: !!cbam,
      goods: cbam ? cbam.sectorLabel : null,
      emissionsBasis: basis,
      seePerTonne: cbam ? cbam.seePerTonne : null,
      signedSeePerTonne: basis === 'signed-evidence' && cbam ? cbam.seePerTonne : null,
      defaultSeePerTonne: defaultSee,
      defaultDirect: cbam && cbam.defaults ? cbam.defaults.direct : null,
      defaultIndirect: cbam && cbam.defaults ? cbam.defaults.indirect : null,
      defaultMarkup: cbam ? markupOf(cbam) : null,
      embeddedEmissions: cbam ? round(cbam.seePerTonne * Number(i.tonnes), 4) : null,
      certificates: cbam ? cbam.certificates : null,
      cbamCostEur: cbam ? cbam.costEur ?? 0 : null,
      eudrInScope: !!(r.eudr && r.eudr.inScope),
      evidenceStatus: classifyEvidence(evidence),
      evidenceCode: evidence.code || null,
      evidenceKeyId: evidence.keyId || null,
      evidenceDigest: evidence.digest || null,
      evidenceValidUntil: evidence.data?.validUntil || null,
      installation: evidence.status === 'verified' ? evidence.data?.installation || null : null,
      chainStatus: chain.status,
      chainLength: chain.length || 0,
      chainHead: chain.head ? `#${chain.head.seq} sha256:${chain.head.hash}` : null,
      requestStatus: ev.request ? ev.request.status : 'none',
      requestOverdue: !!(ev.request && ev.request.overdue),
      requestDue: ev.request && ev.request.status !== 'none' ? ev.request.dueDate : null,
    });
  }

  const quarters = [...new Set(rows.map((r) => `${r.year}-${r.quarter ?? 'none'}`))].sort();
  const filtered = rows.filter((r) => (filters.year === null || r.year === filters.year)
    && (filters.quarter === null || (filters.quarter === 'none' ? r.quarter === null : r.quarter === filters.quarter))
    && (filters.status === null || r.evidenceStatus === filters.status));
  const cbamRows = filtered.filter((r) => r.cbamApplies);
  const count = (f) => filtered.filter(f).length;
  const totals = {
    issues: filtered.length,
    cbamIssues: cbamRows.length,
    tonnes: round(cbamRows.reduce((t, r) => t + r.tonnes, 0), 3),
    embeddedEmissions: round(cbamRows.reduce((t, r) => t + r.embeddedEmissions, 0), 3),
    certificates: round(cbamRows.reduce((t, r) => t + r.certificates, 0), 2),
    cbamCostEur: round(cbamRows.reduce((t, r) => t + r.cbamCostEur, 0), 2),
    evidence: Object.fromEntries(EVIDENCE_CLASSES.map((c) => [c, count((r) => r.evidenceStatus === c)])),
    signedTonnes: round(cbamRows.filter((r) => r.emissionsBasis === 'signed-evidence').reduce((t, r) => t + r.tonnes, 0), 3),
    chainProblems: count((r) => !['intact', 'empty'].includes(r.chainStatus)),
    openRequests: count((r) => r.requestStatus === 'requested' || r.requestStatus === 'received'),
  };
  return { ok: true, projectKey, filters, generatedAt: now().toISOString(), rows: filtered, totals, available: quarters, checked: rows.length, skipped, truncated, label: DRAFT_LABEL, source: XSD_SOURCE };
}

function markupOf(cbam) {
  // cbam.markup is 0 when actual data was used; the default mark-up is recovered from the first projection year.
  if (cbam.basis === 'default') return cbam.markup;
  const p = (cbam.projection || []).find((x) => x.year === cbam.input.year);
  return p ? p.markup : 0;
}

// ---------- CSV ----------
export const CSV_COLUMNS = [
  ['issue_key', (r) => r.issueKey],
  ['supplier', (r) => r.supplier],
  ['cn_code', (r) => r.cnCode],
  ['origin_country', (r) => r.originCountry],
  ['origin_iso2', (r) => r.originIso2],
  ['tonnes', (r) => r.tonnes],
  ['import_year', (r) => r.year],
  ['quarter', (r) => (r.quarter ? `Q${r.quarter}` : '')],
  ['cbam_good', (r) => (r.cbamApplies ? 'yes' : 'no')],
  ['emissions_basis', (r) => r.emissionsBasis],
  ['see_used_tco2e_per_t', (r) => r.seePerTonne],
  ['see_signed_tco2e_per_t', (r) => r.signedSeePerTonne],
  ['see_default_with_markup_tco2e_per_t', (r) => r.defaultSeePerTonne],
  ['default_direct_tco2e_per_t', (r) => r.defaultDirect],
  ['default_indirect_tco2e_per_t', (r) => r.defaultIndirect],
  ['embedded_emissions_tco2e', (r) => r.embeddedEmissions],
  ['certificates', (r) => r.certificates],
  ['cbam_cost_eur', (r) => r.cbamCostEur],
  ['evidence_status', (r) => r.evidenceStatus],
  ['evidence_code', (r) => r.evidenceCode],
  ['evidence_key_id', (r) => r.evidenceKeyId],
  ['evidence_digest', (r) => r.evidenceDigest],
  ['evidence_valid_until', (r) => r.evidenceValidUntil],
  ['audit_chain_status', (r) => r.chainStatus],
  ['audit_chain_entries', (r) => r.chainLength],
  ['audit_chain_head', (r) => r.chainHead],
  ['evidence_request_status', (r) => (r.requestOverdue ? 'requested (overdue)' : r.requestStatus)],
  ['evidence_request_due', (r) => r.requestDue],
];

/** One CSV cell (RFC 4180). Text that a spreadsheet would run as a formula (= + - @ tab CR) gets a leading apostrophe. */
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let s = String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(report) {
  const lines = [CSV_COLUMNS.map(([name]) => name).join(',')];
  for (const r of report.rows) lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(r))).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

// ---------- Draft XML ----------
export const xmlEscape = (v) => String(v ?? '')
  .replace(/[^\u0009\u000a\u000d -퟿-�]/g, ' ')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const el = (name, value, pad) => `${pad}<${name}>${xmlEscape(value)}</${name}>`;
const dec = (n, d) => String(round(Number(n), d));

/** Why a CBAM row cannot be placed in a QReport element (it still appears in the annex). */
export function xmlExclusion(row) {
  if (!row.cbamApplies) return 'not a CBAM good';
  if (!row.quarter) return 'no quarter on the issue';
  if (String(row.cnCode).length < 8) return 'CN code has fewer than 8 digits';
  if (!row.originIso2) return 'origin country has no ISO-2 code in the app table';
  return null;
}

function importedGood(row, n) {
  const p = '      ';
  const signed = row.emissionsBasis === 'signed-evidence';
  const remark = [
    `Jira ${row.issueKey}`, `supplier ${row.supplier}`,
    `evidence ${row.evidenceStatus.toUpperCase()}${row.evidenceCode ? ` (${row.evidenceCode})` : ''}${row.evidenceKeyId ? ` key ${row.evidenceKeyId}` : ''}${row.evidenceDigest ? ` ${String(row.evidenceDigest).slice(0, 23)}` : ''}`,
    `audit chain ${row.chainStatus}${row.chainHead ? ` ${row.chainHead.slice(0, 30)}` : ''}`,
  ].join(' | ').slice(0, 512);
  const emissionsRemark = (signed
    ? `Supplier-signed specific embedded emissions (one total figure, direct + indirect not split; reporting methodology not stated)${row.installation ? `, installation ${row.installation}` : ''}. Split and add installation data before filing.`
    : `EU default values as published (direct ${row.defaultDirect}, indirect ${row.defaultIndirect}); the certificate estimate adds a ${Math.round((row.defaultMarkup || 0) * 100)} % mark-up = ${row.defaultSeePerTonne} tCO2e/t.${row.emissionsBasis === 'self-declared' ? ` An unsigned self-declared value (${row.seePerTonne}) exists on the issue and is NOT exported.` : ''}`).slice(0, 512);
  const out = [
    '    <ImportedGood>',
    el('ItemNumber', n, p),
    `${p}<CommodityCode>`,
    el('HsCode', String(row.cnCode).slice(0, 6), `${p}  `),
    el('CnCode', String(row.cnCode).slice(0, 8), `${p}  `),
    `${p}  <CommodityDetails>`, el('Description', String(row.goods || '').slice(0, 512), `${p}    `), `${p}  </CommodityDetails>`,
    `${p}</CommodityCode>`,
    `${p}<OriginCountry>`, el('Country', row.originIso2, `${p}  `), `${p}</OriginCountry>`,
    `${p}<MeasureImported>`, el('NetMass', dec(row.tonnes, 6), `${p}  `), el('MeasurementUnit', CODES.tonnes, `${p}  `), `${p}</MeasureImported>`,
    `${p}<Remarks>`, el('AdditionalInformation', remark, `${p}  `), `${p}</Remarks>`,
    `${p}<GoodsEmissions>`,
    el('SequenceNumber', 1, `${p}  `),
    el('ProductionCountry', row.originIso2, `${p}  `),
    `${p}  <ProducedMeasure>`, el('NetMass', dec(row.tonnes, 6), `${p}    `), el('MeasurementUnit', CODES.tonnes, `${p}    `), `${p}  </ProducedMeasure>`,
    `${p}  <DirectEmissions>`,
    el('DeterminationType', signed ? CODES.determination.actual : CODES.determination.estimated, `${p}    `),
    // For a supplier-signed value the methodology (TOM01 Commission rules / TOM02 other) is the supplier's to state: left out.
    ...(signed ? [] : [el('ApplicableReportingTypeMethodology', CODES.methodology.defaults, `${p}    `)]),
    el('SpecificEmbeddedEmissions', dec(signed ? row.signedSeePerTonne : row.defaultDirect, 7), `${p}    `),
    el('MeasurementUnit', CODES.emissionsUnit, `${p}    `),
    `${p}  </DirectEmissions>`,
  ];
  if (!signed && Number(row.defaultIndirect) > 0) {
    out.push(`${p}  <IndirectEmissions>`, el('SpecificEmbeddedEmissions', dec(row.defaultIndirect, 7), `${p}    `), el('MeasurementUnit', CODES.emissionsUnit, `${p}    `), `${p}  </IndirectEmissions>`);
  }
  out.push(`${p}  <RemarksEmissions>`, el('SequenceNumber', 1, `${p}    `), el('AdditionalInformation', emissionsRemark, `${p}    `), `${p}  </RemarksEmissions>`, `${p}</GoodsEmissions>`, '    </ImportedGood>');
  return out.join('\n');
}

/**
 * Draft XML: one <QReport> per (year, quarter) in the Commission's namespace with only the cited elements, wrapped
 * in a CBAMVault envelope that carries the notice and a per-issue annex (evidence, audit chain, request status).
 * It is not schema-valid on purpose: the declarant, signature and customs-procedure blocks are missing.
 */
export function toDraftXml(report) {
  const groups = new Map();
  const annex = [];
  for (const row of report.rows) {
    const why = xmlExclusion(row);
    annex.push({ row, why });
    if (why) continue;
    const key = `${row.year}-Q${row.quarter}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<!-- ${DRAFT_LABEL.toUpperCase()} Generated by CBAMVault for Jira. Not a filing. -->`,
    `<CBAMVaultDraft xmlns="urn:cbamvault:draft:1" project="${xmlEscape(report.projectKey)}" generatedAt="${xmlEscape(report.generatedAt)}">`,
    el('Notice', DRAFT_LABEL, '  '),
    el('Scope', 'QReport elements below mirror the transitional-period quarterly report schema (QReport_18.30.xsd). No XSD for the definitive-period annual CBAM declaration was found on the Commission site on the date checked. Figures are indicative estimates.', '  '),
    `  <Schema checked="${XSD_SOURCE.checked}">`, el('Label', XSD_SOURCE.label, '    '), el('Page', XSD_SOURCE.url, '    '), el('File', XSD_SOURCE.file, '    '), el('CodeLists', XSD_SOURCE.structure, '    '), '  </Schema>',
    '  <OmittedMandatoryElements>', ...XSD_OMITTED.map((o) => el('Element', o, '    ')), '  </OmittedMandatoryElements>',
  ];
  for (const key of [...groups.keys()].sort()) {
    const rows = groups.get(key);
    const [year, period] = key.split('-');
    out.push(
      `  <QReport xmlns="${XSD_NAMESPACE}">`,
      el('ReportingPeriod', period, '    '),
      el('Year', year, '    '),
      '    <Remarks>', el('AdditionalInformation', `${DRAFT_LABEL} Jira project ${report.projectKey}, ${rows.length} imported good line(s).`.slice(0, 512), '      '), '    </Remarks>',
      ...rows.map((r, i) => importedGood(r, i + 1)),
      '  </QReport>',
    );
  }
  out.push('  <Annex>');
  for (const { row, why } of annex) {
    out.push(
      `    <Shipment issueKey="${xmlEscape(row.issueKey)}"${why ? ` excludedFromQReport="${xmlEscape(why)}"` : ''}>`,
      el('Supplier', row.supplier, '      '),
      el('CnCode', row.cnCode, '      '), el('OriginCountry', row.originCountry, '      '), el('Tonnes', row.tonnes, '      '),
      el('Period', `${row.year}${row.quarter ? `-Q${row.quarter}` : ''}`, '      '),
      el('EmissionsBasis', row.emissionsBasis, '      '),
      el('SpecificEmbeddedEmissionsUsed', row.seePerTonne ?? '', '      '),
      el('SpecificEmbeddedEmissionsSigned', row.signedSeePerTonne ?? '', '      '),
      el('SpecificEmbeddedEmissionsDefaultWithMarkup', row.defaultSeePerTonne ?? '', '      '),
      el('EmbeddedEmissions', row.embeddedEmissions ?? '', '      '),
      el('Certificates', row.certificates ?? '', '      '), el('EstimatedCostEur', row.cbamCostEur ?? '', '      '),
      `      <Evidence status="${row.evidenceStatus}" code="${xmlEscape(row.evidenceCode || '')}" keyId="${xmlEscape(row.evidenceKeyId || '')}" digest="${xmlEscape(row.evidenceDigest || '')}" validUntil="${xmlEscape(row.evidenceValidUntil || '')}"/>`,
      `      <AuditChain status="${xmlEscape(row.chainStatus)}" entries="${row.chainLength}" head="${xmlEscape(row.chainHead || '')}"/>`,
      `      <EvidenceRequest status="${xmlEscape(row.requestStatus)}" overdue="${row.requestOverdue}" due="${xmlEscape(row.requestDue || '')}"/>`,
      '    </Shipment>',
    );
  }
  out.push('  </Annex>', '</CBAMVaultDraft>', '');
  return out.join('\n');
}

export function reportFileName(report, ext) {
  const f = report.filters || {};
  const period = `${f.year ?? 'all-years'}${f.quarter ? `-${f.quarter === 'none' ? 'no-quarter' : `Q${f.quarter}`}` : ''}${f.status ? `-${f.status}` : ''}`;
  return `cbamvault-${report.projectKey}-${period}-DRAFT.${ext}`;
}
