#!/usr/bin/env node
// Independent re-parse of the official OJ text of Implementing Reg. (EU) 2026/1740 (Annex I default values)
// and row-by-row comparison with src/data/default-values.js (which scripts/build-data.py generated).
// This parser is deliberately different from build-data.py: line-based, not separator-based.
//
// Input: plain text of https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32026R1740
//        (EUR-Lex blocks scripted downloads; save the page text from a browser).
// Usage: node scripts/audit-official-defaults.mjs r1740_plain.txt [--excerpt test/fixtures/official-1740-excerpt.json]
// Exit code 1 on any mismatch.
import fs from 'node:fs';
import { DEFAULT_VALUES } from '../src/data/default-values.js';

const [file, flag, excerptOut] = process.argv.slice(2);
if (!file) { console.error('usage: audit-official-defaults.mjs <r1740_plain.txt> [--excerpt out.json]'); process.exit(2); }
const lines = fs.readFileSync(file, 'utf8').replace(/ /g, ' ').split('\n');
const start = lines.findIndex((l) => l.trim() === 'ANNEX I');
const end = lines.findIndex((l, i) => i > start && l.trim() === 'ANNEX II');
const countries = Object.keys(DEFAULT_VALUES);
const CN = /^\d{4}( ?\d{2}){0,3}$/;
const num = (s) => (/^-?\d+(,\d+)?$/.test(s) ? Number(s.replace(',', '.')) : null);

// Country headings: a line equal to a country name inside Annex I, followed (within 12 lines) by the table header.
const heads = [];
for (let i = start; i < end; i++) {
  const t = lines[i].trim();
  if (countries.includes(t) && lines.slice(i + 1, i + 13).some((l) => l.includes('Product CN Code'))) heads.push([i, t]);
}

const official = {};
for (let h = 0; h < heads.length; h++) {
  const [from, country] = heads[h];
  const to = h + 1 < heads.length ? heads[h + 1][0] : end;
  const rows = (official[country] ||= {});
  for (let i = from; i < to; i++) {
    const code = lines[i].trim();
    if (!CN.test(code)) continue;
    const cells = [];
    for (let j = i + 1; j < to && cells.length < 5; j++) {
      const t = lines[j].trim();
      if (t === '') continue;
      if (CN.test(t) && cells.length >= 4) break;
      cells.push(t);
    }
    // cells: description, direct, indirect, total, [route]
    const route = cells[4] && /^\([A-Z]\)$/.test(cells[4]) ? cells[4].slice(1, -1) : null;
    rows[code.replace(/ /g, '')] = { line: i + 1, raw: [code, ...cells.slice(1, 4), route ? `(${route})` : ''], direct: num(cells[1] ?? ''), indirect: num(cells[2] ?? ''), total: num(cells[3] ?? ''), route };
  }
}

let checked = 0; const mismatches = [];
for (const [country, rows] of Object.entries(official)) {
  for (const [code, o] of Object.entries(rows)) {
    const ours = DEFAULT_VALUES[country]?.[code];
    checked++;
    if (!ours) { mismatches.push(`${country} ${code}: missing in dataset`); continue; }
    if (ours[3] !== o.total) mismatches.push(`${country} ${code}: total ${ours[3]} vs official ${o.total}`);
    const r = ours[4] && /^[A-Z]/.test(ours[4]) ? ours[4][0] : null;
    if (o.route && r !== o.route) mismatches.push(`${country} ${code}: route ${ours[4]} vs official ${o.route}`);
  }
}
console.log(`Annex I lines ${start + 1}-${end + 1}; ${heads.length} country tables; ${checked} rows compared; ${mismatches.length} mismatches`);
for (const m of mismatches.slice(0, 40)) console.log('  ' + m);

if (flag === '--excerpt' && excerptOut) {
  const pick = [['Türkiye', '7208'], ['Türkiye', '31021019'], ['Türkiye', '25232900'], ['Türkiye', '7601'],
    ['China', '7208'], ['China', '7601'], ['India', '7208'], ['India', '7606'], ['Ukraine', '7208'],
    ['Other Countries and Territories', '7208'], ['Other Countries and Territories', '25232900'],
    ['Other Countries and Territories', '28041000']];
  const rows = pick.map(([c, k]) => ({ country: c, cn: k, ...(official[c]?.[k] ?? { missing: true }) }));
  fs.writeFileSync(excerptOut, JSON.stringify({
    source: 'Commission Implementing Regulation (EU) 2026/1740 of 20 July 2026 correcting Implementing Regulation (EU) 2025/2621 as regards Annexes I and IV, OJ L 2026/1740, 31.7.2026, Annex I',
    url: 'https://eur-lex.europa.eu/eli/reg_impl/2026/1740/oj',
    licence: 'EUR-Lex content reuse authorised with acknowledgement of the source (Commission Decision 2011/833/EU); OJ text is the authentic version.',
    retrieved: '2026-12-03', note: 'raw = verbatim cells [CN code, direct, indirect, total, route] as printed (comma decimals, "–"/N/A kept); line = line in the saved page text',
    markupText: lines.filter((l) => /mark-up shall be/.test(l)).map((l) => l.trim()),
    rows,
  }, null, 2) + '\n');
  console.log('excerpt ->', excerptOut);
}
process.exit(mismatches.length ? 1 : 0);
