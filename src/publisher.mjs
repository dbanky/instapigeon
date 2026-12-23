// Publishes parts when their time has come, one at a time.
//
// A part is never posted twice: before anything is sent it is saved as "publishing", and if the
// service stops in the middle, the next start marks it as failed and asks you to look at Instagram
// first, instead of trying again by itself.

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { InstagramError } from './instagram.mjs';
import { isFinished } from './posts.mjs';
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
  const note = (text, level = 'info') => {
    lines.push({ n: ++counter, at: new Date().toISOString(), level, text });
    if (lines.length > 300) lines.shift();
  };

  // Waits until Instagram has downloaded and processed a container.
  async function ready(containerId, what) {
    const started = Date.now();
    const deadline = started + processingTimeoutMs;
    for (;;) {
      const { code, detail } = await instagram.state(containerId);
      note(`Instagram, ${what} ${containerId}: ${code}${detail && detail !== code ? ` (${detail})` : ''} after ${Math.round((Date.now() - started) / 1000)} s`);
      if (code === 'FINISHED' || code === 'PUBLISHED') return;
      if (code === 'ERROR' || code === 'EXPIRED') throw new InstagramError(`Instagram could not process the ${what}: ${detail || code}`);
      if (Date.now() > deadline) throw new InstagramError(`Instagram was still processing the ${what} after ${Math.round(processingTimeoutMs / 60_000)} minutes.`);
      await sleep(pollMs);
    }
  }

  async function send(post, part, urls) {
    const altOf = (name) => post.files.find((f) => f.name === name)?.alt ?? '';
    let containerId;
    if (part.kind === 'carousel' && urls.length > 1) {
      const children = [];
      for (const [i, url] of urls.entries()) {
        note(`asking Instagram to fetch picture ${i + 1} of ${urls.length}: ${part.files[i]}`);
        children.push(await instagram.picture({ url, alt: altOf(part.files[i]), inCarousel: true }));
      }
      for (const child of children) await ready(child, 'picture');
      note(`putting the ${children.length} pictures together as a carousel`);
      containerId = await instagram.carousel({ children, caption: post.caption });
    } else if (part.kind === 'carousel') {
      note(`asking Instagram to fetch the picture: ${part.files[0]}`);
      containerId = await instagram.picture({ url: urls[0], alt: altOf(part.files[0]), caption: post.caption });
    } else if (part.kind === 'reel') {
      note(`asking Instagram to fetch the video for the Reel: ${part.files[0]}`);
      containerId = await instagram.reel({ url: urls[0], caption: post.caption });
    } else {
      note(`asking Instagram to fetch the Story: ${part.files[0]}`);
      containerId = await instagram.story({ url: urls[0], video: /\.(mp4|mov)$/i.test(part.files[0]) });
    }
    await ready(containerId, part.kind);
    note(`telling Instagram to publish ${containerId}`);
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
    note(`${post.title} · ${part.kind}: starting (planned for ${part.when.replace('T', ' ')})`, 'start');
    try {
      exposed = publicFiles.expose(mediaDirOf(dataDir, post.id), part.files);
      note(`copied ${part.files.length} file${part.files.length === 1 ? '' : 's'} to the public folder: ${exposed.urls[0].slice(0, exposed.urls[0].lastIndexOf('/') + 1)}`);
      const { mediaId, link } = await send(post, part, exposed.urls);
      Object.assign(part, { status: 'published', publishedAt: now().toISOString(), mediaId, link });
      log(`published: ${post.title} / ${part.kind}${link ? ' ' + link : ''}`);
      note(`published in ${Math.round((Date.now() - started) / 1000)} s${link ? `: ${link}` : ''}`, 'ok');
      finish(post);
      if (post.state === 'done') note('every part of this post is out: its pictures and video were deleted from the service');
    } catch (error) {
      part.status = 'failed';
      part.error = error instanceof InstagramError ? error.message : `Unexpected problem: ${error.message}`;
      log(`FAILED: ${post.title} / ${part.kind}: ${part.error}`);
      note(`FAILED: ${part.error}`, 'bad');
    } finally {
      publicFiles.remove(exposed?.folder);
      if (exposed) note('removed the copy from the public folder');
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
          note(`${post.title} · ${part.kind}: missed, it was due at ${part.when.replace('T', ' ')}`, 'bad');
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
