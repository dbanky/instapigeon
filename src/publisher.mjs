// Publishes parts when their time has come, one at a time.
//
// A part is never posted twice: before anything is sent it is saved as "publishing", and if the
// service stops in the middle, the next start marks it as failed and asks you to look at Instagram
// first, instead of trying again by itself.

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { InstagramError } from './instagram.mjs';
import { isFinished, takesLocation } from './posts.mjs';
import { hoursBetween, stamp } from './time.mjs';

const ORDER = { carousel: 0, reel: 1, story: 2 };   // at the same minute: pictures, then the reel, then its story

export const mediaDirOf = (dataDir, postId) => join(dataDir, 'media', postId);

export function createPublisher({
  store, instagram, publicFiles, dataDir, lateLimitHours = 12,
  log = console.log, now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  pollMs = 5000, processingTimeoutMs = 20 * 60_000,
}) {
  let busy = false;

  // What the publisher is doing, step by step, for the page to show while it happens. Kept in
  // memory only: the last few hundred lines. Never holds a token: it only says what is being done,
  // and Instagram's messages arrive here with the token already removed.
  const lines = [];
  let counter = 0;
  // Lines are written for the owner, in plain words: no Instagram ids or state codes.
  // `key`: a line that only updates the one before it ("still processing, 40 s") takes its place,
  // so a long wait is one line that counts up and not a column of the same sentence.
  const note = (text, level = 'info', { key, link } = {}) => {
    if (key && lines.at(-1)?.key === key) lines.pop();
    lines.push({ n: ++counter, at: new Date().toISOString(), level, text, ...(key ? { key } : {}), ...(link ? { link } : {}) });
    if (lines.length > 300) lines.shift();
  };
  const NAME = { carousel: 'carousel', reel: 'Reel', story: 'Story', picture: 'picture' };
  const took = (since) => {
    const s = Math.round((Date.now() - since) / 1000);
    return s < 90 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
  };

  // Waits until Instagram has downloaded and processed a container.
  // `name` is how the line calls it ("the Reel", "picture 2 of 5").
  async function ready(containerId, what, name = `the ${NAME[what] ?? what}`) {
    const started = Date.now();
    const deadline = started + processingTimeoutMs;
    const key = `wait ${containerId}`;
    for (;;) {
      const { code, detail } = await instagram.state(containerId);
      if (code === 'FINISHED' || code === 'PUBLISHED') {
        note(`Instagram has ${name} ready${Date.now() - started >= 1000 ? ` (it took ${took(started)})` : ''}`, 'info', { key });
        return;
      }
      if (code === 'IN_PROGRESS') note(`Instagram is still processing ${name}… ${took(started)} so far`, 'info', { key });
      else if (code !== 'ERROR' && code !== 'EXPIRED') note(`Waiting for Instagram to process ${name}… ${took(started)} so far${detail ? ` (Instagram says: ${detail})` : ''}`, 'info', { key });
      if (code === 'ERROR' || code === 'EXPIRED') throw new InstagramError(`Instagram could not process ${name}: ${detail || code}`);
      if (Date.now() > deadline) throw new InstagramError(`Instagram was still processing ${name} after ${Math.round(processingTimeoutMs / 60_000)} minutes.`);
      await sleep(pollMs);
    }
  }

  // Creates the container that carries the caption, with the location of the post. A place that
  // Instagram does not accept must not cost the post: it then goes out without the location, and
  // the part says so. `make(locationId)` does the call.
  async function located(post, part, make) {
    const place = takesLocation(part.kind) ? post.location : null;
    if (!place) return make(undefined);
    const name = place.name || `id ${place.id}`;
    try {
      const id = await make(place.id);
      part.location = place;
      note(`Tagged with the location “${name}”`);
      return id;
    } catch (error) {
      if (!(error instanceof InstagramError) || error.retryable) throw error;
      // Was it the location? Only the same call without it can tell. If that fails too, its error is the one to show.
      const id = await make(undefined);
      part.warning = `Posted without the location “${name}”: Instagram did not accept it (${error.message}). Choose another place for the next posts.`;
      note(`Instagram did not accept the location “${name}” (${error.message}), so the ${NAME[part.kind]} goes out without it`, 'bad');
      return id;
    }
  }

  async function send(post, part, urls) {
    const altOf = (name) => post.files.find((f) => f.name === name)?.alt ?? '';
    let containerId;
    delete part.location;
    delete part.warning;
    if (part.kind === 'carousel' && urls.length > 1) {
      const children = [];
      for (const [i, url] of urls.entries()) {
        note(`Sending picture ${i + 1} of ${urls.length} to Instagram`);
        children.push(await instagram.picture({ url, alt: altOf(part.files[i]), inCarousel: true }));
      }
      for (const [i, child] of children.entries()) await ready(child, 'picture', `picture ${i + 1} of ${children.length}`);
      note(`Putting the ${children.length} pictures together as one carousel`);
      containerId = await located(post, part, (locationId) => instagram.carousel({ children, caption: post.caption, locationId }));
    } else if (part.kind === 'carousel') {
      note('Sending the picture to Instagram');
      containerId = await located(post, part, (locationId) => instagram.picture({ url: urls[0], alt: altOf(part.files[0]), caption: post.caption, locationId }));
    } else if (part.kind === 'reel') {
      note('Sending the video of the Reel to Instagram');
      containerId = await located(post, part, (locationId) => instagram.reel({ url: urls[0], caption: post.caption, locationId }));
    } else {
      // Which video it is, when the post has a Story video of its own beside the Reel's.
      const own = post.files.some((f) => f.name === part.files[0] && f.role === 'story') && post.files.some((f) => f.type === 'video' && f.name !== part.files[0]);
      note(own ? 'Sending the Story to Instagram, with its own video' : 'Sending the Story to Instagram');
      containerId = await instagram.story({ url: urls[0], video: /\.(mp4|mov)$/i.test(part.files[0]) });
    }
    await ready(containerId, part.kind);
    note(`Publishing the ${NAME[part.kind]} on Instagram`);
    const mediaId = await instagram.publish(containerId);
    return { mediaId, link: await instagram.link(mediaId) };
  }

  function finish(post) {
    if (!isFinished(post)) return;
    post.state = 'done';
    post.files = [];   // history keeps the text and the links, never the media
    rmSync(mediaDirOf(dataDir, post.id), { recursive: true, force: true });
  }

  async function publish(post, part) {
    part.status = 'publishing';
    delete part.error;
    store.save();
    let exposed;
    const started = Date.now();
    note(`Posting the ${NAME[part.kind]} of “${post.title}”`, 'start');
    try {
      exposed = publicFiles.expose(mediaDirOf(dataDir, post.id), part.files);
      note(`Copied ${part.files.length === 1 ? 'the file' : `${part.files.length} files`} to the public folder, where Instagram can fetch ${part.files.length === 1 ? 'it' : 'them'}`);
      const { mediaId, link } = await send(post, part, exposed.urls);
      Object.assign(part, { status: 'published', publishedAt: now().toISOString(), mediaId, link });
      log(`published: ${post.title} / ${part.kind}${link ? ' ' + link : ''}`);
      note(`The ${NAME[part.kind]} is published. It took ${took(started)}.`, 'ok', { link });
      finish(post);
      if (post.state === 'done') note('Every part of this post is published, so its pictures and video were deleted from the service');
    } catch (error) {
      part.status = 'failed';
      part.error = error instanceof InstagramError ? error.message : `Unexpected problem: ${error.message}`;
      log(`FAILED: ${post.title} / ${part.kind}: ${part.error}`);
      note(`The ${NAME[part.kind]} was not published: ${part.error}`, 'bad');
    } finally {
      publicFiles.remove(exposed?.folder);
      if (exposed) note('Removed the copy from the public folder');
      store.save();
    }
  }

  // The part that is due now and has waited longest; parts that are far too late are marked missed.
  function nextDue() {
    const current = stamp(now());
    const due = [];
    for (const post of store.posts()) {
      if (post.state !== 'scheduled') continue;
      for (const part of post.parts) {
        if (!part.enabled || part.status !== 'scheduled' || part.when > current) continue;
        if (hoursBetween(part.when, current) > lateLimitHours) {
          part.status = 'failed';
          part.error = `Missed: the service was not running at ${part.when.replace('T', ' ')}. Pick a new time or post it now.`;
          store.save();
          log(`missed: ${post.title} / ${part.kind}`);
          note(`The ${NAME[part.kind]} of “${post.title}” was missed: it was due at ${part.when.replace('T', ' ')}, and the service was not running then`, 'bad');
          continue;
        }
        due.push({ post, part });
      }
    }
    due.sort((a, b) => a.part.when.localeCompare(b.part.when) || ORDER[a.part.kind] - ORDER[b.part.kind]);
    return due[0] ?? null;
  }

  return {
    get busy() { return busy; },

    // The steps noted after line number `after`, and whether something is being published now.
    activity: (after = 0) => ({ busy, last: counter, lines: lines.filter((line) => line.n > after) }),

    // After a restart: whatever was in the middle of publishing may or may not have gone out.
    recover() {
      let touched = 0;
      for (const post of store.posts()) {
        for (const part of post.parts) {
          if (part.status !== 'publishing') continue;
          part.status = 'failed';
          part.error = 'The service stopped while this was being published. Check Instagram: if it is there, switch this part off; if not, post it again.';
          touched++;
        }
      }
      if (touched) store.save();
      return touched;
    },

    // Publishes everything that is due, one part after the other. Safe to call at any time.
    async tick() {
      if (busy) return;
      busy = true;
      try {
        for (let next = nextDue(); next; next = nextDue()) await publish(next.post, next.part);
      } finally {
        busy = false;
      }
    },
  };
}
