// One-click update, with a simulated GitHub: nothing is downloaded from the Internet.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanUpdate, downloadUpdate, isNewer, latestRelease, swapBack, swapIn } from '../server/update.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lolpick-'));
after(() => fs.rmSync(dir, { recursive: true }));
const exe = path.join(dir, 'LoLPick.exe');
const read = (file) => fs.readFileSync(file, 'utf8');
const NEW = Buffer.from('new version '.repeat(50000));
const release = { version: '9.9.9', sha256: crypto.createHash('sha256').update(NEW).digest('hex'), size: NEW.length };
const answer = (body, status = 200) => (globalThis.fetch = async () => new Response(body, { status }));
beforeEach(() => {
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
  fs.writeFileSync(exe, 'old version');
});

test('versions are compared as numbers', () => {
  assert.ok(isNewer('1.10.0', '1.9.9') && isNewer('2.0.0', '1.9.9'));
  assert.ok(!isNewer('1.6.0', '1.6.0') && !isNewer('1.5.9', '1.6.0'));
});

test('the latest release is only accepted in the expected form', async () => {
  const assets = [{ name: 'LoLPick.exe', size: 5, digest: `sha256:${release.sha256}` }];
  answer(JSON.stringify({ tag_name: 'v1.7.0', assets }));
  assert.deepEqual(await latestRelease(), { version: '1.7.0', sha256: release.sha256, size: 5 });
  answer(JSON.stringify({ tag_name: 'v1.7.0/../x', assets }));
  await assert.rejects(latestRelease());
});

test('download, swap, then clean up', async () => {
  answer(NEW);
  const progress = [];
  const file = await downloadUpdate(release, exe, (p) => progress.push(p));
  assert.equal(progress.at(-1), 100);
  swapIn(file, exe);
  assert.deepEqual([fs.readFileSync(exe).equals(NEW), read(`${exe}.old`)], [true, 'old version']);
  cleanUpdate(exe);
  assert.deepEqual(fs.readdirSync(dir), ['LoLPick.exe']);
});

test('a new version that does not start gives its place back', async () => {
  answer(NEW);
  swapIn(await downloadUpdate(release, exe), exe);
  swapBack(exe);
  assert.equal(read(exe), 'old version');
  assert.deepEqual(fs.readdirSync(dir), ['LoLPick.exe']);
});

const refused = {
  'modified file': [() => answer(Buffer.from(NEW).fill('x', 0, 1))],
  'truncated file': [() => answer(NEW.subarray(1))],
  'file too large': [() => answer(Buffer.concat([NEW, NEW]))],
  'error page': [() => answer('Not Found', 404)],
  'connection lost': [() => (globalThis.fetch = async () => { throw new Error('offline'); })],
  'release without a digest': [() => answer(NEW), { sha256: undefined }],
};
for (const [name, [github, over]] of Object.entries(refused)) {
  test(`refused, nothing touched: ${name}`, async () => {
    github();
    await assert.rejects(downloadUpdate({ ...release, ...over }, exe));
    assert.equal(read(exe), 'old version');
    assert.deepEqual(fs.readdirSync(dir), ['LoLPick.exe']);
  });
}
