import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

// The till code for the request that is running now (from the x-till header).
export const tillStore = new AsyncLocalStorage();

export function newId(prefix = 'id') {
  return prefix + '_' + Date.now().toString(36) + crypto.randomBytes(6).toString('hex');
}

export function nowIso() {
  return new Date().toISOString();
}

export function hashPin(pin) {
  const salt = crypto.randomBytes(8).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return salt + ':' + hash;
}

export function verifyPin(pin, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const calc = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(calc, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// "2,500.00" or 2500 or "2500.50" -> integer cents
export function parseMoney(value) {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') return Math.round(value * 100);
  const cleaned = String(value).replace(/[^0-9.\-]/g, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function moneyString(cents) {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const s = (abs / 100).toFixed(2);
  return (neg ? '-' : '') + s;
}

// Cost shown as letters, e.g. 5790 -> FHJA with cipher ABCDEFGHIJ (A=0 ... J=9)
export function costCode(cents, cipher = 'ABCDEFGHIJ') {
  const rupees = Math.round(Math.abs(cents) / 100);
  return String(rupees)
    .split('')
    .map((d) => cipher[Number(d)] || '?')
    .join('');
}

const SAFE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0 O 1 I L

export function randomCode(length = 6, alphabet = SAFE_ALPHABET) {
  let out = '';
  const bytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Decode(input) {
  const clean = String(input).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// RFC 6238 TOTP, 6 digits, 30 second step
export function totp(secret, atMs = Date.now(), step = 30, digits = 6) {
  const key = base32Decode(secret);
  const counter = Math.floor(atMs / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const digest = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(code % 10 ** digits).padStart(digits, '0');
}

export function totpWindowMatch(secret, code, atMs = Date.now()) {
  // Phones and PCs can be some seconds apart. Try 3 steps either side (about 3 minutes).
  if (!secret || !/^\d{6}$/.test(String(code || ''))) return false;
  for (const drift of [-3, -2, -1, 0, 1, 2, 3]) {
    if (totp(secret, atMs + drift * 30000) === String(code)) return true;
  }
  return false;
}

export function randomSecret(bytes = 20) {
  const buf = crypto.randomBytes(bytes);
  let out = '';
  for (const b of buf) out += B32[b % 32];
  return out;
}

export function csvEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
