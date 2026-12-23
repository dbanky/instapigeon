import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { videoSeconds } from '../src/mp4.mjs';

const box = (name, body) => { const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length); head.write(name, 4, 'latin1'); return Buffer.concat([head, body]); };
function mvhd(version, timescale, duration) {
  const body = Buffer.alloc(version === 1 ? 32 : 20);
  body[0] = version;
  if (version === 1) { body.writeUInt32BE(timescale, 20); body.writeBigUInt64BE(BigInt(duration), 24); }
  else { body.writeUInt32BE(timescale, 12); body.writeUInt32BE(duration, 16); }
  return box('mvhd', Buffer.concat([body, Buffer.alloc(80)]));
}
const dir = mkdtempSync(join(tmpdir(), 'instapigeon-mp4-'));
const file = (name, ...parts) => { const path = join(dir, name); writeFileSync(path, Buffer.concat(parts)); return path; };

test('the length is read from the header, wherever the moov box sits', () => {
  const ftyp = box('ftyp', Buffer.from('mp42\0\0\0\0'));
  assert.equal(videoSeconds(file('a.mp4', ftyp, box('moov', mvhd(0, 1000, 55500)), box('mdat', Buffer.alloc(100)))), 55.5);
  assert.equal(videoSeconds(file('b.mp4', ftyp, box('mdat', Buffer.alloc(500)), box('moov', Buffer.concat([box('udta', Buffer.alloc(12)), mvhd(1, 600, 39480)])))), 65.8);
});

test('a file without a readable header gives null, never an error', () => {
  assert.equal(videoSeconds(file('c.mp4', box('ftyp', Buffer.alloc(8)), box('mdat', Buffer.alloc(40)))), null);
  assert.equal(videoSeconds(file('d.mp4', Buffer.from('not a video at all'))), null);
  assert.equal(videoSeconds(join(dir, 'missing.mp4')), null);
});
