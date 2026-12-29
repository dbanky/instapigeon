import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PostError, addFile, checkFileName, checkLocation, editPart, editText, firstFreeDay, isFinished, markModified, newPost, removeFile, reviseParts, roleByName, roleOf, schedulePost, setRole, videos, view } from '../src/posts.mjs';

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

// --- a Reel video and a Story video ---------------------------------------------------------

const seconds = (post, name, value) => { post.files.find((f) => f.name === name).seconds = value; };
const shape = (post) => post.parts.map((p) => [p.kind, p.files.join('+'), p.enabled]);

test('the role of a video: given with the upload, or by its name; pictures have none', () => {
  assert.equal(roleByName('story.mp4'), 'story');
  assert.equal(roleByName('Story-cut_2.MOV'), 'story');
  assert.equal(roleByName('reel.mp4'), 'reel');
  assert.equal(roleByName('newyear-story.mp4'), 'reel', 'only the start of the name counts');

  const post = newPost({});
  assert.equal(addFile(post, 'reel.mp4', 1).role, 'reel');
  assert.equal(addFile(post, 'story.mp4', 1).role, 'story');
  assert.equal(addFile(post, '01.jpg', 1).role, undefined);
  assert.deepEqual([videos(post).reel.name, videos(post).story.name], ['reel.mp4', 'story.mp4']);
  assert.deepEqual(view(post).files.map((f) => [f.name, f.role]), [['01.jpg', undefined], ['reel.mp4', 'reel'], ['story.mp4', 'story']]);

  const named = newPost({});
  assert.equal(addFile(named, 'full.mp4', 1).role, 'reel');
  assert.equal(addFile(named, 'short.mp4', 1, { role: 'story' }).role, 'story', 'the given role wins over the name');
  assert.equal(addFile(newPost({}), 'story.mp4', 1, { role: 'reel' }).role, 'reel');
  assert.throws(() => addFile(named, 'x.mp4', 1, { role: 'both' }), /role must be/);
  assert.throws(() => addFile(named, '01.jpg', 1, { role: 'story' }), /Only a video has a role/);
});

test('a post holds one video of each role: a second one is refused, or takes the place of the first', () => {
  const post = newPost({});
  addFile(post, 'reel.mp4', 1);
  assert.throws(() => addFile(post, 'other.mp4', 1), /already has a Reel video \(reel\.mp4\).*\?role=story.*\?role=reel&replace=1/);
  assert.deepEqual(post.files.map((f) => f.name), ['reel.mp4'], 'a refused file is not added');
  addFile(post, 'story.mp4', 1);
  assert.throws(() => addFile(post, 'story-b.mp4', 1), /already has a Story video \(story\.mp4\)\. Put it in the place of story\.mp4 with \?role=story&replace=1/);
  addFile(post, 'story-b.mp4', 1, { replace: true });
  assert.deepEqual(post.files.map((f) => [f.name, f.role]), [['reel.mp4', 'reel'], ['story-b.mp4', 'story']]);
  assert.equal(addFile(post, 'reel.mp4', 7).size, 7, 'the same name again is the same file, with its role');
  assert.equal(post.files.length, 2);
});

test('a Reel video and a Story video: each part is made of its own video', () => {
  const post = draft();
  addFile(post, 'story.mp4', 3000);
  schedulePost(post, {}, { settings, now: noon });
  assert.deepEqual(shape(post), [['carousel', '01.jpg+02.jpg+03.jpg', true], ['reel', 'reel.mp4', true], ['story', 'story.mp4', true]]);
  assert.deepEqual(post.parts.map((p) => p.when), ['2026-12-22T18:00', '2026-12-23T18:00', '2026-12-23T18:00'], 'the times are as with one video');
  assert.deepEqual(view(post).parts.map((p) => [p.kind, p.files, p.video]), [['carousel', 3, undefined], ['reel', 1, 'reel.mp4'], ['story', 1, 'story.mp4']]);
});

test('the 60-second rule looks at the video the Story really uses', () => {
  const post = draft();
  addFile(post, 'story.mp4', 3000);
  seconds(post, 'reel.mp4', 66);
  seconds(post, 'story.mp4', 58);
  schedulePost(post, {}, { settings, now: noon });
  assert.deepEqual(shape(post).slice(1), [['reel', 'reel.mp4', true], ['story', 'story.mp4', true]], 'a long Reel with a short Story video: both go out');
  assert.equal(post.parts[2].note, undefined);
  editPart(post, 'story', { enabled: false }, noon);
  editPart(post, 'story', { enabled: true }, noon);

  const long = draft();
  addFile(long, 'story.mp4', 3000);
  seconds(long, 'reel.mp4', 30);
  seconds(long, 'story.mp4', 61);
  schedulePost(long, {}, { settings, now: noon });
  assert.deepEqual(shape(long).slice(1), [['reel', 'reel.mp4', true], ['story', 'story.mp4', false]], 'a Story video that is too long is not replaced by the Reel video');
  assert.match(long.parts[2].note, /longer than 60 seconds/);
  assert.throws(() => editPart(long, 'story', { enabled: true }, noon), /longer than 60 seconds/);
  assert.throws(() => schedulePost(long, { story: { enabled: true } }, { settings, now: noon }), /the Story video is longer than 60 seconds/);
});

test('a Story video alone is a Story and never a Reel', () => {
  const only = newPost({});
  addFile(only, 'story.mp4', 1);
  schedulePost(only, {}, { settings, now: noon });
  assert.deepEqual(shape(only), [['story', 'story.mp4', true]]);
  assert.equal(only.parts[0].when, '2026-12-22T18:00');

  const withPictures = draft({ video: false });
  addFile(withPictures, 'cut.mp4', 1, { role: 'story' });
  schedulePost(withPictures, {}, { settings, now: noon });
  assert.deepEqual(shape(withPictures), [['carousel', '01.jpg+02.jpg+03.jpg', true], ['story', 'cut.mp4', true]]);
  assert.throws(() => editPart(withPictures, 'reel', { enabled: true }, noon), /has no reel/);
});

test('one video alone is the Reel and the Story, as before; so is a video stored before there were roles', () => {
  const post = schedulePost(draft(), {}, { settings, now: noon });
  assert.deepEqual(shape(post).slice(1), [['reel', 'reel.mp4', true], ['story', 'reel.mp4', true]]);

  // What 0.5.1 wrote to posts.json: a video without a role, whatever its name, and parts with their files.
  const old = { id: 'aaaaaaaaaaaa', title: 'Old', caption: '', location: null, state: 'draft', createdAt: '2026-12-20T10:00:00.000Z', alt: {}, parts: [],
    files: [{ name: '01.jpg', type: 'image', size: 1, alt: '' }, { name: 'story-of-a-bridge.mp4', type: 'video', size: 1, alt: '', seconds: 40 }] };
  assert.equal(roleOf(old.files[1]), 'reel');
  assert.deepEqual(view(old).files[1], { name: 'story-of-a-bridge.mp4', type: 'video', size: 1, alt: '', role: 'reel', seconds: 40 });
  schedulePost(old, {}, { settings, now: noon });
  assert.deepEqual(shape(old), [['carousel', '01.jpg', true], ['reel', 'story-of-a-bridge.mp4', true], ['story', 'story-of-a-bridge.mp4', true]]);
  const before = JSON.stringify(old.parts);
  reviseParts(old, { settings, now: noon });
  assert.equal(JSON.stringify(old.parts), before, 'looking at an old post again changes nothing');
});

test('changing the role: two videos change places; one video becomes the Story only, and back', () => {
  const post = draft();
  addFile(post, 'story.mp4', 1);
  setRole(post, 'story.mp4', 'reel');
  assert.deepEqual(post.files.filter((f) => f.type === 'video').map((f) => [f.name, f.role]), [['reel.mp4', 'story'], ['story.mp4', 'reel']]);
  setRole(post, 'story.mp4', 'story');
  assert.deepEqual([videos(post).reel.name, videos(post).story.name], ['reel.mp4', 'story.mp4']);
  assert.throws(() => setRole(post, '01.jpg', 'story'), /Only a video/);
  assert.throws(() => setRole(post, 'nothing.mp4', 'story'), /no such file/);
  assert.throws(() => setRole(post, 'reel.mp4', 'main'), /role must be/);

  const one = schedulePost(draft(), {}, { settings, now: noon });
  setRole(one, 'reel.mp4', 'story');
  reviseParts(one, { settings, now: noon });
  assert.deepEqual(shape(one), [['carousel', '01.jpg+02.jpg+03.jpg', true], ['story', 'reel.mp4', true]], 'no Reel any more');
  setRole(one, 'reel.mp4', 'reel');
  reviseParts(one, { settings, now: noon });
  assert.deepEqual(one.parts.map((p) => [p.kind, p.when, p.enabled]), [['carousel', '2026-12-22T18:00', true], ['reel', '2026-12-23T18:00', true], ['story', '2026-12-23T18:00', true]]);
});

test('files that change on a scheduled post: the parts follow and keep their times and switches', () => {
  const post = draft();
  seconds(post, 'reel.mp4', 66);
  schedulePost(post, { reel: { when: '2026-12-27T09:30' } }, { settings, now: noon });
  assert.deepEqual(shape(post)[2], ['story', 'reel.mp4', false], 'off: the only video is too long');

  seconds(post, addFile(post, 'story.mp4', 1).name, 58);
  reviseParts(post, { settings, now: noon });
  assert.deepEqual(shape(post), [['carousel', '01.jpg+02.jpg+03.jpg', true], ['reel', 'reel.mp4', true], ['story', 'story.mp4', true]], 'its own short video switches the Story on');
  assert.equal(post.parts[2].note, undefined);
  assert.deepEqual(post.parts.map((p) => p.when), ['2026-12-22T18:00', '2026-12-27T09:30', '2026-12-27T09:30']);

  removeFile(post, 'story.mp4');
  reviseParts(post, { settings, now: noon });
  assert.deepEqual(shape(post)[2], ['story', 'reel.mp4', false], 'without it the Story is the long Reel video again, so it is off');

  addFile(post, 'story.mp4', 1);   // 30 seconds this time, and the owner had switched the Story off himself
  seconds(post, 'story.mp4', 30);
  reviseParts(post, { settings, now: noon });
  editPart(post, 'story', { enabled: false }, noon);
  addFile(post, '04.jpg', 1);
  reviseParts(post, { settings, now: noon });
  assert.deepEqual(shape(post), [['carousel', '01.jpg+02.jpg+03.jpg+04.jpg', true], ['reel', 'reel.mp4', true], ['story', 'story.mp4', false]], 'a new picture joins the carousel; his switch stays');

  removeFile(post, 'reel.mp4');
  reviseParts(post, { settings, now: noon });
  assert.deepEqual(post.parts.map((p) => p.kind), ['carousel', 'story'], 'the Story video does not become the Reel when the Reel video goes');
  assert.equal(post.parts[1].files[0], 'story.mp4');
});

test('a part that appears later is never switched on with a time that is over', () => {
  const post = schedulePost(draft({ video: false }), {}, { settings, now: noon });   // carousel on the 22nd at 18:00
  const later = new Date(2026, 11, 24, 12, 0);
  addFile(post, 'story.mp4', 1);
  reviseParts(post, { settings, now: later });
  assert.deepEqual(post.parts.map((p) => [p.kind, p.when, p.enabled]), [['carousel', '2026-12-22T18:00', true], ['story', '2026-12-22T18:00', false]]);
  assert.match(post.parts[1].note, /time is over/);
  editPart(post, 'story', { when: '2026-12-25T18:00' }, later);
  editPart(post, 'story', { enabled: true }, later);
  assert.equal(post.parts[1].note, undefined);
});

test('files: the last one of a scheduled post stays; nothing changes once a part is out', () => {
  const post = newPost({});
  addFile(post, 'reel.mp4', 1);
  addFile(post, 'story.mp4', 1);
  schedulePost(post, {}, { settings, now: noon });
  removeFile(post, 'reel.mp4');
  assert.throws(() => removeFile(post, 'story.mp4'), /only file of the post/);
  assert.throws(() => removeFile(post, 'gone.mp4'), /no such file/);
  post.parts[0].status = 'published';
  assert.throws(() => removeFile(post, 'story.mp4'), /Files cannot change/);
  assert.throws(() => setRole(post, 'story.mp4', 'reel'), /Files cannot change/);
  assert.throws(() => addFile(post, 'reel.mp4', 1), /Files cannot change/);
});

test('when a post was last changed and how: noted, shown, and missing on a post from before', () => {
  const post = newPost({ title: 'A' }, noon);
  assert.equal(post.modifiedAt, undefined, 'a post alone notes nothing: the API does, with every change');
  assert.deepEqual([view(post).modifiedAt, view(post).modifiedVia], [null, null]);
  const at = new Date(2026, 11, 29, 21, 25);
  assert.equal(markModified(post, 'web', at), post);
  assert.deepEqual([view(post).modifiedAt, view(post).modifiedVia], [at.toISOString(), 'web']);
  markModified(post, 'api', at);
  assert.equal(view(post).modifiedVia, 'api');
  markModified(post, 'something else', at);
  assert.equal(post.modifiedVia, 'api', 'only the page is "web"');
});
