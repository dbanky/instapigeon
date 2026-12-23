import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.mjs';
import { compareVersions, createUpdateCheck, newerRelease, parseVersion } from '../src/updates.mjs';

const release = (tag, extra = {}) => ({ tag_name: tag, html_url: `https://example.test/${tag}`, draft: false, prerelease: false, ...extra });

test('versions are compared the way Semantic Versioning orders them', () => {
  assert.deepEqual(parseVersion('v0.4.0-beta.1'), { core: [0, 4, 0], pre: ['beta', 1] });
  assert.equal(parseVersion('latest'), null);
  const order = ['0.1.0', '0.1.1', '0.2.0-beta.1', '0.2.0-beta.2', '0.2.0-rc.1', '0.2.0', '0.2.10', '1.0.0'];
  for (let i = 1; i < order.length; i++) {
    assert.ok(compareVersions(order[i], order[i - 1]) > 0, `${order[i]} is newer than ${order[i - 1]}`);
    assert.ok(compareVersions(order[i - 1], order[i]) < 0);
  }
  assert.equal(compareVersions('v0.2.4', '0.2.4'), 0);
});

test('the newest finished release is offered; betas only to somebody running a beta', () => {
  const list = [release('v0.2.4'), release('v0.3.0'), release('v0.2.10'), release('v0.4.0-beta.1', { prerelease: true }), release('v9.9.9', { draft: true }), release('nightly')];
  assert.deepEqual(newerRelease(list, '0.2.4'), { version: '0.3.0', url: 'https://example.test/v0.3.0', prerelease: false });
  assert.equal(newerRelease(list, '0.3.0'), null);
  assert.equal(newerRelease(list, '0.3.1-beta.1').version, '0.4.0-beta.1');
  assert.equal(newerRelease([], '0.2.4'), null);
});

test('the check asks GitHub, remembers the answer, and keeps it when GitHub does not answer', async () => {
  const asked = [];
  let answer = { ok: true, json: async () => [release('v0.2.4'), release('v0.3.0')] };
  const logged = [];
  const updates = createUpdateCheck({ current: '0.2.4', log: (m) => logged.push(m), fetch: async (url, options) => { asked.push({ url, agent: options.headers['user-agent'] }); if (answer instanceof Error) throw answer; return answer; } });
  assert.deepEqual(updates.status(), { project: 'https://github.com/dbanky/instapigeon', enabled: true, checked: false, newer: null, error: null });
  await updates.check();
  assert.deepEqual(asked, [{ url: 'https://api.github.com/repos/dbanky/instapigeon/releases?per_page=30', agent: 'instapigeon/0.2.4' }]);
  assert.equal(updates.status().newer.version, '0.3.0');
  assert.equal(logged.length, 1);
  answer = new Error('no network');
  await updates.check();
  assert.equal(updates.status().newer.version, '0.3.0', 'the last answer stays');
  assert.equal(updates.status().error, 'no network');
  await updates.check();
  assert.equal(logged.length, 1, 'said once in the log, not every time');
  answer = { ok: false, status: 403 };
  await updates.check();
  assert.equal(updates.status().error, 'GitHub answered 403');
});

test('switched off, nothing is asked', async () => {
  let asked = 0;
  const updates = createUpdateCheck({ current: '0.2.4', enabled: false, fetch: async () => { asked++; } });
  updates.start();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(asked, 0);
  assert.equal(updates.status().enabled, false);

  const DATA_DIR = mkdtempSync(join(tmpdir(), 'instapigeon-updates-'));
  assert.equal(loadConfig({ DATA_DIR }).checkForUpdates, true);
  writeFileSync(join(DATA_DIR, 'config.json'), '{ "checkForUpdates": false }');
  const config = loadConfig({ DATA_DIR });
  assert.equal(config.checkForUpdates, false);
  assert.deepEqual(config.problems, []);
  assert.equal(loadConfig({ DATA_DIR, CHECK_FOR_UPDATES: 'true' }).checkForUpdates, true);
});
