// The whole state is one small JSON file in the data folder: the posts (upcoming and history) and
// the scheduling preferences. It is written atomically (temporary file, then rename), so a power cut
// leaves either the old or the new version, never half of one.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLOCK } from './time.mjs';

// time: when a new post's carousel goes out; reelOffsetHours: how long after it the Reel (and Story) follows.
export const DEFAULT_SETTINGS = { time: '18:00', reelOffsetHours: 2 };
export const MAX_REEL_OFFSET_HOURS = 14 * 24;
const HISTORY_LIMIT = 5000;

export function createStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'posts.json');
  let state = { posts: [], settings: { ...DEFAULT_SETTINGS } };
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    const { reelOffsetDays, ...kept } = saved.settings ?? {};
    // Versions up to 0.2.0 counted this gap in days.
    if (kept.reelOffsetHours === undefined && Number.isInteger(reelOffsetDays)) kept.reelOffsetHours = reelOffsetDays * 24;
    state = { posts: saved.posts ?? [], settings: { ...DEFAULT_SETTINGS, ...kept } };
  }

  const save = () => {
    const done = state.posts.filter((p) => p.state === 'done');
    if (done.length > HISTORY_LIMIT) {
      const drop = new Set(done.slice(0, done.length - HISTORY_LIMIT).map((p) => p.id));
      state.posts = state.posts.filter((p) => !drop.has(p.id));
    }
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 1), { mode: 0o600 });
    renameSync(tmp, file);
  };

  return {
    posts: () => state.posts,
    get: (id) => state.posts.find((p) => p.id === id) ?? null,
    add(post) { state.posts.push(post); save(); return post; },
    remove(id) { state.posts = state.posts.filter((p) => p.id !== id); save(); },
    save,
    settings: () => ({ ...state.settings }),
    setSettings(changes) {
      const next = { ...state.settings };
      if (changes.time !== undefined) {
        if (!CLOCK.test(changes.time)) throw new RangeError('time must look like 18:00');
        next.time = changes.time;
      }
      if (changes.reelOffsetHours !== undefined) {
        if (!Number.isInteger(changes.reelOffsetHours) || changes.reelOffsetHours < 0 || changes.reelOffsetHours > MAX_REEL_OFFSET_HOURS) {
          throw new RangeError(`reelOffsetHours must be a whole number from 0 to ${MAX_REEL_OFFSET_HOURS}`);
        }
        next.reelOffsetHours = changes.reelOffsetHours;
      }
      state.settings = next;
      save();
      return { ...next };
    },
  };
}
