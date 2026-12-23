// Refuses to pass when something that looks like a credential, or a file that usually holds one,
// is about to be committed. Runs in `npm run check`, in the pre-commit hook (.githooks/pre-commit)
// and in CI. It reads the files git would commit: tracked files plus new ones that are not ignored.
//
//   node scripts/check-secrets.mjs            every file git knows about or would add
//   node scripts/check-secrets.mjs --staged   only what is staged for the next commit

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
const staged = process.argv.includes('--staged');
const files = staged
  ? git('diff', '--cached', '--name-only', '--diff-filter=ACMR')
  : [...new Set([...git('ls-files'), ...git('ls-files', '--others', '--exclude-standard')])];

// File names that should never be in the repository.
const FORBIDDEN_NAMES = [
  /^\.env(\..+)?$/, /\.pem$/, /\.key$/, /\.p12$/, /^secrets/i, /^posts\.json$/, /^id_(rsa|ed25519)/,
];
const ALLOWED_NAMES = new Set(['.env.example']);

// What a real credential looks like. Each pattern is long enough not to match prose or test values.
const PATTERNS = [
  ['Meta / Instagram access token', /\bEAA[A-Za-z0-9]{60,}/],
  ['Instagram login token', /\bIG[A-Za-z0-9_-]{80,}/],
  ['access_token value', /access_token=[A-Za-z0-9_-]{40,}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ['Docker Hub token', /\bdckr_pat_[A-Za-z0-9_-]{20,}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[A-Z0-9]{16}\b/],
];

const problems = [];
for (const file of files) {
  const name = basename(file);
  if (!ALLOWED_NAMES.has(name) && FORBIDDEN_NAMES.some((p) => p.test(name))) {
    problems.push(`${file}: this kind of file holds credentials or private data`);
    continue;
  }
  let text;
  try {
    if (statSync(file).size > 2_000_000) { problems.push(`${file}: larger than 2 MB (media or data?)`); continue; }
    text = readFileSync(file, 'utf8');
  } catch { continue; }   // deleted in the working tree
  text.split('\n').forEach((line, i) => {
    for (const [what, pattern] of PATTERNS) {
      if (pattern.test(line)) problems.push(`${file}:${i + 1}: looks like a ${what}`);
    }
  });
}

if (problems.length) {
  console.error('Secrets check FAILED. Nothing may be committed until this is clean:\n');
  for (const p of problems) console.error('  ' + p);
  console.error('\nRemove the value, or add the file to .gitignore. If a token was ever committed or pushed, revoke it.');
  process.exit(1);
}
console.log(`Secrets check passed (${files.length} files${staged ? ', staged' : ''}).`);
