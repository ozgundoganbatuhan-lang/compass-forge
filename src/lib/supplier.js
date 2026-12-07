// Combines CBAM + EUDR into one supplier risk card, parses issue text, renders Jira ADF comments.
import { estimateCbam, normaliseCn } from './cbam.js';
import { checkEudr } from './eudr.js';
import { DISCLAIMER } from './constants.js';

const ORDER = { none: 0, exempt: 0, low: 1, medium: 2, high: 3 };
const fmtEur = (n) => (n === null || n === undefined ? 'n/a' : `EUR ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/**
 * Extracts supplier-check inputs from free text (issue summary/description, Turkish or English labels).
 * Recognised: "CN: 7208 51 20", "GTIP: 7208.51.20.00.11", "HS: 0901", "Origin: TR" / "Menşe: Türkiye",
 * "Tonnes: 120" / "Ton: 120" / "120 t", "Emissions: 1.9" / "Emisyon: 1,9", "Year: 2027", "Quarter: Q3", "Supplier: ACME".
 */
export function parseInputsFromText(text) {
  const t = String(text || '');
  const pick = (re) => { const m = t.match(re); return m ? m[1].trim() : undefined; };
  // Decimal numbers: "1,9" or "1.9". Mass numbers additionally accept dot thousands separators ("1.250" = 1250 t).
  const num = (s, mass = false) => {
    if (s === undefined) return undefined;
    let v = String(s).replace(/\s/g, '').replace(/[.,]$/, '');
    if (mass && /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
    else if (mass && /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)) v = v.replace(/,/g, '');
    else v = v.replace(',', '.');
    return Number(v);
  };
  const cnRaw = pick(/(?:\bCN|GT[İI]P|GTIP|\bHS|TARIC)(?:\s*code|\s*kodu)?\s*[:=#]?\s*([0-9][0-9 .]{3,16}[0-9])/i);
  const out = {
    supplier: pick(/(?:supplier|tedarik[çc]i)\s*[:=]\s*([^\n;]+)/i),
    cnCode: cnRaw ? normaliseCn(cnRaw) : undefined,
    originCountry: pick(/(?:origin|men[şs]e|country(?: of origin)?|[üu]lke)\s*[:=]\s*([A-Za-zÇĞİÖŞÜçğıöşü' .()-]+?)(?:\n|;|,|$)/i),
    tonnes: num(pick(/(?:tonnes|tonnage|tons?|miktar)\s*[:=]\s*([0-9][0-9 .,]*)/i) ?? pick(/\b([0-9][0-9.,]*)\s*(?:t|tonnes|ton)\b/i), true),
    actualEmissions: num(pick(/(?:actual emissions|emissions|emisyon)\s*[:=]\s*([0-9][0-9.,]*)/i)),
    importYear: num(pick(/(?:import year|year|y[ıi]l)\s*[:=]\s*(20[2-3][0-9])/i)),
    quarter: num(pick(/(?:quarter|[çc]eyrek)\s*[:=]\s*Q?([1-4])/i)),
    annualTonnes: num(pick(/(?:annual tonnes|annual|y[ıi]ll[ıi]k)\s*[:=]\s*([0-9][0-9 .,]*)/i), true),
    operatorSize: pick(/(?:operator size|company size|[şs]irket [öo]l[çc]e[ğg]i)\s*[:=]\s*(large|medium|small|micro)/i),
  };
  Object.keys(out).forEach((k) => (out[k] === undefined || Number.isNaN(out[k])) && delete out[k]);
  return out;
}

export function supplierCheck(p) {
  const cbam = estimateCbam(p);
  const eudr = checkEudr(p);
  const levels = [cbam.ok ? cbam.risk : 'none', eudr.risk];
  let overall = levels.reduce((a, b) => (ORDER[b] > ORDER[a] ? b : a), 'none');
  if (overall === 'none' && cbam.ok && cbam.risk === 'exempt') overall = 'exempt';
  const headline = [];
  if (cbam.ok) headline.push(cbam.deMinimis.applies ? 'CBAM: exempt under 50 t de minimis' : `CBAM: ~${fmtEur(cbam.costEur)} (${fmtEur(cbam.eurPerTonne)}/t)`);
  else headline.push(`CBAM: ${cbam.message || 'not applicable'}`);
  headline.push(eudr.inScope ? `EUDR: in scope (${eudr.commodity}), ${eudr.countryRisk}-risk origin, applies ${eudr.applicationDate}` : 'EUDR: not in scope');
  return { ok: true, supplier: p.supplier || null, overallRisk: overall, headline: headline.join(' | '), cbam, eudr, disclaimer: DISCLAIMER };
}

// ---------- Atlassian Document Format ----------
const txt = (text, marks) => ({ type: 'text', text: String(text), ...(marks ? { marks } : {}) });
const para = (...content) => ({ type: 'paragraph', content });
const cell = (s, header = false) => ({ type: header ? 'tableHeader' : 'tableCell', content: [para(txt(s, header ? [{ type: 'strong' }] : undefined))] });
const row = (cells, header = false) => ({ type: 'tableRow', content: cells.map((c) => cell(c, header)) });
const PANEL = { high: 'error', medium: 'warning', low: 'success', none: 'info', exempt: 'success' };

export function toAdfComment(result) {
  const { cbam, eudr } = result;
  const content = [
    {
      type: 'panel', attrs: { panelType: PANEL[result.overallRisk] || 'info' },
      content: [para(txt(`CBAMVault check${result.supplier ? ` - ${result.supplier}` : ''}: overall risk ${result.overallRisk.toUpperCase()}`, [{ type: 'strong' }])), para(txt(result.headline))],
    },
  ];
  if (cbam.ok) {
    content.push({ type: 'heading', attrs: { level: 3 }, content: [txt('CBAM estimate')] });
    content.push({
      type: 'table', attrs: { isNumberColumnEnabled: false, layout: 'default' },
      content: [
        row(['Item', 'Value'], true),
        row(['CN / country', `${cbam.input.cn} (${cbam.sectorLabel}) / ${cbam.input.country}${cbam.defaults && cbam.defaults.table !== cbam.input.country ? ` -> ${cbam.defaults.table} table` : ''}`]),
        row(['Mass / year', `${cbam.input.tonnes} t / ${cbam.input.year}${cbam.input.quarter ? ` Q${cbam.input.quarter}` : ''}`]),
        row(['Embedded emissions', `${cbam.seePerTonne} tCO2e/t (${cbam.basis === 'default' ? `default ${cbam.defaults.total} + ${Math.round(cbam.markup * 100)} % mark-up` : 'actual; see Emissions basis below'})`]),
        row(['Free allocation adjustment', `${cbam.sefaPerTonne} tCO2e/t (CBAM factor ${cbam.cbamFactor} x CSCF ${cbam.cscf} x BM ${cbam.benchmark ? cbam.benchmark.value : 'n/a'})`]),
        row(['Certificates', `${cbam.certificates} (${cbam.certificatesPerTonne}/t)`]),
        row(['Price', `EUR ${cbam.price.eur}/tCO2e - ${cbam.price.label}`]),
        row(['Estimated cost', `${fmtEur(cbam.costEur)} (${fmtEur(cbam.eurPerTonne)}/t)`]),
        row(['Risk', cbam.risk.toUpperCase()]),
      ],
    });
    const proj = cbam.projection.map((r) => `${r.year}: ${fmtEur(r.eurPerTonneAtConstantPrice)}/t`).join(' · ');
    if (proj) content.push(para(txt('Trajectory at constant price: ', [{ type: 'strong' }]), txt(proj)));
  } else {
    content.push(para(txt('CBAM: ', [{ type: 'strong' }]), txt(cbam.message || 'not applicable')));
  }
  content.push({ type: 'heading', attrs: { level: 3 }, content: [txt('EUDR')] });
  content.push(para(txt(eudr.inScope
    ? `In scope: ${eudr.productLabel}${eudr.commodity && eudr.commodity.toLowerCase() !== String(eudr.productLabel).toLowerCase() ? ` (${eudr.commodity})` : ''}. Origin ${eudr.country || 'unknown'} is ${eudr.countryRisk} risk. Applies from ${eudr.applicationDate} (${eudr.daysUntilApplication} days). ${eudr.action}`
    : eudr.action)));
  const notes = [...(cbam.notes || []), ...(eudr.notes || [])];
  if (notes.length) content.push({ type: 'bulletList', content: notes.map((n) => ({ type: 'listItem', content: [para(txt(n))] })) });
  const sources = [...(cbam.sources || []), ...(eudr.sources || [])];
  const seen = new Set();
  content.push(para(txt('Sources: ', [{ type: 'strong' }]), ...sources.filter((s) => !seen.has(s.url) && seen.add(s.url)).flatMap((s, i) => [txt(i ? ' · ' : ''), txt(s.label, [{ type: 'link', attrs: { href: s.url } }])]).filter((n) => n.text !== '')));
  content.push(para(txt(result.disclaimer, [{ type: 'em' }])));
  return { type: 'doc', version: 1, content };
}

/** Plain-text summary for Rovo / MCP responses. */
export function toMarkdown(result) {
  const { cbam, eudr } = result;
  const lines = [`**Overall risk: ${result.overallRisk.toUpperCase()}** — ${result.headline}`];
  if (cbam.ok) {
    lines.push(`- CBAM: ${cbam.input.tonnes} t of CN ${cbam.input.cn} (${cbam.sectorLabel}) from ${cbam.input.country}, ${cbam.input.year}: ${cbam.seePerTonne} tCO2e/t embedded (${cbam.basis}), ${cbam.sefaPerTonne} tCO2e/t free-allocation adjustment -> ${cbam.certificates} certificates x EUR ${cbam.price.eur} = ${cbam.deMinimis.applies ? `EUR 0.00 (de minimis exempt; ${fmtEur(cbam.costIfThresholdExceededEur)} if the 50 t/year threshold is exceeded)` : fmtEur(cbam.costEur)}. Price: ${cbam.price.label}.`);
    lines.push(`- Trajectory (constant price): ${cbam.projection.map((r) => `${r.year} ${fmtEur(r.eurPerTonneAtConstantPrice)}/t`).join(', ')}`);
  } else lines.push(`- CBAM: ${cbam.message}`);
  lines.push(`- EUDR: ${eudr.inScope ? `${eudr.commodity}, ${eudr.countryRisk}-risk origin, applies ${eudr.applicationDate}. ${eudr.action}` : eudr.action}`);
  [...(cbam.notes || []), ...(eudr.notes || [])].forEach((n) => lines.push(`  - note: ${n}`));
  lines.push(`_${result.disclaimer}_`);
  return lines.join('\n');
}
