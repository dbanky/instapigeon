// Who may use the service.
//
//   the web page   signs in with the user name and password and gets a session cookie
//   scripts        send "Authorization: Bearer <apiToken>", or the web login as HTTP Basic
//
// The password itself is not known here, only its salted scrypt hash (see ../password.mjs). A new
// installation has no hash yet and accepts the default login until a password is set on the page.
//
// Sessions are signed, not stored: the key comes from the login itself, so they survive restarts,
// and changing the password signs everybody out.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DEFAULT_LOGIN } from '../config.mjs';
import { verifyPassword } from '../password.mjs';

export const COOKIE = 'instapigeon_session';
const MAX_AGE_S = 30 * 24 * 3600;

const digest = (value) => createHash('sha256').update(String(value)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));   // constant time, any length

export function cookies(req) {
  const out = {};
  for (const pair of String(req.headers.cookie ?? '').split(';')) {
    const eq = pair.indexOf('=');
    if (eq > 0) out[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return out;
}

export function createAuth({ username, passwordHash, apiToken }, { now = Date.now } = {}) {
  const key = digest(`instapigeon session\0${username}\0${passwordHash ?? 'default login'}`);
  const sign = (expires) => createHmac('sha256', key).update(String(expires)).digest('base64url');

  // scrypt is slow on purpose. A script that sends the login with every request (HTTP Basic) would
  // pay that each time, so the last password that was right is remembered, keyed to this process.
  const memoKey = randomBytes(32);
  const memoOf = (pass) => createHmac('sha256', memoKey).update(String(pass)).digest();
  let lastRight = null;
  const rightPassword = (pass) => {
    if (!passwordHash) return same(pass, DEFAULT_LOGIN.password);
    const memo = memoOf(pass);
    if (lastRight && timingSafeEqual(memo, lastRight)) return true;
    if (!verifyPassword(pass, passwordHash)) return false;
    lastRight = memo;
    return true;
  };

  const matches = (user, pass) => {
    const u = same(user ?? '', username);
    const p = rightPassword(String(pass ?? ''));   // both compared, whatever the first says
    return u && p;
  };

  const validSession = (value) => {
    const [expires, signature] = String(value ?? '').split('.');
    return Number(expires) > now() && !!signature && same(signature, sign(expires));
  };

  return {
    matches,

    sessionCookie(secure) {
      const expires = now() + MAX_AGE_S * 1000;
      return `${COOKIE}=${expires}.${sign(expires)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${MAX_AGE_S}${secure ? '; Secure' : ''}`;
    },

    clearCookie: () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,

    // 'session' | 'token' | 'login' when signed in; 'wrong' for a wrong token or login (a guess); 'none'.
    check(req) {
      if (validSession(cookies(req)[COOKIE])) return 'session';
      const header = req.headers.authorization ?? '';
      const bearer = /^Bearer\s+(\S+)$/i.exec(header);
      if (bearer) return apiToken && same(bearer[1], apiToken) ? 'token' : 'wrong';
      const basic = /^Basic\s+(\S+)$/i.exec(header);
      if (basic) {
        const decoded = Buffer.from(basic[1], 'base64').toString('utf8');
        const colon = decoded.indexOf(':');
        return colon > 0 && matches(decoded.slice(0, colon), decoded.slice(colon + 1)) ? 'login' : 'wrong';
      }
      return 'none';
    },
  };
}

// Slows down password guessing: after `limit` wrong tries from one address within `windowMs`,
// that address is refused until the window has passed.
export function createGuard({ limit = 8, windowMs = 10 * 60_000, now = Date.now } = {}) {
  const tries = new Map();   // address -> [timestamps]
  const recent = (address) => (tries.get(address) ?? []).filter((t) => now() - t < windowMs);
  return {
    blocked: (address) => recent(address).length >= limit,
    wrong(address) {
      tries.set(address, [...recent(address), now()]);
      if (tries.size > 5000) for (const [a] of tries) { if (!recent(a).length) tries.delete(a); }
    },
    right: (address) => tries.delete(address),
  };
}
