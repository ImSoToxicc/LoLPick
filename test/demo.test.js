// A whole game played through the API with the simulated client.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from './helpers.js';

let demo;
before(async () => (demo = await startDemo()));
after(() => demo.stop());
const ok = async (type, params) => assert.equal((await demo.act(type, params)).status, 200, type);
const actions = (s) => s.session?.actions.flat() || [];
const myTurn = (type) => (s) => s.session?.timer.phase === 'BAN_PICK' && actions(s).find((a) => a.actorCellId === 2 && a.isInProgress && !a.completed && a.type === type);
// The bots ban and pick at random, sometimes at the same moment: a champion that is still free is
// locked, and another one if a bot was faster.
async function lock(type) {
  const { champions } = (await demo.get('/api/static')).json();
  for (let attempt = 0; attempt < 3; attempt++) {
    const s = await demo.until(myTurn(type));
    const used = new Set(actions(s).map((a) => a.championId));
    const championId = champions.find((c) => !used.has(c.id)).id;
    if ((await demo.act('lock', { actionId: myTurn(type)(s).id, championId })).status === 200) return championId;
  }
  assert.fail(`no champion could be locked (${type})`);
}

test('from the lobby to the skin choice', async () => {
  await ok('launchLeague');
  await demo.until((s) => s.connected);
  await ok('createLobby', { queueId: 420 });
  await demo.until((s) => s.lobby?.canInvite);

  const friends = (await demo.get('/api/friends')).json();
  assert.equal(friends.length, 2); // online ones only
  assert.equal((await demo.act('inviteFriend', { friend: 99 })).status, 409);
  await ok('inviteFriend', { friend: friends[0].key });
  await demo.until((s) => s.lobby?.members.length === 2, 5000);

  await ok('setRoles', { first: 'MIDDLE', second: 'TOP' });
  await ok('startQueue');
  await demo.until((s) => s.phase === 'ReadyCheck');
  await ok('accept');

  let s = await demo.until((x) => x.session && x.runes.length);
  assert.equal(s.runes.length, 3);
  await ok('runes', { pageId: 901 });
  await demo.until((x) => x.runes.find((r) => r.id === 901)?.on, 3000);

  assert.equal((await demo.act('swap', { kind: '__proto__', id: 1, op: 'accept' })).status, 400);
  assert.equal((await demo.act('swap', { kind: 'order', id: 1, op: '../x' })).status, 400);
  s = await demo.until((x) => x.session?.swaps.some((w) => w.state === 'RECEIVED'));
  const order = (x) => actions(x).filter((a) => a.type === 'pick' && a.isAllyAction).map((a) => a.actorCellId).join();
  const before = order(s);
  await ok('swap', { ...s.session.swaps.find((w) => w.state === 'RECEIVED'), op: 'accept' });
  await demo.until((x) => order(x) !== before, 3000);

  await lock('ban');
  const skinId = (await lock('pick')) * 1000 + 4;
  s = await demo.until((x) => x.skins.length, 5000);
  assert.deepEqual([s.skins.length, s.skins[1].chromas.length], [3, 1]); // unlocked ones only
  await ok('skin', { skinId });
  await demo.until((x) => x.session?.mySkinId === skinId, 3000);

  assert.equal((await demo.act('invitation', { id: '../../x', accept: true })).status, 409);
  assert.doesNotMatch(JSON.stringify(s), /summonerId|puuid|profileIconId/i); // no account identifier
});
