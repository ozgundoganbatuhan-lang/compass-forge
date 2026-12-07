// CBAM bill tracker: Custom UI for the second jira:projectPage. Plain DOM, every value set with textContent.
// The page shows the portfolio bill computed by the server (src/lib/portfolio.js via the portfolioLoad resolver);
// it never computes a euro figure itself. The counter animates between two server values only.
// Bundled to static/portfolio/app.js by `npm run build:portfolio`.
import { invoke, view, router } from '@forge/bridge';
import { diffPortfolio } from '../lib/portfolio-diff.js';

const POLL_MS = 5000;
const app = document.getElementById('app');
const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const state = { jql: '', data: null, good: null, error: null, loading: true, live: false, busy: false, confirm: false, feed: [], lastAt: null, message: null, shown: null };
let timer = null;

const h = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'css') Object.assign(node.style, v); // CSSOM, not a style attribute: allowed by the Custom UI CSP
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c.nodeType ? c : document.createTextNode(String(c)));
  return node;
};
const money = (n, d = 0) => `€${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const exact = (n) => money(n, 2);
const time = (d) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const link = (key) => h('a', { href: `/browse/${key}`, onclick: (e) => { e.preventDefault(); router.open(`/browse/${key}`); } }, key);
const lz = (text, tone) => h('span', { class: `lz ${tone || ''}` }, text);
const short = (d) => (d ? `${String(d).replace(/^sha256:/, '').slice(0, 12)}…` : '');

const NEXT = {
  verified: ['signed · verified', 'ok'],
  waiting: ['waiting for supplier', 'info'],
  rejected: ['rejected', 'bad'],
  request: ['not requested', ''],
  'no-supplier': ['no supplier name', 'warn'],
};

// ---------- counter: tween between two server values ----------
function tweenCounter(el, from, to) {
  if (reduceMotion || from === null || from === to) { el.textContent = money(to); return; }
  const start = performance.now();
  const dur = 1400;
  const step = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const e = 1 - (1 - t) ** 4; // ease-out quart: fast start, gentle landing
    el.textContent = money(from + (to - from) * e);
    if (t < 1) requestAnimationFrame(step);
    else el.textContent = money(to);
  };
  requestAnimationFrame(step);
}

// ---------- data ----------
let inflight = false;
let pending = null; // a load asked for while one is running (JQL change, reload after a bulk request): runs next
let generation = 0; // bumped when the JQL changes; answers for an older JQL are dropped
async function load({ intake = false } = {}) {
  if (inflight) { pending = { intake: intake || !!(pending && pending.intake) }; return; }
  inflight = true;
  const gen = generation;
  try {
    const next = await invoke('portfolioLoad', { jql: state.jql, intake });
    if (gen !== generation) return;
    const from = state.good ? state.good.totals.currentEur : null;
    if (next && next.ok) {
      const events = diffPortfolio(state.good, next); // always against the last good answer, never an error object
      for (const i of next.intake || []) if (!i.ok) events.push({ type: i.permission === false ? 'permission' : 'unreadable', issueKey: i.issueKey, reason: i.message, deltaEur: 0 });
      const at = new Date();
      state.feed = [...events.map((e) => ({ ...e, at })), ...state.feed].slice(0, 30);
      if (events.length) announce(events);
      if (!state.jql) state.jql = next.jql;
      state.good = next;
      state.error = null;
    }
    state.data = next;
    state.lastAt = new Date();
    state.loading = false;
    if (document.activeElement && document.activeElement.id === 'jql') return; // do not rebuild the field being edited
    render(next && next.ok ? from : null);
  } catch (e) {
    if (gen !== generation) return;
    state.error = e.message;
    state.loading = false;
    render(null);
  } finally {
    inflight = false;
    if (pending) { const p = pending; pending = null; load(p); }
  }
}

/** Screen readers hear only what changed, not the whole page every 5 s. */
function announce(events) {
  const sr = document.getElementById('sr');
  if (!sr) return;
  sr.textContent = events.map((e) => (e.type === 'verified' ? `${e.issueKey} passport verified, bill ${exact(e.deltaEur)}` : e.type === 'rejected' ? `${e.issueKey} passport rejected, ${e.code}, bill unchanged` : e.type === 'requested' ? `${e.issueKey} evidence requested` : e.type === 'changed' ? `${e.issueKey} ${e.reason}, bill ${exact(e.deltaEur)}` : `${e.issueKey} attachment not taken in`)).join('. ');
}

function setLive(on) {
  state.live = on;
  clearInterval(timer);
  if (on) {
    load({ intake: true });
    timer = setInterval(() => { if (!document.hidden) load({ intake: true }); }, POLL_MS);
  }
  render(null);
}

async function requestAll() {
  state.busy = true; state.confirm = false; state.message = null; render(null);
  try {
    const r = await invoke('portfolioRequest', { jql: state.jql });
    state.message = r.ok || (r.created && r.created.length)
      ? { tone: r.failed && r.failed.length ? 'warn' : 'ok', text: `Requested signed evidence for ${r.created.length} shipment${r.created.length === 1 ? '' : 's'}: ${r.created.map((c) => `${c.issueKey} → ${c.ref}`).join(', ')}${r.failed && r.failed.length ? `. Failed: ${r.failed.map((f) => `${f.issueKey} (${f.reason})`).join(', ')}` : ''}.` }
      : { tone: 'bad', text: r.message || (r.failed || []).map((f) => `${f.issueKey}: ${f.reason}`).join('; ') || 'Request failed.' };
  } catch (e) {
    state.message = { tone: 'bad', text: e.message };
  }
  state.busy = false;
  await load();
}

// ---------- view ----------
function hero(d, from) {
  const t = d.totals;
  const num = h('b', { class: 'counter', id: 'bill', 'aria-label': `CBAM bill now ${exact(t.currentEur)}` }, money(from ?? t.currentEur));
  const savedPct = t.defaultEur > 0 ? Math.min(100, (t.savedEur / t.defaultEur) * 100) : 0;
  const node = h('section', { class: 'hero' },
    h('div', { class: 'hero-main' },
      h('span', { class: 'eyebrow' }, 'CBAM bill now', state.live ? h('span', { class: 'pulse', title: 'Live intake on' }) : null),
      h('div', { class: 'counter-row' }, num),
      h('p', { class: 'sub' }, `${exact(t.currentEur)} · ${t.issues} CBAM shipment${t.issues === 1 ? '' : 's'}`),
      h('div', { class: 'meter', role: 'img', 'aria-label': `${Math.round(savedPct)} % of the EU-default bill saved by verified evidence` },
        h('span', { class: 'meter-now', css: { width: `${100 - savedPct}%` } }),
        h('span', { class: 'meter-saved', css: { width: `${savedPct}%` } })),
      h('dl', { class: 'facts' },
        h('div', {}, h('dt', {}, 'At EU default values'), h('dd', {}, exact(t.defaultEur))),
        h('div', { class: 'good' }, h('dt', {}, 'Saved by verified signed evidence'), h('dd', {}, `−${exact(t.savedEur)}`)),
        h('div', {}, h('dt', {}, 'Default mark-up still paid'), h('dd', {}, exact(t.markupAtStakeEur))))),
    h('div', { class: 'hero-side' },
      stat(t.verified, 'verified', 'ok'), stat(t.waiting, 'waiting', 'info'), stat(t.rejected, 'rejected', 'bad'), stat(t.toRequest, 'to request', '')));
  if (from !== null && from !== t.currentEur) {
    tweenCounter(num, from, t.currentEur);
    const delta = t.currentEur - from;
    const chip = h('span', { class: `delta ${delta < 0 ? 'down' : 'up'}` }, `${delta < 0 ? '−' : '+'}${exact(Math.abs(delta))}`);
    node.querySelector('.counter-row').append(chip);
  }
  return node;
}
const stat = (n, label, tone) => h('div', { class: `stat ${tone}` }, h('b', {}, String(n)), h('span', {}, label));

function controls(d) {
  const toRequest = d && d.ok ? d.totals.toRequest : 0;
  const reqBtn = state.confirm
    ? h('span', { class: 'confirm' },
      `Create ${Math.min(toRequest, 10)} evidence-request sub-task${toRequest === 1 ? '' : 's'}?`,
      h('button', { class: 'primary', id: 'confirm-request', onclick: requestAll }, 'Yes, request'),
      h('button', { onclick: () => { state.confirm = false; render(null); } }, 'Cancel'))
    : h('button', { class: 'primary', id: 'request-all', disabled: state.busy || !toRequest, onclick: () => { state.confirm = true; render(null); } },
      state.busy ? 'Requesting…' : toRequest ? `Request evidence from ${toRequest} supplier issue${toRequest === 1 ? '' : 's'}` : 'Every supplier has been asked');
  return h('div', { class: 'bar' },
    h('label', { class: 'jql', for: 'jql' }, 'Shipments (JQL)',
      h('input', { id: 'jql', value: state.jql, spellcheck: 'false', onchange: (e) => { state.jql = e.target.value; state.data = null; state.good = null; state.feed = []; generation += 1; load(); } })),
    reqBtn,
    h('span', { class: 'spacer' }),
    h('label', { class: 'switch', title: 'Every 5 seconds: verify new *.evidence.json files that suppliers attached to a requested shipment or its request sub-task. Writes the evidence and an audit entry.' },
      h('input', { type: 'checkbox', role: 'switch', id: 'live', 'aria-describedby': 'live-help', checked: state.live, onchange: (e) => setLive(e.target.checked) }),
      h('span', { class: 'track', 'aria-hidden': 'true' }), 'Live evidence intake',
      h('span', { id: 'live-help', class: 'sr-only' }, 'Every 5 seconds, verify new signed evidence files that suppliers attached.')),
    h('span', { class: 'muted small', 'aria-live': 'off' }, state.lastAt ? `checked ${time(state.lastAt)}` : ''));
}

function feed() {
  if (!state.feed.length) {
    return h('section', { class: 'feed empty-feed', 'aria-labelledby': 'feed-h' }, h('h2', { id: 'feed-h' }, 'Live feed'),
      h('p', { class: 'muted' }, state.live ? 'Waiting for signed passports from suppliers…' : 'Turn on live evidence intake to verify passports as suppliers attach them.'));
  }
  return h('section', { class: 'feed', 'aria-labelledby': 'feed-h' }, h('h2', { id: 'feed-h' }, 'Live feed'),
    h('ol', { 'aria-label': 'Verified and rejected passports, newest first' }, state.feed.map((e) => {
      if (e.type === 'verified') {
        return h('li', { class: 'ev ok' }, h('span', { class: 'when' }, time(e.at)),
          h('div', {}, h('strong', {}, 'Passport verified · '), link(e.issueKey), ` ${e.supplier || ''}`,
            h('small', {}, `Ed25519 signature valid for the registered key · digest ${short(e.digest)} · actual emissions replace the EU default`)),
          h('b', { class: 'amt' }, `${e.deltaEur <= 0 ? '−' : '+'}${exact(Math.abs(e.deltaEur))}`));
      }
      if (e.type === 'rejected') {
        return h('li', { class: 'ev bad' }, h('span', { class: 'when' }, time(e.at)),
          h('div', {}, h('strong', {}, `Passport rejected: ${e.code} · `), link(e.issueKey), ` ${e.supplier || ''}`,
            h('small', {}, `${e.reason || 'Evidence does not verify.'} EU default values stay in use; the bill does not move.`)),
          h('b', { class: 'amt' }, 'no change'));
      }
      if (e.type === 'changed') {
        return h('li', { class: 'ev neutral' }, h('span', { class: 'when' }, time(e.at)),
          h('div', {}, h('strong', {}, 'Other change · '), link(e.issueKey), ` ${e.supplier || ''}`, h('small', {}, `${e.reason}. Not a verified saving.`)),
          h('b', { class: 'amt' }, `${e.deltaEur < 0 ? '−' : '+'}${exact(Math.abs(e.deltaEur))}`));
      }
      if (e.type === 'permission') {
        return h('li', { class: 'ev warn' }, h('span', { class: 'when' }, time(e.at)), h('div', {}, h('strong', {}, 'Passport waiting · '), link(e.issueKey), h('small', {}, e.reason || '')), h('b', { class: 'amt' }, 'no change'));
      }
      if (e.type === 'unreadable') {
        return h('li', { class: 'ev bad' }, h('span', { class: 'when' }, time(e.at)), h('div', {}, h('strong', {}, 'Attachment refused · '), link(e.issueKey), h('small', {}, e.reason || '')), h('b', { class: 'amt' }, 'no change'));
      }
      return h('li', { class: 'ev info' }, h('span', { class: 'when' }, time(e.at)), h('div', {}, h('strong', {}, 'Evidence requested · '), link(e.issueKey), ` ${e.supplier || ''}`, e.ref ? h('small', {}, `Request ${e.ref}`) : null), h('b', { class: 'amt' }, ''));
    })));
}

function table(d) {
  if (!d.rows.length) return h('div', { class: 'empty' }, 'No CBAM shipments match this JQL. Shipment issues need CN, origin and tonnes lines (or saved panel values).');
  return h('div', { class: 'scroll', role: 'region', 'aria-label': 'Shipments and their evidence', tabindex: '0' }, h('table', {},
    h('caption', { class: 'sr-only' }, 'One row per CBAM shipment: supplier, tonnes, cost at EU default, cost now, saving and evidence status'),
    h('thead', {}, h('tr', {}, ['Issue', 'Supplier', 'Tonnes', 'At EU default', 'Now', 'Saved', 'Evidence', 'Status'].map((c, i) => h('th', { class: i >= 2 && i <= 5 ? 'num' : '' }, c)))),
    h('tbody', {}, d.rows.map((r) => {
      const [label, tone] = NEXT[r.next] || [r.next, ''];
      return h('tr', { class: r.next === 'rejected' ? 'row-bad' : r.next === 'verified' ? 'row-ok' : '' },
        h('td', {}, link(r.issueKey)),
        h('td', { class: 'wrap' }, r.supplier || '–', h('small', {}, `CN ${r.cnCode} · ${r.originCountry}`)),
        h('td', { class: 'num' }, Number(r.tonnes).toLocaleString('en-US')),
        h('td', { class: 'num' }, exact(r.defaultEur), h('small', {}, `incl. mark-up ${exact(r.markupEur)}`)),
        h('td', { class: 'num strong' }, exact(r.currentEur)),
        h('td', { class: 'num' }, r.savedEur ? `−${exact(r.savedEur)}` : '–'),
        h('td', {}, r.evidenceStatus === 'verified' ? lz('verified', 'ok') : r.evidenceStatus === 'invalid' ? lz(r.evidenceCode, 'bad') : lz('none', ''), r.evidenceDigest ? h('small', { class: 'mono', title: r.evidenceDigest }, `${String(r.evidenceDigest).replace(/^sha256:/, '').slice(0, 8)}…`) : null),
        h('td', {}, lz(r.requestOverdue ? 'overdue' : label, r.requestOverdue ? 'bad' : tone), r.requestRef ? h('small', {}, `${r.requestRef}${r.requestDue ? ` · due ${r.requestDue}` : ''}`) : null));
    }))));
}

function render(from) {
  const d = state.data;
  const nodes = [
    h('header', { class: 'top' },
      h('div', {}, h('h1', {}, 'CBAM bill tracker'),
        h('p', { class: 'lede' }, 'The project\'s CBAM certificate bill, recomputed from verified supplier evidence. It drops only when a supplier\'s Ed25519-signed carbon passport verifies against its registered key; forged or tampered files are rejected and change nothing.'))),
    controls(d),
  ];
  if (state.message) nodes.push(h('div', { class: `notice ${state.message.tone}`, role: 'status' }, state.message.text));
  if (state.loading) nodes.push(h('p', { class: 'muted' }, 'Verifying evidence for every shipment…'));
  else if (state.error || !d || !d.ok) nodes.push(h('div', { class: 'notice bad' }, state.error || (d && d.message) || 'Could not load.'));
  else {
    if (d.registeredKeys === 0) nodes.push(h('div', { class: 'notice warn', role: 'note' }, 'No supplier keys are registered for this project yet, so no passport can verify and the bill cannot drop. A project administrator registers each supplier\'s public key once in the CBAMVault issue panel (Supplier keys tab).'));
    nodes.push(hero(d, from), h('div', { class: 'cols' }, table(d), feed()));
    if (d.skipped.length) nodes.push(h('p', { class: 'foot' }, `Not counted: ${d.skipped.length} issue${d.skipped.length === 1 ? '' : 's'} (${d.skipped.slice(0, 8).map((s) => s.issueKey).join(', ')}${d.skipped.length > 8 ? ', …' : ''}): not CBAM shipments, or CN / origin / tonnes missing.`));
    nodes.push(h('p', { class: 'foot' }, 'Indicative estimate from published EU figures (default values with mark-up, CBAM benchmarks and the official certificate price), not legal or customs advice. "Default mark-up still paid" is the part of the default-based cost that exists only because no verified supplier data is on file; the actual saving is known only once signed evidence verifies.'));
  }
  app.replaceChildren(...nodes);
}

view.theme?.enable?.().catch(() => {});
render(null);
load();
