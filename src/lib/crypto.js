// Pure-JS crypto primitives (no Node crypto, no network): SHA-256 / SHA-512 from @noble/hashes, Ed25519 from @noble/ed25519.
import * as ed from '@noble/ed25519';
import { sha256, sha512 } from '@noble/hashes/sha2.js';

ed.hashes.sha512 = sha512; // enables the synchronous Ed25519 API

const enc = new TextEncoder();

/** RFC 8785-style canonical JSON: object keys sorted by UTF-16 code units, no whitespace, finite numbers only. */
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('non-finite number in canonical JSON');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  throw new Error(`unsupported type in canonical JSON: ${typeof value}`);
}

export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function fromHex(hex) {
  if (typeof hex !== 'string' || hex.length % 2 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error('invalid hex');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return s;
}
export function fromBase64(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(s) || s.length % 4 === 1) throw new Error('invalid base64');
  const out = [];
  for (let i = 0; i < s.length; i += 4) {
    const n = (B64.indexOf(s[i]) << 18) | (B64.indexOf(s[i + 1]) << 12) | ((s[i + 2] ? B64.indexOf(s[i + 2]) : 0) << 6) | (s[i + 3] ? B64.indexOf(s[i + 3]) : 0);
    out.push((n >> 16) & 255);
    if (s[i + 2]) out.push((n >> 8) & 255);
    if (s[i + 3]) out.push(n & 255);
  }
  return Uint8Array.from(out);
}

/** Decodes a key or signature given as hex or base64 and checks its length. */
export function decodeBytes(value, length) {
  const v = String(value ?? '').trim();
  const bytes = /^[0-9a-fA-F]+$/.test(v) && v.length === length * 2 ? fromHex(v) : fromBase64(v);
  if (bytes.length !== length) throw new Error(`expected ${length} bytes, got ${bytes.length}`);
  return bytes;
}

export const sha256Hex = (input) => toHex(sha256(typeof input === 'string' ? enc.encode(input) : input));
export const utf8 = (s) => enc.encode(s);

/** Strict Ed25519 verification (RFC 8032, zip215: false - rejects non-canonical encodings and small-order keys). */
export function ed25519Verify(signature, message, publicKey) {
  try { return ed.verify(signature, message, publicKey, { zip215: false }); } catch { return false; }
}

export { ed };
