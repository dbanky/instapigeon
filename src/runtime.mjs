// Keeps the parts that depend on the settings (the Instagram client, the public folder, the login)
// in step with config.json, so a change on the Settings page works at once, without a restart.
// The rest of the service holds on to the objects returned here; they always act on the settings
// in force.

import { loadConfig, updateConfig } from './config.mjs';
import { InstagramError, createInstagram } from './instagram.mjs';
import { createPublicFiles } from './public-files.mjs';
import { createAuth } from './web/auth.mjs';

export function createRuntime(env = { ...process.env }, { fetch = globalThis.fetch } = {}) {
  const config = {};        // one object for the whole life of the service, refilled on every change
  const parts = {};
  const listeners = [];

  function reload() {
    const fresh = loadConfig(env);
    for (const key of Object.keys(config)) delete config[key];
    Object.assign(config, fresh);
    // Local times follow the setting from now on.
    if (config.timeZone) process.env.TZ = config.timeZone;
    else if (env.TZ) process.env.TZ = env.TZ;
    else delete process.env.TZ;
    parts.instagram = config.instagram.token && config.instagram.userId ? createInstagram({ ...config.instagram, fetch }) : null;
    parts.publicFiles = createPublicFiles({ publicDir: config.publicDir, publicBaseUrl: config.publicBaseUrl, fetch });
    parts.auth = createAuth({ ...config.web, apiToken: config.apiToken });
    for (const listener of listeners) listener(config);
  }
  reload();

  const forward = (name) => new Proxy({}, { get: (_, method) => (...args) => parts[name][method](...args) });

  const instagram = new Proxy({}, {
    get: (_, method) => async (...args) => {
      if (!parts.instagram) throw new InstagramError('Instagram is not connected yet. Open Settings and enter the access token and the account id.');
      return parts.instagram[method](...args);
    },
  });

  const publicFiles = new Proxy({}, {
    get: (_, method) => (...args) => {
      if (!config.publicBaseUrl) {
        if (method === 'probe') return Promise.resolve({ ok: false, detail: 'The public address is not set yet. Open Settings.' });
        if (method === 'expose') throw new Error('The public address is not set yet. Open Settings.');
      }
      return parts.publicFiles[method](...args);
    },
  });

  return {
    config,
    instagram,
    publicFiles,
    auth: forward('auth'),
    // Can the service publish at all?
    ready: () => Boolean(parts.instagram && config.publicBaseUrl),
    // Checks and saves changed settings (throws ConfigError), then puts them in force.
    apply(changes) { updateConfig(env, changes); reload(); },
    reload,
    onChange: (listener) => listeners.push(listener),
  };
}
