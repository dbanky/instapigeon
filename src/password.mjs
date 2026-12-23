// Passwords are never stored. What is stored is the result of scrypt, a hash that is made to be slow
// and memory-hungry so that guessing is expensive, together with a random salt, so the same password
// never gives the same hash twice and ready-made tables are useless:
//
//   scrypt$<N>$<r>$<p>$<salt>$<hash>      salt and hash in base64url

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const N = 32768, R = 8, P = 1, KEY_BYTES = 32, SALT_BYTES = 16;
const options = (n, r, p) => ({ N: n, r, p, maxmem: 256 * n * r });

export function hashPassword(password, salt = randomBytes(SALT_BYTES)) {
  const key = scryptSync(String(password).normalize('NFKC'), salt, KEY_BYTES, options(N, R, P));
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

function parse(stored) {
  const m = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/.exec(String(stored ?? ''));
  if (!m) return null;
  const [n, r, p] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Powers of two in a sane range only, so a tampered file cannot make a login take minutes.
  if (n < 1024 || n > 1 << 18 || (n & (n - 1)) !== 0 || r < 1 || r > 16 || p < 1 || p > 4) return null;
  const salt = Buffer.from(m[4], 'base64url');
  const key = Buffer.from(m[5], 'base64url');
  return salt.length >= 8 && key.length >= 16 ? { n, r, p, salt, key } : null;
}

export const isHash = (stored) => parse(stored) !== null;

export function verifyPassword(password, stored) {
  const h = parse(stored);
  if (!h) return false;
  const key = scryptSync(String(password ?? '').normalize('NFKC'), h.salt, h.key.length, options(h.n, h.r, h.p));
  return timingSafeEqual(key, h.key);
}
