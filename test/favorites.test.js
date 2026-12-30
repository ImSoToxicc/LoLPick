import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Favorites } from '../server/favorites.js';
import { startDemo } from './helpers.js';

test('favourites are kept per role, in order, across restarts', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lolpick-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, 'favorites.json');
  const favorites = new Favorites(file);
  favorites.change({ add: { MIDDLE: [103, 7, 103], BAN: [35] } });
  favorites.change({ add: { MIDDLE: [1] }, remove: { MIDDLE: [7], TOP: [1] } });
  assert.deepEqual(new Favorites(file).lists, { TOP: [], JUNGLE: [], MIDDLE: [103, 1], BOTTOM: [], UTILITY: [], ANY: [], BAN: [35] });
  fs.writeFileSync(file, 'broken');
  assert.deepEqual(new Favorites(file).lists.MIDDLE, []);
});

test('anything else sent by a device is ignored', () => {
  const favorites = new Favorites(null);
  for (const change of [null, 1, { add: 'x' }, { add: { OTHER: [1], TOP: 'x', BAN: [-1, 1.5, '2', null, {}] } }]) favorites.change(change);
  assert.ok(Object.values(favorites.lists).every((l) => l.length === 0));
  assert.equal(favorites.change({ add: { TOP: Array.from({ length: 999 }, (_, i) => i + 1) } }).TOP.length, 200);
});

test('a change reaches the pages', async (t) => {
  const demo = await startDemo();
  t.after(demo.stop);
  assert.equal((await demo.post('/api/favorites', { add: { BAN: [122] } })).status, 200);
  await demo.until((s) => s.app.favorites.BAN[0] === 122, 2000);
  assert.equal((await demo.post('/api/favorites', null)).status, 200);
});
