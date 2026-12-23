import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigError, describeConfig, graphBaseFor, loadConfig } from '../src/config.mjs';
import { addDays, hoursBetween, isDay, isStamp, stamp } from '../src/time.mjs';

const env = {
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
  assert.throws(() => loadConfig({}), /WEB_PASSWORD, INSTAGRAM_TOKEN, INSTAGRAM_USER_ID, PUBLIC_BASE_URL/);
  assert.throws(() => loadConfig({ ...env, WEB_PASSWORD: 'short' }), ConfigError);
  assert.throws(() => loadConfig({ ...env, API_TOKEN: 'tooshort' }), /API_TOKEN/);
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
