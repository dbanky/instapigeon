// instapigeon: keeps your upcoming Instagram posts, shows them on a calendar, and
// publishes each one at its time.

import { readFileSync } from 'node:fs';
import { ConfigError, configPath, ensureConfigFile, describeConfig, loadConfig } from './config.mjs';
import { createInstagram } from './instagram.mjs';
import { createPublicFiles } from './public-files.mjs';
import { createPublisher } from './publisher.mjs';
import { createStore } from './store.mjs';
import { timeZone } from './time.mjs';
import { createAuth } from './web/auth.mjs';
import { createWebServer } from './web/server.mjs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const log = (message) => console.log(`${new Date().toISOString()} ${message}`);

let config;
try {
  config = loadConfig();
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(`Cannot start: ${error.message}`);
  const done = ensureConfigFile();
  if (done === 'created') console.error(`An empty ${configPath()} was created. Fill it in and start the container again.`);
  if (done === 'completed') console.error(`The missing settings were added to ${configPath()} as empty placeholders. Fill them in and start the container again.`);
  process.exit(78);
}

if (config.timeZone) process.env.TZ = config.timeZone;   // before the first local time is read

log(`instapigeon ${version}, time zone ${timeZone()}`);
log(`settings: ${JSON.stringify(describeConfig(config))}`);   // never the password or a token

const store = createStore(config.dataDir);
const instagram = createInstagram(config.instagram);
const publicFiles = createPublicFiles(config);
const publisher = createPublisher({ store, instagram, publicFiles, dataDir: config.dataDir, lateLimitHours: config.lateLimitHours, log });
const auth = createAuth({ ...config.web, apiToken: config.apiToken });

const interrupted = publisher.recover();
if (interrupted) log(`${interrupted} part(s) were being published when the service stopped; they are marked as failed, check Instagram.`);
const swept = publicFiles.sweep(0);
if (swept) log(`removed ${swept} leftover folder(s) from the public folder`);

const server = createWebServer({ config, store, publisher, instagram, publicFiles, auth, version, log });
server.listen(config.port, () => log(`web page and API on port ${config.port}`));

instagram.account().then(
  (account) => log(`Instagram account: @${account.username}`),
  (error) => log(`Instagram is NOT reachable with these credentials: ${error.message}`),
);

// Look twice a minute whether something is due.
const tick = () => publisher.tick().catch((error) => log(`publishing failed unexpectedly: ${error.message}`));
const timer = setInterval(tick, 30_000);
tick();

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    log(`${signal}: stopping`);
    clearInterval(timer);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
