import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConfigError, TEMPLATE, ensureConfigFile, describeConfig, plainJson, graphBaseFor, loadConfig } from '../src/config.mjs';
import { addDays, hoursBetween, isDay, isStamp, stamp } from '../src/time.mjs';

const folder = (config) => {
  const DATA_DIR = mkdtempSync(join(tmpdir(), 'instapigeon-config-'));
  if (config !== undefined) writeFileSync(join(DATA_DIR, 'config.json'), typeof config === 'string' ? config : JSON.stringify(config));
  return { DATA_DIR };
};

const env = {
  ...folder(),
  WEB_PASSWORD: 'correct horse', INSTAGRAM_TOKEN: 'EAAtest', INSTAGRAM_USER_ID: '1784100000000000',
  PUBLIC_BASE_URL: 'https://media.example.com/ig/',
};

test('a complete environment loads, with defaults', () => {
  const config = loadConfig(env);
  assert.equal(config.port, 8787);
  assert.equal(config.publicBaseUrl, 'https://media.example.com/ig');
  assert.equal(config.web.username, 'admin');
  assert.equal(config.instagram.apiBase, 'https://graph.facebook.com/v23.0');
  assert.equal(config.lateLimitHours, 12);
  assert.equal(config.apiToken, null);
});

test('missing or weak settings stop the start, and say which', () => {
  assert.throws(() => loadConfig(folder()), /webPassword, instagramToken, instagramUserId, publicBaseUrl/);
  assert.throws(() => loadConfig({ ...env, WEB_PASSWORD: 'short' }), ConfigError);
  assert.throws(() => loadConfig({ ...env, API_TOKEN: 'tooshort' }), /apiToken/);
  assert.throws(() => loadConfig({ ...env, INSTAGRAM_USER_ID: '@name' }), /numeric/);
  assert.throws(() => loadConfig({ ...env, PUBLIC_BASE_URL: 'ftp://x' }), /http/);
  assert.throws(() => loadConfig({ ...env, PORT: '99999' }), /PORT/);
});

test('the API address follows the kind of token', () => {
  assert.equal(graphBaseFor('IGabc'), 'https://graph.instagram.com');
  assert.equal(graphBaseFor('EAAabc'), 'https://graph.facebook.com/v23.0');
  assert.equal(loadConfig({ ...env, INSTAGRAM_API_BASE: 'http://localhost:9/' }).instagram.apiBase, 'http://localhost:9');
});

test('what is logged holds no password and no token', () => {
  const text = JSON.stringify(describeConfig(loadConfig({ ...env, API_TOKEN: 'a-long-enough-api-token' })));
  for (const secret of ['correct horse', 'EAAtest', 'a-long-enough-api-token']) assert.ok(!text.includes(secret));
});

test('time stamps', () => {
  assert.equal(stamp(new Date(2026, 0, 5, 7, 3)), '2026-01-05T07:03');
  assert.ok(isStamp('2026-12-24T18:00'));
  for (const bad of ['2026-12-24 18:00', '2026-02-31T10:00', '2026-12-24T24:00', 5, null]) assert.ok(!isStamp(bad), String(bad));
  assert.ok(isDay('2028-02-29'));
  assert.ok(!isDay('2027-02-29'));
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(hoursBetween('2026-12-22T18:00', '2026-12-23T06:30'), 12.5);
});

const file = {
  webPassword: 'from the file', instagramToken: 'EAAfile', instagramUserId: '17841400000000001',
  publicBaseUrl: 'https://media.example.com/ig', timeZone: 'Europe/Budapest', lateLimitHours: 6,
};

test('config.json in the data folder is enough to start', () => {
  const config = loadConfig(folder(file));
  assert.equal(config.web.password, 'from the file');
  assert.equal(config.instagram.userId, '17841400000000001');
  assert.equal(config.timeZone, 'Europe/Budapest');
  assert.equal(config.lateLimitHours, 6);
  assert.equal(config.publicDir, '/instagram');
});

test('an environment variable wins over config.json, an empty one does not', () => {
  const config = loadConfig({ ...folder(file), WEB_PASSWORD: 'from outside', INSTAGRAM_TOKEN: '' });
  assert.equal(config.web.password, 'from outside');
  assert.equal(config.instagram.token, 'EAAfile');
});

test('mistakes in config.json are named, without quoting what is in it', () => {
  assert.throws(() => loadConfig(folder({ ...file, instagramUserId: 17841400000000001 })), /must be in quotes/);
  assert.throws(() => loadConfig(folder({ ...file, webPasword: 'x' })), /Unknown setting "webPasword"/);
  assert.throws(() => loadConfig(folder({ ...file, timeZone: 'Budapest' })), /timeZone/);
  assert.throws(() => loadConfig(folder('[]')), /one JSON object/);
  assert.throws(() => loadConfig(folder('{\n  "webPassword": "SECRETVALUE"\n  "instagramToken": SECRETVALUE\n}')),
    (e) => e instanceof ConfigError && /not valid JSON/.test(e.message) && !e.message.includes('SECRET'));
});

test('a missing config.json is created with every must-have placeholder and an example in a comment, private', () => {
  const env = folder();
  const path = join(env.DATA_DIR, 'config.json');
  assert.equal(ensureConfigFile(env), 'created');
  const text = readFileSync(path, 'utf8');
  assert.equal(text, TEMPLATE);
  const made = JSON.parse(plainJson(text));
  for (const key of ['webPassword', 'instagramToken', 'instagramUserId', 'publicBaseUrl']) {
    assert.equal(made[key], '');
    assert.match(text, new RegExp(`// Example: "${key}": ".+"\\n  "${key}": ""`));
  }
  assert.equal(statSync(path).mode & 0o007, 0, 'not readable for everybody');
  assert.throws(() => loadConfig(env), /Missing settings in .*: webPassword, instagramToken, instagramUserId, publicBaseUrl\./);
  assert.equal(ensureConfigFile(env), null, 'empty placeholders are left alone');
  assert.equal(readFileSync(path, 'utf8'), TEMPLATE);
});

test('a config.json without a must-have setting gets its placeholder with an example; the rest stays character for character', () => {
  const mine = '{\n\t"webPassword": "kept as it is",   // my own note\n\t"timeZone": "Europe/Budapest",\n\t"publicBaseUrl": "https://media.example.com/ig" // no comma here\n}\n';
  const env = folder(mine);
  const path = join(env.DATA_DIR, 'config.json');
  assert.throws(() => loadConfig(env), /Missing settings in .*: instagramToken, instagramUserId\./);
  assert.equal(ensureConfigFile(env), 'completed');
  const text = readFileSync(path, 'utf8');
  assert.ok(text.startsWith(mine.slice(0, mine.indexOf(' // no comma here'))), 'what was there is unchanged');
  assert.ok(text.includes('// my own note') && text.includes('// no comma here'));
  assert.match(text, /\/\/ Example: "instagramToken": "EAA.+"\n  "instagramToken": "",\n\n  \/\/ Numeric id .+\n  \/\/ Example: "instagramUserId": "17841400000000000"\n  "instagramUserId": ""\n}\n$/);
  assert.deepEqual(JSON.parse(plainJson(text)), {
    webPassword: 'kept as it is', timeZone: 'Europe/Budapest', publicBaseUrl: 'https://media.example.com/ig', instagramToken: '', instagramUserId: '',
  });
  assert.equal(ensureConfigFile(env), null);
  for (const start of ['{}', '{\n}\n', '{ "webPassword": "x", }', '{"a": [1, 2,], /* c */ "webPassword": "}"}']) {
    const e = folder(start);
    assert.equal(ensureConfigFile(e), 'completed', start);
    const after = JSON.parse(plainJson(readFileSync(join(e.DATA_DIR, 'config.json'), 'utf8')));
    for (const key of ['webPassword', 'instagramToken', 'instagramUserId', 'publicBaseUrl']) assert.ok(Object.hasOwn(after, key), `${start} ${key}`);
    if (start.includes('"}"')) assert.equal(after.webPassword, '}');
  }
});

test('comments and a comma after the last setting are allowed in config.json', () => {
  const text = '{\n  // the login\n  "webPassword": "has // and /* inside */ and \\" too", /* note */\n  "instagramToken": "EAAfile",\n  "instagramUserId": "17841400000000001",\n  "publicBaseUrl": "https://media.example.com/ig",\n}\n';
  const config = loadConfig(folder(text));
  assert.equal(config.web.password, 'has // and /* inside */ and " too');
  assert.equal(config.publicBaseUrl, 'https://media.example.com/ig');
  assert.equal(plainJson(text).length, text.length);
});

test('a complete or a broken config.json is never rewritten', () => {
  const complete = folder(file);
  const before = readFileSync(join(complete.DATA_DIR, 'config.json'), 'utf8');
  assert.equal(ensureConfigFile(complete), null);
  assert.equal(readFileSync(join(complete.DATA_DIR, 'config.json'), 'utf8'), before);
  const broken = folder('{ "webPassword": "half written", ');
  assert.equal(ensureConfigFile(broken), null);
  assert.equal(readFileSync(join(broken.DATA_DIR, 'config.json'), 'utf8'), '{ "webPassword": "half written", ');
});
