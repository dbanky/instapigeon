import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PostError, addFile, checkFileName, checkLocation, editPart, editText, firstFreeDay, isFinished, newPost, schedulePost, view } from '../src/posts.mjs';

const settings = { time: '18:00', reelOffsetHours: 24 };
const noon = new Date(2026, 11, 22, 12, 0);   // 22 December 2026, 12:00 local

function draft({ pictures = 3, video = true } = {}) {
  const post = newPost({ title: 'Sample post', caption: 'A caption', alt: { '01.jpg': 'A red bicycle' } });
  for (let i = 1; i <= pictures; i++) addFile(post, `${String(i).padStart(2, '0')}.jpg`, 1000);
  if (video) addFile(post, 'reel.mp4', 5000);
  return post;
}

test('file names: only safe names of the types Instagram takes', () => {
  assert.equal(checkFileName('01.jpg'), '01.jpg');
  assert.equal(checkFileName('reel.MP4'), 'reel.MP4');
  for (const bad of ['../x.jpg', 'a/b.jpg', '.hidden.jpg', 'pic.png', 'x.jpg.exe', '', 'a b.jpg']) {
    assert.throws(() => checkFileName(bad), PostError, bad);
  }
});

test('files are kept in name order and carry their alt text', () => {
  const post = newPost({ alt: { '02.jpg': 'second' } });
  addFile(post, '10.jpg', 1); addFile(post, '02.jpg', 1); addFile(post, '1.jpg', 1);
  assert.deepEqual(post.files.map((f) => f.name), ['1.jpg', '02.jpg', '10.jpg']);
  assert.equal(post.files[1].alt, 'second');
});

test('scheduling without times: carousel on the next free day, reel the set hours later (here 24), story with the reel', () => {
  const post = schedulePost(draft(), {}, { settings, posts: [], now: noon });
  assert.deepEqual(post.parts.map((p) => [p.kind, p.when, p.enabled]), [
    ['carousel', '2026-12-22T18:00', true],
    ['reel', '2026-12-23T18:00', true],
    ['story', '2026-12-23T18:00', true],
  ]);
  assert.deepEqual(post.parts[0].files, ['01.jpg', '02.jpg', '03.jpg']);
  assert.deepEqual(post.parts[2].files, ['reel.mp4']);
  assert.equal(post.state, 'scheduled');
});

test('after the usual time has passed, the next free day is tomorrow', () => {
  const evening = new Date(2026, 11, 22, 19, 0);
  const post = schedulePost(draft({ video: false }), {}, { settings, posts: [], now: evening });
  assert.equal(post.parts[0].when, '2026-12-23T18:00');
});

test('a new post avoids days that are already taken, for both of its days', () => {
  const first = schedulePost(draft(), {}, { settings, posts: [], now: noon });          // 22 and 23
  const second = schedulePost(draft(), {}, { settings, posts: [first], now: noon });
  assert.equal(second.parts[0].when, '2026-12-24T18:00');
  assert.equal(second.parts[1].when, '2026-12-25T18:00');
});

test('firstFreeDay needs every offset free', () => {
  const taken = new Set(['2026-12-23', '2026-12-26']);
  assert.equal(firstFreeDay(taken, '2026-12-22', [0, 1]), '2026-12-24');
  assert.equal(firstFreeDay(taken, '2026-12-22', [0]), '2026-12-22');
});

test('given times and switches are respected; a date sets the first day', () => {
  const post = schedulePost(draft(), { date: '2027-01-05', reel: { when: '2027-01-07T09:30' }, story: { enabled: false } }, { settings, posts: [], now: noon });
  assert.equal(post.parts[0].when, '2027-01-05T18:00');
  assert.equal(post.parts[1].when, '2027-01-07T09:30');
  assert.equal(post.parts[2].when, '2027-01-07T09:30');
  assert.equal(post.parts[2].enabled, false);
});

test('pictures only: one part; a picture Story only when asked for', () => {
  assert.deepEqual(schedulePost(draft({ video: false }), {}, { settings, now: noon }).parts.map((p) => p.kind), ['carousel']);
  const withStory = schedulePost(draft({ video: false }), { story: { enabled: true } }, { settings, now: noon });
  assert.deepEqual(withStory.parts.map((p) => p.kind), ['carousel', 'story']);
  assert.deepEqual(withStory.parts[1].files, ['01.jpg']);
});

test('scheduling refuses nonsense', () => {
  assert.throws(() => schedulePost(newPost({}), {}, { settings, now: noon }), /Upload at least one/);
  assert.throws(() => schedulePost(draft({ pictures: 21 }), {}, { settings, now: noon }), /at most 20/);
  assert.throws(() => schedulePost(draft(), { date: '2026-02-31' }, { settings, now: noon }), /date must look like/);
  assert.throws(() => schedulePost(draft(), { carousel: { when: 'tomorrow' } }, { settings, now: noon }), /time must look like/);
  assert.throws(() => schedulePost(draft(), { carousel: { when: '2026-12-01T10:00' } }, { settings, now: noon }), /in the past/);
});

test('editing a part: time, switch, and the limits', () => {
  const post = schedulePost(draft(), {}, { settings, now: noon });
  editPart(post, 'reel', { when: '2026-12-30T07:15' }, noon);
  assert.equal(post.parts[1].when, '2026-12-30T07:15');
  editPart(post, 'story', { enabled: false }, noon);
  assert.equal(post.parts[2].enabled, false);
  assert.throws(() => editPart(post, 'reel', { when: '2020-01-01T00:00' }, noon), /in the past/);
  post.parts[0].status = 'published';
  assert.throws(() => editPart(post, 'carousel', { enabled: false }, noon), /already published/);
  assert.throws(() => editText(post, { caption: 'new' }), /cannot change/);
  editText(post, { title: 'Renamed' });
  assert.equal(post.title, 'Renamed');
});

test('a new time puts a failed part back on the plan', () => {
  const post = schedulePost(draft(), {}, { settings, now: noon });
  Object.assign(post.parts[0], { status: 'failed', error: 'Missed' });
  editPart(post, 'carousel', { when: '2026-12-28T18:00' }, noon);
  assert.equal(post.parts[0].status, 'scheduled');
  assert.equal(post.parts[0].error, undefined);
});

test('finished: something is out and nothing else is waiting', () => {
  const post = schedulePost(draft(), {}, { settings, now: noon });
  assert.equal(isFinished(post), false);
  post.parts[0].status = 'published';
  assert.equal(isFinished(post), false);
  post.parts[1].status = 'published';
  post.parts[2].enabled = false;
  assert.equal(isFinished(post), true);
  for (const part of post.parts) { part.status = 'scheduled'; part.enabled = false; }
  assert.equal(isFinished(post), false, 'a post with everything switched off is not history');
});

test('the API view hides internal fields', () => {
  const post = schedulePost(draft(), {}, { settings, now: noon });
  Object.assign(post.parts[0], { status: 'published', mediaId: '123', link: 'https://example.com/p/1', publishedAt: '2026-12-22T17:00:00.000Z' });
  const seen = view(post);
  assert.equal(seen.parts[0].mediaId, undefined);
  assert.equal(seen.parts[0].link, 'https://example.com/p/1');
  assert.equal(seen.parts[0].files, 3);
  assert.equal(seen.alt, undefined);
});

test('a video longer than 60 seconds is a Reel but not a Story', () => {
  const post = draft();
  post.files.find((f) => f.type === 'video').seconds = 64.2;
  schedulePost(post, {}, { settings, now: noon });
  assert.deepEqual(post.parts.map((p) => [p.kind, p.enabled]), [['carousel', true], ['reel', true], ['story', false]]);
  assert.match(post.parts[2].note, /longer than 60 seconds/);
  assert.throws(() => editPart(post, 'story', { enabled: true }, noon), /longer than 60 seconds/);
  assert.throws(() => schedulePost(post, { story: { enabled: true } }, { settings, now: noon }), /longer than 60 seconds/);
});

test('the Reel follows the carousel by the set number of hours; 2 by default', () => {
  const two = { time: '18:00', reelOffsetHours: 2 };
  const first = schedulePost(draft(), {}, { settings: two, posts: [], now: noon });
  assert.deepEqual(first.parts.map((p) => [p.kind, p.when]), [['carousel', '2026-12-22T18:00'], ['reel', '2026-12-22T20:00'], ['story', '2026-12-22T20:00']]);
  const second = schedulePost(draft(), {}, { settings: two, posts: [first], now: noon });
  assert.equal(second.parts[0].when, '2026-12-23T18:00', 'one story a day: the next one takes the next day');
  assert.equal(second.parts[1].when, '2026-12-23T20:00');

  const moved = schedulePost(draft(), { date: '2027-01-05', carousel: { when: '2027-01-05T09:15' } }, { settings: two, now: noon });
  assert.equal(moved.parts[1].when, '2027-01-05T11:15', 'counted from the carousel\'s own time');
  assert.equal(schedulePost(draft(), {}, { settings: { time: '18:00', reelOffsetHours: 0 }, now: noon }).parts[1].when, '2026-12-22T18:00');
  assert.equal(schedulePost(draft({ pictures: 0 }), {}, { settings: two, now: noon }).parts[0].when, '2026-12-22T18:00', 'a video alone is not delayed');
});

test('a gap that crosses midnight keeps the Reel\'s day free as well', () => {
  const late = { time: '23:00', reelOffsetHours: 2 };
  const first = schedulePost(draft(), {}, { settings: late, posts: [], now: noon });
  assert.deepEqual(first.parts.map((p) => p.when), ['2026-12-22T23:00', '2026-12-23T01:00', '2026-12-23T01:00']);
  const second = schedulePost(draft(), {}, { settings: late, posts: [first], now: noon });
  assert.equal(second.parts[0].when, '2026-12-24T23:00');
  assert.equal(second.parts[1].when, '2026-12-25T01:00');
  assert.equal(schedulePost(draft(), { date: '2026-12-31' }, { settings: { time: '18:00', reelOffsetHours: 48 }, now: noon }).parts[1].when, '2027-01-02T18:00');
});

test('a location is an id with a name for the page; it can be set, changed and removed until the post is history', () => {
  assert.deepEqual(checkLocation({ id: ' 4242 ', name: ' Old Lighthouse ' }), { id: '4242', name: 'Old Lighthouse' });
  assert.deepEqual(checkLocation('4242'), { id: '4242', name: '' });
  assert.deepEqual(checkLocation(4242), { id: '4242', name: '' });
  for (const none of [null, undefined, '']) assert.equal(checkLocation(none), null);
  for (const bad of ['Old Lighthouse', { name: 'Old Lighthouse' }, { id: '12 34' }, { id: '4242', name: 5 }, [], true]) assert.throws(() => checkLocation(bad), PostError, JSON.stringify(bad));

  assert.equal(newPost({}).location, null);
  const post = draft();
  editText(post, { location: { id: '4242', name: 'Old Lighthouse' } });
  schedulePost(post, {}, { settings, now: noon });
  assert.deepEqual(view(post).location, { id: '4242', name: 'Old Lighthouse' });
  editText(post, { title: 'Other title' });
  assert.deepEqual(post.location, { id: '4242', name: 'Old Lighthouse' }, 'other changes leave it alone');

  post.parts[0].status = 'published';
  editText(post, { location: { id: '77', name: 'Harbour' } });   // the Reel is still to come
  assert.equal(post.location.id, '77');
  post.parts[1].status = 'publishing';
  assert.throws(() => editText(post, { location: null }), /being published/);
  editText(post, { location: { id: '77', name: 'Harbour' } });   // the same again is no change
  post.parts[1].status = 'scheduled';
  editText(post, { location: null });
  assert.equal(post.location, null);
  post.state = 'done';
  assert.throws(() => editText(post, { location: '4242' }), /already published/);
});
