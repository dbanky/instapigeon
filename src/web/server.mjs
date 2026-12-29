// The web page and the API, on one port. See docs/api.md for the API.

import { createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readSync, closeSync, renameSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { ConfigError } from '../config.mjs';
import { InstagramError } from '../instagram.mjs';
import { videoSeconds } from '../mp4.mjs';
import { hashPassword } from '../password.mjs';
import { PostError, KINDS, addFile, checkFileName, editPart, editText, markModified, newPost, removeFile, reviseParts, schedulePost, setRole, view, viewFile } from '../posts.mjs';
import { mediaDirOf } from '../publisher.mjs';
import { stamp, timeZone } from '../time.mjs';
import { createGuard } from './auth.mjs';

const STATIC = join(dirname(fileURLToPath(import.meta.url)), 'static');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
};
// What the sign-in page needs before anybody is signed in.
const OPEN = new Set(['/signin.html', '/signin.js', '/style.css', '/theme.js', '/logo.svg']);
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
};

// How a call came in, for the note of a post's last change: the page signs in and sends its session
// cookie, a script sends the API token or the login with each call.
const viaOf = (how) => (how === 'session' ? 'web' : 'api');
// A post without that note: to see whether a call changed anything.
const contentOf = (post) => JSON.stringify({ ...post, modifiedAt: undefined, modifiedVia: undefined });

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const send = (res, status, body, headers = {}) => {
  const json = typeof body === 'object' && body !== null;
  res.writeHead(status, {
    ...SECURITY_HEADERS, 'Cache-Control': 'no-store',
    ...(body !== undefined && body !== '' && { 'Content-Type': json ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8' }),
    ...headers,
  });
  res.end(json ? JSON.stringify(body) : body);
};

async function readJson(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'The request is too large.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new HttpError(400, 'The request body must be a JSON object.'); }
}

// Is this really a JPEG, or an MP4 / MOV? Looks at the first bytes, not at the name.
function looksLike(path, type) {
  const head = Buffer.alloc(12);
  const fd = openSync(path, 'r');
  try { readSync(fd, head, 0, 12, 0); } finally { closeSync(fd); }
  return type === 'image' ? head[0] === 0xff && head[1] === 0xd8 : head.toString('latin1', 4, 8) === 'ftyp';
}

// `applyConfig(changes)` checks and saves changed settings and puts them in force (see ../runtime.mjs).
export function createWebServer({ config, store, publisher, instagram, publicFiles, auth, applyConfig, updates, version, log = console.log }) {
  const guard = createGuard();
  const cache = { account: null, folder: null, at: 0 };

  async function status(fresh) {
    if (fresh || Date.now() - cache.at > 5 * 60_000) {
      cache.at = Date.now();
      const [account, folder] = await Promise.all([
        instagram.account().then(
          async (a) => ({ ok: true, username: a.username, quota: await instagram.quota().catch(() => null) }),
          (e) => ({ ok: false, detail: e.message }),
        ),
        publicFiles.probe(),
      ]);
      Object.assign(cache, { account, folder });
    }
    return {
      version,
      now: stamp(),
      timeZone: timeZone(),
      account: cache.account,
      publicFolder: { ...cache.folder, baseUrl: config.publicBaseUrl },
      settings: store.settings(),
      lateLimitHours: config.lateLimitHours,
      apiToken: Boolean(config.apiToken),
      // Is a newer version out? { project, enabled, checked, newer: { version, url } | null, error }
      update: updates?.status() ?? null,
      // What still has to be done before the service can post, and before it is safe.
      setup: {
        defaultLogin: Boolean(config.web?.defaultLogin),
        instagram: Boolean(config.instagram?.token && config.instagram?.userId),
        publicFolder: Boolean(config.publicBaseUrl),
      },
      // The settings, without any secret: for those only whether they are set.
      config: {
        webUsername: config.web?.username ?? '',
        instagramUserId: config.instagram?.userId ?? '',
        instagramToken: Boolean(config.instagram?.token),
        publicBaseUrl: config.publicBaseUrl ?? '',
        timeZone: config.timeZone ?? '',
        locked: config.locked ?? [],
        problems: config.problems ?? [],
      },
    };
  }

  const TEXT_SETTINGS = ['webUsername', 'apiToken', 'instagramToken', 'instagramUserId', 'publicBaseUrl', 'timeZone'];

  // Changes the connection settings and the login. A secret that is not sent stays as it is; an
  // empty text removes a setting. Changing the login needs the current password.
  async function changeConfig(req, res, address, secure) {
    if (!applyConfig) throw new HttpError(404, 'There is no such address.');
    const body = await readJson(req, 20_000);
    const changes = {};
    for (const key of TEXT_SETTINGS) {
      if (body[key] === undefined) continue;
      if (typeof body[key] !== 'string') throw new HttpError(400, `${key} must be a text.`);
      changes[key] = body[key].trim();
    }
    const newName = changes.webUsername !== undefined && changes.webUsername !== config.web.username;
    if (changes.webUsername === '') throw new HttpError(400, 'The user name cannot be empty.');
    if (body.newPassword !== undefined || newName) {
      if (guard.blocked(address)) throw new HttpError(429, 'Too many wrong tries. Wait ten minutes.');
      if (!auth.matches(config.web.username, body.currentPassword ?? '')) {
        guard.wrong(address);
        throw new HttpError(403, 'The current password is wrong.');
      }
      if (body.newPassword !== undefined) {
        if (typeof body.newPassword !== 'string' || body.newPassword.length < 8) throw new HttpError(400, 'The new password needs at least 8 characters.');
        if (body.newPassword.length > 200) throw new HttpError(400, 'The new password is too long.');
        changes.webPasswordHash = hashPassword(body.newPassword);
      } else if (config.web.defaultLogin) {
        throw new HttpError(400, 'Choose a password together with the new user name.');
      }
    }
    if (!Object.keys(changes).length) throw new HttpError(400, 'Nothing to change.');
    applyConfig(changes);
    cache.at = 0;
    log(`settings changed on the page: ${Object.keys(changes).map((k) => (k === 'webPasswordHash' ? 'password' : k)).join(', ')}`);
    // The login may have changed, which ends every session: this one continues with a new cookie.
    return send(res, 200, { ok: true }, { 'Set-Cookie': auth.sessionCookie(secure) });
  }

  const postOr404 = (id) => {
    const post = store.get(id);
    if (!post) throw new HttpError(404, 'There is no such post.');
    return post;
  };

  // The files of a post changed: its parts follow, and what is no longer part of it leaves the disk.
  // `was` is the post as it was (contentOf): given, the change is noted only if there was one.
  function filesChanged(post, before, via, was) {
    const dir = mediaDirOf(config.dataDir, post.id);
    for (const { name } of before) if (!post.files.some((f) => f.name === name)) rmSync(join(dir, name), { force: true });
    reviseParts(post, { settings: store.settings() });
    if (was === undefined || contentOf(post) !== was) markModified(post, via);
    store.save();
  }

  // ?role=reel or ?role=story says what a video is; ?replace=1 lets it take the place of the video
  // that has this role now.
  async function upload(req, post, rawName, query, via) {
    const name = checkFileName(decodeURIComponent(rawName));
    const role = query.get('role') ?? undefined;
    const replace = ['1', 'true'].includes(query.get('replace'));
    const declared = Number(req.headers['content-length']);
    if (declared > config.maxUploadBytes) throw new HttpError(413, `Files may be at most ${config.maxUploadBytes / 1048576} MB.`);
    const dir = mediaDirOf(config.dataDir, post.id);
    mkdirSync(dir, { recursive: true });
    const partial = join(dir, `.${name}.part`);
    let size = 0;
    try {
      await pipeline(req, async function* (source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > config.maxUploadBytes) throw new HttpError(413, `Files may be at most ${config.maxUploadBytes / 1048576} MB.`);
          yield chunk;
        }
      }, createWriteStream(partial, { mode: 0o600 }));
      if (!size) throw new HttpError(400, 'The file is empty. Send the file as the request body.');
      const type = /\.jpe?g$/i.test(name) ? 'image' : 'video';
      if (!looksLike(partial, type)) throw new HttpError(400, `${name} is not a ${type === 'image' ? 'JPEG picture' : 'MP4 or MOV video'}.`);
      const before = [...post.files];
      const file = addFile(post, name, size, { role, replace });   // throws if the post can no longer change
      renameSync(partial, join(dir, name));
      if (type === 'video') file.seconds = videoSeconds(join(dir, name));
      filesChanged(post, before.filter((f) => f.name !== name), via);
      return viewFile(file);
    } catch (error) {
      rmSync(partial, { force: true });
      throw error;
    }
  }

  // `via`: how the call came in, 'web' or 'api'. Every call that changes a post notes it on the post.
  async function api(req, res, path, query, address, secure, via) {
    const method = req.method;
    let m;

    if (path === '/api/activity' && method === 'GET') return send(res, 200, publisher.activity(Number(query.get('after')) || 0));

    if (path === '/api/status' && method === 'GET') return send(res, 200, await status(query.get('fresh') === '1'));

    if (path === '/api/config' && method === 'PUT') return changeConfig(req, res, address, secure);

    if (path === '/api/settings' && method === 'PUT') {
      try { return send(res, 200, store.setSettings(await readJson(req))); } catch (e) {
        if (e instanceof RangeError) throw new HttpError(400, e.message);
        throw e;
      }
    }

    // Places to tag a post with, by name. Instagram's own search; what it refuses is said in its words.
    if (path === '/api/locations' && method === 'GET') {
      const q = (query.get('q') ?? '').trim();
      if (!q) throw new HttpError(400, 'Give the name of a place: /api/locations?q=Eiffel+Tower');
      if (q.length > 100) throw new HttpError(400, 'The name of the place is too long.');
      try { return send(res, 200, { locations: await instagram.locations(q) }); } catch (error) {
        if (error instanceof InstagramError) throw new HttpError(502, `Instagram did not answer the search: ${error.message}`);
        throw error;
      }
    }

    if (path === '/api/posts' && method === 'GET') {
      return send(res, 200, { posts: store.posts().map(view) });
    }
    if (path === '/api/posts' && method === 'POST') {
      return send(res, 201, view(store.add(markModified(newPost(await readJson(req)), via))));
    }

    if ((m = /^\/api\/posts\/([a-f0-9]{12})$/.exec(path))) {
      const post = postOr404(m[1]);
      if (method === 'GET') return send(res, 200, view(post));
      if (method === 'DELETE') {
        if (post.parts.some((p) => p.status === 'publishing')) throw new HttpError(409, 'A part of this post is being published right now.');
        rmSync(mediaDirOf(config.dataDir, post.id), { recursive: true, force: true });
        store.remove(post.id);
        return send(res, 204, '');
      }
      if (method === 'PATCH') {
        const changes = await readJson(req);
        const was = contentOf(post);
        try {
          editText(post, changes);
          for (const kind of KINDS) if (changes[kind] !== undefined) editPart(post, kind, changes[kind]);
        } finally {
          // Also when a later part of the call is refused: what came before it is done.
          if (contentOf(post) !== was) markModified(post, via);
        }
        store.save();
        return send(res, 200, view(post));
      }
    }

    if ((m = /^\/api\/posts\/([a-f0-9]{12})\/files\/([^/]+)$/.exec(path))) {
      const post = postOr404(m[1]);
      if (method === 'PUT') return send(res, 201, await upload(req, post, m[2], query, via));
      if (method === 'PATCH' || method === 'DELETE') {
        const name = checkFileName(decodeURIComponent(m[2]));
        if (!post.files.some((f) => f.name === name)) throw new HttpError(404, 'There is no such file.');
        const before = [...post.files];
        const was = contentOf(post);
        if (method === 'DELETE') removeFile(post, name);
        else {
          const { role } = await readJson(req);
          if (role === undefined) throw new HttpError(400, 'Nothing to change. Send { "role": "reel" } or { "role": "story" }.');
          setRole(post, name, role);
        }
        filesChanged(post, before, via, was);
        return send(res, 200, view(post));
      }
      if (method === 'GET') {
        const name = checkFileName(decodeURIComponent(m[2]));
        const file = join(mediaDirOf(config.dataDir, post.id), name);
        if (!post.files.some((f) => f.name === name) || !existsSync(file)) throw new HttpError(404, 'There is no such file.');
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': TYPES[extname(name).toLowerCase()], 'Content-Length': statSync(file).size, 'Cache-Control': 'private, max-age=3600' });
        return createReadStream(file).pipe(res);
      }
    }

    if ((m = /^\/api\/posts\/([a-f0-9]{12})\/schedule$/.exec(path)) && method === 'POST') {
      const post = postOr404(m[1]);
      schedulePost(post, await readJson(req), { settings: store.settings(), posts: store.posts() });
      markModified(post, via);
      store.save();
      return send(res, 200, view(post));
    }

    if ((m = /^\/api\/posts\/([a-f0-9]{12})\/(carousel|reel|story)\/publish$/.exec(path)) && method === 'POST') {
      const post = postOr404(m[1]);
      editPart(post, m[2], { enabled: true });
      editPart(post, m[2], { when: stamp() });
      markModified(post, via);   // asking for it is a change; the publishing that follows is not
      store.save();
      publisher.tick().catch((e) => log(`publishing failed unexpectedly: ${e.message}`));
      return send(res, 202, view(post));
    }

    throw new HttpError(404, 'There is no such address.');
  }

  function page(req, res, path) {
    const name = path === '/' ? '/index.html' : path;
    const file = join(STATIC, name);
    const type = TYPES[extname(name)];
    if (!type || name.includes('..') || !existsSync(file)) return send(res, 404, 'Not found');
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-cache' });
    createReadStream(file).pipe(res);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const address = req.socket.remoteAddress ?? '?';
    const secure = req.headers['x-forwarded-proto'] === 'https';

    if (path === '/healthz') return send(res, 200, { ok: true });

    if (path === '/api/signin' && req.method === 'POST') {
      if (guard.blocked(address)) return send(res, 429, { error: 'Too many wrong tries. Wait ten minutes.' });
      const { username, password } = await readJson(req, 10_000);
      if (!auth.matches(username, password)) {
        guard.wrong(address);
        return send(res, 401, { error: 'Wrong user name or password.' });
      }
      guard.right(address);
      return send(res, 200, { ok: true }, { 'Set-Cookie': auth.sessionCookie(secure) });
    }
    // The sign-in page tells a new owner the default login, for as long as it is in force.
    if (path === '/api/signin' && req.method === 'GET') return send(res, 200, { defaultLogin: Boolean(config.web?.defaultLogin) });
    if (path === '/api/signout' && req.method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie() });

    const isApi = path.startsWith('/api/');
    if (!isApi && OPEN.has(path)) return page(req, res, path);

    const how = auth.check(req);
    if (how === 'wrong') {
      if (guard.blocked(address)) return send(res, 429, { error: 'Too many wrong tries. Wait ten minutes.' });
      guard.wrong(address);
    }
    if (how === 'wrong' || how === 'none') {
      if (isApi) return send(res, 401, { error: 'Sign in, or send the API token: "Authorization: Bearer <apiToken>".' }, { 'WWW-Authenticate': 'Bearer' });
      return send(res, 302, '', { Location: '/signin.html' });
    }

    if (isApi) return api(req, res, path, url.searchParams, address, secure, viaOf(how));
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    return page(req, res, path);
  }

  return createServer((req, res) => {
    handle(req, res).catch((error) => {
      const status = error instanceof HttpError ? error.status : error instanceof PostError || error instanceof ConfigError ? 400 : error instanceof URIError ? 400 : 500;
      if (status === 500) log(`request failed: ${req.method} ${req.url?.split('?')[0]}: ${error.stack ?? error.message}`);
      if (res.headersSent) return res.destroy();
      send(res, status, { error: status === 500 ? 'Something went wrong in the service. See its log.' : error.message });
    });
  });
}
