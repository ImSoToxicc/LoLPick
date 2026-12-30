// StateStore: what the phone displays, whatever the League client answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StateStore } from '../server/state.js';
import { NOT_FOUND, answer, champSelect, fakeLcu, sleep, until } from './helpers.js';

const PHASE = '/lol-gameflow/v1/gameflow-phase';
const SESSION = '/lol-champ-select/v1/session';
const start = (request, log = () => {}) => {
  const lcu = fakeLcu(request);
  const store = new StateStore(lcu, { log });
  lcu.emit('connect');
  return { store, lcu, changed: (uri) => lcu.emit('event', { uri }) };
};

test('the timer counts down between two client updates, and restarts on a new turn', async () => {
  let session = champSelect();
  const { store, changed } = start((m, p) => (p === PHASE ? answer('ChampSelect') : p === SESSION ? answer(session) : NOT_FOUND));
  const left = () => store.snapshot().session.timer.timeLeft;
  await sleep(3000);
  assert.ok(left() > 20500 && left() < 22500, `${left()}`);
  session = champSelect({ timer: { ...session.timer, internalNowInEpochMs: 2 } });
  changed(SESSION);
  await sleep(300);
  assert.ok(left() > 24000 && left() <= 25000, `${left()}`);
});

test('a slow client with frequent events still ends up displayed', async () => {
  const { store, changed } = start(async (m, p) => (await sleep(700), p === PHASE ? answer('Matchmaking') : NOT_FOUND));
  const events = setInterval(() => changed(PHASE), 300);
  await until(() => store.snapshot().phase, (p) => p === 'Matchmaking', 5000).finally(() => clearInterval(events));
});

test('an older answer that arrives late is ignored', async () => {
  let reads = 0;
  const { store } = start(async (m, p) => {
    if (p !== PHASE) return NOT_FOUND;
    const first = ++reads === 1;
    await sleep(first ? 600 : 50);
    return answer(first ? 'Lobby' : 'Matchmaking');
  });
  await sleep(150);
  store.refresh('phase');
  await sleep(900);
  assert.equal(store.snapshot().phase, 'Matchmaking');
});

test('client errors keep the displayed state, and are logged once', async () => {
  let failing = false;
  const logs = [];
  const { store } = start(
    (m, p) => (failing ? { status: 500, data: null } : p === PHASE ? answer('ChampSelect') : p === SESSION ? answer(champSelect()) : NOT_FOUND),
    (line) => logs.push(line),
  );
  await until(() => store.snapshot(), (s) => s.session, 3000);
  failing = true;
  await sleep(4500);
  assert.equal(store.snapshot().phase, 'ChampSelect');
  assert.ok(store.snapshot().session);
  assert.equal(logs.filter((l) => l.startsWith('[state] phase')).length, 1);
});

test('the end of the game is seen at once, and within 12 s if its event is lost', async () => {
  let phase = 'InProgress';
  const { store, changed } = start((m, p) => (p === PHASE ? answer(phase) : NOT_FOUND));
  const shown = (p, ms) => until(() => store.snapshot().phase, (x) => x === p, ms);
  await shown('InProgress', 2000);
  phase = 'EndOfGame';
  changed(PHASE);
  await shown('EndOfGame', 1000);
  phase = 'InProgress';
  changed(PHASE);
  await shown('InProgress', 1000);
  phase = 'WaitingForStats';
  await shown('WaitingForStats', 12000);
});

test.after(() => setImmediate(() => process.exit())); // the stores keep polling
