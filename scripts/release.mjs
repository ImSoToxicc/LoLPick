// Publishes the version of package.json: pushes the tag v<version>, waits for GitHub Actions
// (.github/workflows/release.yml) to build and publish it, then checks what a visitor downloads.
//
//   npm run release -- <notes.md>      publish (the notes become the release description)
//   npm run release -- --verify        only check the published release of this version
//
// Before: version bumped in package.json, version badge updated in both READMEs, everything
// committed and pushed. No GitHub token is needed: the push uses git, the checks are anonymous.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'ImSoToxicc/LoLPick-releases';
const API = `https://api.github.com/repos/${REPO}`;
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const TAG = `v${version}`;

const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();
const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};
const ok = (msg) => console.log(`✓ ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(url) {
  const r = await fetch(API + url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'lolpick-release' } });
  if (!r.ok) fail(`GitHub ${url} → ${r.status}`);
  return r.json();
}

// What someone without a GitHub account gets: the latest release, its file and its attestation.
async function verify() {
  const latest = await api('/releases/latest');
  if (latest.tag_name !== TAG) fail(`latest release is ${latest.tag_name}, expected ${TAG}`);
  const dl = await fetch(`https://github.com/${REPO}/releases/latest/download/LoLPick.exe`);
  if (!dl.ok) fail(`download link: HTTP ${dl.status}`);
  const exe = Buffer.from(await dl.arrayBuffer());
  const digest = `sha256:${crypto.createHash('sha256').update(exe).digest('hex')}`;
  const asset = latest.assets.find((a) => a.name === 'LoLPick.exe');
  if (asset?.digest !== digest) fail(`downloaded file does not match the release (${digest})`);
  ok(`download link → ${TAG} (${exe.length} bytes, ${digest})`);
  const { attestations } = await api(`/attestations/${digest}`);
  if (!attestations?.length) fail('no build attestation for this file');
  ok('build attestation found');
}

// The release workflow takes a few minutes; the anonymous API allows 60 requests an hour.
async function waitForBuild(sha) {
  console.log('Waiting for GitHub Actions…');
  for (const deadline = Date.now() + 25 * 60000; Date.now() < deadline; ) {
    await sleep(30000);
    const run = (await api(`/actions/runs?head_sha=${sha}&event=push`)).workflow_runs.find((r) => r.name === 'release' && r.head_branch === TAG);
    if (run?.status !== 'completed') continue;
    if (run.conclusion !== 'success') fail(`build ${run.conclusion}: ${run.html_url}`);
    return ok(`built and published by GitHub Actions: ${run.html_url}`);
  }
  fail(`no result after 25 minutes: https://github.com/${REPO}/actions`);
}

const arg = process.argv[2];
if (arg === '--verify') {
  await verify();
  process.exit(0);
}

// --- Checks before publishing ---
if (!arg) fail('usage: npm run release -- <notes.md>');
const notes = path.resolve(arg);
if (!fs.readFileSync(notes, 'utf8').trim()) fail('empty notes');
if (git('status', '--porcelain')) fail('uncommitted changes');
if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('not on the main branch');
git('fetch', '-q', '--tags', 'origin', 'main');
const head = git('rev-parse', 'HEAD');
if (head !== git('rev-parse', 'origin/main')) fail('main is not pushed (or not up to date)');
for (const readme of ['README.md', 'README.fr.md']) {
  if (!fs.readFileSync(path.join(ROOT, readme), 'utf8').includes(`badge/version-${TAG}-`)) fail(`${readme}: version badge is not ${TAG}`);
}
if (git('tag', '-l', TAG)) fail(`tag ${TAG} already exists`);

// --- Publication ---
git('tag', '-a', TAG, '--cleanup=verbatim', '-F', notes);
git('push', '-q', 'origin', TAG);
ok(`tag ${TAG} pushed`);
await waitForBuild(head);
await verify();
console.log(`\nLoLPick ${version} released.`);
