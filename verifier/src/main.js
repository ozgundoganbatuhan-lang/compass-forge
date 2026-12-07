// Audit pack verifier page. Bundled to verifier/app.js (classic script, so index.html opens from the file system).
// Every value is set with textContent: supplier names and issue keys in a pack are never parsed as HTML.
import { verifyPack, PACK_MAX_BYTES } from '../../src/lib/pack.js';

const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined && text !== null) n.textContent = String(text); if (cls) n.className = cls; return n; };
const eur = (n) => (n === null || n === undefined ? '–' : `€${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const chip = (text, tone) => el('span', text, `chip ${tone || ''}`);
const TONE = { verified: 'ok', intact: 'ok', unsigned: '', empty: '', expired: '', unanchored: '', tampered: 'bad', invalid: 'bad', rewritten: 'bad', missing: 'bad' };

function cell(...children) { const td = document.createElement('td'); for (const c of children) if (c) td.append(c); return td; }

function noKeysRow() {
  const tr = document.createElement('tr');
  const td = cell(el('span', 'No supplier key registered in this project: nothing can verify as signed.'));
  td.colSpan = 4;
  tr.append(td);
  return tr;
}

function show(r) {
  $('result').hidden = false;
  const v = $('verdict');
  v.className = `verdict ${r.ok ? 'ok' : 'bad'}`;
  v.textContent = r.ok
    ? `Consistent: all ${r.totals.shipments} shipments match the report. ${r.totals.signed} rest on verified supplier signatures, ${r.totals.chainsIntact} audit chains are intact.`
    : `Not consistent: ${r.problems.length} problem(s). Do not rely on this report until they are explained.`;
  $('project').textContent = r.projectKey || '–';
  $('generated').textContent = r.generatedAt || '–';
  $('digest').replaceChildren(r.digestOk ? chip('matches content', 'ok') : chip('does not match: edited after export', 'bad'));
  $('total').textContent = `report ${eur(r.totals.reportedEur)} · recomputed ${eur(r.totals.recomputedEur)}`;
  $('problems').replaceChildren(...r.problems.map((p) => el('li', p)));
  $('keys').tBodies[0].replaceChildren(...(r.keys.length ? r.keys.map((k) => {
    const tr = document.createElement('tr');
    tr.append(cell(el('span', k.keyId, 'mono')), cell(el('span', k.supplierName)), cell(el('span', k.fingerprint, 'mono strong')), cell(k.revoked ? chip('revoked', 'bad') : chip('active', 'ok')));
    return tr;
  }) : [noKeysRow()]));
  $('ships').tBodies[0].replaceChildren(...r.shipments.map((s) => {
    const c = s.recomputed;
    const tr = document.createElement('tr');
    if (!s.consistent) tr.className = 'bad';
    const ev = cell(chip(c.evidenceStatus, TONE[c.evidenceStatus]), c.evidenceStatus !== 'unsigned' && c.evidenceStatus !== 'verified' && c.evidenceCode ? el('small', c.evidenceCode) : null, s.key ? el('small', `${s.key.supplierName} · ${s.key.fingerprint}`) : null);
    tr.append(
      cell(el('span', s.issueKey, 'mono')),
      cell(s.consistent ? chip('matches', 'ok') : chip('mismatch', 'bad'), ...s.mismatches.map((m) => el('small', m))),
      cell(el('span', c.basis)),
      ev,
      cell(chip(c.chainStatus, TONE[c.chainStatus]), el('small', `${s.chainLength} entr${s.chainLength === 1 ? 'y' : 'ies'}`)),
      Object.assign(cell(el('span', eur(s.reported.costEur))), { className: 'num' }),
      Object.assign(cell(el('span', eur(c.costEur))), { className: 'num' }),
    );
    return tr;
  }));
}

$('pack').addEventListener('change', async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  $('error').textContent = '';
  if (!file) return;
  if (file.size > PACK_MAX_BYTES) { $('error').textContent = `File is larger than ${PACK_MAX_BYTES / 1e6} MB.`; return; }
  const r = verifyPack(await file.text());
  if (!r.shipments.length && !r.ok) { $('result').hidden = true; $('error').textContent = r.problems.join(' '); return; }
  show(r);
});
