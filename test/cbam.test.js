import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateCbam, lookupDefaultValue, lookupBenchmark, normaliseCn, resolvePrice } from '../src/lib/cbam.js';
import { markupFor, cbamFactorFor, cscfFor, CBAM_CERTIFICATE_PRICES } from '../src/lib/constants.js';
import { canonicalCountry } from '../src/lib/countries.js';

const close = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('official figures are encoded exactly', () => {
  assert.equal(CBAM_CERTIFICATE_PRICES['2026-Q1'].eur, 75.36);
  assert.equal(CBAM_CERTIFICATE_PRICES['2026-Q2'].eur, 75.28);
  assert.equal(CBAM_CERTIFICATE_PRICES['2026-Q3'].eur, 82.32);
  assert.equal(CBAM_CERTIFICATE_PRICES['2026-Q4'].eur, null, 'Q4 2026 is not published before 4 Jan 2027');
  assert.deepEqual([2026, 2027, 2028, 2029, 2035].map((y) => markupFor('iron_steel', y)), [0.1, 0.2, 0.3, 0.3, 0.3]);
  assert.deepEqual([2026, 2027, 2028].map((y) => markupFor('fertilisers', y)), [0.01, 0.01, 0.01]);
  assert.deepEqual([2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034].map(cbamFactorFor), [0.975, 0.95, 0.9, 0.775, 0.515, 0.39, 0.265, 0.14, 0]);
  assert.equal(cscfFor(2026), 1);
  assert.equal(cscfFor(2031), null);
});

test('CN normalisation accepts CN, TARIC and Turkish GTIP formats', () => {
  assert.equal(normaliseCn('7208.51.20'), '72085120');
  assert.equal(normaliseCn('GTIP 7208.51.20.00.11'), '7208512000');
  assert.equal(normaliseCn('72'), null);
});

test('country aliases', () => {
  assert.equal(canonicalCountry('TR'), 'Türkiye');
  assert.equal(canonicalCountry('turkey'), 'Türkiye');
  assert.equal(canonicalCountry('Republic of Korea'), 'South Korea');
  assert.equal(canonicalCountry('cn'), 'China');
});

test('default value lookup uses country table, 4-digit headings and the "Other countries" fallback', () => {
  const steel = lookupDefaultValue('7208 51 20', 'TR');
  assert.equal(steel.ok, true);
  assert.equal(steel.matchedCode, '7208');
  assert.equal(steel.total, 2.428);
  assert.equal(steel.route, 'C');
  assert.equal(steel.fallback, false);

  const cement = lookupDefaultValue('2523 29 00', 'Türkiye'); // Türkiye shows "-" for grey Portland cement
  assert.equal(cement.fallback, true);
  assert.equal(cement.table, 'Other Countries and Territories');
  assert.equal(cement.total, 1.44);

  const unlisted = lookupDefaultValue('7208 51 20', 'Atlantis');
  assert.equal(unlisted.table, 'Other Countries and Territories');
  assert.equal(unlisted.total, 4.049);
});

test('ambiguous CN code takes the highest (conservative) default value and says so', () => {
  const r = lookupDefaultValue('2523 10', 'Other Countries and Territories');
  assert.equal(r.ok, true);
  assert.ok(r.notes.some((n) => n.includes('several TARIC')));
});

test('non-CBAM goods are rejected, not estimated', () => {
  const r = estimateCbam({ cnCode: '0901 11 00', originCountry: 'BR', tonnes: 10 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'not_cbam_good');
  assert.equal(estimateCbam({ cnCode: '7208', originCountry: 'TR', tonnes: 0 }).ok, false);
});

test('benchmark follows the production route of the default value', () => {
  assert.equal(lookupBenchmark('72085120', 'C', 2026).value, 1.37);
  assert.equal(lookupBenchmark('72085120', 'E', 2026).value, 0.072);
  assert.equal(lookupBenchmark('76011010', 'K', 2026).value, 1.423);
});

test('worked example: 100 t hot-rolled coil from Türkiye, Q3 2026', () => {
  const r = estimateCbam({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 100, importYear: 2026, quarter: 3, annualTonnes: 5000 });
  assert.equal(r.ok, true);
  close(r.seePerTonne, 2.428 * 1.1, 1e-4); // 2.6708
  close(r.sefaPerTonne, 0.975 * 1 * 1.37, 1e-4); // 1.33575
  close(r.certificates, 100 * (2.6708 - 1.33575));
  assert.equal(r.price.status, 'official');
  close(r.costEur, 100 * (2.6708 - 1.33575) * 82.32); // 10 990.13
  assert.equal(r.risk, 'high');
  assert.equal(r.projection[0].year, 2026);
  assert.ok(r.projection[2].eurPerTonneAtConstantPrice > r.projection[0].eurPerTonneAtConstantPrice, 'cost rises as mark-up rises and free allocation falls');
});

test('mark-up and CBAM factor change with the import year', () => {
  const r27 = estimateCbam({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 1, importYear: 2027 });
  close(r27.seePerTonne, 2.428 * 1.2, 1e-4);
  close(r27.sefaPerTonne, 0.95 * 1.37, 1e-4);
  assert.equal(r27.price.status, 'proxy');
  const r28 = estimateCbam({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 1, importYear: 2028 });
  close(r28.seePerTonne, 2.428 * 1.3, 1e-4);
});

test('fertilisers carry a 1 % mark-up', () => {
  const r = estimateCbam({ cnCode: '3102 10 19', originCountry: 'TR', tonnes: 10, importYear: 2028, quarter: 1 });
  close(r.seePerTonne, 1.51 * 1.01, 1e-4);
});

test('verified actual emissions replace default + mark-up and show the saving', () => {
  const def = estimateCbam({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 100, quarter: 3 });
  const act = estimateCbam({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 100, quarter: 3, actualEmissions: 1.9 });
  assert.equal(act.basis, 'actual');
  assert.equal(act.markup, 0);
  assert.ok(act.costEur < def.costEur);
  close(act.actualDataSavingEur, def.costEur - act.costEur, 0.05);
});

test('50 t de minimis exempts small importers but not hydrogen', () => {
  const r = estimateCbam({ cnCode: '7601 10 10', originCountry: 'CN', tonnes: 20, annualTonnes: 30, quarter: 2 });
  assert.equal(r.deMinimis.applies, true);
  assert.equal(r.costEur, 0);
  assert.equal(r.risk, 'exempt');
  assert.ok(r.costIfThresholdExceededEur > 0);
  const h = estimateCbam({ cnCode: '2804 10 00', originCountry: 'Other', tonnes: 1, annualTonnes: 1, quarter: 2 });
  assert.equal(h.ok, true);
  assert.equal(h.deMinimis.applies, false);
});

test('price resolution never presents a proxy as official', () => {
  assert.deepEqual(resolvePrice(2026, 1).eur, 75.36);
  const q4 = resolvePrice(2026, 4);
  assert.equal(q4.status, 'proxy');
  assert.equal(q4.eur, 82.32);
  assert.equal(resolvePrice(2027).status, 'proxy');
  assert.equal(resolvePrice(2026, 3, 90).status, 'user_override');
  close(resolvePrice(2026).eur, (75.36 + 75.28 + 82.32) / 3);
});

test('carbon price paid in origin reduces the cost', () => {
  const base = estimateCbam({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 10, quarter: 3 });
  const paid = estimateCbam({ cnCode: '7208 51 20', originCountry: 'TR', tonnes: 10, quarter: 3, carbonPricePaid: 20 });
  close(paid.costEur, 10 * (2.428 * 1.1 - 0.975 * 1.37) * (82.32 - 20));
  assert.equal(paid.grossCostEur, base.grossCostEur);
});

test('deterministic: same input, same output', () => {
  const a = estimateCbam({ cnCode: '7606', originCountry: 'IN', tonnes: 42, quarter: 2 });
  const b = estimateCbam({ cnCode: '7606', originCountry: 'IN', tonnes: 42, quarter: 2 });
  assert.deepEqual(a, b);
});
