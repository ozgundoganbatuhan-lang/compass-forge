// CBAM quarter report: Custom UI for the jira:projectPage module. Plain DOM, no framework; every value is set with
// textContent, so supplier names and issue text are never parsed as HTML. Bundled to static/report/app.js by
// `npm run build:report` (esbuild); the bundle is committed so `forge deploy` needs no build step.
import { invoke, view, router } from '@forge/bridge';

const app = document.getElementById('app');
const state = { year: '', quarter: '', status: '', report: null, loading: true, error: null, packing: false };

const h = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c.nodeType ? c : document.createTextNode(String(c)));
  return node;
};
const num = (n, d = 2) => (n === null || n === undefined ? '–' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const eur = (n) => (n === null || n === undefined ? '–' : `€${num(n)}`);
const lz = (text, tone) => h('span', { class: `lz ${tone || ''}` }, text);

const EVIDENCE_TONE = { verified: 'ok', tampered: 'bad', expired: 'warn', invalid: 'bad', unsigned: '' };
const CHAIN_TONE = { intact: 'ok', empty: '', unanchored: 'warn', tampered: 'bad', rewritten: 'bad', missing: 'bad' };
const REQUEST_TONE = { requested: 'info', received: 'warn', verified: 'ok', none: '' };
const BASIS = { 'signed-evidence': ['signed', 'ok'], 'eu-default': ['EU default', ''], 'self-declared': ['self-declared', 'warn'] };

function download(file, type) {
  const url = URL.createObjectURL(new Blob([file.text], { type }));
  const a = h('a', { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function select(label, key, options) {
  const el = h('select', { id: `f-${key}`, onchange: (e) => { state[key] = e.target.value; load(); } },
    options.map(([value, text]) => h('option', { value, selected: String(state[key]) === String(value) }, text)));
  return h('label', { for: `f-${key}` }, label, el);
}

function row(r) {
  const [basisText, basisTone] = BASIS[r.emissionsBasis] || [r.emissionsBasis, ''];
  return h('tr', {},
    h('td', {}, h('a', { href: `/browse/${r.issueKey}`, onclick: (e) => { e.preventDefault(); router.open(`/browse/${r.issueKey}`); } }, r.issueKey)),
    h('td', { class: 'wrap' }, r.supplier),
    h('td', {}, r.cnCode, r.goods ? h('small', {}, r.goods) : null),
    h('td', {}, r.originCountry),
    h('td', { class: 'num' }, num(r.tonnes, 0)),
    h('td', {}, `${r.year}${r.quarter ? ` Q${r.quarter}` : ''}`),
    h('td', { class: 'num' }, r.cbamApplies ? num(r.seePerTonne, 4) : '–', r.cbamApplies ? h('small', {}, lz(basisText, basisTone)) : h('small', {}, 'not a CBAM good')),
    h('td', { class: 'num' }, r.cbamApplies ? num(r.defaultSeePerTonne, 4) : '–'),
    h('td', { class: 'num' }, r.cbamApplies ? num(r.embeddedEmissions, 2) : '–'),
    h('td', { class: 'num' }, r.cbamApplies ? eur(r.cbamCostEur) : '–'),
    h('td', {}, lz(r.evidenceStatus, EVIDENCE_TONE[r.evidenceStatus]), r.evidenceStatus !== 'verified' && r.evidenceStatus !== 'unsigned' ? h('small', {}, r.evidenceCode) : null),
    h('td', {}, lz(r.chainStatus, CHAIN_TONE[r.chainStatus]), h('small', {}, `${r.chainLength} entr${r.chainLength === 1 ? 'y' : 'ies'}`)),
    h('td', {}, r.requestStatus === 'none' ? '–' : lz(r.requestOverdue ? 'overdue' : r.requestStatus, r.requestOverdue ? 'bad' : REQUEST_TONE[r.requestStatus]), r.requestDue ? h('small', {}, `due ${r.requestDue}`) : null),
  );
}

function render() {
  const r = state.report;
  const years = [['', 'All years'], ...[2026, 2027, 2028, 2029, 2030].map((y) => [y, String(y)])];
  const quarters = [['', 'All quarters'], [1, 'Q1'], [2, 'Q2'], [3, 'Q3'], [4, 'Q4'], ['none', 'No quarter set']];
  const statuses = [['', 'All evidence'], ['verified', 'Verified'], ['tampered', 'Tampered'], ['expired', 'Expired'], ['unsigned', 'Unsigned'], ['invalid', 'Invalid (other)']];
  const ready = r && r.ok && !state.loading;
  const nodes = [
    h('h1', {}, 'CBAM quarter report'),
    h('p', { class: 'lede' }, 'Every shipment issue in this project with its CN code, origin, tonnes, embedded emissions on a signed or default basis, supplier evidence status and audit-chain status. Read-only: opening this page writes nothing to Jira.'),
    h('div', { class: 'notice' }, h('strong', {}, 'Draft'), h('span', {}, 'Draft structure, verify against the current XSD before filing. Figures are indicative estimates from published EU values.')),
    h('div', { class: 'bar' },
      select('Year', 'year', years), select('Quarter', 'quarter', quarters), select('Evidence status', 'status', statuses),
      h('span', { class: 'spacer' }),
      h('button', { id: 'dl-csv', class: 'primary', disabled: !ready || !r.rows.length, onclick: () => download(r.csv, 'text/csv;charset=utf-8') }, 'Download CSV'),
      h('button', { id: 'dl-xml', disabled: !ready || !r.rows.length, onclick: () => download(r.xml, 'application/xml;charset=utf-8') }, 'Download XML draft'),
      h('button', { id: 'dl-pack', disabled: !ready || !r.rows.length || state.packing, title: 'Signed evidence, audit chains, supplier keys and figures in one file. Anyone can re-check it offline with the CBAMVault verifier, without Jira.', onclick: downloadPack }, state.packing ? 'Building audit pack…' : 'Download audit pack')),
  ];
  if (state.loading) nodes.push(h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Verifying evidence and audit chains…'));
  else if (state.error || !r.ok) nodes.push(h('div', { class: 'notice error', role: 'alert' }, h('strong', {}, 'Error'), h('span', {}, state.error || r.message)));
  else {
    const t = r.totals;
    nodes.push(h('div', { class: 'tiles', role: 'group', 'aria-label': 'Quarter totals' },
      h('div', { class: 'tile' }, h('b', {}, `${t.cbamIssues} / ${t.issues}`), h('span', {}, 'CBAM shipments / all')),
      h('div', { class: 'tile' }, h('b', {}, num(t.tonnes, 0)), h('span', {}, 'tonnes of CBAM goods')),
      h('div', { class: 'tile' }, h('b', {}, num(t.embeddedEmissions, 1)), h('span', {}, 'tCO2e embedded')),
      h('div', { class: 'tile' }, h('b', {}, eur(t.cbamCostEur)), h('span', {}, 'estimated certificate cost')),
      h('div', { class: 'tile' }, h('b', {}, t.tonnes ? `${Math.round((t.signedTonnes / t.tonnes) * 100)} %` : '–'), h('span', {}, 'tonnes on signed evidence')),
      h('div', { class: 'tile' }, h('b', {}, `${t.evidence.tampered + t.evidence.expired + t.evidence.invalid}`), h('span', {}, 'evidence problems')),
      h('div', { class: 'tile' }, h('b', {}, String(t.chainProblems)), h('span', {}, 'audit-chain problems')),
      h('div', { class: 'tile' }, h('b', {}, String(t.openRequests)), h('span', {}, 'open evidence requests'))));
    if (r.rows.length) {
      nodes.push(h('div', { class: 'scroll', role: 'region', 'aria-label': 'Shipments table, scrolls horizontally', tabindex: '0' }, h('table', {},
        h('caption', { class: 'sr-only' }, 'One row per shipment: CN code, origin, tonnes, emissions basis, estimated cost, evidence and audit-chain status'),
        h('thead', {}, h('tr', {}, ['Issue', 'Supplier', 'CN code', 'Origin', ['Tonnes', 1], 'Period', ['tCO2e/t used', 1], ['Default + mark-up', 1], ['tCO2e', 1], ['Est. cost', 1], 'Evidence', 'Audit chain', 'Request']
          .map((c) => (Array.isArray(c) ? h('th', { class: 'num', scope: 'col' }, c[0]) : h('th', { scope: 'col' }, c))))),
        h('tbody', {}, r.rows.map(row)))));
      nodes.push(h('details', {}, h('summary', {}, `Preview ${r.xml.name}`), h('pre', { id: 'xml-preview' }, r.xml.text)));
    } else nodes.push(h('div', { class: 'scroll' }, h('div', { class: 'empty' }, r.checked ? 'No shipment matches these filters.' : 'No issue in this project has a CN code, origin and tonnes yet.')));
    const notes = [];
    if (r.skipped.length) notes.push(`Skipped: ${r.skipped.map((s) => `${s.issueKey} (${s.reason})`).join('; ')}.`);
    if (r.truncated) notes.push('Only the first 100 issues of the project were checked.');
    nodes.push(h('p', { class: 'foot' }, `${notes.join(' ')} XML element names and code values follow `, h('a', { href: r.source.url, onclick: (e) => { e.preventDefault(); router.open(r.source.url); } }, 'QReport_18.30.xsd'),
      ` (European Commission, checked ${r.source.checked}), the transitional-period quarterly report schema. Declarant, signature and customs-procedure blocks are left out; issue-level evidence and audit data are in a separate annex element. Generated ${r.generatedAt}.`));
  }
  app.replaceChildren(...nodes);
}

/** The audit pack is built on demand (it carries every evidence file and audit chain, so it is larger than the report). */
async function downloadPack() {
  state.packing = true; render();
  try {
    const res = await invoke('reportLoad', { year: state.year, quarter: state.quarter, status: state.status, pack: true });
    if (res && res.ok && res.pack) download(res.pack, 'application/json;charset=utf-8');
    else state.error = (res && res.message) || 'The audit pack could not be built.';
  } catch (e) { state.error = e.message || String(e); }
  state.packing = false; render();
}

async function load() {
  state.loading = true; state.error = null; render();
  try { state.report = await invoke('reportLoad', { year: state.year, quarter: state.quarter, status: state.status }); } catch (e) { state.error = e.message || String(e); state.report = { ok: false }; }
  state.loading = false; render();
}

view.theme.enable().catch(() => {});
load();
