// Shared by the tests: a temporary world (data folder, public folder) and a pretend Instagram.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
export const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(64, 2)]);

export function folders() {
  const root = mkdtempSync(join(tmpdir(), 'instapigeon-test-'));
  const dataDir = join(root, 'data');
  const publicDir = join(root, 'public');
  mkdirSync(dataDir); mkdirSync(publicDir);
  return { root, dataDir, publicDir };
}

export function putMedia(dataDir, postId, names) {
  const dir = join(dataDir, 'media', postId);
  mkdirSync(dir, { recursive: true });
  for (const name of names) writeFileSync(join(dir, name), /\.jpe?g$/i.test(name) ? JPEG : MP4);
}

// Remembers every call; `fail` makes one method throw (always, or when its function returns an
// error for the arguments); `states` are answered in turn by state().
export function fakeInstagram({ fail = {}, states = [] } = {}) {
  const calls = [];
  let n = 0;
  const record = (name, value) => async (args) => {
    calls.push({ name, args });
    const problem = typeof fail[name] === 'function' ? fail[name](args) : fail[name];
    if (problem) throw problem;
    return typeof value === 'function' ? value(args) : value;
  };
  return {
    calls,
    account: record('account', { id: '111', username: 'tester' }),
    quota: record('quota', { used: 1, limit: 100 }),
    picture: record('picture', () => `pic${++n}`),
    carousel: record('carousel', () => `car${++n}`),
    reel: record('reel', () => `reel${++n}`),
    story: record('story', () => `story${++n}`),
    state: record('state', () => states.shift() ?? { code: 'FINISHED', detail: '' }),
    publish: record('publish', (id) => `media-of-${id}`),
    link: record('link', (id) => `https://instagram.test/${id}`),
    locations: record('locations', (query) => [{ id: '4242', name: `${query} (the place)`, where: 'Somewhere, Country', link: '', verified: true }]),
  };
}
