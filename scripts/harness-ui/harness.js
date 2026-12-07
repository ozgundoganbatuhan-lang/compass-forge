// Local harness page: replays the agent's two action calls and simulates suppliers. Text is set with textContent.
const $ = (id) => document.getElementById(id);
const chat = $('chat');
const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; for (const k of kids) n.append(k); return n; };
const post = async (url, data) => (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data || {}) })).json();
let jql = '';

// Minimal markdown: paragraphs, bullets, pipe tables, **bold**, `code`.
function inline(text) {
  const frag = document.createDocumentFragment();
  for (const part of String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (!part) continue;
    if (part.startsWith('**')) frag.append(el('strong', '', part.slice(2, -2)));
    else if (part.startsWith('`')) frag.append(el('code', '', part.slice(1, -1)));
    else frag.append(part);
  }
  return frag;
}
function markdown(md) {
  const box = document.createDocumentFragment();
  const lines = String(md).split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (l.startsWith('|')) {
      const t = el('table');
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) { rows.push(lines[i]); i += 1; }
      i -= 1;
      rows.filter((r) => !/^\|[-| ]+\|$/.test(r)).forEach((r, n) => {
        const tr = el('tr');
        r.split('|').slice(1, -1).forEach((c) => tr.append(el(n ? 'td' : 'th', '', inline(c.trim()))));
        t.append(tr);
      });
      box.append(t);
    } else if (l.startsWith('- ')) {
      const ul = el('ul');
      while (i < lines.length && lines[i].startsWith('- ')) { ul.append(el('li', '', inline(lines[i].slice(2)))); i += 1; }
      i -= 1;
      box.append(ul);
    } else box.append(el('p', '', inline(l)));
  }
  return box;
}
const say = (cls, ...kids) => { const li = el('li', `msg ${cls}`, ...kids); chat.append(li); chat.scrollTop = chat.scrollHeight; return li; };
const tool = (name, payload) => say('tool', el('b', '', `→ ${name}`), ` ${JSON.stringify(payload)}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const refresh = () => $('tracker').contentWindow.location.reload();

async function askPlan(text) {
  say('user', text);
  const m = text.match(/project\s*=\s*"?([A-Z][A-Z0-9_]*)"?/i);
  if (!m) { say('', 'Which project should I look at? For example: project = KAN.'); return; }
  jql = `project = ${m[1].toUpperCase()} AND issuetype not in subTaskIssueTypes()`;
  tool('plan-exposure-reduction', { jql });
  await wait(450);
  const plan = await post('/action', { action: 'plan-exposure-reduction', payload: { jql } });
  if (!plan.ok) { say('', plan.message || 'The plan failed.'); return; }
  const li = say('', markdown(plan.summary));
  if (plan.plan.length) {
    li.append(el('p', '', inline(`Shall I request signed evidence from these ${plan.plan.length} suppliers? Each gets a sub-task with a due date and signing instructions.`)));
    const yes = el('button', 'primary', 'Yes, request evidence');
    const no = el('button', '', 'Not now');
    yes.id = 'confirm-bulk';
    yes.onclick = async () => { yes.disabled = true; no.disabled = true; await bulk(); };
    no.onclick = () => { yes.disabled = true; no.disabled = true; say('user', 'Not now'); };
    li.append(el('div', 'actions', yes, no));
  }
  li.append(el('p', '', 'Indicative estimate from published EU figures, not legal or customs advice.'));
}

async function bulk() {
  say('user', 'Yes, request evidence');
  tool('request-evidence-bulk', { jql, confirmed: true });
  await wait(450);
  const r = await post('/action', { action: 'request-evidence-bulk', payload: { jql, confirmed: true } });
  say('', markdown(r.summary || r.message));
  refresh();
}

async function nextSupplier() {
  const r = await post('/supplier/next');
  if (r.message) { $('arrivals').append(el('li', 'bad', r.message)); return r; }
  if (r.issueKey) {
    const li = el('li', r.tampered ? 'bad' : '', `${r.supplier}: ${r.filename} → ${r.target} (${r.issueKey})${r.tampered ? ' · edited after signing' : ''}`);
    $('arrivals').prepend(li);
  }
  if (r.done) { $('next').disabled = true; $('auto').disabled = true; }
  return r;
}

$('ask').addEventListener('submit', (e) => { e.preventDefault(); const t = $('prompt').value.trim(); if (t) askPlan(t); });
$('next').addEventListener('click', nextSupplier);
$('auto').addEventListener('click', async () => {
  $('auto').disabled = true;
  for (;;) { const r = await nextSupplier(); if (r.done || r.message) break; await wait(6000); }
});
$('reset').addEventListener('click', async () => { await post('/reset'); chat.replaceChildren(); $('arrivals').replaceChildren(); $('next').disabled = false; $('auto').disabled = false; refresh(); });
