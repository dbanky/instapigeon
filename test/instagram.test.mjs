import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InstagramError, createInstagram } from '../src/instagram.mjs';

const TOKEN = 'test-token-value';

// A fetch that records what was asked and answers from a list.
function fakeFetch(answers) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method ?? 'GET', body: options.body ? Object.fromEntries(options.body) : null });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return { ok: answer.status === undefined || answer.status < 400, status: answer.status ?? 200, json: async () => answer.body };
  };
  return { fetch, calls };
}

const client = (answers) => {
  const fake = fakeFetch(answers);
  return { ...fake, instagram: createInstagram({ token: TOKEN, userId: '111', apiBase: 'https://graph.test/v1', fetch: fake.fetch }) };
};

test('a carousel picture, the carousel, and publishing send the right fields', async () => {
  const { instagram, calls } = client([{ body: { id: 'c1' } }, { body: { id: 'car' } }, { body: { id: 'm1' } }]);
  assert.equal(await instagram.picture({ url: 'https://x/1.jpg', alt: 'A red bicycle', inCarousel: true }), 'c1');
  assert.equal(await instagram.carousel({ children: ['c1', 'c2'], caption: 'Hello' }), 'car');
  assert.equal(await instagram.publish('car'), 'm1');
  assert.deepEqual(calls[0], { url: 'https://graph.test/v1/111/media', method: 'POST', body: { image_url: 'https://x/1.jpg', alt_text: 'A red bicycle', is_carousel_item: 'true', access_token: TOKEN } });
  assert.deepEqual(calls[1].body, { media_type: 'CAROUSEL', children: 'c1,c2', caption: 'Hello', access_token: TOKEN });
  assert.deepEqual(calls[2], { url: 'https://graph.test/v1/111/media_publish', method: 'POST', body: { creation_id: 'car', access_token: TOKEN } });
});

test('a single photo carries the caption; reels and stories use their own media types', async () => {
  const { instagram, calls } = client([{ body: { id: 'a' } }, { body: { id: 'b' } }, { body: { id: 'c' } }, { body: { id: 'd' } }]);
  await instagram.picture({ url: 'https://x/1.jpg', caption: 'Solo' });
  await instagram.reel({ url: 'https://x/r.mp4', caption: 'Reel' });
  await instagram.story({ url: 'https://x/r.mp4', video: true });
  await instagram.story({ url: 'https://x/1.jpg', video: false });
  assert.deepEqual(calls[0].body, { image_url: 'https://x/1.jpg', caption: 'Solo', access_token: TOKEN });
  assert.deepEqual(calls[1].body, { media_type: 'REELS', video_url: 'https://x/r.mp4', caption: 'Reel', share_to_feed: 'true', access_token: TOKEN });
  assert.deepEqual(calls[2].body, { media_type: 'STORIES', video_url: 'https://x/r.mp4', access_token: TOKEN });
  assert.deepEqual(calls[3].body, { media_type: 'STORIES', image_url: 'https://x/1.jpg', access_token: TOKEN });
});

test('account, quota, state and link read what Instagram answers', async () => {
  const { instagram, calls } = client([
    { body: { id: '111', username: 'someone' } },
    { body: { data: [{ quota_usage: 3, config: { quota_total: 100 } }] } },
    { body: { status_code: 'IN_PROGRESS', status: 'In Progress' } },
    { body: { permalink: 'https://instagram.test/p/1' } },
    { status: 400, body: { error: { message: 'no permalink' } } },
  ]);
  assert.equal((await instagram.account()).username, 'someone');
  assert.deepEqual(await instagram.quota(), { used: 3, limit: 100 });
  assert.deepEqual(await instagram.state('c1'), { code: 'IN_PROGRESS', detail: 'In Progress' });
  assert.equal(await instagram.link('m1'), 'https://instagram.test/p/1');
  assert.equal(await instagram.link('m2'), '', 'a missing link is not an error');
  assert.match(calls[0].url, /^https:\/\/graph\.test\/v1\/111\?fields=id%2Cusername&access_token=/);
});

test('errors carry Instagram\'s message and never the token', async () => {
  const { instagram } = client([
    { status: 400, body: { error: { message: `Invalid token ${TOKEN}`, code: 190 } } },
    Object.assign(new Error('fetch failed'), { cause: new Error(`connect ECONNREFUSED ?access_token=${TOKEN}`) }),
    { status: 503, body: null },
  ]);
  await assert.rejects(instagram.account(), (e) => e instanceof InstagramError && e.code === 190 && !e.message.includes(TOKEN) && e.message.includes('[token]'));
  await assert.rejects(instagram.account(), (e) => e.retryable && !e.message.includes(TOKEN) && /could not be reached/.test(e.message));
  await assert.rejects(instagram.account(), (e) => e.retryable && /HTTP 503/.test(e.message));
});

test('a location goes on the photo, the carousel and the Reel, never on a carousel picture or a Story', async () => {
  const { instagram, calls } = client(Array.from({ length: 5 }, (_, i) => ({ body: { id: `c${i}` } })));
  await instagram.picture({ url: 'https://x/1.jpg', caption: 'Solo', locationId: '4242' });
  await instagram.picture({ url: 'https://x/1.jpg', inCarousel: true, locationId: '4242' });
  await instagram.carousel({ children: ['c1', 'c2'], caption: 'Hello', locationId: '4242' });
  await instagram.reel({ url: 'https://x/r.mp4', caption: 'Reel', locationId: '4242' });
  await instagram.story({ url: 'https://x/r.mp4', video: true, locationId: '4242' });
  assert.deepEqual(calls.map((c) => c.body.location_id), ['4242', undefined, '4242', '4242', undefined]);
});

test('the place search returns only Pages that have a location, with a readable address', async () => {
  const { instagram, calls } = client([{ body: { data: [
    { id: '1', name: 'Old Lighthouse', link: 'https://facebook.test/1', verification_status: 'blue_verified', location: { city: 'Harbour Town', country: 'Norway', latitude: 1, longitude: 2 } },
    { id: '2', name: 'Old Lighthouse Fans' },
    { id: 3, name: 'Old Lighthouse Café', verification_status: 'not_verified', location: { street: '1 Quay Road', city: 'Harbour Town' } },
  ] } }]);
  assert.deepEqual(await instagram.locations('Old Lighthouse'), [
    { id: '1', name: 'Old Lighthouse', where: 'Harbour Town, Norway', link: 'https://facebook.test/1', verified: true },
    { id: '3', name: 'Old Lighthouse Café', where: '1 Quay Road, Harbour Town', link: '', verified: false },
  ]);
  assert.match(calls[0].url, /^https:\/\/graph\.test\/v1\/pages\/search\?q=Old\+Lighthouse&fields=id%2Cname%2Clocation%2Clink%2Cverification_status&access_token=/);
});
