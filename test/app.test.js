// The real program: node --test runs it from the sources; with LOLPICK_EXE, the built exe is tested
// too (this is what GitHub Actions does before publishing). Skipped until `npm run build` has been
// run once: without the native program, LoLPick would open browser windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { ROOT, answers, freePort, request, run, sleep, until } from './helpers.js';

const NATIVE = path.join(ROOT, 'native/window/target/release/lolpick-window.exe');
const EXE = process.env.LOLPICK_EXE && path.resolve(ROOT, process.env.LOLPICK_EXE);
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const BACKGROUND = ['--mock', '--app', '--background'];
const up = (port) => until(() => answers(port), Boolean, 15000);
const quit = async (port, child) => {
  await request(port, '/api/quit', { method: 'POST' });
  assert.equal(await Promise.race([child.ended, sleep(8000)]), 0, 'exit code');
};

test('one instance only, stopped properly', { skip: !fs.existsSync(NATIVE) }, async () => {
  const port = await freePort();
  const both = [run(port, BACKGROUND), run(port, BACKGROUND)];
  await up(port);
  const second = await Promise.race(both.map((c) => c.ended.then((code) => [c, code])));
  assert.equal(second[1], 0);
  await quit(port, both.find((c) => c !== second[0]));
});

test('port used by another program: the next one is taken', { skip: !fs.existsSync(NATIVE) }, async (t) => {
  const port = await freePort();
  const other = http.createServer((req, res) => res.end('other')).listen(port, '127.0.0.1');
  t.after(() => other.close());
  const child = run(port, BACKGROUND);
  await up(port + 1);
  await quit(port + 1, child);
});

test('the built exe starts, serves its pages and stops', { skip: !EXE }, async (t) => {
  const LOCALAPPDATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lolpick-'));
  t.after(() => fs.rmSync(LOCALAPPDATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const port = await freePort();
  const child = run(port, ['--mock', '--background'], { exe: EXE, script: [], env: { LOCALAPPDATA } });
  await up(port);
  assert.equal((await request(port, '/api/state')).json().app.version, version);
  for (const file of fs.readdirSync(path.join(ROOT, 'public'))) {
    if (file === 'index.html') continue; // the PC gets its own page instead
    assert.ok((await request(port, `/${file}`)).body.equals(fs.readFileSync(path.join(ROOT, 'public', file))), file);
  }
  const log = () => fs.readFileSync(path.join(LOCALAPPDATA, 'LoLPick', 'lolpick.log'), 'utf8');
  await until(log, (l) => l.includes('[tray] icône affichée'), 10000);
  await quit(port, child);
  assert.doesNotMatch(log(), /\[(exception|rejet|erreur)\]/);
});
