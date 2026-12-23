// The public folder is a folder you mount that your web server already shows to the internet.
// Instagram does not accept uploads: it downloads each picture and video from a public address. So a
// file is copied here only for the minutes its part is being published, under a long random folder
// name nobody can guess, and removed again as soon as Instagram has it.
//
// The service only ever touches the folders it made itself (they start with PREFIX).

import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PREFIX = 'instapigeon-';

export function createPublicFiles({ publicDir, publicBaseUrl, fetch = globalThis.fetch }) {
  const urlOf = (folder, name) => `${publicBaseUrl}/${folder}/${encodeURIComponent(name)}`;

  return {
    // Copies the files out and returns { folder, urls } with one public address per file, in order.
    expose(sourceDir, names) {
      const folder = PREFIX + randomBytes(16).toString('hex');
      const target = join(publicDir, folder);
      mkdirSync(target, { recursive: true });
      for (const name of names) copyFileSync(join(sourceDir, name), join(target, name));
      return { folder, urls: names.map((name) => urlOf(folder, name)) };
    },

    remove(folder) {
      if (folder?.startsWith(PREFIX)) rmSync(join(publicDir, folder), { recursive: true, force: true });
    },

    // Left behind by a crash or power cut: everything of ours older than maxAgeMs.
    sweep(maxAgeMs = 3_600_000, now = Date.now()) {
      if (!existsSync(publicDir)) return 0;
      let removed = 0;
      for (const name of readdirSync(publicDir)) {
        if (!name.startsWith(PREFIX)) continue;
        const path = join(publicDir, name);
        if (now - statSync(path).mtimeMs > maxAgeMs) { rmSync(path, { recursive: true, force: true }); removed++; }
      }
      return removed;
    },

    // Can the service write to the folder, and does the same file come back from the public address?
    // { ok, detail }. "ok: null" means the folder works but the address could not be tried from here
    // (many home routers do not let a device reach its own public address).
    async probe() {
      const folder = PREFIX + 'check-' + randomBytes(8).toString('hex');
      const content = randomBytes(16).toString('hex');
      try {
        mkdirSync(join(publicDir, folder), { recursive: true });
        writeFileSync(join(publicDir, folder, 'check.txt'), content);
      } catch (error) {
        return { ok: false, detail: `The public folder is not writable: ${error.code ?? error.message}` };
      }
      try {
        const response = await fetch(urlOf(folder, 'check.txt'), { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
        if (!response.ok) return { ok: false, detail: `The public address answered ${response.status} for a file that is in the folder.` };
        const body = (await response.text()).trim();
        return body === content
          ? { ok: true, detail: 'Files in the public folder are reachable from the internet address.' }
          : { ok: false, detail: 'The public address returned something else than the file in the folder.' };
      } catch (error) {
        return { ok: null, detail: `The folder is writable, but the public address could not be reached from the service itself (${error.cause?.code ?? error.name}). Instagram may still reach it.` };
      } finally {
        rmSync(join(publicDir, folder), { recursive: true, force: true });
      }
    },
  };
}
