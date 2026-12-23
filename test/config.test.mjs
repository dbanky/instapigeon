import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConfigError, TEMPLATE, defaultPublicDir, describeConfig, ensureConfigFile, graphBaseFor, loadConfig, plainJson, sealPassword, updateConfig } from '../src/config.mjs';
import { hashPassword, isHash, verifyPassword } from '../src/password.mjs';
import { createStore } from '../src/store.mjs';
import { addDays, addHours, hoursBetween, isDay, isStamp, stamp } from '../src/time.mjs';

const folder = (config) => {
  const DATA_DIR = mkdtempSync(join(tmpdir(), 'instapigeon-config-'));
  if (config !== undefined) writeFileSync(join(DATA_DIR, 'config.json'), typeof config === 'string' ? config : JSON.stringify(config));
  return { DATA_DIR };
};
const read = (env) => readFileSync(join(env.DATA_DIR, 'config.json'), 'utf8');
const parsed = (env) => JSON.parse(plainJson(read(env)));

const file = {
  instagramToken: 'EAAfile-token-long-enough', instagramUserId: '17841400000000001',
  publicBaseUrl: 'https://media.example.com/ig/', timeZone: 'Europe/Budapest', lateLimitHours: 6,
};

test('without any setting the service still has a configuration: default login, nothing connected', () => {
  const config = loadConfig(folder());
  assert.deepEqual(config.web, { username: 'admin', passwordHash: null, defaultLogin: true });
  assert.equal(config.port, 8787);
  assert.equal(config.publicDir, '/public');
  assert.equal(defaultPublicDir((path) => path === '/instagram'), '/instagram', 'a container from 0.1.1 to 0.2.2 keeps working');
  assert.equal(defaultPublicDir(() => true), '/public');
  assert.equal(defaultPublicDir(() => false), '/public');
  assert.equal(config.publicBaseUrl, '');
  assert.equal(config.instagram.token, '');
  assert.equal(config.apiToken, null);
  assert.equal(config.lateLimitHours, 12);
  assert.deepEqual(config.problems, []);
});

test('config.json in the data folder is read', () => {
  const config = loadConfig(folder(file));
  assert.equal(config.instagram.userId, '17841400000000001');
  assert.equal(config.instagram.apiBase, 'https://graph.facebook.com/v23.0');
  assert.equal(config.publicBaseUrl, 'https://media.example.com/ig');
  assert.equal(config.timeZone, 'Europe/Budapest');
  assert.equal(config.lateLimitHours, 6);
});

test('an environment variable wins over config.json and is locked; an empty one does not count', () => {
  const config = loadConfig({ ...folder(file), PUBLIC_BASE_URL: 'https://other.example.com', INSTAGRAM_TOKEN: '', WEB_PASSWORD: 'from outside' });
  assert.equal(config.publicBaseUrl, 'https://other.example.com');
  assert.equal(config.instagram.token, 'EAAfile-token-long-enough');
  assert.deepEqual(config.locked.sort(), ['publicBaseUrl', 'webPassword']);
  assert.ok(verifyPassword('from outside', config.web.passwordHash));
  assert.equal(config.web.passwordHash, loadConfig({ ...folder(), WEB_PASSWORD: 'from outside' }).web.passwordHash, 'the same after a restart, so sessions survive');
});

test('a wrong setting never stops the start: it is ignored and reported, without quoting secrets', () => {
  const config = loadConfig(folder({ ...file, instagramUserId: 17841400000000001, apiToken: 'short', timeZone: 'Budapest', webPasword: 'x', instagramToken: 'SECRET VALUE' }));
  assert.equal(config.instagram.userId, '');
  assert.equal(config.apiToken, null);
  assert.equal(config.timeZone, null);
  assert.equal(config.publicBaseUrl, 'https://media.example.com/ig', 'the good ones still count');
  assert.equal(config.problems.length, 5);
  assert.match(config.problems.join('\n'), /must be in quotes/);
  assert.match(config.problems.join('\n'), /Unknown setting "webPasword"/);
  assert.ok(!config.problems.join('\n').includes('SECRET'));

  const broken = loadConfig(folder('{\n  "instagramToken": "SECRETVALUE"\n  "publicBaseUrl": SECRETVALUE\n}'));
  assert.equal(broken.fileBroken, true);
  assert.equal(broken.web.defaultLogin, true);
  assert.match(broken.problems[0], /not valid JSON/);
  assert.ok(!broken.problems[0].includes('SECRET'));
});

test('the API address follows the kind of token', () => {
  assert.equal(graphBaseFor('IGabc'), 'https://graph.instagram.com');
  assert.equal(graphBaseFor('EAAabc'), 'https://graph.facebook.com/v23.0');
  assert.equal(loadConfig({ ...folder(file), INSTAGRAM_API_BASE: 'http://localhost:9/' }).instagram.apiBase, 'http://localhost:9');
});

test('what is logged holds no password, no hash and no token', () => {
  const env = folder(file);
  updateConfig(env, { apiToken: 'a-long-enough-api-token', webPasswordHash: hashPassword('correct horse') });
  const config = loadConfig(env);
  const text = JSON.stringify(describeConfig(config));
  for (const secret of ['correct horse', 'EAAfile', 'a-long-enough-api-token', config.web.passwordHash, 'scrypt']) assert.ok(!text.includes(secret), secret);
});

test('passwords: salted scrypt hashes, never the same twice, verified in full', () => {
  const a = hashPassword('correct horse');
  const b = hashPassword('correct horse');
  assert.match(a, /^scrypt\$32768\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b, 'a new random salt every time');
  assert.ok(!a.includes('correct'));
  assert.ok(verifyPassword('correct horse', a) && verifyPassword('correct horse', b));
  assert.ok(!verifyPassword('correct horsf', a));
  assert.ok(!verifyPassword('', a));
  assert.ok(isHash(a));
  for (const bad of ['', 'admin', 'scrypt$1$8$1$AAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAA', 'scrypt$1073741824$8$1$AAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAA', a.slice(0, -30)]) {
    assert.ok(!isHash(bad), bad);
    assert.ok(!verifyPassword('admin', bad));
  }
});

test('settings saved from the page: checked, written with comments, password only as a hash', () => {
  const env = folder();
  ensureConfigFile(env);
  updateConfig(env, { instagramToken: ' EAAnew-token-long-enough ', instagramUserId: '17841400000000002', publicBaseUrl: 'https://media.example.com/x/', webUsername: 'daniel', webPasswordHash: hashPassword('zebra-lamp-quiet') });
  const text = read(env);
  assert.ok(!text.includes('zebra-lamp-quiet'));
  assert.match(text, /\/\/ Example: "instagramUserId": "17841400000000000"\n  "instagramUserId": "17841400000000002"/);
  assert.equal(parsed(env).webPassword, '');
  assert.equal(statSync(join(env.DATA_DIR, 'config.json')).mode & 0o007, 0, 'not readable for everybody');
  const config = loadConfig(env);
  assert.equal(config.web.username, 'daniel');
  assert.equal(config.web.defaultLogin, false);
  assert.ok(verifyPassword('zebra-lamp-quiet', config.web.passwordHash));
  assert.equal(config.instagram.token, 'EAAnew-token-long-enough');
  assert.equal(config.publicBaseUrl, 'https://media.example.com/x');

  updateConfig(env, { publicBaseUrl: '' });
  assert.equal(loadConfig(env).publicBaseUrl, '', 'an empty text removes a setting');
  assert.equal(loadConfig(env).instagram.userId, '17841400000000002', 'the others stay');

  for (const [changes, message] of [
    [{ instagramUserId: '@name' }, /is a number/], [{ publicBaseUrl: 'ftp://x' }, /http/], [{ apiToken: 'short' }, /16 characters/],
    [{ timeZone: 'Mars/Base' }, /not known/], [{ webUsername: 'a b' }, /user name/], [{ nonsense: '1' }, /no setting/], [{ webPasswordHash: 'plain' }, /damaged/],
  ]) assert.throws(() => updateConfig(env, changes), (e) => e instanceof ConfigError && message.test(e.message), JSON.stringify(changes));
  assert.throws(() => updateConfig({ ...env, PUBLIC_BASE_URL: 'https://a.example.com' }, { publicBaseUrl: 'https://b.example.com' }), /environment variable PUBLIC_BASE_URL/);

  const broken = folder('{ "half": ');
  assert.throws(() => updateConfig(broken, { timeZone: 'Europe/London' }), /not valid JSON/);
  assert.equal(read(broken), '{ "half": ', 'a broken file is not overwritten');
});

test('a password typed into config.json is replaced by its hash at the start', () => {
  const env = folder('{\n  // mine\n  "webUsername": "daniel",\n  "webPassword": "typed by hand",\n  "timeZone": "Europe/Budapest"\n}\n');
  assert.equal(sealPassword(env), true);
  const text = read(env);
  assert.ok(!text.includes('typed by hand'));
  assert.equal(parsed(env).webPassword, '');
  assert.equal(parsed(env).timeZone, 'Europe/Budapest');
  assert.ok(verifyPassword('typed by hand', loadConfig(env).web.passwordHash));
  assert.equal(sealPassword(env), false, 'nothing left to do');
  assert.equal(sealPassword(folder()), false);
});

test('a missing config.json is created with placeholders and an example in a comment, private', () => {
  const env = folder();
  assert.equal(ensureConfigFile(env), 'created');
  const text = read(env);
  assert.equal(text, TEMPLATE);
  for (const key of ['webPassword', 'instagramToken', 'instagramUserId', 'publicBaseUrl']) {
    assert.equal(parsed(env)[key], '');
    assert.match(text, new RegExp(`// Example: "${key}": ".+"\\n  "${key}": ""`));
  }
  assert.equal(statSync(join(env.DATA_DIR, 'config.json')).mode & 0o007, 0, 'not readable for everybody');
  assert.deepEqual(loadConfig(env).problems, []);
  assert.equal(ensureConfigFile(env), null, 'empty placeholders are left alone');
  assert.equal(read(env), TEMPLATE);
});

test('a config.json without a needed setting gets its placeholder with an example; the rest stays character for character', () => {
  const mine = '{\n\t"webPassword": "",   // my own note\n\t"timeZone": "Europe/Budapest",\n\t"publicBaseUrl": "https://media.example.com/ig" // no comma here\n}\n';
  const env = folder(mine);
  assert.equal(ensureConfigFile(env), 'completed');
  const text = read(env);
  assert.ok(text.startsWith(mine.slice(0, mine.indexOf(' // no comma here'))), 'what was there is unchanged');
  assert.ok(text.includes('// my own note') && text.includes('// no comma here'));
  assert.match(text, /\/\/ Example: "instagramToken": "EAA.+"\n  "instagramToken": "",\n\n  \/\/ Numeric id .+\n  \/\/ Example: "instagramUserId": "17841400000000000"\n  "instagramUserId": ""\n}\n$/);
  assert.deepEqual(parsed(env), { webPassword: '', timeZone: 'Europe/Budapest', publicBaseUrl: 'https://media.example.com/ig', instagramToken: '', instagramUserId: '' });
  assert.equal(ensureConfigFile(env), null);
  for (const start of ['{}', '{\n}\n', '{ "timeZone": "Europe/London", }', '{"a": [1, 2,], /* c */ "apiToken": "}"}']) {
    const e = folder(start);
    assert.equal(ensureConfigFile(e), 'completed', start);
    for (const key of ['webPassword', 'instagramToken', 'instagramUserId', 'publicBaseUrl']) assert.ok(Object.hasOwn(parsed(e), key), `${start} ${key}`);
    if (start.includes('"}"')) assert.equal(parsed(e).apiToken, '}');
  }
});

test('comments and a comma after the last setting are allowed in config.json', () => {
  const text = '{\n  // the address\n  "publicBaseUrl": "https://media.example.com/a//b", /* note */\n  "instagramToken": "EAA-with-/*-inside-*/-and-more",\n  "instagramUserId": "17841400000000001",\n}\n';
  const config = loadConfig(folder(text));
  assert.equal(config.publicBaseUrl, 'https://media.example.com/a//b');
  assert.equal(config.instagram.token, 'EAA-with-/*-inside-*/-and-more');
  assert.equal(plainJson(text).length, text.length);
});

test('a complete or a broken config.json is never rewritten by the start', () => {
  const complete = folder({ ...file, webPassword: '' });
  const before = read(complete);
  assert.equal(ensureConfigFile(complete), null);
  assert.equal(read(complete), before);
  const broken = folder('{ "webPassword": "half written", ');
  assert.equal(ensureConfigFile(broken), null);
  assert.equal(sealPassword(broken), false);
  assert.equal(read(broken), '{ "webPassword": "half written", ');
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

test('adding hours follows the clock and the calendar', () => {
  assert.equal(addHours('2026-12-22T18:00', 2), '2026-12-22T20:00');
  assert.equal(addHours('2026-12-31T23:30', 2), '2027-01-01T01:30');
  assert.equal(addHours('2026-02-28T12:00', 24), '2026-03-01T12:00');
  assert.equal(addHours('2026-12-22T18:00', 0), '2026-12-22T18:00');
});

test('posting defaults: 18:00 and a Reel two hours later; a gap saved in days is converted', () => {
  assert.deepEqual(createStore(folder().DATA_DIR).settings(), { time: '18:00', reelOffsetHours: 2 });
  const old = folder();
  writeFileSync(join(old.DATA_DIR, 'posts.json'), JSON.stringify({ posts: [], settings: { time: '07:30', reelOffsetDays: 1 } }));
  const store = createStore(old.DATA_DIR);
  assert.deepEqual(store.settings(), { time: '07:30', reelOffsetHours: 24 });
  assert.deepEqual(store.setSettings({ reelOffsetHours: 3 }), { time: '07:30', reelOffsetHours: 3 });
  for (const bad of [-1, 337, 1.5, '2']) assert.throws(() => store.setSettings({ reelOffsetHours: bad }), RangeError);
  assert.deepEqual(createStore(old.DATA_DIR).settings(), { time: '07:30', reelOffsetHours: 3 }, 'saved');
});
