// Everything the service is told from outside comes through environment variables, so the
// container needs no config file and no credential is ever written into the image or the repository.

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

export function loadConfig(env = process.env) {
  const missing = ['WEB_PASSWORD', 'INSTAGRAM_TOKEN', 'INSTAGRAM_USER_ID', 'PUBLIC_BASE_URL'].filter((k) => !env[k]);
  if (missing.length) throw new ConfigError(`Missing settings: ${missing.join(', ')}. See the README, "Settings".`);
  if (env.WEB_PASSWORD.length < 8) throw new ConfigError('WEB_PASSWORD must be at least 8 characters.');
  if (env.API_TOKEN && env.API_TOKEN.length < 16) throw new ConfigError('API_TOKEN must be at least 16 characters.');
  if (!/^\d+$/.test(env.INSTAGRAM_USER_ID)) throw new ConfigError('INSTAGRAM_USER_ID must be the numeric Instagram account id.');

  return {
    port: integer('PORT', env.PORT, 8787, 1, 65535),
    dataDir: env.DATA_DIR || '/data',
    publicDir: env.PUBLIC_DIR || '/public',
    publicBaseUrl: httpUrl('PUBLIC_BASE_URL', env.PUBLIC_BASE_URL),
    web: { username: env.WEB_USERNAME || 'admin', password: env.WEB_PASSWORD },
    apiToken: env.API_TOKEN || null,
    instagram: {
      token: env.INSTAGRAM_TOKEN,
      userId: env.INSTAGRAM_USER_ID,
      apiBase: env.INSTAGRAM_API_BASE ? httpUrl('INSTAGRAM_API_BASE', env.INSTAGRAM_API_BASE) : graphBaseFor(env.INSTAGRAM_TOKEN),
    },
    maxUploadBytes: integer('MAX_UPLOAD_MB', env.MAX_UPLOAD_MB, 1024, 1, 4096) * 1024 * 1024,
    // A part that is this many hours late (the service was off) is not posted, but marked "missed".
    lateLimitHours: integer('LATE_LIMIT_HOURS', env.LATE_LIMIT_HOURS, 12, 1, 168),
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
