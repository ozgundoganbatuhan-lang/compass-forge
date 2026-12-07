import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEudr, eudrScope, countryRisk } from '../src/lib/eudr.js';
import { supplierCheck, parseInputsFromText, toAdfComment, toMarkdown } from '../src/lib/supplier.js';

test('EUDR scope follows Annex I of Regulation (EU) 2023/1115', () => {
  assert.equal(eudrScope('0901 11 00').commodity, 'coffee');
  assert.equal(eudrScope('1801').commodity, 'cocoa');
  assert.equal(eudrScope('4011 10 00').partial, true);
  assert.equal(eudrScope('9403 60 10').commodity, 'wood');
  assert.equal(eudrScope('9403 20').inScope, false); // metal furniture
  assert.equal(eudrScope('7208 51 20').inScope, false);
  assert.equal(eudrScope('4107').underAmendment, true);
});

test('country benchmarking follows Implementing Regulation (EU) 2025/1093', () => {
  assert.equal(countryRisk('Türkiye'), 'low');
  assert.equal(countryRisk('TR'), 'low');
  assert.equal(countryRisk('Russia'), 'high');
  assert.equal(countryRisk('Myanmar'), 'high');
  assert.equal(countryRisk('Brazil'), 'standard');
  assert.equal(countryRisk('Indonesia'), 'standard');
  assert.equal(countryRisk('South Korea'), 'low');
  assert.equal(countryRisk('United States'), 'low');
});

test('application dates and day count are deterministic with asOf', () => {
  const large = checkEudr({ cnCode: '0901', originCountry: 'BR', operatorSize: 'large', asOf: '2026-12-03' });
  assert.equal(large.applicationDate, '2026-12-30');
  assert.equal(large.daysUntilApplication, 27);
  assert.equal(large.risk, 'medium');
  const micro = checkEudr({ cnCode: '0901', originCountry: 'BR', operatorSize: 'micro', asOf: '2026-12-03' });
  assert.equal(micro.applicationDate, '2027-06-30');
  assert.equal(checkEudr({ cnCode: '4403', originCountry: 'RU', asOf: '2026-12-03' }).risk, 'high');
  assert.match(checkEudr({ cnCode: '1801', originCountry: 'TR', asOf: '2026-12-03' }).action, /Simplified/);
});

test('parses Turkish and English issue text', () => {
  const tr = parseInputsFromText('Tedarikçi: Ege Çelik A.Ş.\nGTİP: 7208.51.20.00.11\nMenşe: Türkiye\nTon: 1.250\nYıl: 2027\nÇeyrek: Q2\nEmisyon: 1,85\nYıllık: 4.000');
  assert.deepEqual(tr, { supplier: 'Ege Çelik A.Ş.', cnCode: '7208512000', originCountry: 'Türkiye', tonnes: 1250, actualEmissions: 1.85, importYear: 2027, quarter: 2, annualTonnes: 4000 });
  const en = parseInputsFromText('PO 4711 for coil\nCN: 7208 51 20\nOrigin: TR\nTonnes: 120.5\nOperator size: small');
  assert.equal(en.cnCode, '72085120');
  assert.equal(en.originCountry, 'TR');
  assert.equal(en.tonnes, 120.5);
  assert.equal(en.operatorSize, 'small');
  assert.deepEqual(parseInputsFromText('nothing useful here'), {});
});

test('combined supplier check picks the worst risk and renders valid ADF', () => {
  const r = supplierCheck({ supplier: 'Ege Çelik', cnCode: '7208 51 20', originCountry: 'TR', tonnes: 100, quarter: 3, annualTonnes: 5000, asOf: '2026-12-03' });
  assert.equal(r.overallRisk, 'high');
  assert.equal(r.eudr.inScope, false);
  const adf = toAdfComment(r);
  assert.equal(adf.type, 'doc');
  assert.equal(adf.version, 1);
  assert.equal(adf.content[0].type, 'panel');
  assert.equal(adf.content[0].attrs.panelType, 'error');
  const table = adf.content.find((n) => n.type === 'table');
  assert.ok(table.content.length >= 8);
  // every text node is non-empty (Jira rejects empty text nodes)
  const walk = (n) => { if (n.type === 'text') assert.ok(n.text.length > 0); (n.content || []).forEach(walk); };
  walk(adf);
  assert.match(toMarkdown(r), /Overall risk: HIGH/);
});

test('de minimis-only supplier is reported as exempt', () => {
  const r = supplierCheck({ cnCode: '7601 10 10', originCountry: 'CN', tonnes: 20, annualTonnes: 30, quarter: 2, asOf: '2026-12-03' });
  assert.equal(r.overallRisk, 'exempt');
  assert.match(toMarkdown(r), /de minimis exempt/);
});

test('EUDR-only product still returns a useful card', () => {
  const r = supplierCheck({ cnCode: '1511 10', originCountry: 'Indonesia', tonnes: 25, asOf: '2026-12-03' });
  assert.equal(r.cbam.ok, false);
  assert.equal(r.eudr.commodity, 'oil palm');
  assert.equal(r.overallRisk, 'medium');
  assert.equal(toAdfComment(r).type, 'doc');
});
