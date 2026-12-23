// The settings live in DATA_DIR/config.json, next to the plan, so no credential is ever part of the
// image or the repository. Each one can also be given as an environment variable, which then wins.

import { chmodSync, chownSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// name in config.json -> environment variable
const SETTINGS = {
  webUsername: 'WEB_USERNAME',
  webPassword: 'WEB_PASSWORD',
  apiToken: 'API_TOKEN',
  instagramToken: 'INSTAGRAM_TOKEN',
  instagramUserId: 'INSTAGRAM_USER_ID',
  publicBaseUrl: 'PUBLIC_BASE_URL',
  timeZone: 'TZ',
  lateLimitHours: 'LATE_LIMIT_HOURS',
  maxUploadMb: 'MAX_UPLOAD_MB',
  instagramApiBase: 'INSTAGRAM_API_BASE',
};
const REQUIRED = ['webPassword', 'instagramToken', 'instagramUserId', 'publicBaseUrl'];

// The comment written above each setting the service cannot start without: what it is, and an example.
const EXAMPLES = {
  webPassword: ['Password for the web page, at least 8 characters.', '"correct-horse-battery"'],
  instagramToken: ['Access token of the Instagram account, from developers.facebook.com. Keep it secret.', '"EAAGm0PX4ZCpsBA..."'],
  instagramUserId: ['Numeric id of the Instagram account, in quotes.', '"17841400000000000"'],
  publicBaseUrl: ['Internet address of the folder mounted at /instagram.', '"https://media.example.com/instagram"'],
};
const placeholder = (key) => `  // ${EXAMPLES[key][0]}\n  // Example: "${key}": ${EXAMPLES[key][1]}\n  "${key}": ""`;

// What a new config.json looks like. Lines starting with // are comments; the service skips them.
export const TEMPLATE = `{
  // User name for the web page.
  "webUsername": "admin",

${placeholder('webPassword')},

  // Optional: token for scripts that upload posts, at least 16 characters.
  // Example: "apiToken": "3f9c1e7a5b2d4c6e8f0a1b3c5d7e9f1a"
  "apiToken": "",

${placeholder('instagramToken')},

${placeholder('instagramUserId')},

${placeholder('publicBaseUrl')},

  // Time zone of the calendar.
  // Example: "timeZone": "Europe/Budapest"
  "timeZone": "Europe/London"
}
`;

// Blanks out what JSON does not know but people write: // and /* */ comments, and a comma after the
// last setting. The text keeps its length and its line breaks, so positions and line numbers still fit.
export function plainJson(text) {
  const out = [...text];
  let inString = false;
  let lastSignificant = -1;
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
      lastSignificant = i;
    } else if (c === '/' && out[i + 1] === '/') {
      while (i < out.length && out[i] !== '\n') out[i++] = ' ';
      i--;
    } else if (c === '/' && out[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? out.length : end + 2;
      for (; i < stop; i++) if (out[i] !== '\n') out[i] = ' ';
      i--;
    } else if (!/\s/.test(c)) {
      if (c === '"') inString = true;
      if ((c === '}' || c === ']') && lastSignificant >= 0 && out[lastSignificant] === ',') out[lastSignificant] = ' ';
      lastSignificant = i;
    }
  }
  return out.join('');
}

const DEFAULT_GRAPH = { facebook: 'https://graph.facebook.com/v23.0', instagram: 'https://graph.instagram.com' };

export class ConfigError extends Error {}

// Tokens made in Meta's "API setup with Unified login" (and with Facebook login) start with EAA and
// are used on graph.facebook.com; tokens from the older "Instagram login" start with IG and are used
// on graph.instagram.com.
export function graphBaseFor(token) {
  return String(token).startsWith('IG') ? DEFAULT_GRAPH.instagram : DEFAULT_GRAPH.facebook;
}

const trimSlash = (url) => String(url).replace(/\/+$/, '');

function httpUrl(name, value) {
  let url;
  try { url = new URL(value); } catch { throw new ConfigError(`${name} is not a web address: "${value}"`); }
  if (!/^https?:$/.test(url.protocol)) throw new ConfigError(`${name} must start with http:// or https://`);
  return trimSlash(value);
}

function integer(name, value, fallback, min, max) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError(`${name} must be a whole number from ${min} to ${max}`);
  return n;
}

export const configPath = (env = process.env) => join(env.DATA_DIR || '/data', 'config.json');

// Reads config.json into the names of the environment variables. No message quotes the file's
// content: it holds credentials, and messages end up in the log.
function readConfigFile(path) {
  if (!existsSync(path)) return {};
  let text;
  try { text = readFileSync(path, 'utf8').replace(/^\uFEFF/, ''); } catch (error) { throw new ConfigError(`${path} cannot be read (${error.code}).`); }
  let data;
  try { data = JSON.parse(plainJson(text)); } catch (error) {
    const line = /line (\d+)/.exec(error.message)?.[1];
    throw new ConfigError(`${path} is not valid JSON${line ? `, look near line ${line}` : ''}. Check quotes, and commas between the lines (none after the last).`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ConfigError(`${path} must hold one JSON object: { ... }`);
  const values = {};
  for (const [key, value] of Object.entries(data)) {
    if (!Object.hasOwn(SETTINGS, key)) throw new ConfigError(`Unknown setting "${key}" in ${path}. Known: ${Object.keys(SETTINGS).join(', ')}.`);
    if (value === null || value === '') continue;
    // JSON rounds a number this long, which would point to somebody else's account.
    if (key === 'instagramUserId' && typeof value !== 'string') throw new ConfigError(`instagramUserId in ${path} must be in quotes: "instagramUserId": "1784..."`);
    if (typeof value !== 'string' && typeof value !== 'number') throw new ConfigError(`${key} in ${path} must be a text or a number.`);
    values[SETTINGS[key]] = String(value).trim();
  }
  return values;
}

// Makes sure config.json exists and has a place for every setting the service cannot start without.
//   no file                     -> a new one with empty placeholders, each with a comment that gives
//                                  an example; owned like the data folder so it can be edited on the NAS
//   a must-have setting absent  -> that setting is added at the end, as an empty placeholder with
//                                  its example comment
// Everything that is already in the file stays exactly as it is, character for character, and a file
// that is not valid JSON is never touched. Returns 'created', 'completed' or null (nothing to do).
export function ensureConfigFile(env = process.env) {
  const path = configPath(env);
  if (!existsSync(path)) {
    try {
      writeFileSync(path, TEMPLATE, { flag: 'wx', mode: 0o660 });
    } catch { return null; }
    try {
      const folder = statSync(env.DATA_DIR || '/data');
      chownSync(path, folder.uid, folder.gid);
      chmodSync(path, 0o660);
    } catch { /* some file systems have no owners */ }
    return 'created';
  }
  try {
    const text = readFileSync(path, 'utf8');
    const plain = plainJson(text);
    const data = JSON.parse(plain.replace(/^\uFEFF/, ''));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const absent = REQUIRED.filter((key) => !Object.hasOwn(data, key));
    if (!absent.length) return null;
    // Insert before the closing brace, after the last setting (with a comma, if one is needed).
    const close = plain.lastIndexOf('}');
    let last = close - 1;
    while (last >= 0 && /\s/.test(plain[last])) last--;
    const comma = plain[last] === '{' || text[last] === ',' ? '' : ',';
    const lineEnd = text.indexOf('\n', last);   // keep a comment that follows the last setting on its line
    const at = lineEnd === -1 || lineEnd > close ? last + 1 : lineEnd;
    const added = absent.map(placeholder).join(',\n\n');
    const result = `${text.slice(0, last + 1)}${comma}${text.slice(last + 1, at)}\n\n${added}\n${text.slice(close)}`;
    JSON.parse(plainJson(result).replace(/^\uFEFF/, ''));   // never write something that cannot be read back
    writeFileSync(path, result);   // keeps the file's owner and rights
    return 'completed';
  } catch { return null; }
}

export function loadConfig(environment = process.env) {
  const given = Object.fromEntries(Object.entries(environment).filter(([, value]) => value !== ''));
  const env = { ...readConfigFile(configPath(environment)), ...given };
  const missing = REQUIRED.filter((key) => !env[SETTINGS[key]]);
  if (missing.length) throw new ConfigError(`Missing settings in ${configPath(environment)}: ${missing.join(', ')}.`);
  if (env.WEB_PASSWORD.length < 8) throw new ConfigError('webPassword must be at least 8 characters.');
  if (env.API_TOKEN && env.API_TOKEN.length < 16) throw new ConfigError('apiToken must be at least 16 characters.');
  if (!/^\d+$/.test(env.INSTAGRAM_USER_ID)) throw new ConfigError('instagramUserId must be the numeric Instagram account id.');
  if (env.TZ) {
    try { new Intl.DateTimeFormat('en', { timeZone: env.TZ }); } catch { throw new ConfigError(`timeZone "${env.TZ}" is not known. Use a name like "Europe/London".`); }
  }

  return {
    port: integer('PORT', env.PORT, 8787, 1, 65535),
    dataDir: env.DATA_DIR || '/data',
    publicDir: env.PUBLIC_DIR || '/instagram',
    publicBaseUrl: httpUrl('publicBaseUrl', env.PUBLIC_BASE_URL),
    timeZone: env.TZ || null,
    web: { username: env.WEB_USERNAME || 'admin', password: env.WEB_PASSWORD },
    apiToken: env.API_TOKEN || null,
    instagram: {
      token: env.INSTAGRAM_TOKEN,
      userId: env.INSTAGRAM_USER_ID,
      apiBase: env.INSTAGRAM_API_BASE ? httpUrl('instagramApiBase', env.INSTAGRAM_API_BASE) : graphBaseFor(env.INSTAGRAM_TOKEN),
    },
    maxUploadBytes: integer('maxUploadMb', env.MAX_UPLOAD_MB, 1024, 1, 4096) * 1024 * 1024,
    // A part that is this many hours late (the service was off) is not posted, but marked "missed".
    lateLimitHours: integer('lateLimitHours', env.LATE_LIMIT_HOURS, 12, 1, 168),
  };
}

// What may be shown in the log and on the web page: no password, no token.
export function describeConfig(config) {
  return {
    port: config.port,
    dataDir: config.dataDir,
    publicDir: config.publicDir,
    publicBaseUrl: config.publicBaseUrl,
    webUser: config.web.username,
    apiToken: config.apiToken ? 'set' : 'not set',
    instagramUserId: config.instagram.userId,
    instagramApi: config.instagram.apiBase,
  };
}
