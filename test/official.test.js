// Round 3: the engine against the official texts, not against our own expectations.
// Fixtures: test/fixtures/official-1740-excerpt.json (verbatim cells of the OJ text of Implementing Reg. (EU) 2026/1740,
// produced by scripts/audit-official-defaults.mjs) and test/fixtures/guidance-4-example.json (Commission Guidance No. 4,
// 14 Aug 2026, worked excerpt for screws and bolts from Algeria). See README "Official sources".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { estimateCbam, lookupDefaultValue, lookupBenchmark } from '../src/lib/cbam.js';
import { markupFor, cbamFactorFor, cscfFor } from '../src/lib/constants.js';
import { DEFAULT_VALUES } from '../src/data/default-values.js';

const load = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
const OJ = load('official-1740-excerpt.json');
const G4 = load('guidance-4-example.json');
const ojNum = (s) => (/^\d+,\d+$/.test(s) ? Number(s.replace(',', '.')) : null); // "N/A", "-" -> null
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('OJ 2026/1740 Annex I: verbatim rows match the dataset (12 rows, 5 tables)', () => {
  assert.equal(OJ.rows.length, 12);
  for (const r of OJ.rows) {
    assert.ok(!r.missing, `${r.country} ${r.cn} not found in OJ text`);
    const [, , , total, route] = r.raw;
    const ours = DEFAULT_VALUES[r.country][r.cn];
    assert.ok(ours, `${r.country} ${r.cn} missing in dataset`);
    assert.equal(ours[3], ojNum(total), `${r.country} ${r.cn} total`);
    assert.equal(ours[4], route ? route.slice(1, -1) : null, `${r.country} ${r.cn} route`);
  }
});

test('OJ 2026/1740 Annex I mark-up text is what markupFor encodes', () => {
  const [steel, fert] = OJ.markupText;
  assert.match(steel, /10\s?% for the year 2026, 20\s?% for the year 2027 and 30\s?% for the year 2028 and onwards/);
  assert.match(fert, /1\s?% for the year 2026 and onwards/);
  for (const s of ['cement', 'iron_steel', 'aluminium', 'hydrogen']) assert.deepEqual([2026, 2027, 2028, 2031].map((y) => markupFor(s, y)), [0.1, 0.2, 0.3, 0.3]);
  assert.equal(markupFor('fertilisers', 2030), 0.01);
});

test('official lookups for several CN codes and origins (OJ values)', () => {
  const cases = [
    ['7208 51 20', 'TR', 2.428, 'C'], ['7208 51 20', 'CN', 3.187, 'C'], ['7208 51 20', 'IN', 4.28, 'C'],
    ['7208 51 20', 'UA', 2.483, 'C'], ['7601 10 00', 'CN', 3.0, 'K'], ['7606 11 10', 'IN', 4.126, 'K'],
  ];
  for (const [cn, origin, total, route] of cases) {
    const d = lookupDefaultValue(cn, origin);
    assert.equal(d.ok, true, cn + origin);
    assert.equal(d.total, total, `${cn} ${origin}`);
    assert.equal(d.route, route, `${cn} ${origin}`);
  }
  // Türkiye prints "-" for grey Portland cement -> "Other Countries and Territories" (Annex I intro, OJ text).
  const cem = lookupDefaultValue('2523 29 00', 'TR');
  assert.equal(cem.fallback, true);
  assert.equal(cem.total, 1.44);
});

test('Guidance No. 4 Table 2-1: CBAM factor and CSCF 2026-2034', () => {
  for (const [y, f] of Object.entries(G4.table_2_1_cbam_factor)) assert.equal(cbamFactorFor(Number(y)), f, y);
  for (const [y, c] of Object.entries(G4.table_2_1_cscf_preliminary)) assert.equal(cscfFor(Number(y)), c, y);
});

test('Guidance No. 4 Table 2-3: Column B default benchmarks (route- and year-dependent)', () => {
  for (const r of G4.table_2_3_column_B) {
    const b = lookupBenchmark(r.cn, r.route || null, r.year || 2026);
    assert.equal(b.value, r.bm, `${r.cn} ${r.route || ''} ${r.year || ''}`);
  }
});

test('Guidance No. 4 Table 2-4 worked excerpt: Algeria screws and bolts 7318 15', () => {
  const ex = G4.table_2_4_algeria_731815;
  for (const cn of ['7318 15 20', '7318 15 35']) {
    const d = lookupDefaultValue(cn, ex.country);
    assert.equal(d.total, ex.total);
    assert.equal(d.route, ex.route);
    for (const [y, v] of Object.entries(ex.withMarkup)) {
      const r = estimateCbam({ cnCode: cn, originCountry: 'DZ', tonnes: 1, importYear: Number(y), quarter: y === '2026' ? 3 : undefined });
      close(r.seePerTonne, v, 1e-9); // 3.300 / 3.600 / 3.900 as printed
    }
  }
  // Page 20: route (C) decides 7318 15 20; for 7318 15 35 the benchmark depends on the year instead.
  const r20 = estimateCbam({ cnCode: '7318 15 20', originCountry: 'DZ', tonnes: 1, importYear: 2026, quarter: 3 });
  assert.equal(r20.benchmark.value, 1.364);
  const r35a = estimateCbam({ cnCode: '7318 15 35', originCountry: 'DZ', tonnes: 1, importYear: 2027 });
  const r35b = estimateCbam({ cnCode: '7318 15 35', originCountry: 'DZ', tonnes: 1, importYear: 2028 });
  assert.deepEqual([r35a.benchmark.value, r35b.benchmark.value], [1.154, 1.116]);
});

test('end-to-end: 100 t of 7318 15 20 from Algeria, Q3 2026, every input from an official source', () => {
  // SEE = 3.000 x 1.10 (OJ 2026/1740 Annex I) = 3.300; SEFA = 0.975 (CBAM factor) x 1 (CSCF) x 1.364 (BM, Reg. 2025/2620
  // Column B, route C) = 1.3299; certificates = 100 x (3.300 - 1.3299) = 197.01; price Q3 2026 = EUR 82.32 (DG TAXUD,
  // published 5 Oct 2026) -> EUR 16,217.86.
  const r = estimateCbam({ cnCode: '7318 15 20', originCountry: 'Algeria', tonnes: 100, importYear: 2026, quarter: 3, annualTonnes: 5000 });
  assert.equal(r.ok, true);
  close(r.seePerTonne, 3.3, 1e-9);
  close(r.sefaPerTonne, 1.3299, 1e-9);
  close(r.certificates, 197.01, 1e-6);
  assert.equal(r.price.eur, 82.32);
  assert.equal(r.price.status, 'official');
  close(r.costEur, 16217.86, 0.005);
});

test('two-route goods ("(C)/(F)" in Annex I) use the listed routes, not the lowest benchmark of all routes', () => {
  const d = lookupDefaultValue('7205 10 00', 'China');
  assert.equal(d.route, 'C/F');
  const b = lookupBenchmark('72051000', d.route, 2026);
  assert.equal(b.value, 1.288); // route C row of Column B; before the fix the scrap-EAF row (E, 0.027) was picked
  // No route string in the dataset is malformed any more.
  for (const t of Object.values(DEFAULT_VALUES)) for (const row of Object.values(t)) if (row[4]) assert.match(row[4], /^[A-Z](\/[A-Z])?$/);
});
