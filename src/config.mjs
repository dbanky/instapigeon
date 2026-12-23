// The settings live in DATA_DIR/config.json, next to the plan, so no credential is ever part of the
// image or the repository. They are changed on the web page (Settings), which writes this file, or
// by editing the file and restarting. Each one can also be given as an environment variable, which
// then wins and cannot be changed on the page.
//
// Nothing in here stops the service from starting: without settings it runs with the default login
// and says on the page what is still missing; a setting that is wrong is ignored and reported.

import { chmodSync, chownSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { hashPassword, isHash } from './password.mjs';

// The login of a new installation, until it is changed on the page.
export const DEFAULT_LOGIN = { username: 'admin', password: 'admin' };

// name in config.json -> environment variable
const SETTINGS = {
  webUsername: 'WEB_USERNAME',
  webPassword: 'WEB_PASSWORD',
  webPasswordHash: 'WEB_PASSWORD_HASH',
  apiToken: 'API_TOKEN',
  instagramToken: 'INSTAGRAM_TOKEN',
  instagramUserId: 'INSTAGRAM_USER_ID',
  publicBaseUrl: 'PUBLIC_BASE_URL',
  timeZone: 'TZ',
  lateLimitHours: 'LATE_LIMIT_HOURS',
  maxUploadMb: 'MAX_UPLOAD_MB',
  instagramApiBase: 'INSTAGRAM_API_BASE',
  checkForUpdates: 'CHECK_FOR_UPDATES',
};
// Settings that get a placeholder in config.json when they are not in it.
const PLACEHOLDERS = ['webPassword', 'instagramToken', 'instagramUserId', 'publicBaseUrl'];
// The order in the file the service writes; other settings follow.
const ORDER = ['webUsername', 'webPassword', 'webPasswordHash', 'apiToken', 'instagramToken', 'instagramUserId', 'publicBaseUrl', 'timeZone'];

// The comment written above each setting: what it is, and an example.
const DOC = {
  webUsername: ['User name for the web page.', '"admin"'],
  webPassword: ['To set a new password by hand, type it here and restart: the service replaces it by its hash and empties this line. Normally you change it on the page.', '"correct-horse-battery"'],
  webPasswordHash: ['The password of the web page, as a salted hash. Written by the service. Delete this line to get the default login (admin / admin) back.', null],
  apiToken: ['Optional: token for scripts that upload posts, at least 16 characters.', '"3f9c1e7a5b2d4c6e8f0a1b3c5d7e9f1a"'],
  instagramToken: ['Access token of the Instagram account, from developers.facebook.com. Keep it secret.', '"EAAGm0PX4ZCpsBA..."'],
  instagramUserId: ['Numeric id of the Instagram account, in quotes.', '"17841400000000000"'],
  publicBaseUrl: ['Internet address of the folder mounted at /public.', '"https://media.example.com/instagram"'],
  timeZone: ['Time zone of the calendar. Empty: the container\'s own.', '"Europe/Budapest"'],
  lateLimitHours: ['How many hours late a part may still be posted.', '12'],
  maxUploadMb: ['Largest file that can be uploaded, in MB.', '1024'],
  instagramApiBase: ['Only to override where the Instagram API is reached.', '"https://graph.facebook.com/v23.0"'],
  checkForUpdates: ['false: the service does not ask GitHub whether a newer version is out.', 'false'],
};
const entry = (key, value = '') => {
  const [what, example] = DOC[key];
  return `  // ${what}\n${example ? `  // Example: "${key}": ${example}\n` : ''}  "${key}": ${JSON.stringify(value)}`;
};

// The text of config.json for these values, with a comment and an example above every setting.
// Lines starting with // are comments; the service skips them.
export function renderConfig(values = {}) {
  const keys = [...ORDER.filter((k) => k !== 'webPasswordHash' || values[k]), ...Object.keys(values).filter((k) => !ORDER.includes(k) && DOC[k])];
  const defaults = { webUsername: DEFAULT_LOGIN.username };
  return `{\n${keys.map((k) => entry(k, values[k] ?? defaults[k] ?? '')).join(',\n\n')}\n}\n`;
}
export const TEMPLATE = renderConfig();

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

function httpUrl(name, value) {
  let url;
  try { url = new URL(value); } catch { throw new ConfigError(`${name} is not a web address: it must look like https://media.example.com/instagram`); }
  if (!/^https?:$/.test(url.protocol)) throw new ConfigError(`${name} must start with http:// or https://`);
  return String(value).replace(/\/+$/, '');
}

function integer(name, value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError(`${name} must be a whole number from ${min} to ${max}.`);
  return n;
}

// Checks one setting and returns it in its stored form. No message quotes a secret value.
const CHECKS = {
  webUsername: (v) => {
    if (v.length > 64 || /[:\s]/.test(v)) throw new ConfigError('The user name may have up to 64 characters, without spaces or colons.');
    return v;
  },
  webPassword: (v) => v,
  webPasswordHash: (v) => { if (!isHash(v)) throw new ConfigError('webPasswordHash is damaged. Delete that line to get the default login back.'); return v; },
  apiToken: (v) => { if (v.length < 16 || /\s/.test(v)) throw new ConfigError('The API token needs at least 16 characters, without spaces.'); return v; },
  instagramToken: (v) => { if (v.length < 20 || /\s/.test(v)) throw new ConfigError('That does not look like an Instagram access token.'); return v; },
  instagramUserId: (v) => { if (!/^\d{5,25}$/.test(v)) throw new ConfigError('The Instagram account id is a number, like 17841400000000000.'); return v; },
  publicBaseUrl: (v) => httpUrl('The public address', v),
  timeZone: (v) => {
    try { new Intl.DateTimeFormat('en', { timeZone: v }); } catch { throw new ConfigError(`The time zone "${v}" is not known. Use a name like Europe/London.`); }
    return v;
  },
  lateLimitHours: (v) => integer('lateLimitHours', v, 1, 168),
  maxUploadMb: (v) => integer('maxUploadMb', v, 1, 4096),
  instagramApiBase: (v) => httpUrl('instagramApiBase', v),
  checkForUpdates: (v) => { if (!/^(true|false)$/.test(v)) throw new ConfigError('checkForUpdates must be true or false.'); return v === 'true'; },
};

const dataDirOf = (env) => env.DATA_DIR || '/data';
export const configPath = (env = process.env) => join(dataDirOf(env), 'config.json');

// Reads config.json as it is. No message quotes the file's content: it holds credentials, and
// messages end up in the log. Throws ConfigError when the file cannot be understood.
function readConfigFile(path) {
  if (!existsSync(path)) return {};
  let text;
  try { text = readFileSync(path, 'utf8').replace(/^\uFEFF/, ''); } catch (error) { throw new ConfigError(`${path} cannot be read (${error.code}).`); }
  let data;
  try { data = JSON.parse(plainJson(text)); } catch (error) {
    const line = /line (\d+)/.exec(error.message)?.[1];
    throw new ConfigError(`${path} is not valid JSON${line ? `, look near line ${line}` : ''}. Check quotes, and commas between the lines.`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ConfigError(`${path} must hold one JSON object: { ... }`);
  return data;
}

function writeConfigFile(env, values) {
  const path = configPath(env);
  const partial = `${path}.new`;
  writeFileSync(partial, renderConfig(values), { mode: 0o660 });
  try {   // owned like the data folder, so it can still be edited on the NAS
    const folder = statSync(dataDirOf(env));
    chownSync(partial, folder.uid, folder.gid);
    chmodSync(partial, 0o660);
  } catch { /* some file systems have no owners */ }
  renameSync(partial, path);
}

// Makes sure config.json exists and has a place for the settings a working installation needs.
//   no file            -> a new one with empty placeholders, each with a comment that gives an example
//   a setting absent   -> it is added at the end, as an empty placeholder with its example comment
// Everything that is already in the file stays exactly as it is, character for character, and a file
// that is not valid JSON is never touched. Returns 'created', 'completed' or null (nothing to do).
export function ensureConfigFile(env = process.env) {
  const path = configPath(env);
  if (!existsSync(path)) {
    try { writeConfigFile(env, {}); } catch { return null; }
    return 'created';
  }
  try {
    const text = readFileSync(path, 'utf8');
    const plain = plainJson(text);
    const data = JSON.parse(plain.replace(/^\uFEFF/, ''));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const absent = PLACEHOLDERS.filter((key) => !Object.hasOwn(data, key));
    if (!absent.length) return null;
    // Insert before the closing brace, after the last setting (with a comma, if one is needed).
    const close = plain.lastIndexOf('}');
    let last = close - 1;
    while (last >= 0 && /\s/.test(plain[last])) last--;
    const comma = plain[last] === '{' || text[last] === ',' ? '' : ',';
    const lineEnd = text.indexOf('\n', last);   // keep a comment that follows the last setting on its line
    const at = lineEnd === -1 || lineEnd > close ? last + 1 : lineEnd;
    const added = absent.map((key) => entry(key)).join(',\n\n');
    const result = `${text.slice(0, last + 1)}${comma}${text.slice(last + 1, at)}\n\n${added}\n${text.slice(close)}`;
    JSON.parse(plainJson(result).replace(/^\uFEFF/, ''));   // never write something that cannot be read back
    writeFileSync(path, result);   // keeps the file's owner and rights
    return 'completed';
  } catch { return null; }
}

// A password typed into config.json by hand is replaced by its salted hash, so it does not stay
// readable in the file. Returns true when it did that.
export function sealPassword(env = process.env) {
  let data;
  try { data = readConfigFile(configPath(env)); } catch { return false; }
  if (typeof data.webPassword !== 'string' || !data.webPassword) return false;
  try {
    writeConfigFile(env, { ...data, webPassword: '', webPasswordHash: hashPassword(data.webPassword) });
  } catch { return false; }
  return true;
}

// Changes settings from the web page: checks them, and writes config.json. An empty text removes a
// setting. Throws ConfigError, with a message for the person, when something is not acceptable.
export function updateConfig(env, changes) {
  const data = readConfigFile(configPath(env));   // a broken file is not overwritten
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(CHECKS, key)) throw new ConfigError(`There is no setting "${key}".`);
    if (env[SETTINGS[key]]) throw new ConfigError(`${key} is given by the environment variable ${SETTINGS[key]} and cannot be changed here.`);
    if (value === '' || value === null) { delete data[key]; continue; }
    data[key] = CHECKS[key](String(value).trim());
  }
  if (changes.webPasswordHash) data.webPassword = '';
  try { writeConfigFile(env, data); } catch (error) {
    throw new ConfigError(`The settings could not be saved in ${configPath(env)} (${error.code ?? error.message}). Is the data folder writable?`);
  }
}

// The settings in force: environment first, then config.json, then defaults. Never throws; what
// could not be used is listed in `problems`.
export function loadConfig(environment = process.env) {
  const problems = [];
  let file = {};
  let fileBroken = false;
  try { file = readConfigFile(configPath(environment)); } catch (error) { problems.push(error.message); fileBroken = true; }

  const v = {};
  const locked = [];
  for (const [key, name] of Object.entries(SETTINGS)) {
    const fromEnv = environment[name];
    const raw = fromEnv || file[key];
    if (raw === undefined || raw === null || raw === '') continue;
    try {
      // JSON rounds a number this long, which would point to somebody else's account.
      if (key === 'instagramUserId' && typeof raw !== 'string') throw new ConfigError('instagramUserId must be in quotes: "instagramUserId": "1784..."');
      if (!['string', 'number', 'boolean'].includes(typeof raw)) throw new ConfigError(`${key} must be a text, a number, or true / false.`);
      v[key] = CHECKS[key](String(raw).trim());
      if (fromEnv) locked.push(key);
    } catch (error) { problems.push(error.message); }
  }
  for (const key of Object.keys(file)) if (!Object.hasOwn(SETTINGS, key)) problems.push(`Unknown setting "${key}" in config.json was ignored.`);

  const username = v.webUsername ?? DEFAULT_LOGIN.username;
  // A plain password (from the environment, or not yet sealed) is hashed in memory. Its salt is
  // derived from the user name so that sessions survive a restart.
  const passwordHash = v.webPassword
    ? hashPassword(v.webPassword, createHash('sha256').update(`instapigeon\0${username}`).digest().subarray(0, 16))
    : v.webPasswordHash ?? null;

  return {
    port: environment.PORT ? integerOr(environment.PORT, 8787, problems) : 8787,
    dataDir: dataDirOf(environment),
    publicDir: environment.PUBLIC_DIR || defaultPublicDir(),
    publicBaseUrl: v.publicBaseUrl ?? '',
    timeZone: v.timeZone ?? null,
    web: { username, passwordHash, defaultLogin: passwordHash === null },
    apiToken: v.apiToken ?? null,
    instagram: {
      token: v.instagramToken ?? '',
      userId: v.instagramUserId ?? '',
      apiBase: v.instagramApiBase ?? graphBaseFor(v.instagramToken ?? ''),
    },
    maxUploadBytes: (v.maxUploadMb ?? 1024) * 1024 * 1024,
    // A part that is this many hours late (the service was off) is not posted, but marked "missed".
    lateLimitHours: v.lateLimitHours ?? 12,
    checkForUpdates: v.checkForUpdates ?? true,
    locked,
    problems,
    fileBroken,
  };
}

// The public folder is mounted at /public. Versions 0.1.1 to 0.2.2 used /instagram: a container
// that still mounts it there keeps working.
export function defaultPublicDir(exists = existsSync) {
  return !exists('/public') && exists('/instagram') ? '/instagram' : '/public';
}

function integerOr(value, fallback, problems) {
  try { return integer('PORT', value, 1, 65535); } catch (error) { problems.push(error.message); return fallback; }
}

// What may be shown in the log and on the web page: no password, no token.
export function describeConfig(config) {
  return {
    port: config.port,
    dataDir: config.dataDir,
    publicDir: config.publicDir,
    publicBaseUrl: config.publicBaseUrl || 'not set',
    webUser: config.web.username,
    login: config.web.defaultLogin ? 'default password' : 'own password',
    apiToken: config.apiToken ? 'set' : 'not set',
    instagramToken: config.instagram.token ? 'set' : 'not set',
    instagramUserId: config.instagram.userId || 'not set',
    instagramApi: config.instagram.apiBase,
  };
}
