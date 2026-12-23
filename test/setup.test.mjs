// The first start and the Settings page: the service runs without any setting, with the default
// login, and everything is set through the API the page uses.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ensureConfigFile, plainJson } from '../src/config.mjs';
import { verifyPassword } from '../src/password.mjs';
import { createPublisher } from '../src/publisher.mjs';
import { createRuntime } from '../src/runtime.mjs';
import { createStore } from '../src/store.mjs';
import { createWebServer } from '../src/web/server.mjs';
import { folders } from './helpers.mjs';

let base, server, dirs, runtime;
const asked = [];
// A pretend internet: Instagram answers for one token only; the public folder is not reachable.
const fakeFetch = async (url) => {
  asked.push(String(url));
  const ok = String(url).includes('access_token=EAA-the-right-token-0123456789');
  if (String(url).startsWith('https://graph.facebook.com/')) {
    return { ok, status: ok ? 200 : 400, json: async () => (ok ? { id: '17841400000000009', username: 'pigeon_account', data: [] } : { error: { message: 'Invalid OAuth access token', code: 190 } }) };
  }
  throw new Error('not reachable in the test');
};

before(async () => {
  dirs = folders();
  const env = { DATA_DIR: dirs.dataDir, PUBLIC_DIR: dirs.publicDir };
  ensureConfigFile(env);
  runtime = createRuntime(env, { fetch: fakeFetch });
  const { config, instagram, publicFiles, auth } = runtime;
  const store = createStore(dirs.dataDir);
  const publisher = createPublisher({ store, instagram, publicFiles, dataDir: dirs.dataDir, log: () => {}, sleep: async () => {}, pollMs: 0 });
  server = createWebServer({ config, store, publisher, instagram, publicFiles, auth, applyConfig: runtime.apply, version: '0.0.0-test', log: () => {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const basic = (user, pass) => ({ Authorization: 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64') });
const call = async (method, path, { body, headers = {} } = {}) => {
  const r = await fetch(base + path, { method, redirect: 'manual', headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], data: await r.json().catch(() => null) };
};
const savedFile = () => readFileSync(join(dirs.dataDir, 'config.json'), 'utf8');

test('a new installation starts, says what is missing, and accepts the default login', async () => {
  assert.equal(runtime.ready(), false);
  assert.deepEqual((await call('GET', '/api/signin')).data, { defaultLogin: true });
  assert.equal((await call('GET', '/api/status')).status, 401, 'still nothing without a login');
  assert.equal((await call('POST', '/api/signin', { body: { username: 'admin', password: 'wrong' } })).status, 401);
  const signin = await call('POST', '/api/signin', { body: { username: 'admin', password: 'admin' } });
  assert.equal(signin.status, 200);
  const { data } = await call('GET', '/api/status', { headers: { Cookie: signin.cookie } });
  assert.deepEqual(data.setup, { defaultLogin: true, instagram: false, publicFolder: false });
  assert.equal(data.account.ok, false);
  assert.match(data.account.detail, /not connected yet/);
  assert.match(data.publicFolder.detail, /not set yet/);
  assert.equal(asked.length, 0, 'nothing is sent anywhere before the account is set');
});

test('the login is changed on the page; only a salted hash is stored; old sessions end', async () => {
  const old = (await call('POST', '/api/signin', { body: { username: 'admin', password: 'admin' } })).cookie;
  const put = (body) => call('PUT', '/api/config', { body, headers: { Cookie: old } });
  assert.equal((await put({ newPassword: 'my own password', currentPassword: 'nope' })).status, 403);
  assert.match((await put({ newPassword: 'short', currentPassword: 'admin' })).data.error, /8 characters/);
  assert.match((await put({ webUsername: 'daniel', currentPassword: 'admin' })).data.error, /Choose a password/);
  const changed = await put({ webUsername: 'daniel', newPassword: 'my own password', currentPassword: 'admin' });
  assert.equal(changed.status, 200);

  const text = savedFile();
  assert.ok(!text.includes('my own password'), 'the password is not in the file');
  const stored = JSON.parse(plainJson(text));
  assert.match(stored.webPasswordHash, /^scrypt\$32768\$8\$1\$/);
  assert.ok(verifyPassword('my own password', stored.webPasswordHash));
  assert.equal(stored.webUsername, 'daniel');

  assert.equal((await call('GET', '/api/status', { headers: { Cookie: old } })).status, 401, 'the old session is over');
  assert.equal((await call('GET', '/api/status', { headers: { Cookie: changed.cookie } })).status, 200, 'this browser stays signed in');
  assert.equal((await call('POST', '/api/signin', { body: { username: 'admin', password: 'admin' } })).status, 401, 'the default login is gone');
  assert.equal((await call('GET', '/api/status', { headers: basic('daniel', 'my own password') })).status, 200);
  assert.equal((await call('GET', '/api/status', { headers: basic('daniel', 'my own passwore') })).status, 401);
  assert.deepEqual((await call('GET', '/api/signin')).data, { defaultLogin: false });
});

test('the account, the public address and the API token are set on the page and work at once', async () => {
  const me = basic('daniel', 'my own password');
  const put = (body) => call('PUT', '/api/config', { body, headers: me });
  assert.match((await put({ instagramUserId: 'abc' })).data.error, /is a number/);
  assert.equal((await put({ instagramToken: 'EAA-a-wrong-token-0123456789', instagramUserId: '17841400000000009', publicBaseUrl: 'https://media.example.com/ig/', timeZone: 'Europe/Budapest' })).status, 200);
  let { data } = await call('GET', '/api/status?fresh=1', { headers: me });
  assert.deepEqual(data.setup, { defaultLogin: false, instagram: true, publicFolder: true });
  assert.equal(data.account.ok, false);
  assert.match(data.account.detail, /Invalid OAuth/);
  assert.equal(data.timeZone, 'Europe/Budapest');
  assert.equal(runtime.ready(), true);

  assert.equal((await put({ instagramToken: 'EAA-the-right-token-0123456789', apiToken: 'a-token-for-my-scripts-123' })).status, 200);
  ({ data } = await call('GET', '/api/status?fresh=1', { headers: { Authorization: 'Bearer a-token-for-my-scripts-123' } }));
  assert.equal(data.account.username, 'pigeon_account');
  assert.equal(data.config.publicBaseUrl, 'https://media.example.com/ig');
  assert.equal(data.config.instagramToken, true);
  const text = JSON.stringify(data);
  for (const secret of ['EAA-the-right', 'a-token-for-my-scripts', 'scrypt', 'my own password']) assert.ok(!text.includes(secret), `${secret} must not reach the page`);
});
