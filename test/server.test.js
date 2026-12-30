// The HTTP server: who may talk to it, what it reveals, how pages are cached.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { isLanAddress, lanInterfaces } from '../server/lan.js';
import { ROOT, startDemo } from './helpers.js';

let demo;
before(async () => (demo = await startDemo()));
after(() => demo.stop());
const status = async (p, options) => (await demo.get(p, options)).status;

test('local network addresses only', () => {
  for (const a of ['192.168.1.20', '10.1.2.3', '172.16.0.1', '172.31.255.254', '100.101.1.1', '::ffff:192.168.1.5', '127.0.0.1']) assert.ok(isLanAddress(a), a);
  for (const a of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '::ffff:1.2.3.4', '']) assert.ok(!isLanAddress(a), a);
});

test('other websites are refused', async () => {
  const evil = { headers: { origin: 'http://evil.example' } };
  assert.equal(await status('/api/state', evil), 403);
  assert.equal(await status('/api/events', evil), 403);
  assert.equal((await demo.post('/api/action', { type: 'startQueue' }, evil)).status, 403);
  assert.equal((await demo.post('/api/favorites', {}, evil)).status, 403);
  assert.equal(await status('/api/state', { headers: { origin: `http://127.0.0.1:${demo.port}` } }), 200);
  for (const host of ['evil.example', 'a:80:80']) assert.equal(await status('/api/state', { headers: { host } }), 421, host);
});

test('pages cannot be framed', async () => {
  const { headers } = await demo.get('/');
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.match(headers['content-security-policy'], /frame-ancestors 'none'/);
});

test('no way out of the interface and icon folders', async () => {
  for (const p of ['/..%2f..%2fpackage.json', '/../package.json', '/nothing.js', '//[']) assert.ok([400, 404].includes(await status(p)), p);
  for (const p of ['champion-summary.json', '../../x.png', '%2e%2e/%2e%2e/x.png']) assert.equal(await status(`/asset/lol-game-data/assets/${p}`), 400, p);
});

test('PC-only routes are refused to phones', async (t) => {
  const [lan] = lanInterfaces();
  if (!lan) return t.skip('no local network');
  const phone = { host: lan.address, headers: { host: `${lan.address}:${demo.port}` } };
  assert.equal(await status('/api/state', phone), 200);
  assert.equal(await status('/api/pair', phone), 403);
  for (const p of ['quit', 'restart', 'show', 'autostart', 'firewall/fix', 'update/open', 'update/install']) assert.equal((await demo.post(`/api/${p}`, {}, phone)).status, 403, p);
});

test('invalid actions are refused', async () => {
  await demo.act('launchLeague');
  await demo.until((s) => s.connected);
  assert.equal((await demo.act('x\n00:00:00 [action] forged')).status, 400);
  assert.equal((await demo.act('hover', { actionId: '1; DROP', championId: 1 })).status, 400);
  assert.equal((await demo.act('hover', { pad: 'a'.repeat(20000) }).catch(() => ({ status: 413 }))).status, 413);
});

test('interface files: exact, compressed, and not sent twice', async () => {
  for (const file of fs.readdirSync(path.join(ROOT, 'public'))) {
    const expected = fs.readFileSync(path.join(ROOT, 'public', file));
    const plain = await demo.get(`/${file}`);
    assert.ok(plain.body.equals(expected), file);
    const packed = await demo.get(`/${file}`, { headers: { 'accept-encoding': 'gzip, deflate' } });
    assert.ok((packed.headers['content-encoding'] ? zlib.gunzipSync(packed.body) : packed.body).equals(expected), file);
    const again = await demo.get(`/${file}`, { headers: { 'if-none-match': plain.headers.etag } });
    assert.deepEqual([again.status, again.body.length], [304, 0], file);
    assert.equal((await demo.get(`/${file}`, { headers: { 'if-none-match': '"old"' } })).status, 200, file);
  }
});
