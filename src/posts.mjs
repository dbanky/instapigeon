// What a post is, and the rules for scheduling and changing it.
//
// A post is one story told up to three ways, its "parts":
//   carousel  the pictures (2 to 20; a single picture is posted as a plain photo)
//   reel      the Reel video
//   story     a 24-hour Story: the Story video if the post has one, otherwise the Reel video
//             (or, when asked for, a picture)
// Each part has its own time, can be switched off, and is published on its own.
//
// A video has a role, `reel` or `story`, and a post holds at most one video of each. The role is
// given with the upload, or follows from the name: a file whose name starts with "story" is the
// Story video, every other video is the Reel video. One Reel video alone is the Reel and the Story,
// as it always was. A Story video alone is a Story and nothing else: it is never posted as a Reel.
//
// A post can carry a location: { id, name }. The id is what Instagram tags the photo, carousel and
// Reel with (the id of a Facebook Page that has an address); the name is only what the page shows.
// Stories get none: Instagram's API takes no location on a Story.
//
// A post remembers when somebody last changed it and how: `modifiedAt`, and `modifiedVia`, which is
// `api` (a script) or `web` (the page). Only a call to the API notes it (see web/server.mjs). What
// the service does by itself when it publishes is not a change in this sense.

import { randomBytes } from 'node:crypto';
import { addDays, dayOf, isDay, isStamp, stamp, addHours } from './time.mjs';

export const KINDS = ['carousel', 'reel', 'story'];
export class PostError extends Error {}

const IMAGE = /\.(jpe?g)$/i;
const VIDEO = /\.(mp4|mov)$/i;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const MAX_CAPTION = 2200;   // Instagram's limit

export function fileType(name) {
  if (IMAGE.test(name)) return 'image';
  if (VIDEO.test(name)) return 'video';
  return null;
}

export function checkFileName(name) {
  if (!NAME.test(name) || name.includes('..')) throw new PostError('File names may use letters, digits, dot, dash and underscore only.');
  if (!fileType(name)) throw new PostError('Only .jpg / .jpeg pictures and .mp4 / .mov videos can be posted to Instagram.');
  return name;
}

function text(value, what, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new PostError(`${what} must be text.`);
  if (value.length > max) throw new PostError(`${what} is longer than ${max} characters.`);
  return value;
}

// A location as it is stored: { id, name }, or null for none.
// Takes { id, name? }, a bare id, or null / '' to remove it.
export function checkLocation(value) {
  if (value === null || value === undefined || value === '') return null;
  const given = typeof value === 'object' && !Array.isArray(value) ? value : { id: value };
  const id = typeof given.id === 'number' ? String(given.id) : given.id;
  if (typeof id !== 'string' || !/^\d{1,32}$/.test(id.trim())) {
    throw new PostError('location needs the id Instagram knows the place by, digits only: { "id": "110774245616525", "name": "Paris, France" }.');
  }
  return { id: id.trim(), name: text(given.name, 'The name of the location', 120).trim() };
}

// The kinds of part that Instagram tags with a location.
export const takesLocation = (kind) => kind !== 'story';

export function newPost({ title, caption, alt, location } = {}, now = new Date()) {
  const post = {
    id: randomBytes(6).toString('hex'),
    title: text(title, 'The title', 120).trim() || 'Untitled',
    caption: text(caption, 'The caption', MAX_CAPTION),
    location: checkLocation(location),
    state: 'draft',            // draft (uploading) -> scheduled -> done (history, media deleted)
    createdAt: now.toISOString(),
    files: [],                 // { name, type, size, alt }, a video also { role, seconds }
    parts: [],
  };
  post.alt = {};
  if (alt !== undefined) {
    if (typeof alt !== 'object' || alt === null || Array.isArray(alt)) throw new PostError('alt must be an object: { "01.jpg": "description" }.');
    for (const [name, value] of Object.entries(alt)) post.alt[name] = text(value, 'An alt text', 1000);
  }
  return post;
}

// Notes that the post was changed now, and how: 'web' on the page, 'api' by a script.
export function markModified(post, via, now = new Date()) {
  post.modifiedAt = now.toISOString();
  post.modifiedVia = via === 'web' ? 'web' : 'api';
  return post;
}

export const ROLES = ['reel', 'story'];
const ROLE_NAME = { reel: 'Reel', story: 'Story' };
const other = (role) => (role === 'reel' ? 'story' : 'reel');

// The role a video has when none is given: by its name.
export const roleByName = (name) => (/^story/i.test(name) ? 'story' : 'reel');
// Videos stored before there were roles have none: they are Reel videos, as they were then.
export const roleOf = (file) => (file.type === 'video' ? file.role ?? 'reel' : null);

function checkRole(role) {
  if (!ROLES.includes(role)) throw new PostError('role must be "reel" or "story".');
  return role;
}

function changeable(post) {
  if (post.state === 'done') throw new PostError('This post is already published.');
  if (post.parts.some((p) => p.status === 'publishing' || p.status === 'published')) {
    throw new PostError('Files cannot change once a part of this post has been published.');
  }
}

const images = (post) => post.files.filter((f) => f.type === 'image').map((f) => f.name);
// The video of each role: { reel, story }, each a file or null. `story` is only a Story video of
// its own; without one the Story takes the Reel video (see storyVideo).
export function videos(post) {
  const all = post.files.filter((f) => f.type === 'video');
  return { reel: all.find((f) => roleOf(f) === 'reel') ?? null, story: all.find((f) => roleOf(f) === 'story') ?? null };
}
const storyVideo = (post) => { const { reel, story } = videos(post); return story ?? reel; };

// Adds an uploaded file, or takes note that a file was uploaded again.
// A video gets a role: `role` if given, otherwise by its name. A post holds one video of each role:
// a second one is refused, unless `replace` says that it takes the place of the first.
// After this, post.files may have lost the replaced video: the caller removes what is gone from disk.
export function addFile(post, name, size, { role, replace = false } = {}) {
  changeable(post);
  const type = fileType(name);
  if (role !== undefined) {
    checkRole(role);
    if (type !== 'video') throw new PostError('Only a video has a role.');
  }
  const existing = post.files.find((f) => f.name === name);
  if (existing) {
    existing.size = size;
    if (role !== undefined && role !== roleOf(existing)) setRole(post, name, role);
    return existing;
  }
  if (type === 'image' && post.state === 'scheduled' && images(post).length >= 20) {
    throw new PostError('A carousel takes at most 20 pictures; this post has 20 already.');
  }
  const file = { name, type, size, alt: post.alt?.[name] ?? '' };
  if (type === 'video') {
    file.role = role ?? roleByName(name);
    const holder = videos(post)[file.role];
    if (holder && !replace) {
      const free = !videos(post)[other(file.role)];
      throw new PostError(`This post already has a ${ROLE_NAME[file.role]} video (${holder.name}). `
        + (free ? `Upload this one as the ${ROLE_NAME[other(file.role)]} video with ?role=${other(file.role)}, or put` : 'Put')
        + ` it in the place of ${holder.name} with ?role=${file.role}&replace=1.`);
    }
    if (holder) post.files = post.files.filter((f) => f !== holder);
  }
  post.files.push(file);
  post.files.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return file;
}

// Makes a video the Reel video or the Story video. If the post has another video in that role, the
// two change places.
export function setRole(post, name, role) {
  changeable(post);
  checkRole(role);
  const file = post.files.find((f) => f.name === name);
  if (!file) throw new PostError('There is no such file.');
  if (file.type !== 'video') throw new PostError('Only a video has a role.');
  if (roleOf(file) === role) return file;
  const holder = videos(post)[role];
  if (holder) holder.role = other(role);
  file.role = role;
  return file;
}

// Takes a file out of the post. A scheduled post keeps at least one picture or video.
export function removeFile(post, name) {
  changeable(post);
  if (!post.files.some((f) => f.name === name)) throw new PostError('There is no such file.');
  if (post.state === 'scheduled' && post.files.length === 1) {
    throw new PostError('This is the only file of the post. Upload another one first, or delete the post.');
  }
  post.files = post.files.filter((f) => f.name !== name);
}

// Instagram takes Stories of up to 60 seconds; a longer video is still a Reel, but not a Story.
export const STORY_MAX_SECONDS = 60;
const LONG_NOTE = `Off: the video is longer than ${STORY_MAX_SECONDS} seconds.`;
// Is the video that the Story would use too long for a Story?
const tooLongForStory = (post, name = storyVideo(post)?.name) => (post.files.find((f) => f.name === name)?.seconds ?? 0) > STORY_MAX_SECONDS;

// Days that already have something planned, so a new post can be given a free one.
export function takenDays(posts, exceptId) {
  const days = new Set();
  for (const post of posts) {
    if (post.id === exceptId) continue;
    for (const part of post.parts) if (part.enabled && part.when) days.add(dayOf(part.when));
  }
  return days;
}

// The first day from `start` on which every offset in `offsets` (days after it) is still free.
export function firstFreeDay(taken, start, offsets = [0]) {
  let day = start;
  for (let i = 0; i < 3660; i++, day = addDays(day, 1)) {
    if (offsets.every((o) => !taken.has(addDays(day, o)))) return day;
  }
  throw new PostError('No free day found.');
}

// Turns an uploaded draft into a scheduled post.
// wishes: { date?: "YYYY-MM-DD", carousel?: { when?, enabled? }, reel?: {...}, story?: {...} }
// A part without a time gets one: the carousel on `date` (or the next free day) at the default time,
// the reel `reelOffsetHours` after the carousel, the story together with the reel.
export function schedulePost(post, wishes = {}, { settings, posts = [], now = new Date() }) {
  if (post.parts.some((p) => p.status === 'publishing' || p.status === 'published')) {
    throw new PostError('This post has already started publishing.');
  }
  const pics = images(post);
  const reelClip = videos(post).reel?.name ?? null;
  const clip = storyVideo(post)?.name ?? null;   // what the Story shows: its own video, or the Reel's
  if (!pics.length && !clip) throw new PostError('Upload at least one picture or one video first.');
  if (pics.length > 20) throw new PostError(`A carousel takes at most 20 pictures; this post has ${pics.length}.`);
  if (wishes.date !== undefined && !isDay(wishes.date)) throw new PostError('date must look like 2026-12-24.');

  const nowStamp = stamp(now);
  const wants = (kind) => wishes[kind] ?? {};
  const kinds = [];
  if (pics.length) kinds.push('carousel');
  if (reelClip) kinds.push('reel');
  if (clip) kinds.push('story');
  else if (wishes.story?.enabled === true) kinds.push('story');   // a picture as a Story, only when asked for

  const hours = kinds.includes('carousel') && kinds.includes('reel') ? settings.reelOffsetHours : 0;
  let firstDay = wishes.date;
  if (!firstDay) {
    const today = dayOf(nowStamp);
    const start = `${today}T${settings.time}` > nowStamp ? today : addDays(today, 1);
    // The Reel may fall on a later day (a long gap, or a late posting time): that day must be free too.
    const later = dayOf(addHours(`${start}T${settings.time}`, hours));
    let days = 0;
    while (addDays(start, days) < later) days++;
    firstDay = firstFreeDay(takenDays(posts, post.id), start, days ? [0, days] : [0]);
  }
  const defaults = { carousel: `${firstDay}T${settings.time}` };
  const carouselWhen = isStamp(wants('carousel').when) ? wants('carousel').when : defaults.carousel;
  defaults.reel = addHours(carouselWhen, hours);
  defaults.story = kinds.includes('reel') ? (wants('reel').when ?? defaults.reel) : defaults.carousel;

  post.parts = kinds.map((kind) => {
    const wish = wants(kind);
    const when = wish.when ?? defaults[kind];
    if (!isStamp(when)) throw new PostError(`${kind}: the time must look like 2026-12-24T18:00.`);
    if (wish.enabled !== undefined && typeof wish.enabled !== 'boolean') throw new PostError(`${kind}: enabled must be true or false.`);
    const long = kind === 'story' && clip && tooLongForStory(post, clip);
    if (long && wish.enabled === true) throw new PostError(`story: ${videos(post).story ? 'the Story video' : 'the video'} is longer than ${STORY_MAX_SECONDS} seconds, which Instagram does not take as a Story.`);
    const enabled = wish.enabled ?? !long;
    if (enabled && when < nowStamp) throw new PostError(`${kind}: ${when.replace('T', ' ')} is in the past.`);
    const files = kind === 'carousel' ? pics : [kind === 'story' ? (clip ?? pics[0]) : reelClip];
    return { kind, enabled, when, status: 'scheduled', files, ...(long && { note: LONG_NOTE }) };
  });
  post.state = 'scheduled';
  return post;
}

// After the files of a scheduled post changed (a video added, replaced, removed, or given another
// role): every part gets the files it now stands for. Parts that stay keep their time and switch; a
// part whose files are gone goes; a part that is new takes the time of the part it belongs to. A
// Story whose video is too long is switched off, and switched on again when a shorter one arrives.
// Nothing is ever switched on with a time that is already over, so nothing goes out by surprise.
export function reviseParts(post, { settings, now = new Date() }) {
  if (post.state !== 'scheduled') return post;
  const nowStamp = stamp(now);
  const pics = images(post);
  const reelClip = videos(post).reel?.name ?? null;
  const clip = storyVideo(post)?.name ?? null;
  const old = Object.fromEntries(post.parts.map((part) => [part.kind, part]));
  const fresh = (kind, when, files) => ({
    kind, enabled: when >= nowStamp, when, status: 'scheduled', files,
    ...(when < nowStamp && { note: 'Off: its time is over. Give it a new time.' }),
  });
  const first = post.parts[0];
  const parts = [];
  if (pics.length) parts.push(old.carousel ? { ...old.carousel, files: pics } : fresh('carousel', (old.reel ?? first).when, pics));
  if (reelClip) {
    parts.push(old.reel ? { ...old.reel, files: [reelClip] }
      : fresh('reel', old.carousel ? addHours(old.carousel.when, settings.reelOffsetHours) : first.when, [reelClip]));
  }
  if (clip) {
    const reel = parts.find((part) => part.kind === 'reel');
    const story = old.story ? { ...old.story, files: [clip] } : fresh('story', (reel ?? first).when, [clip]);
    const long = tooLongForStory(post, clip);
    if (long && (story.enabled || !old.story)) Object.assign(story, { enabled: false, note: LONG_NOTE });
    else if (!long && story.note === LONG_NOTE) {
      delete story.note;
      story.enabled = story.when >= nowStamp;
    }
    parts.push(story);
  } else if (old.story && pics.length) {
    const { note, ...story } = old.story;   // a picture as a Story
    parts.push({ ...story, files: [pics[0]] });
  }
  post.parts = parts;
  return post;
}

// Changes one part: its time, or whether it is posted at all.
export function editPart(post, kind, changes, now = new Date()) {
  const part = post.parts.find((p) => p.kind === kind);
  if (!part) throw new PostError(`This post has no ${kind}.`);
  if (part.status === 'published') throw new PostError(`The ${kind} is already published.`);
  if (part.status === 'publishing') throw new PostError(`The ${kind} is being published right now.`);
  if (changes.enabled !== undefined) {
    if (typeof changes.enabled !== 'boolean') throw new PostError('enabled must be true or false.');
    if (changes.enabled && kind === 'story' && part.files[0] && fileType(part.files[0]) === 'video' && tooLongForStory(post, part.files[0])) {
      throw new PostError(`The video is longer than ${STORY_MAX_SECONDS} seconds, which Instagram does not take as a Story.`);
    }
    part.enabled = changes.enabled;
    if (part.enabled) delete part.note;
  }
  if (changes.when !== undefined) {
    if (!isStamp(changes.when)) throw new PostError('The time must look like 2026-12-24T18:00.');
    if (part.enabled && changes.when < stamp(now)) throw new PostError(`${changes.when.replace('T', ' ')} is in the past.`);
    part.when = changes.when;
    part.status = 'scheduled';   // a failed or missed part is planned again
    delete part.error;
  }
  return part;
}

export function editText(post, { title, caption, location }) {
  if (location !== undefined) {
    const next = checkLocation(location);
    if (next?.id !== post.location?.id || next?.name !== post.location?.name) {
      if (post.state === 'done') throw new PostError('This post is already published.');
      if (post.parts.some((p) => p.status === 'publishing')) throw new PostError('The location cannot change while a part is being published.');
      post.location = next;
    }
  }
  if (title !== undefined) post.title = text(title, 'The title', 120).trim() || 'Untitled';
  if (caption !== undefined) {
    if (post.parts.some((p) => p.status === 'published' || p.status === 'publishing')) {
      throw new PostError('The caption cannot change once a part is published.');
    }
    post.caption = text(caption, 'The caption', MAX_CAPTION);
  }
}

// Nothing left to do: at least one part is out and every other part is out or switched off.
export function isFinished(post) {
  return post.parts.some((p) => p.status === 'published')
    && post.parts.every((p) => p.status === 'published' || !p.enabled);
}

export const viewFile = ({ name, type, size, alt, seconds, ...file }) => ({ name, type, size, alt, ...(type === 'video' && { role: roleOf({ type, ...file }) }), ...(seconds && { seconds }) });

// What the API returns. Internal bookkeeping (container ids, public folder names) stays inside.
export function view(post) {
  return {
    id: post.id,
    title: post.title,
    caption: post.caption,
    location: post.location ?? null,
    state: post.state,
    createdAt: post.createdAt,
    // When the post was last changed and how, "api" or "web". Both null on a post from before 0.7.0 that nobody changed since.
    modifiedAt: post.modifiedAt ?? null,
    modifiedVia: post.modifiedVia ?? null,
    // role: what a video is, "reel" or "story". A Reel video is also the Story when there is no Story video.
    files: post.state === 'done' ? [] : post.files.map(viewFile),
    // video: the file a Reel or a video Story is made of. location: the place this part was published with; warning: what did not go as planned, although it is out.
    parts: post.parts.map(({ kind, enabled, when, status, files, publishedAt, link, error, note, location, warning }) => ({
      kind, enabled, when, status, files: files.length, ...(kind !== 'carousel' && files[0] && fileType(files[0]) === 'video' && { video: files[0] }), ...(note && { note }), ...(publishedAt && { publishedAt }), ...(link && { link }), ...(error && { error }),
      ...(location && { location }), ...(warning && { warning }),
    })),
  };
}
