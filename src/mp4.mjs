// Reads the length of an MP4 or MOV video from its header (the `mvhd` box inside `moov`), without
// any external program. Returns seconds, or null when the file does not say.

import { closeSync, openSync, readSync } from 'node:fs';

export function videoSeconds(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const moov = findBox(fd, 0, Infinity, 'moov');
    if (!moov) return null;
    const mvhd = findBox(fd, moov.start, moov.end, 'mvhd');
    if (!mvhd) return null;
    const body = Buffer.alloc(32);
    if (readSync(fd, body, 0, 32, mvhd.start) < 32) return null;
    const version = body[0];
    const timescale = version === 1 ? body.readUInt32BE(20) : body.readUInt32BE(12);
    const duration = version === 1 ? Number(body.readBigUInt64BE(24)) : body.readUInt32BE(16);
    if (!timescale || !Number.isFinite(duration)) return null;
    return Math.round((duration / timescale) * 10) / 10;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Walks the boxes between `from` and `to`; returns where the content of the named box starts and ends.
function findBox(fd, from, to, name) {
  const head = Buffer.alloc(16);
  let at = from;
  for (let i = 0; i < 10_000 && at < to; i++) {
    if (readSync(fd, head, 0, 16, at) < 8) return null;
    let size = head.readUInt32BE(0);
    let headerSize = 8;
    if (size === 1) { size = Number(head.readBigUInt64BE(8)); headerSize = 16; }
    if (head.toString('latin1', 4, 8) === name) return { start: at + headerSize, end: size === 0 ? to : at + size };
    if (size === 0 || size < headerSize) return null;   // "to the end of the file", or broken
    at += size;
  }
  return null;
}
