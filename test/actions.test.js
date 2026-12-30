// Locking a champion: LoLPick only says "done" when the client confirms it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAction } from '../server/actions.js';
import { NOT_FOUND, answer, champSelect, fakeLcu } from './helpers.js';

const action = (over) => answer(champSelect({ actions: [[{ id: 7, actorCellId: 0, championId: 22, completed: false, type: 'ban', ...over }]] }));
const lock = (read) => {
  let reads = 0;
  return runAction(fakeLcu((method) => (method === 'GET' ? read(++reads) : { status: 204, data: null })), { type: 'lock', actionId: 7, championId: 22 });
};
const cases = [
  ['confirmed', () => action({ completed: true }), null],
  ['still confirmed after client errors', (n) => (n < 3 ? { status: 500, data: null } : action({ completed: true })), null],
  ['champion select gone', () => NOT_FOUND, 409],
  ['completed with another champion', () => action({ completed: true, championId: 99 }), 409],
  ['never confirmed', () => action({}), 409],
  ['client not answering', () => Promise.reject(new Error('timeout')), 504],
];
for (const [name, read, status] of cases) {
  test(`lock: ${name}`, { concurrency: true }, () => (status ? assert.rejects(lock(read), { status }) : lock(read)));
}
