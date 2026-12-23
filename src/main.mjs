// instapigeon: keeps your upcoming Instagram posts, shows them on a calendar, and
// publishes each one at its time.

import { readFileSync } from 'node:fs';
import { configPath, describeConfig, ensureConfigFile, sealPassword } from './config.mjs';
import { createPublisher } from './publisher.mjs';
import { createRuntime } from './runtime.mjs';
import { createStore } from './store.mjs';
import { timeZone } from './time.mjs';
import { createUpdateCheck } from './updates.mjs';
import { createWebServer } from './web/server.mjs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const log = (message) => console.log(`${new Date().toISOString()} ${message}`);
const env = { ...process.env };   // as the container was started; TZ is changed later by the settings

// config.json: made if it is missing, and a password typed into it is replaced by its hash.
const made = ensureConfigFile(env);
if (made === 'created') log(`created ${configPath(env)} with empty placeholders`);
if (made === 'completed') log(`added the missing placeholders to ${configPath(env)}`);
if (sealPassword(env)) log(`the password in ${configPath(env)} was replaced by its hash`);

const runtime = createRuntime(env);
const { config, instagram, publicFiles, auth } = runtime;

log(`instapigeon ${version}, time zone ${timeZone()}`);
log(`settings: ${JSON.stringify(describeConfig(config))}`);   // never the password or a token
for (const problem of config.problems) log(`SETTINGS PROBLEM: ${problem}`);
if (config.web.defaultLogin) log('The default login (admin / admin) is in force. Sign in and choose your own password in Settings.');
if (!runtime.ready()) log('Not everything is set up yet: open the page, then Settings. Nothing is posted until then.');

const store = createStore(config.dataDir);
const publisher = createPublisher({ store, instagram, publicFiles, dataDir: config.dataDir, lateLimitHours: config.lateLimitHours, log });

const interrupted = publisher.recover();
if (interrupted) log(`${interrupted} part(s) were being published when the service stopped; they are marked as failed, check Instagram.`);
const swept = publicFiles.sweep(0);
if (swept) log(`removed ${swept} leftover folder(s) from the public folder`);

const updates = createUpdateCheck({ current: version, enabled: config.checkForUpdates, log });
updates.start();

const server = createWebServer({ config, store, publisher, instagram, publicFiles, auth, applyConfig: runtime.apply, updates, version, log });
server.listen(config.port, () => log(`web page and API on port ${config.port}`));

const greet = () => {
  if (!runtime.ready()) return;
  instagram.account().then(
    (account) => log(`Instagram account: @${account.username}`),
    (error) => log(`Instagram is NOT reachable with these credentials: ${error.message}`),
  );
};
greet();
runtime.onChange(greet);

// Look once a minute whether something is due, just after the minute begins, so that a part set for
// 17:00 goes out at 17:00 and not up to a minute later. Until the service is set up, due parts wait.
const tick = () => {
  if (!runtime.ready()) return;
  publisher.tick().catch((error) => log(`publishing failed unexpectedly: ${error.message}`));
};
let timer;
const waitForNextMinute = () => {
  timer = setTimeout(() => { tick(); waitForNextMinute(); }, 60_000 - (Date.now() % 60_000) + 1000);
};
waitForNextMinute();
tick();

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    log(`${signal}: stopping`);
    clearTimeout(timer);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
