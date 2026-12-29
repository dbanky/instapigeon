import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { InstagramError } from '../src/instagram.mjs';
import { createPublicFiles } from '../src/public-files.mjs';
import { createPublisher } from '../src/publisher.mjs';
import { createStore } from '../src/store.mjs';
import { addDays, stamp } from '../src/time.mjs';
import { hashPassword } from '../src/password.mjs';
import { createAuth, createGuard } from '../src/web/auth.mjs';
import { createWebServer } from '../src/web/server.mjs';
import { JPEG, MP4, fakeInstagram, folders, putMedia } from './helpers.mjs';

const API_TOKEN = 'an-api-token-for-tests';
const WEB = { username: 'admin', password: 'a-web-password' };
let base, server, dirs, instagram, store;

before(async () => {
  dirs = folders();
  instagram = fakeInstagram();
  store = createStore(dirs.dataDir);
  const config = { web: { username: WEB.username, defaultLogin: false }, instagram: { token: 'x', userId: '1' }, dataDir: dirs.dataDir, publicBaseUrl: 'https://media.test/ig', maxUploadBytes: 1000, lateLimitHours: 12, apiToken: API_TOKEN };
  const publicFiles = { ...createPublicFiles({ publicDir: dirs.publicDir, publicBaseUrl: config.publicBaseUrl }), probe: async () => ({ ok: true, detail: 'reachable' }) };
  const publisher = createPublisher({ store, instagram, publicFiles, dataDir: dirs.dataDir, log: () => {}, sleep: async () => {}, pollMs: 0 });
  server = createWebServer({ config, store, publisher, instagram, publicFiles, auth: createAuth({ username: WEB.username, passwordHash: hashPassword(WEB.password), apiToken: API_TOKEN }), version: '0.0.0-test', log: () => {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = (method, path, { body, headers = {}, token = API_TOKEN } = {}) => fetch(base + path, {
  method, redirect: 'manual',
  headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && !Buffer.isBuffer(body) && { 'Content-Type': 'application/json' }), ...headers },
  body: Buffer.isBuffer(body) ? body : body ? JSON.stringify(body) : undefined,
});
const json = async (method, path, options) => { const r = await call(method, path, options); return { status: r.status, data: r.status === 204 ? null : await r.json() }; };

test('nothing but the sign-in page is open without a login', async () => {
  assert.equal((await call('GET', '/healthz', { token: null })).status, 200);
  assert.equal((await call('GET', '/signin.html', { token: null })).status, 200);
  const page = await call('GET', '/', { token: null });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/signin.html');
  assert.equal((await call('GET', '/app.js', { token: null })).status, 302);
  assert.equal((await call('GET', '/api/posts', { token: null })).status, 401);
  assert.equal((await call('GET', '/api/posts', { token: 'wrong-token-wrong-token' })).status, 401);
});

test('signing in gives a session cookie that opens the page; a wrong password does not', async () => {
  const wrong = await json('POST', '/api/signin', { token: null, body: { username: 'admin', password: 'nope' } });
  assert.equal(wrong.status, 401);
  const right = await call('POST', '/api/signin', { token: null, body: WEB });
  assert.equal(right.status, 200);
  const cookie = right.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  const page = await call('GET', '/', { token: null, headers: { Cookie: cookie.split(';')[0] } });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  const basic = await call('GET', '/api/posts', { token: null, headers: { Authorization: 'Basic ' + Buffer.from('admin:a-web-password').toString('base64') } });
  assert.equal(basic.status, 200);
});

test('password guessing is slowed down', () => {
  let now = 0;
  const guard = createGuard({ limit: 3, windowMs: 1000, now: () => now });
  for (let i = 0; i < 3; i++) guard.wrong('1.2.3.4');
  assert.ok(guard.blocked('1.2.3.4'));
  assert.ok(!guard.blocked('5.6.7.8'));
  now = 1001;
  assert.ok(!guard.blocked('1.2.3.4'));
});

test('the whole way: create, upload, schedule, change, publish now, history without media', async () => {
  const created = await json('POST', '/api/posts', { body: { title: 'Sample post', caption: 'A caption', alt: { '01.jpg': 'A red bicycle' } } });
  assert.equal(created.status, 201);
  const id = created.data.id;

  assert.equal((await call('PUT', `/api/posts/${id}/files/01.jpg`, { body: JPEG })).status, 201);
  assert.equal((await call('PUT', `/api/posts/${id}/files/02.jpg`, { body: JPEG })).status, 201);
  assert.equal((await call('PUT', `/api/posts/${id}/files/reel.mp4`, { body: MP4 })).status, 201);

  const day = addDays(stamp().slice(0, 10), 3);
  const scheduled = await json('POST', `/api/posts/${id}/schedule`, { body: { date: day } });
  assert.equal(scheduled.status, 200);
  assert.deepEqual(scheduled.data.parts.map((p) => [p.kind, p.when]), [['carousel', `${day}T18:00`], ['reel', `${day}T20:00`], ['story', `${day}T20:00`]]);

  const changed = await json('PATCH', `/api/posts/${id}`, { body: { title: 'Sample post, renamed', story: { enabled: false }, reel: { when: `${addDays(day, 2)}T09:00` } } });
  assert.equal(changed.data.title, 'Sample post, renamed');
  assert.equal(changed.data.parts[2].enabled, false);
  assert.equal(changed.data.parts[1].when, `${addDays(day, 2)}T09:00`);

  const file = await call('GET', `/api/posts/${id}/files/01.jpg`);
  assert.equal(file.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), JPEG);

  for (const kind of ['carousel', 'reel']) {
    assert.equal((await call('POST', `/api/posts/${id}/${kind}/publish`)).status, 202);
    for (let i = 0; i < 100 && store.get(id).parts.find((p) => p.kind === kind).status !== 'published'; i++) await new Promise((r) => setTimeout(r, 10));
  }
  const log = (await json('GET', '/api/activity')).data;
  assert.equal(log.busy, false);
  assert.ok(log.lines.some((l) => l.text === 'Posting the carousel of “Sample post, renamed”'));
  assert.ok(log.lines.some((l) => l.level === 'ok' && l.text.startsWith('The carousel is published.') && l.link));
  assert.deepEqual((await json('GET', `/api/activity?after=${log.last}`)).data.lines, []);
  assert.equal((await call('GET', '/api/activity', { token: null })).status, 401);
  const done = (await json('GET', `/api/posts/${id}`)).data;
  assert.equal(done.state, 'done');
  assert.deepEqual(done.parts.map((p) => p.status), ['published', 'published', 'scheduled']);
  assert.ok(done.parts[0].link.startsWith('https://instagram.test/'));
  assert.deepEqual(done.files, []);
  assert.equal(existsSync(join(dirs.dataDir, 'media', id)), false);
  assert.equal((await call('GET', `/api/posts/${id}/files/01.jpg`)).status, 404);
  assert.ok(!instagram.calls.some((c) => c.name === 'story'), 'the switched-off story was not posted');

  const saved = readFileSync(join(dirs.dataDir, 'posts.json'), 'utf8');
  assert.ok(!saved.includes(API_TOKEN) && !saved.includes(WEB.password), 'no credential is written to the data file');
});

test('uploads are checked: name, real content, size, and nothing escapes the post folder', async () => {
  const { data: { id } } = await json('POST', '/api/posts', { body: { title: 'Checks' } });
  const put = (name, body) => json('PUT', `/api/posts/${id}/files/${name}`, { body });
  assert.match((await put('notes.txt', JPEG)).data.error, /Only \.jpg/);
  assert.match((await put('fake.jpg', MP4)).data.error, /not a JPEG/);
  assert.match((await put('fake.mp4', JPEG)).data.error, /not a MP4/);
  assert.equal((await put('big.jpg', Buffer.concat([JPEG, Buffer.alloc(2000)]))).status, 413);
  assert.equal((await put('..%2F..%2Fposts.json', JPEG)).status, 400);
  assert.equal((await put('%2Fetc%2Fpasswd.jpg', JPEG)).status, 400);
  assert.equal((await json('POST', `/api/posts/${id}/schedule`, { body: {} })).status, 400, 'nothing uploaded, nothing to schedule');
  assert.equal((await call('DELETE', `/api/posts/${id}`)).status, 204);
  assert.equal((await call('GET', `/api/posts/${id}`)).status, 404);
});

test('status shows the account and never a credential; settings are validated', async () => {
  const { data } = await json('GET', '/api/status');
  assert.equal(data.account.username, 'tester');
  assert.equal(data.publicFolder.ok, true);
  assert.equal(data.apiToken, true);
  const text = JSON.stringify(data);
  assert.ok(!text.includes(API_TOKEN) && !text.includes(WEB.password));
  assert.equal((await json('PUT', '/api/settings', { body: { time: '25:00' } })).status, 400);
  assert.deepEqual((await json('PUT', '/api/settings', { body: { time: '07:30', reelOffsetHours: 3 } })).data, { time: '07:30', reelOffsetHours: 3 });
  assert.equal((await json('PUT', '/api/settings', { body: { reelOffsetHours: 1.5 } })).status, 400);
  assert.equal((await json('GET', '/api/nothing')).status, 404);
  assert.equal((await json('POST', '/api/posts', { body: [1, 2] })).status, 400);
});

test('a location: found by name, set when the post is made, changed and removed later', async () => {
  const found = await json('GET', '/api/locations?q=Old%20Lighthouse');
  assert.equal(found.status, 200);
  assert.deepEqual(found.data.locations[0], { id: '4242', name: 'Old Lighthouse (the place)', where: 'Somewhere, Country', link: '', verified: true });
  assert.equal((await json('GET', '/api/locations')).status, 400);
  assert.equal((await call('GET', '/api/locations?q=x', { token: null })).status, 401);

  const created = await json('POST', '/api/posts', { body: { title: 'With a place', location: { id: '4242', name: 'Old Lighthouse' } } });
  assert.deepEqual(created.data.location, { id: '4242', name: 'Old Lighthouse' });
  const id = created.data.id;
  const changed = await json('PATCH', `/api/posts/${id}`, { body: { location: { id: 77 } } });
  assert.deepEqual(changed.data.location, { id: '77', name: '' });
  assert.equal((await json('PATCH', `/api/posts/${id}`, { body: { location: 'not an id' } })).status, 400);
  assert.equal((await json('PATCH', `/api/posts/${id}`, { body: { location: null } })).data.location, null);
  assert.equal((await json('POST', '/api/posts', { body: { location: { name: 'No id' } } })).status, 400);
  await call('DELETE', `/api/posts/${id}`);
});

test('a search that Instagram refuses is answered with its reason', async () => {
  const real = instagram.locations;
  instagram.locations = async () => { throw new InstagramError('This token may not search Pages'); };
  try {
    const refused = await json('GET', '/api/locations?q=Anywhere');
    assert.equal(refused.status, 502);
    assert.match(refused.data.error, /This token may not search Pages/);
  } finally { instagram.locations = real; }
});

test('a Reel video and a Story video: roles with the upload, changed, replaced and removed through the API', async () => {
  const { data: { id } } = await json('POST', '/api/posts', { body: { title: 'Two videos' } });
  const put = (name, query = '') => json('PUT', `/api/posts/${id}/files/${name}${query}`, { body: MP4 });
  const onDisk = (name) => existsSync(join(dirs.dataDir, 'media', id, name));
  const roles = (post) => post.files.filter((f) => f.type === 'video').map((f) => [f.name, f.role]);

  assert.deepEqual((await put('reel.mp4')).data, { name: 'reel.mp4', type: 'video', size: MP4.length, alt: '', role: 'reel' });
  assert.equal((await put('story.mp4')).data.role, 'story', 'by its name');
  const refused = await put('third.mp4');
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /already has a Reel video \(reel\.mp4\)/);
  assert.equal(onDisk('third.mp4'), false, 'a refused upload leaves nothing behind');
  assert.equal((await put('x.mp4', '?role=main')).status, 400);
  assert.equal((await json('PUT', `/api/posts/${id}/files/01.jpg?role=story`, { body: JPEG })).status, 400);

  const scheduled = (await json('POST', `/api/posts/${id}/schedule`, { body: { date: addDays(stamp().slice(0, 10), 5) } })).data;
  assert.deepEqual(scheduled.parts.map((p) => [p.kind, p.video]), [['reel', 'reel.mp4'], ['story', 'story.mp4']]);
  const times = scheduled.parts.map((p) => p.when);

  // a new cut takes the place of the Story video; the old file leaves the disk
  assert.equal((await put('cut-2.mp4', '?role=story&replace=1')).data.role, 'story');
  assert.equal(onDisk('story.mp4'), false);
  assert.equal((await call('GET', `/api/posts/${id}/files/story.mp4`)).status, 404);
  let post = (await json('GET', `/api/posts/${id}`)).data;
  assert.deepEqual(roles(post), [['cut-2.mp4', 'story'], ['reel.mp4', 'reel']]);
  assert.deepEqual(post.parts.map((p) => [p.kind, p.video, p.when]), [['reel', 'reel.mp4', times[0]], ['story', 'cut-2.mp4', times[1]]], 'the scheduled parts follow, with their times');

  // the two change places
  post = (await json('PATCH', `/api/posts/${id}/files/cut-2.mp4`, { body: { role: 'reel' } })).data;
  assert.deepEqual(roles(post), [['cut-2.mp4', 'reel'], ['reel.mp4', 'story']]);
  assert.deepEqual(post.parts.map((p) => [p.kind, p.video]), [['reel', 'cut-2.mp4'], ['story', 'reel.mp4']]);
  assert.equal((await json('PATCH', `/api/posts/${id}/files/cut-2.mp4`, { body: { role: 'both' } })).status, 400);
  assert.equal((await json('PATCH', `/api/posts/${id}/files/cut-2.mp4`, { body: {} })).status, 400);
  assert.equal((await json('PATCH', `/api/posts/${id}/files/nothing.mp4`, { body: { role: 'reel' } })).status, 404);

  // without the Reel video there is no Reel: the Story video is not promoted
  post = (await json('DELETE', `/api/posts/${id}/files/cut-2.mp4`)).data;
  assert.equal(onDisk('cut-2.mp4'), false);
  assert.deepEqual(roles(post), [['reel.mp4', 'story']]);
  assert.deepEqual(post.parts.map((p) => [p.kind, p.video]), [['story', 'reel.mp4']]);
  const last = await json('DELETE', `/api/posts/${id}/files/reel.mp4`);
  assert.equal(last.status, 400);
  assert.match(last.data.error, /only file of the post/);
  assert.equal(onDisk('reel.mp4'), true);

  // saved: the roles are in the data file, and come back from it
  assert.deepEqual(createStore(dirs.dataDir).get(id).files.map((f) => [f.name, f.role]), [['reel.mp4', 'story']]);
  await call('DELETE', `/api/posts/${id}`);
});

test('a post stored by an older version keeps working: its one video is the Reel and the Story', async () => {
  // As 0.5.1 wrote it: no role on the video, the parts with their file names.
  const day = addDays(stamp().slice(0, 10), 6);
  const old = { id: 'abcdef012345', title: 'From before', caption: 'Old', location: null, state: 'scheduled', createdAt: '2026-12-20T10:00:00.000Z', alt: {},
    files: [{ name: 'story-of-a-bridge.mp4', type: 'video', size: MP4.length, alt: '', seconds: 40 }],
    parts: [{ kind: 'reel', enabled: true, when: `${day}T18:00`, status: 'scheduled', files: ['story-of-a-bridge.mp4'] },
      { kind: 'story', enabled: true, when: `${day}T18:00`, status: 'scheduled', files: ['story-of-a-bridge.mp4'] }] };
  store.add(old);
  putMedia(dirs.dataDir, old.id, ['story-of-a-bridge.mp4']);
  const seen = (await json('GET', `/api/posts/${old.id}`)).data;
  assert.deepEqual(seen.files, [{ name: 'story-of-a-bridge.mp4', type: 'video', size: MP4.length, alt: '', role: 'reel', seconds: 40 }]);
  assert.deepEqual(seen.parts.map((p) => [p.kind, p.video]), [['reel', 'story-of-a-bridge.mp4'], ['story', 'story-of-a-bridge.mp4']]);

  const before = instagram.calls.length;
  for (const kind of ['reel', 'story']) {
    assert.equal((await call('POST', `/api/posts/${old.id}/${kind}/publish`)).status, 202);
    for (let i = 0; i < 100 && store.get(old.id).parts.find((p) => p.kind === kind).status !== 'published'; i++) await new Promise((r) => setTimeout(r, 10));
  }
  const sent = instagram.calls.slice(before).filter((c) => ['reel', 'story'].includes(c.name));
  assert.deepEqual(sent.map((c) => [c.name, decodeURIComponent(c.args.url.split('/').at(-1))]), [['reel', 'story-of-a-bridge.mp4'], ['story', 'story-of-a-bridge.mp4']]);
  assert.equal(store.get(old.id).state, 'done');
});

test('a post says when it was last changed and how: through the API or on the page', async () => {
  const signedIn = await call('POST', '/api/signin', { token: null, body: WEB });
  const page = { token: null, headers: { Cookie: signedIn.headers.get('set-cookie').split(';')[0] } };   // as the page calls
  const login = { token: null, headers: { Authorization: 'Basic ' + Buffer.from(`${WEB.username}:${WEB.password}`).toString('base64') } };
  const note = (post) => [post.modifiedAt, post.modifiedVia];
  const pause = () => new Promise((r) => setTimeout(r, 5));   // the next change gets a later time

  // made by a script
  const created = (await json('POST', '/api/posts', { body: { title: 'Who changed it' } })).data;
  const id = created.id;
  assert.equal(created.modifiedVia, 'api');
  assert.equal(created.modifiedAt, created.createdAt);
  let last = note(created);
  // Does this call change the note? Returns the post as it is afterwards.
  const after = async (how, method, path, options) => {
    await pause();
    const answer = await call(method, path, options);
    assert.ok(answer.ok, `${method} ${path}: ${answer.status}`);
    const post = (await json('GET', `/api/posts/${id}`)).data;
    if (how === 'same') assert.deepEqual(note(post), last, `${method} ${path} is no change`);
    else {
      assert.ok(post.modifiedAt > last[0], `${method} ${path} is a change`);
      assert.equal(post.modifiedVia, how);
    }
    last = note(post);
    return post;
  };

  await after('same', 'GET', `/api/posts/${id}`, page);
  await after('web', 'PUT', `/api/posts/${id}/files/01.jpg`, { ...page, body: JPEG });
  await after('api', 'PUT', `/api/posts/${id}/files/reel.mp4`, { body: MP4 });
  await after('web', 'PUT', `/api/posts/${id}/files/story.mp4`, { ...page, body: MP4 });
  await after('api', 'PUT', `/api/posts/${id}/files/01.jpg`, { body: JPEG });   // a file sent again
  const day = addDays(stamp().slice(0, 10), 8);
  await after('web', 'POST', `/api/posts/${id}/schedule`, { ...page, body: { date: day } });

  await after('api', 'PATCH', `/api/posts/${id}`, { body: { caption: 'A new caption' } });
  await after('web', 'PATCH', `/api/posts/${id}`, { ...page, body: { title: 'Changed on the page' } });
  await after('api', 'PATCH', `/api/posts/${id}`, { ...login, body: { location: { id: '4242', name: 'Old Lighthouse' } } });   // the login sent by a script
  await after('web', 'PATCH', `/api/posts/${id}`, { ...page, body: { story: { enabled: false } } });
  await after('api', 'PATCH', `/api/posts/${id}`, { body: { reel: { when: `${addDays(day, 1)}T09:00` } } });
  await after('web', 'PATCH', `/api/posts/${id}/files/story.mp4`, { ...page, body: { role: 'reel' } });
  await after('api', 'DELETE', `/api/posts/${id}/files/story.mp4`);

  // a call that changes nothing leaves the note alone
  await after('same', 'PATCH', `/api/posts/${id}`, { ...page, body: { title: 'Changed on the page', caption: 'A new caption', story: { enabled: false } } });
  await after('same', 'PATCH', `/api/posts/${id}`, { ...page, body: {} });
  await after('same', 'PATCH', `/api/posts/${id}/files/reel.mp4`, { ...page, body: { role: 'story' } });   // it is the Story video already
  await pause();
  assert.equal((await json('PATCH', `/api/posts/${id}`, { ...page, body: { caption: 7 } })).status, 400);
  assert.equal((await json('PUT', `/api/posts/${id}/files/fake.jpg`, { ...page, body: MP4 })).status, 400);
  assert.deepEqual(note((await json('GET', `/api/posts/${id}`)).data), last, 'a refused call is no change');
  assert.deepEqual(note((await json('GET', '/api/posts')).data.posts.find((p) => p.id === id)), last, 'the list says the same');

  // saved with the post
  const stored = createStore(dirs.dataDir).get(id);
  assert.deepEqual([stored.modifiedAt, stored.modifiedVia], last);

  // "Post now" is asked for by somebody; what the service then does by itself is not a change
  const asked = await after('web', 'POST', `/api/posts/${id}/carousel/publish`, page);
  for (let i = 0; i < 100 && store.get(id).parts[0].status !== 'published'; i++) await new Promise((r) => setTimeout(r, 10));
  const out = (await json('GET', `/api/posts/${id}`)).data;
  assert.equal(out.parts[0].status, 'published');
  assert.deepEqual(note(out), note(asked), 'publishing leaves the note alone');
  await call('DELETE', `/api/posts/${id}`);
});

test('a post from before 0.7.0 has no note of its last change, and gets one with the first change', async () => {
  const day = addDays(stamp().slice(0, 10), 9);
  const old = { id: 'abcdef012346', title: 'Never changed', caption: '', location: null, state: 'scheduled', createdAt: '2026-12-20T10:00:00.000Z', alt: {},
    files: [{ name: '01.jpg', type: 'image', size: JPEG.length, alt: '' }],
    parts: [{ kind: 'carousel', enabled: true, when: `${day}T18:00`, status: 'scheduled', files: ['01.jpg'] }] };
  store.add(old);
  const seen = (await json('GET', `/api/posts/${old.id}`)).data;
  assert.equal(seen.modifiedAt, null);
  assert.equal(seen.modifiedVia, null);
  const changed = (await json('PATCH', `/api/posts/${old.id}`, { body: { title: 'Changed now' } })).data;
  assert.equal(changed.modifiedVia, 'api');
  assert.ok(changed.modifiedAt > old.createdAt);
  await call('DELETE', `/api/posts/${old.id}`);
});
