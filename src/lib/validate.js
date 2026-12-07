// Input validation for everything that crosses a trust boundary: Rovo/MCP action inputs, panel form values,
// free text parsed from the issue description, and supplier evidence JSON pasted onto an issue.
// Goals: whitelist known fields, bound every number, cap sizes, and refuse prototype-pollution keys.

export const LIMITS = {
  descriptionChars: 20000, // issue summary + description text fed to the parser
  stringChars: 120, // any single free-text input value
  evidenceBytes: 16384, // signed evidence envelope (issue property max is 32768 chars)
  evidenceDepth: 8, // GeoJSON polygons need envelope>payload>eudr>geolocation>coordinates>ring>point
  evidenceKeys: 200, // total object keys in an evidence document
  registryKeys: 50, // supplier keys per project
};

export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const strip = (s) => String(s).replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, ' ').replace(/\s+/g, ' ').trim();

// field -> validator returning [ok, value | reason]
const num = (min, max, { integer = false, exclusiveMin = false } = {}) => (v) => {
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
  if (!Number.isFinite(n)) return [false, 'not a finite number'];
  if (integer && !Number.isInteger(n)) return [false, 'must be an integer'];
  if (exclusiveMin ? n <= min : n < min) return [false, `must be ${exclusiveMin ? '>' : '>='} ${min}`];
  if (n > max) return [false, `must be <= ${max}`];
  return [true, n];
};
const str = (re, max = LIMITS.stringChars) => (v) => {
  if (typeof v !== 'string' && typeof v !== 'number') return [false, 'must be text'];
  const s = strip(v);
  if (!s) return [false, 'empty'];
  if (s.length > max) return [false, `longer than ${max} characters`];
  if (re && !re.test(s)) return [false, 'invalid format'];
  return [true, s];
};

export const INPUT_RULES = {
  supplier: str(null),
  cnCode: str(/^[0-9][0-9 .]{2,22}[0-9]$/, 24),
  originCountry: str(/^[\p{L}' .()/-]{2,60}$/u, 60),
  tonnes: num(0, 10_000_000, { exclusiveMin: true }),
  importYear: num(2026, 2050, { integer: true }),
  quarter: num(1, 4, { integer: true }),
  actualEmissions: num(0, 100),
  carbonPricePaid: num(0, 10_000),
  annualTonnes: num(0, 1_000_000_000),
  priceOverride: num(0, 10_000, { exclusiveMin: true }),
  productionRoute: str(/^[\p{L}0-9 /()+-]{1,60}$/u, 60),
  operatorSize: (v) => (['large', 'medium', 'small', 'micro'].includes(String(v).trim().toLowerCase())
    ? [true, String(v).trim().toLowerCase()] : [false, 'must be large, medium, small or micro']),
  issueKey: str(/^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/, 61),
};

/**
 * Whitelists and validates shipment inputs. Unknown keys and forbidden keys are dropped, empty values mean
 * "not given", invalid values are dropped and reported (never silently coerced to NaN).
 * @returns {{ inputs: object, rejected: {field: string, reason: string}[] }}
 */
export function sanitizeInputs(raw) {
  const inputs = {};
  const rejected = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { inputs, rejected };
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) { rejected.push({ field: key, reason: 'forbidden key' }); continue; }
    const rule = Object.prototype.hasOwnProperty.call(INPUT_RULES, key) ? INPUT_RULES[key] : null;
    if (!rule) continue; // e.g. Rovo "context" - silently ignored
    const v = raw[key];
    if (v === undefined || v === null || v === '') continue;
    const [ok, value] = rule(v);
    if (ok) inputs[key] = value; else rejected.push({ field: key, reason: value });
  }
  return { inputs, rejected };
}

/** Caps text before regex parsing so a huge description cannot slow the parser down. */
export function capText(text, max = LIMITS.descriptionChars) {
  const s = String(text ?? '');
  return s.length > max ? { text: s.slice(0, max), truncated: true } : { text: s, truncated: false };
}

const byteLength = (s) => new TextEncoder().encode(s).length;

/**
 * Parses untrusted JSON with a byte cap, depth cap, key-count cap and a ban on __proto__/constructor/prototype keys.
 * Accepts a string or an already-parsed value (which is re-validated the same way).
 * @returns {{ ok: true, value } | { ok: false, code: string, reason: string }}
 */
export function parseUntrustedJson(input, { maxBytes = LIMITS.evidenceBytes, maxDepth = LIMITS.evidenceDepth, maxKeys = LIMITS.evidenceKeys } = {}) {
  let text;
  try { text = typeof input === 'string' ? input : JSON.stringify(input); } catch { return { ok: false, code: 'MALFORMED', reason: 'value cannot be serialised as JSON' }; }
  if (text === undefined) return { ok: false, code: 'MALFORMED', reason: 'empty value' };
  if (byteLength(text) > maxBytes) return { ok: false, code: 'TOO_LARGE', reason: `larger than ${maxBytes} bytes` };
  let value;
  try { value = JSON.parse(text); } catch (e) { return { ok: false, code: 'MALFORMED', reason: `invalid JSON (${e.message.slice(0, 80)})` }; }
  let keys = 0;
  const walk = (node, depth) => {
    if (depth > maxDepth) return `nested deeper than ${maxDepth} levels`;
    if (Array.isArray(node)) { for (const x of node) { const r = walk(x, depth + 1); if (r) return r; } return null; }
    if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) {
        if (FORBIDDEN_KEYS.has(k)) return `forbidden key "${k}"`;
        if (++keys > maxKeys) return `more than ${maxKeys} keys`;
        const r = walk(node[k], depth + 1); if (r) return r;
      }
    }
    return null;
  };
  const problem = walk(value, 0);
  if (problem) return { ok: false, code: problem.startsWith('forbidden') ? 'FORBIDDEN_KEY' : 'TOO_COMPLEX', reason: problem };
  return { ok: true, value };
}
