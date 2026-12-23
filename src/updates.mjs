// Is a newer version out? Asks GitHub for the project's releases now and then, so the page can say
// so at the bottom. Only the version number of this installation is sent (as the user agent).
// "checkForUpdates": false in config.json turns it off: then no request leaves the service.

export const PROJECT_URL = 'https://github.com/dbanky/instapigeon';
const RELEASES_API = 'https://api.github.com/repos/dbanky/instapigeon/releases?per_page=30';
const EVERY_MS = 6 * 3600 * 1000;

// "v0.4.0-beta.1" -> { core: [0, 4, 0], pre: ['beta', 1] }; null if it is not a version.
export function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(text).trim());
  if (!m) return null;
  return { core: m.slice(1, 4).map(Number), pre: m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : null };
}

// Semantic Versioning order: below 0 if a is older than b, 0 if equal, above 0 if newer.
export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (!x.pre || !y.pre) return (x.pre ? -1 : 0) - (y.pre ? -1 : 0);   // a release is newer than its betas
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    if (p === q) continue;
    if (typeof p !== typeof q) return typeof p === 'number' ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

// The newest release (as GitHub lists them) that is newer than `current`, or null. Someone running
// a beta is also offered newer betas; everybody else only finished releases.
export function newerRelease(releases, current) {
  const onBeta = Boolean(parseVersion(current)?.pre);
  const newer = releases
    .filter((r) => !r.draft && (onBeta || !r.prerelease) && parseVersion(r.tag_name) && compareVersions(r.tag_name, current) > 0)
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name))[0];
  return newer ? { version: newer.tag_name.replace(/^v/, ''), url: newer.html_url, prerelease: Boolean(newer.prerelease) } : null;
}

export function createUpdateCheck({ current, enabled = true, fetch = globalThis.fetch, log = () => {} }) {
  const state = { project: PROJECT_URL, enabled, checked: false, newer: null, error: null };
  let announced = null;

  async function check() {
    try {
      const response = await fetch(RELEASES_API, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': `instapigeon/${current}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      Object.assign(state, { checked: true, error: null, newer: newerRelease(await response.json(), current) });
      if (state.newer && state.newer.version !== announced) {
        announced = state.newer.version;
        log(`Version ${state.newer.version} is available (this is ${current}): ${state.newer.url}`);
      }
    } catch (error) {
      state.error = error.message;   // the last known answer stays
    }
  }

  return {
    status: () => ({ ...state }),
    check,
    start() {
      if (!enabled) return;
      check();
      setInterval(check, EVERY_MS).unref();
    },
  };
}
