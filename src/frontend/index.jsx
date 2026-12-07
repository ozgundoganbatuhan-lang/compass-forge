import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, ButtonGroup, DatePicker, DynamicTable, Heading, Inline, Label, Link, Lozenge, SectionMessage, Select, Spinner, Stack,
  Strong, Tab, TabList, TabPanel, Tabs, Text, TextArea, Textfield, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const FIELDS = [
  ['supplier', 'Supplier', 'text'],
  ['cnCode', 'CN / GTIP code', 'text'],
  ['originCountry', 'Country of origin', 'text'],
  ['tonnes', 'Mass (t)', 'number'],
  ['actualEmissions', 'Self-declared emissions (unsigned), tCO2e/t', 'number'],
  ['annualTonnes', 'Importer annual CBAM tonnage (optional)', 'number'],
  ['carbonPricePaid', 'Carbon price paid in origin (EUR/t, optional)', 'number'],
];
const YEARS = [2026, 2027, 2028, 2029, 2030].map((y) => ({ label: String(y), value: y }));
const QUARTERS = [{ label: 'Whole year', value: '' }, ...[1, 2, 3, 4].map((q) => ({ label: `Q${q}`, value: q }))];
const SIZES = ['large', 'medium', 'small', 'micro'].map((s) => ({ label: s, value: s }));
const APPEARANCE = { high: 'removed', medium: 'moved', low: 'success', exempt: 'success', none: 'default' };
const eur = (n) => (n === null || n === undefined ? 'n/a' : `€${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

const panel = xcss({ paddingTop: 'space.150', width: '100%' });
const card = xcss({ padding: 'space.150', borderRadius: 'border.radius', borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid' });

function RiskCard({ result }) {
  if (!result) return null;
  const { cbam, eudr } = result;
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Heading as="h3">Overall risk</Heading>
        <Lozenge appearance={APPEARANCE[result.overallRisk]} isBold>{result.overallRisk}</Lozenge>
      </Inline>
      <Text>{result.headline}</Text>
      {cbam.ok ? (
        <Box xcss={card}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Heading as="h4">CBAM</Heading>
              <Lozenge appearance={APPEARANCE[cbam.risk]}>{cbam.risk}</Lozenge>
              {cbam.price.status !== 'official' ? <Lozenge appearance="inprogress">price proxy</Lozenge> : null}
            </Inline>
            <Text><Strong>{eur(cbam.costEur)}</Strong> for {cbam.input.tonnes} t · {eur(cbam.eurPerTonne)}/t · {cbam.certificates} certificates</Text>
            <DynamicTable
              head={{ cells: [{ key: 'k', content: 'Step' }, { key: 'v', content: 'Value' }] }}
              rows={[
                ['Good', `${cbam.input.cn} · ${cbam.sectorLabel} · ${cbam.input.country}`],
                ['Embedded emissions', `${cbam.seePerTonne} tCO2e/t (${cbam.basis === 'default' ? `default ${cbam.defaults.total} +${Math.round(cbam.markup * 100)}%` : 'actual'})`],
                ['Free allocation adj.', `${cbam.sefaPerTonne} tCO2e/t (${cbam.cbamFactor} × CSCF ${cbam.cscf} × BM ${cbam.benchmark ? cbam.benchmark.value : 'n/a'})`],
                ['Certificate price', `€${cbam.price.eur} – ${cbam.price.label}`],
              ].map(([k, v], i) => ({ key: `r${i}`, cells: [{ key: 'k', content: k }, { key: 'v', content: v }] }))}
            />
            <Text><Strong>Trajectory at constant price:</Strong> {cbam.projection.map((r) => `${r.year} ${eur(r.eurPerTonneAtConstantPrice)}/t`).join(' · ')}</Text>
          </Stack>
        </Box>
      ) : (
        <SectionMessage appearance="information"><Text>{cbam.message}</Text></SectionMessage>
      )}
      <Box xcss={card}>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Heading as="h4">EUDR</Heading>
            <Lozenge appearance={APPEARANCE[eudr.risk]}>{eudr.inScope ? `${eudr.countryRisk} risk origin` : 'not in scope'}</Lozenge>
          </Inline>
          {eudr.inScope ? <Text>{eudr.productLabel}{eudr.commodity && eudr.commodity.toLowerCase() !== String(eudr.productLabel).toLowerCase() ? ` (${eudr.commodity})` : ''} · applies {eudr.applicationDate} ({eudr.daysUntilApplication} days)</Text> : null}
          <Text>{eudr.action}</Text>
        </Stack>
      </Box>
      {[...(cbam.notes || []), ...(eudr.notes || [])].map((n, i) => (
        <SectionMessage key={`n${i}`} appearance="warning"><Text>{n}</Text></SectionMessage>
      ))}
      <Text>
        Sources: <Link href="https://eur-lex.europa.eu/eli/reg_impl/2026/1740/oj" openNewTab>default values</Link> ·{' '}
        <Link href="https://eur-lex.europa.eu/eli/reg_impl/2025/2620/oj" openNewTab>benchmarks</Link> ·{' '}
        <Link href="https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/price-cbam-certificates_en" openNewTab>certificate price</Link> ·{' '}
        <Link href="https://eur-lex.europa.eu/eli/reg/2023/1115/oj" openNewTab>EUDR</Link>
      </Text>
      <Text>{result.disclaimer}</Text>
    </Stack>
  );
}

const EV_APPEARANCE = { verified: 'success', invalid: 'removed', missing: 'default' };
const CHAIN_APPEARANCE = { intact: 'success', empty: 'default', tampered: 'removed', rewritten: 'removed', missing: 'removed', unanchored: 'moved' };
// Lozenges truncate after ~30 characters, so the labels stay short.
const BASIS_LABEL = { 'signed-evidence': 'signed evidence', 'eu-default': 'EU default values', 'self-declared': 'self-declared, unsigned' };
const short = (h) => (h ? `${String(h).replace(/^sha256:/, '').slice(0, 12)}…` : 'n/a');

const REQUEST_APPEARANCE = { none: 'default', requested: 'inprogress', received: 'moved', verified: 'success' };
const REQUEST_MODES = [{ label: 'Sub-task', value: 'subtask' }, { label: 'Comment', value: 'comment' }];
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

function RequestCard({ request, supplier, busy, onRequest }) {
  const [dueDate, setDueDate] = useState(inDays(14));
  const [mode, setMode] = useState('subtask');
  const r = request || { status: 'none' };
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading as="h4">Evidence request</Heading>
          <Lozenge appearance={r.overdue ? 'removed' : REQUEST_APPEARANCE[r.status]} isBold>{r.overdue ? 'overdue' : r.status === 'none' ? 'not requested' : r.status}</Lozenge>
          {r.status !== 'none' ? <Text>due {r.dueDate}{r.ref ? ` · ${r.ref}` : ''}</Text> : null}
        </Inline>
        <Text>{r.status === 'none' ? 'Ask the supplier for a signed *.evidence.json. CBAMVault creates a sub-task (or a comment) with the due date and the signing instructions, and tracks it: requested, received, verified.' : r.detail}</Text>
        <Inline space="space.100" alignBlock="end" shouldWrap>
          <Stack space="space.050">
            <Label labelFor="request-due">Due date</Label>
            <DatePicker id="request-due" value={dueDate} minDate={inDays(0)} weekStartDay={1} onChange={(v) => setDueDate(v)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="request-mode">Create as</Label>
            <Select inputId="request-mode" options={REQUEST_MODES} value={REQUEST_MODES.find((o) => o.value === mode)} onChange={(o) => setMode(o.value)} />
          </Stack>
          <Button appearance={r.status === 'none' ? 'primary' : 'default'} isDisabled={busy || !supplier || !dueDate} onClick={() => onRequest({ dueDate, mode })}>
            {r.status === 'none' ? 'Request evidence from supplier' : 'Request again'}
          </Button>
        </Inline>
        {!supplier ? <Text>Fill in the Supplier field above first: the request is addressed to the supplier by name.</Text> : null}
      </Stack>
    </Box>
  );
}

function EvidenceCard({ trust, busy, attachment, onAttach, onUseAttachment, onRemove }) {
  const [json, setJson] = useState('');
  if (!trust) return null;
  const ev = trust.evidence;
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Heading as="h4">Supplier evidence</Heading>
          <Lozenge appearance={EV_APPEARANCE[ev.status]} isBold>{ev.status}</Lozenge>
          <Lozenge appearance={trust.basis.source === 'signed-evidence' ? 'success' : trust.basis.source === 'self-declared' ? 'moved' : 'default'}>{BASIS_LABEL[trust.basis.source]}</Lozenge>
        </Inline>
        <Text>{ev.reason}</Text>
        {trust.basis.source !== 'signed-evidence' ? <Text><Strong>Emissions basis:</Strong> {trust.basis.reason}</Text> : null}
        {(ev.warnings || []).map((w, i) => <SectionMessage key={`w${i}`} appearance="warning"><Text>{w}</Text></SectionMessage>)}
        {ev.checks && ev.checks.length ? (
          <DynamicTable
            head={{ cells: [{ key: 'c', content: 'Check' }, { key: 'r', content: 'Result' }, { key: 'd', content: 'Detail' }] }}
            rows={ev.checks.map((c, i) => ({ key: `c${i}`, cells: [
              { key: 'c', content: c.name },
              { key: 'r', content: <Lozenge appearance={c.ok ? 'success' : 'removed'}>{c.ok ? 'pass' : 'fail'}</Lozenge> },
              { key: 'd', content: String(c.detail || '').replace(/([0-9a-f]{24})[0-9a-f]{16,}/g, '$1…') },
            ] }))}
          />
        ) : null}
        {ev.data && ev.data.eudr ? <Text><Strong>EUDR:</Strong> DDS {ev.data.eudr.ddsReference || 'n/a'} · geolocation {ev.data.eudr.geolocationType || 'n/a'} ({ev.data.eudr.plots} plot{ev.data.eudr.plots === 1 ? '' : 's'})</Text> : null}
        <Label labelFor="evidenceJson">Paste signed evidence JSON (compass-evidence/v1, max 16 KB)</Label>
        <TextArea id="evidenceJson" value={json} onChange={(e) => setJson(e.target.value)} placeholder='{"format":"compass-evidence/v1","keyId":"…","payload":{…},"digest":"sha256:…","signature":"…"}' />
        <Text>{attachment ? <>Attachment found on this issue: <Strong>{attachment}</Strong>.</> : 'Or attach the supplier\'s file to the issue as <name>.evidence.json and reload.'}</Text>
        <ButtonGroup>
          <Button isDisabled={busy || !attachment} onClick={onUseAttachment}>Use attached evidence</Button>
          <Button isDisabled={busy || !json.trim()} onClick={() => onAttach(json).then((ok) => ok && setJson(''))}>Attach evidence to issue</Button>
          <Button appearance="subtle" isDisabled={busy || ev.status === 'missing'} onClick={onRemove}>Remove evidence</Button>
        </ButtonGroup>
      </Stack>
    </Box>
  );
}

function KeysCard({ keys, busy, onRegister, onRevoke }) {
  const [k, setK] = useState({ keyId: '', supplierId: '', supplierName: '', publicKey: '' });
  const set = (f) => (e) => setK((p) => ({ ...p, [f]: e.target.value }));
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Heading as="h4">Registered supplier keys</Heading>
        {keys && keys.length ? keys.map((x) => (
          <Inline key={x.keyId} space="space.100" alignBlock="center">
            <Lozenge appearance={x.revoked ? 'removed' : 'success'}>{x.revoked ? 'revoked' : 'active'}</Lozenge>
            <Text><Strong>{x.keyId}</Strong> · {x.supplierName} · {x.fingerprint}</Text>
            {!x.revoked ? <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => onRevoke(x.keyId)}>Revoke</Button> : null}
          </Inline>
        )) : <Text>No keys yet. Once a key is registered, this project runs in strict mode: unsigned emissions are ignored.</Text>}
        <Text>Project administrators only. Ed25519 public key, 32 bytes as hex or base64. Key IDs are never overwritten.</Text>
        <Inline space="space.100" shouldWrap>
          {[['keyId', 'Key ID'], ['supplierId', 'Supplier ID'], ['supplierName', 'Supplier name'], ['publicKey', 'Public key']].map(([f, label]) => (
            <Stack key={f} space="space.050">
              <Label labelFor={`k-${f}`}>{label}</Label>
              <Textfield id={`k-${f}`} value={k[f]} onChange={set(f)} />
            </Stack>
          ))}
        </Inline>
        <Button isDisabled={busy || !k.keyId || !k.publicKey || !k.supplierId} onClick={() => onRegister(k)}>Register supplier key</Button>
      </Stack>
    </Box>
  );
}

function ChainCard({ chain, busy, onVerify, onReanchor }) {
  const [note, setNote] = useState('');
  if (!chain) return null;
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Heading as="h4">Audit chain</Heading>
          <Lozenge appearance={CHAIN_APPEARANCE[chain.status]} isBold>{chain.status}</Lozenge>
        </Inline>
        <Text>{chain.length} entries · head {chain.head ? `#${chain.head.seq} ${short(chain.head.hash)}` : 'none'}{chain.anchor ? ' · anchored in app storage' : ''}. Each calculation, save, comment, evidence and key change is SHA-256 hash-chained; an unchanged recalculation adds no entry.</Text>
        {(chain.problems || []).map((p, i) => <SectionMessage key={`p${i}`} appearance="error"><Text>Entry #{p.seq ?? '?'}: {p.reason}</Text></SectionMessage>)}
        <Button isDisabled={busy} onClick={onVerify}>Verify audit chain</Button>
        {chain.status === 'unanchored' ? (
          <Stack space="space.050">
            <Text>Project administrators can accept these entries with a note. The acceptance is itself written to the chain. A tampered or recomputed chain cannot be re-anchored.</Text>
            <Label labelFor="reanchor-note">Audit note (what happened, why the entries are accepted)</Label>
            <Textfield id="reanchor-note" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button isDisabled={busy || note.trim().length < 10} onClick={() => onReanchor(note).then((ok) => ok && setNote(''))}>Re-anchor with audit note</Button>
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}

function SecurityCard({ security }) {
  if (!security) return null;
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Heading as="h4">Security</Heading>
        <Inline space="space.100" shouldWrap>
          <Lozenge appearance="success">egress: {security.egress}</Lozenge>
          <Lozenge appearance={EV_APPEARANCE[security.evidenceStatus] || 'default'}>evidence: {security.evidenceStatus}</Lozenge>
          <Lozenge appearance={CHAIN_APPEARANCE[security.chainStatus] || 'default'}>chain: {security.chainStatus}</Lozenge>
          <Lozenge appearance={security.strictMode ? 'success' : 'default'}>{security.strictMode ? 'strict evidence mode' : 'legacy mode (no keys)'}</Lozenge>
        </Inline>
        {security.scopes.map((s) => <Text key={s.scope}><Strong>{s.scope}</Strong>: {s.why}</Text>)}
        <Text>{security.egressNote}</Text>
        <Text>{security.crypto}. {security.dataHandling}</Text>
      </Stack>
    </Box>
  );
}

function App() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [inputs, setInputs] = useState({ importYear: 2026, operatorSize: 'large' });
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState(null);
  const [trust, setTrust] = useState(null);
  const [chain, setChain] = useState(null);
  const [security, setSecurity] = useState(null);
  const [attachment, setAttachment] = useState(null);
  const [request, setRequest] = useState(null);

  const absorb = (r) => {
    if (r.trust) setTrust(r.trust);
    if (r.chain) setChain(r.chain);
    if (r.security) setSecurity(r.security);
    if (r.evidenceAttachment !== undefined) setAttachment(r.evidenceAttachment);
    if (r.request) setRequest(r.request);
  };
  const refresh = () => invoke('load').then((r) => { setResult(r.result); absorb(r); return r; });

  useEffect(() => {
    invoke('load').then((r) => {
      setInputs((prev) => ({ ...prev, ...r.inputs }));
      setResult(r.result);
      absorb(r);
      setLoading(false);
    }).catch((e) => { setMessage({ type: 'error', text: e.message }); setLoading(false); });
  }, []);

  const set = (k) => (e) => setInputs((prev) => ({ ...prev, [k]: e.target.value }));
  const run = async (name, ok) => {
    setBusy(true); setMessage(null);
    try {
      const r = await invoke(name, { inputs });
      setResult(r.result || r);
      absorb(r);
      const notes = [];
      if (r.rejected && r.rejected.length) notes.push(`Ignored invalid input: ${r.rejected.map((x) => `${x.field} (${x.reason})`).join(', ')}`);
      const auditProblem = r.audit && ((!r.audit.recorded && !r.audit.unchanged) || r.audit.anchored === false);
      if (r.audit) {
        notes.push(r.audit.unchanged ? `Unchanged since audit entry #${r.audit.seq}; no new entry`
          : r.audit.recorded ? `Audit entry #${r.audit.seq} ${short(r.audit.hash)}${r.audit.anchored === false ? ` (${r.audit.reason})` : ''}`
            : `Audit not recorded: ${r.audit.reason}`);
      }
      if (ok || notes.length) setMessage({ type: auditProblem ? 'warning' : 'success', text: [ok, ...notes].filter(Boolean).join(' · ') });
    } catch (e) { setMessage({ type: 'error', text: e.message }); }
    setBusy(false);
  };
  const act = async (name, payload, ok) => {
    setBusy(true); setMessage(null);
    let success = false;
    try {
      const r = await invoke(name, payload);
      if (r.ok === false) setMessage({ type: 'error', text: r.message });
      else {
        success = true;
        if (r.chain) setChain(r.chain);
        const fresh = name !== 'verifyChain' ? await refresh() : null;
        if (name === 'reanchorChain' && r.chain) setChain(r.chain);
        if (r.note) ok = `${typeof ok === 'function' ? ok(fresh) : ok} (${r.note})`;
        let text = r.chain ? `Audit chain ${r.chain.status}: ${r.chain.length} entries verified` : (typeof ok === 'function' ? ok(fresh) : ok);
        let type = r.chain && !r.chain.ok ? 'error' : 'success';
        const ev = name === 'attachEvidence' || name === 'useAttachedEvidence' ? fresh?.trust?.evidence : null;
        if (ev && ev.status !== 'verified') { type = 'warning'; text = `Evidence attached but ${String(ev.status).toUpperCase()} (${ev.code}); EU default values are used`; }
        setMessage({ type, text: r.audit && !r.audit.recorded ? `${text} · audit not recorded: ${r.audit.reason}` : text });
      }
    } catch (e) { setMessage({ type: 'error', text: e.message }); }
    setBusy(false);
    return success;
  };

  if (loading) return <Spinner label="Loading supplier data" />;
  const cbam = result && result.cbam && result.cbam.ok ? result.cbam : null;
  return (
    <Stack space="space.150">
      {/* One-line summary: risk, amount, emissions basis, audit chain. Details are in the tabs below. */}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={result ? APPEARANCE[result.overallRisk] : 'default'} isBold>{result ? `risk ${result.overallRisk}` : 'no result yet'}</Lozenge>
        <Text><Strong>{cbam ? `${eur(cbam.costEur)} · ${eur(cbam.eurPerTonne)}/t` : result ? 'CBAM: not applicable' : 'Enter CN code, origin and tonnes'}</Strong></Text>
        {trust ? <Lozenge appearance={trust.basis.source === 'signed-evidence' ? 'success' : trust.basis.source === 'self-declared' ? 'moved' : 'default'}>{BASIS_LABEL[trust.basis.source]}</Lozenge> : null}
        {chain ? <Lozenge appearance={CHAIN_APPEARANCE[chain.status]}>audit chain: {chain.status}</Lozenge> : null}
        {request && request.status !== 'none' ? <Lozenge appearance={request.overdue ? 'removed' : REQUEST_APPEARANCE[request.status]}>evidence {request.overdue ? 'overdue' : request.status}</Lozenge> : null}
      </Inline>
      <ButtonGroup>
        <Button appearance="primary" isDisabled={busy} onClick={() => run('calculate')}>Calculate</Button>
        <Button isDisabled={busy} onClick={() => run('save', 'Inputs saved on this issue')}>Save to issue</Button>
        <Button isDisabled={busy || !result} onClick={() => run('comment', 'Risk card posted as a comment')}>Post as comment</Button>
      </ButtonGroup>
      {message ? <SectionMessage appearance={message.type}><Text>{message.text}</Text></SectionMessage> : null}
      <Inline space="space.150" shouldWrap>
        {FIELDS.map(([k, label, type]) => (
          <Stack key={k} space="space.050">
            <Label labelFor={k}>{label}</Label>
            <Textfield id={k} type={type} value={inputs[k] ?? ''} onChange={set(k)} />
          </Stack>
        ))}
        <Stack space="space.050">
          <Label labelFor="importYear">Import year</Label>
          <Select inputId="importYear" options={YEARS} value={YEARS.find((o) => o.value === Number(inputs.importYear))}
            onChange={(o) => setInputs((p) => ({ ...p, importYear: o.value }))} />
        </Stack>
        <Stack space="space.050">
          <Label labelFor="quarter">Quarter (2026 pricing)</Label>
          <Select inputId="quarter" options={QUARTERS} value={QUARTERS.find((o) => String(o.value) === String(inputs.quarter ?? ''))}
            onChange={(o) => setInputs((p) => ({ ...p, quarter: o.value }))} />
        </Stack>
        <Stack space="space.050">
          <Label labelFor="operatorSize">EUDR operator size</Label>
          <Select inputId="operatorSize" options={SIZES} value={SIZES.find((o) => o.value === inputs.operatorSize)}
            onChange={(o) => setInputs((p) => ({ ...p, operatorSize: o.value }))} />
        </Stack>
      </Inline>
      <Text>Empty fields are read from <Strong>CN / GTIP, Origin, Tonnes</Strong> lines in the issue description. Self-declared emissions are unsigned: signed supplier evidence always wins, and they are ignored once a supplier key is registered.</Text>
      <Tabs id="cbamvault-sections">
        <TabList>
          <Tab>Risk card</Tab>
          <Tab>Supplier evidence</Tab>
          <Tab>Supplier keys</Tab>
          <Tab>Audit chain</Tab>
          <Tab>Security</Tab>
        </TabList>
        <TabPanel><Box xcss={panel}>{result ? <RiskCard result={result} /> : <Text>No result yet. Fill in the shipment and click Calculate.</Text>}</Box></TabPanel>
        <TabPanel><Box xcss={panel}><Stack space="space.150"><RequestCard request={request} supplier={inputs.supplier} busy={busy} onRequest={({ dueDate, mode }) => act('requestEvidence', { inputs, dueDate, mode }, (fresh) => `Evidence requested from ${inputs.supplier}${fresh?.request?.ref ? ` (${fresh.request.ref})` : ''}, due ${dueDate}`)} /><EvidenceCard trust={trust} busy={busy} attachment={attachment} onAttach={(json) => act('attachEvidence', { evidenceJson: json }, 'Evidence attached and verified')} onUseAttachment={() => act('useAttachedEvidence', {}, 'Attached evidence loaded and verified')} onRemove={() => act('removeEvidence', {}, 'Evidence removed')} /></Stack></Box></TabPanel>
        <TabPanel><Box xcss={panel}><KeysCard keys={trust ? trust.keys : []} busy={busy} onRegister={(key) => act('registerKey', { key }, `Supplier key ${key.keyId} registered`)} onRevoke={(keyId) => act('revokeKey', { keyId }, `Supplier key ${keyId} revoked`)} /></Box></TabPanel>
        <TabPanel><Box xcss={panel}><ChainCard chain={chain} busy={busy} onVerify={() => act('verifyChain', {})} onReanchor={(note) => act('reanchorChain', { note }, 'Audit chain re-anchored; the acceptance was recorded')} /></Box></TabPanel>
        <TabPanel><Box xcss={panel}><SecurityCard security={security} /></Box></TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
