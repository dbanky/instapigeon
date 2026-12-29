import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { InstagramError } from '../src/instagram.mjs';
import { addFile, markModified, newPost, schedulePost } from '../src/posts.mjs';
import { createPublicFiles, PREFIX } from '../src/public-files.mjs';
import { createPublisher } from '../src/publisher.mjs';
import { createStore } from '../src/store.mjs';
import { fakeInstagram, folders, putMedia } from './helpers.mjs';

const settings = { time: '18:00', reelOffsetHours: 24 };
const planned = new Date(2026, 11, 22, 12, 0);

function world({ instagram = fakeInstagram(), clock = new Date(2026, 11, 22, 18, 0), names = ['01.jpg', '02.jpg', 'reel.mp4'], location } = {}) {
  const dirs = folders();
  const store = createStore(dirs.dataDir);
  const post = newPost({ title: 'Sample post', caption: 'Caption', alt: { '01.jpg': 'Alt one' }, location });
  for (const name of names) addFile(post, name, 10);
  schedulePost(post, {}, { settings, now: planned });
  store.add(post);
  putMedia(dirs.dataDir, post.id, names);
  const seenPublic = [];
  const real = createPublicFiles({ publicDir: dirs.publicDir, publicBaseUrl: 'https://media.test/ig' });
  const publicFiles = { ...real, expose: (...a) => { const r = real.expose(...a); seenPublic.push({ ...r, files: readdirSync(join(dirs.publicDir, r.folder)) }); return r; } };
  const state = { now: clock };
  const publisher = createPublisher({ store, instagram, publicFiles, dataDir: dirs.dataDir, log: () => {}, now: () => state.now, sleep: async () => {}, pollMs: 0 });
  return { ...dirs, store, post, publisher, instagram, seenPublic, state };
}

test('at its time the carousel is published: children, carousel, publish, then the public copy is gone', async () => {
  const w = world();
  await w.publisher.tick();
  const [carousel, reel] = w.post.parts;
  assert.equal(carousel.status, 'published');
  assert.equal(carousel.link, 'https://instagram.test/media-of-car3');
  assert.equal(reel.status, 'scheduled', 'the reel is due tomorrow');
  const sent = w.instagram.calls.filter((c) => c.name !== 'state').map((c) => c.name);
  assert.deepEqual(sent, ['picture', 'picture', 'carousel', 'publish', 'link']);
  assert.equal(w.instagram.calls[0].args.alt, 'Alt one');
  assert.equal(w.instagram.calls[0].args.inCarousel, true);
  assert.match(w.instagram.calls[0].args.url, new RegExp(`^https://media\\.test/ig/${PREFIX}[a-f0-9]{32}/01\\.jpg$`));
  assert.deepEqual(w.seenPublic[0].files, ['01.jpg', '02.jpg'], 'only the files of this part were public');
  assert.deepEqual(readdirSync(w.publicDir), [], 'nothing stays in the public folder');
  assert.equal(w.store.get(w.post.id).parts[0].status, 'published', 'saved');
});

test('the next day the reel and its story go out, in that order; then the media is deleted and the post is history', async () => {
  const w = world();
  await w.publisher.tick();
  w.state.now = new Date(2026, 11, 23, 18, 0);
  await w.publisher.tick();
  assert.deepEqual(w.post.parts.map((p) => p.status), ['published', 'published', 'published']);
  const order = w.instagram.calls.filter((c) => ['carousel', 'reel', 'story'].includes(c.name)).map((c) => c.name);
  assert.deepEqual(order, ['carousel', 'reel', 'story']);
  assert.equal(w.instagram.calls.find((c) => c.name === 'story').args.video, true);
  assert.equal(w.post.state, 'done');
  assert.deepEqual(w.post.files, []);
  assert.equal(existsSync(join(w.dataDir, 'media', w.post.id)), false, 'pictures and video are not kept');
});

test('a single picture is posted as a photo with the caption', async () => {
  const w = world({ names: ['01.jpg'] });
  await w.publisher.tick();
  const call = w.instagram.calls.find((c) => c.name === 'picture');
  assert.equal(call.args.caption, 'Caption');
  assert.equal(call.args.inCarousel, undefined);
  assert.ok(!w.instagram.calls.some((c) => c.name === 'carousel'));
  assert.equal(w.post.state, 'done');
});

test('switched-off parts and parts of the future are left alone', async () => {
  const w = world();
  w.post.parts[0].enabled = false;
  await w.publisher.tick();
  assert.equal(w.instagram.calls.length, 0);
  assert.equal(w.post.parts[0].status, 'scheduled');
});

test('a failure is recorded with its reason, cleans up, and is not retried by itself', async () => {
  const instagram = fakeInstagram({ fail: { carousel: new InstagramError('The caption is too long.') } });
  const w = world({ instagram });
  await w.publisher.tick();
  assert.equal(w.post.parts[0].status, 'failed');
  assert.equal(w.post.parts[0].error, 'The caption is too long.');
  assert.deepEqual(readdirSync(w.publicDir), []);
  const before = instagram.calls.length;
  await w.publisher.tick();
  assert.equal(instagram.calls.length, before, 'no second try without the owner');
});

test('Instagram reporting ERROR for a container fails the part with Instagram\'s words', async () => {
  const instagram = fakeInstagram({ states: [{ code: 'IN_PROGRESS', detail: '' }, { code: 'ERROR', detail: 'The video format is not supported' }] });
  const w = world({ instagram, names: ['reel.mp4'], clock: new Date(2026, 11, 22, 18, 0) });
  w.post.parts[1].enabled = false;   // only the reel, without its story
  await w.publisher.tick();
  assert.equal(w.post.parts[0].status, 'failed');
  assert.match(w.post.parts[0].error, /video format is not supported/);
  assert.ok(!instagram.calls.some((c) => c.name === 'publish'));
});

test('a part that is far too late is marked missed, not posted', async () => {
  const w = world({ clock: new Date(2026, 11, 23, 9, 0) });   // 15 hours after the carousel's time
  await w.publisher.tick();
  assert.equal(w.post.parts[0].status, 'failed');
  assert.match(w.post.parts[0].error, /^Missed/);
  assert.equal(w.instagram.calls.length, 0);
});

test('after a restart, a part caught mid-publish is failed with a warning, never posted again by itself', async () => {
  const w = world();
  w.post.parts[0].status = 'publishing';
  assert.equal(w.publisher.recover(), 1);
  assert.equal(w.post.parts[0].status, 'failed');
  assert.match(w.post.parts[0].error, /Check Instagram/);
  await w.publisher.tick();
  assert.equal(w.instagram.calls.length, 0);
});

test('the public folder: only our own folders are ever removed', async () => {
  const { publicDir, dataDir } = folders();
  putMedia(dataDir, 'p1', ['01.jpg']);
  putMedia(publicDir, '..', []);
  const files = createPublicFiles({ publicDir, publicBaseUrl: 'https://media.test' });
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(join(publicDir, 'family-photos'));
  writeFileSync(join(publicDir, 'index.html'), 'hello');
  const { folder } = files.expose(join(dataDir, 'media', 'p1'), ['01.jpg']);
  files.remove('family-photos');
  assert.ok(existsSync(join(publicDir, 'family-photos')), 'a folder that is not ours stays');
  assert.equal(files.sweep(0, Date.now() + 1000), 1);
  assert.deepEqual(readdirSync(publicDir).sort(), ['family-photos', 'index.html']);
  assert.ok(!existsSync(join(publicDir, folder)));
});

test('every step of a posting is noted for the page, in order, without anything secret', async () => {
  const w = world();
  assert.deepEqual(w.publisher.activity(), { busy: false, last: 0, lines: [] });
  await w.publisher.tick();
  const { busy, last, lines } = w.publisher.activity();
  assert.equal(busy, false);
  assert.equal(last, lines.at(-1).n);
  const text = lines.map((l) => l.text);
  assert.equal(text[0], 'Posting the carousel of “Sample post”');
  assert.equal(text[1], 'Copied 2 files to the public folder, where Instagram can fetch them');
  assert.equal(text[2], 'Sending picture 1 of 2 to Instagram');
  assert.ok(text.includes('Instagram has picture 1 of 2 ready'));
  assert.ok(text.every((t) => !/pic1|car3|FINISHED|IN_PROGRESS/.test(t)), 'no Instagram ids or state codes');
  assert.ok(text.includes('Putting the 2 pictures together as one carousel'));
  assert.ok(text.includes('Publishing the carousel on Instagram'));
  const done = lines.find((l) => l.level === 'ok');
  assert.equal(done.text, 'The carousel is published. It took 0 s.');
  assert.equal(done.link, 'https://instagram.test/media-of-car3');
  assert.equal(text.at(-1), 'Removed the copy from the public folder');
  assert.ok(lines.every((l, i) => i === 0 || l.n > lines[i - 1].n), 'numbered in order');
  assert.deepEqual(w.publisher.activity(last).lines, [], 'only what is new is sent again');
  assert.equal(w.publisher.activity(last - 2).lines.length, 2);

  const failing = world({ instagram: fakeInstagram({ fail: { carousel: new InstagramError('The caption is too long.') } }) });
  await failing.publisher.tick();
  const bad = failing.publisher.activity().lines;
  assert.ok(bad.some((l) => l.level === 'bad' && l.text === 'The carousel was not published: The caption is too long.'));
  assert.equal(bad.at(-1).text, 'Removed the copy from the public folder');

  // A long wait is one line that counts up, replaced each time, and never a column of the same sentence.
  const slow = world({ instagram: fakeInstagram({ states: [{ code: 'FINISHED' }, { code: 'FINISHED' }, { code: 'IN_PROGRESS', detail: 'In Progress: Media is still being processed.' }, { code: 'IN_PROGRESS', detail: 'In Progress' }, { code: 'FINISHED' }] }) });
  await slow.publisher.tick();
  const waited = slow.publisher.activity().lines;
  assert.equal(waited.filter((l) => /the carousel/.test(l.text) && l.key).length, 1, 'one line for the whole wait');
  assert.ok(waited.some((l) => l.text === 'Instagram has the carousel ready'));
  assert.ok(waited.every((l) => !/In Progress|IN_PROGRESS/.test(l.text)));
});

const PLACE = { id: '4242', name: 'Old Lighthouse' };

test('the location goes out with the carousel and the Reel, not with the pictures inside or the Story', async () => {
  const w = world({ location: PLACE });
  await w.publisher.tick();
  w.state.now = new Date(2026, 11, 23, 18, 0);
  await w.publisher.tick();
  const sent = Object.fromEntries(w.instagram.calls.filter((c) => ['carousel', 'reel', 'story'].includes(c.name)).map((c) => [c.name, c.args.locationId]));
  assert.deepEqual(sent, { carousel: '4242', reel: '4242', story: undefined });
  assert.ok(w.instagram.calls.filter((c) => c.name === 'picture').every((c) => c.args.locationId === undefined));
  const [carousel, reel, story] = w.post.parts;
  assert.deepEqual([carousel.location, reel.location, story.location], [PLACE, PLACE, undefined]);
  assert.ok(w.publisher.activity().lines.some((l) => l.text === 'Tagged with the location “Old Lighthouse”'));
});

test('a single photo carries the location too', async () => {
  const w = world({ names: ['01.jpg'], location: PLACE });
  await w.publisher.tick();
  assert.equal(w.instagram.calls.find((c) => c.name === 'picture').args.locationId, '4242');
  assert.deepEqual(w.post.parts[0].location, PLACE);
});

test('a location Instagram refuses does not cost the post: it goes out without it, and says so', async () => {
  const refuses = (args) => (args.locationId ? new InstagramError('Invalid location id') : undefined);
  const w = world({ location: PLACE, instagram: fakeInstagram({ fail: { carousel: refuses } }) });
  await w.publisher.tick();
  const [carousel] = w.post.parts;
  assert.equal(carousel.status, 'published');
  assert.equal(carousel.location, undefined);
  assert.match(carousel.warning, /without the location “Old Lighthouse”.*Invalid location id/);
  assert.deepEqual(w.instagram.calls.filter((c) => c.name === 'carousel').map((c) => c.args.locationId), ['4242', undefined]);
  assert.ok(w.publisher.activity().lines.some((l) => l.level === 'bad' && /did not accept the location/.test(l.text)));
});

test('with a location, a failure that is not about the place still fails the part, and an outage is not tried twice', async () => {
  const always = world({ location: PLACE, instagram: fakeInstagram({ fail: { carousel: new InstagramError('The caption is not allowed') } }) });
  await always.publisher.tick();
  assert.equal(always.post.parts[0].status, 'failed');
  assert.equal(always.post.parts[0].error, 'The caption is not allowed');
  assert.equal(always.post.parts[0].warning, undefined);

  const outage = world({ location: PLACE, instagram: fakeInstagram({ fail: { carousel: new InstagramError('Instagram could not be reached', { retryable: true }) } }) });
  await outage.publisher.tick();
  assert.equal(outage.post.parts[0].status, 'failed');
  assert.equal(outage.instagram.calls.filter((c) => c.name === 'carousel').length, 1);
});

// --- a Reel video and a Story video ---------------------------------------------------------

const nameOf = (url) => decodeURIComponent(url.split('/').at(-1));

test('the Reel is made of the Reel video and the Story of the Story video; the location goes on the Reel only', async () => {
  const w = world({ names: ['01.jpg', '02.jpg', 'reel.mp4', 'story.mp4'], location: { id: '4242', name: 'Old Lighthouse' } });
  await w.publisher.tick();
  w.state.now = new Date(2026, 11, 23, 18, 0);
  await w.publisher.tick();
  assert.deepEqual(w.post.parts.map((p) => p.status), ['published', 'published', 'published']);
  const reel = w.instagram.calls.find((c) => c.name === 'reel').args;
  const story = w.instagram.calls.find((c) => c.name === 'story').args;
  assert.equal(nameOf(reel.url), 'reel.mp4');
  assert.equal(reel.locationId, '4242');
  assert.equal(nameOf(story.url), 'story.mp4');
  assert.deepEqual(Object.keys(story).sort(), ['url', 'video'], 'a Story takes no caption and no location');
  assert.equal(story.video, true);
  assert.deepEqual(w.seenPublic.map((s) => s.files), [['01.jpg', '02.jpg'], ['reel.mp4'], ['story.mp4']], 'each part made only its own file public');
  assert.ok(w.publisher.activity().lines.some((l) => l.text === 'Sending the Story to Instagram, with its own video'));
  assert.equal(w.post.state, 'done');
});

test('one video alone is still sent twice: as the Reel and as the Story', async () => {
  const w = world({ names: ['reel.mp4'] });
  await w.publisher.tick();
  assert.equal(nameOf(w.instagram.calls.find((c) => c.name === 'reel').args.url), 'reel.mp4');
  assert.equal(nameOf(w.instagram.calls.find((c) => c.name === 'story').args.url), 'reel.mp4');
  assert.ok(w.publisher.activity().lines.some((l) => l.text === 'Sending the Story to Instagram'));
});

test('a Story video alone is published as a Story, and no Reel is made of it', async () => {
  const w = world({ names: ['01.jpg', '02.jpg', 'story.mp4'] });
  assert.deepEqual(w.post.parts.map((p) => p.kind), ['carousel', 'story']);
  await w.publisher.tick();
  assert.equal(w.instagram.calls.some((c) => c.name === 'reel'), false);
  assert.equal(nameOf(w.instagram.calls.find((c) => c.name === 'story').args.url), 'story.mp4');
  assert.equal(w.post.state, 'done');
});

test('a switched-off Story stays off with two videos: only the Reel video is sent', async () => {
  const w = world({ names: ['reel.mp4', 'story.mp4'] });
  w.post.parts.find((p) => p.kind === 'story').enabled = false;
  await w.publisher.tick();
  assert.deepEqual(w.instagram.calls.filter((c) => ['reel', 'story'].includes(c.name)).map((c) => c.name), ['reel']);
  assert.deepEqual(w.seenPublic.map((s) => s.files), [['reel.mp4']], 'the Story video never became public');
});

test('publishing is not a change of the post: when and how it was last changed stays as it was', async () => {
  // published, failed, and missed: whatever the service does by itself
  for (const [options, expected] of [[{}, 'published'], [{ instagram: fakeInstagram({ fail: { publish: new InstagramError('No') } }) }, 'failed'], [{ clock: new Date(2026, 11, 24, 18, 0) }, 'failed']]) {
    const w = world(options);
    markModified(w.post, 'web', planned);
    w.store.save();
    await w.publisher.tick();
    assert.equal(w.post.parts[0].status, expected);
    assert.equal(w.post.modifiedAt, planned.toISOString());
    assert.equal(w.post.modifiedVia, 'web');
    assert.equal(w.store.get(w.post.id).modifiedAt, planned.toISOString(), 'saved');
  }
  const w = world();
  w.post.parts[0].status = 'publishing';   // the service stopped in the middle
  w.publisher.recover();
  assert.equal(w.post.modifiedAt, undefined);
});
