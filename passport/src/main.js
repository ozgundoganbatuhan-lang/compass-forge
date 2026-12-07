// Carbon passport page. Bundled to passport/app.js (classic script, so index.html opens from the file system).
import qrcode from 'qrcode-generator';
import * as core from './core.js';

const $ = (id) => document.getElementById(id);
const state = { key: null, identity: null, envelope: null, vc: null };
const FORM = ['product', 'cnCode', 'originCountry', 'tonnes', 'actualEmissions', 'installation', 'reportingPeriod', 'verifier', 'issueKey', 'validFrom', 'validUntil'];

function save(name, data) {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const readJson = async (input) => { const [file] = input.files; input.value = ''; if (!file) return null; if (file.size > 65536) throw new Error('File is larger than 64 KB.'); return JSON.parse(await file.text()); };
const chip = (el, ok, text) => { el.hidden = false; el.className = `chip ${ok ? 'ok' : 'bad'}`; el.textContent = text; };
const identity = () => ({ supplierName: $('supplierName').value.trim(), supplierId: $('supplierId').value.trim(), keyId: $('keyId').value.trim() });

async function showKey() {
  const card = await core.keyCard(state.key, state.identity);
  $('cardKeyId').textContent = card.keyId;
  $('fingerprint').textContent = card.fingerprint;
  $('publicKey').textContent = card.publicKey;
  $('did').textContent = core.didKey(state.key.publicKey);
  const qr = qrcode(0, 'M');
  qr.addData(core.qrText(card));
  qr.make();
  const n = qr.getModuleCount();
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  let d = '';
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d); path.setAttribute('fill', '#000');
  svg.append(path);
  $('qr').replaceChildren(svg);
  $('qr').dataset.text = core.qrText(card);
  $('keyCard').hidden = false;
  $('sign').disabled = false;
  $('keyError').textContent = '';
}

$('supplierName').addEventListener('input', () => {
  const s = core.suggestIds($('supplierName').value);
  for (const f of ['supplierId', 'keyId']) if (!$(f).dataset.touched) $(f).value = $('supplierName').value.trim() ? s[f] : '';
});
for (const f of ['supplierId', 'keyId']) $(f).addEventListener('input', () => { $(f).dataset.touched = '1'; });

$('generate').addEventListener('click', async () => {
  const id = identity();
  const problem = core.checkIdentity(id);
  if (problem) { $('keyError').textContent = problem; return; }
  if (state.key && !window.confirm('Replace the current key? Passports signed with it stay valid, but you can no longer sign with it unless you saved its key file.')) return;
  state.key = await core.generateKey();
  state.identity = id;
  await showKey();
});

$('loadKey').addEventListener('change', async (e) => {
  try {
    const loaded = await core.importKeyFile(await readJson(e.target));
    const problem = core.checkIdentity(loaded.identity);
    if (problem) throw new Error(problem);
    state.key = loaded.key; state.identity = loaded.identity;
    for (const f of ['supplierName', 'supplierId', 'keyId']) { $(f).value = loaded.identity[f]; $(f).dataset.touched = '1'; }
    await showKey();
  } catch (err) { $('keyError').textContent = `Could not load the key file: ${err.message}`; }
});

$('downloadKeyCard').addEventListener('click', async () => save(`${state.identity.keyId}.key-card.json`, await core.keyCard(state.key, state.identity)));
$('downloadKeyFile').addEventListener('click', () => save(`${state.identity.keyId}.PRIVATE-key.json`, core.exportKeyFile(state.key, state.identity)));

$('sign').addEventListener('click', async () => {
  const form = Object.fromEntries(FORM.map((f) => [f, $(f).value]));
  // The name may have been edited after the key was made; the IDs belong to the key and stay.
  state.identity = { ...state.identity, supplierName: $('supplierName').value.trim() || state.identity.supplierName };
  const built = core.buildPayload(form, state.identity);
  for (const f of FORM) $(f).setAttribute('aria-invalid', String(!built.ok && !!built.errors[f]));
  $('formErrors').replaceChildren(...(built.ok ? [] : Object.values(built.errors).map((m) => Object.assign(document.createElement('li'), { textContent: m }))));
  if (!built.ok) { $('result').hidden = true; return; }
  state.envelope = await core.signEvidence(built.payload, state.identity.keyId, state.key.privateKey);
  state.vc = await core.toVerifiableCredential(state.envelope, state.key);
  const check = await core.verifyEvidenceFile(state.envelope, state.key.publicKey);
  chip($('selfCheck'), check.ok, check.ok ? 'signed · self-check passed' : check.code);
  $('resultLine').textContent = `${state.envelope.payload.actualEmissions} tCO2e/t · CN ${state.envelope.payload.cnCode} · ${state.envelope.payload.originCountry} · ${state.envelope.digest.slice(0, 23)}…`;
  $('evidenceJson').textContent = JSON.stringify(state.envelope, null, 2);
  $('vcJson').textContent = JSON.stringify(state.vc, null, 2);
  const vcOk = await core.verifyProof(state.vc);
  chip($('vcCheck'), vcOk, vcOk ? 'proof verifies (eddsa-jcs-2022)' : 'proof does not verify');
  $('result').hidden = false;
  $('result').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
});

$('downloadEvidence').addEventListener('click', () => save(core.evidenceFileName(state.envelope), state.envelope));
$('downloadVc').addEventListener('click', () => save(core.evidenceFileName(state.envelope).replace(/\.evidence\.json$/, '.vc.json'), state.vc));

for (const [tab, pane, other, otherPane] of [['tabEvidence', 'paneEvidence', 'tabVc', 'paneVc'], ['tabVc', 'paneVc', 'tabEvidence', 'paneEvidence']]) {
  $(tab).addEventListener('click', () => { $(tab).setAttribute('aria-selected', 'true'); $(other).setAttribute('aria-selected', 'false'); $(pane).hidden = false; $(otherPane).hidden = true; });
}

$('checkFile').addEventListener('change', async (e) => {
  try {
    if (!state.key) throw new Error('Generate or load a key first.');
    const envelope = await readJson(e.target);
    const r = await core.verifyEvidenceFile(envelope, state.key.publicKey);
    chip($('checkResult'), r.ok, r.code.replace('_', ' '));
    $('checkLine').textContent = r.ok ? `Digest and signature match key ${state.identity.keyId}.`
      : r.code === 'DIGEST_MISMATCH' ? 'The data was changed after signing.' : r.code === 'BAD_SIGNATURE' ? 'The signature does not belong to the loaded key.' : 'Not a compass-evidence/v1 file.';
  } catch (err) { chip($('checkResult'), false, 'error'); $('checkLine').textContent = err.message; }
});

const today = new Date();
$('validFrom').value = `${today.getUTCFullYear()}-01-01`;
$('validUntil').value = `${today.getUTCFullYear() + 1}-06-30`;
$('reportingPeriod').value = String(today.getUTCFullYear());
core.ed25519Supported().then((ok) => { if (!ok) { $('unsupported').hidden = false; $('generate').disabled = true; } });
window.carbonPassport = { core, state }; // for the end-to-end test and for curious suppliers in the console
