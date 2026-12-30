import { SWAPS } from './state.js';

// Actions the page may trigger. An allow-list: LoLPick is not an open proxy to the client API.
const ROLES = new Set(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY', 'FILL', 'UNSELECTED']);

// Reasonable positive integer, as a number or a string of digits (null, [] or 1e300 refused).
const int = (v, name) => {
  const n = typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)) ? Number(v) : NaN;
  if (!Number.isSafeInteger(n) || n < 0 || n > 2 ** 31) throw new HttpError(400, `${name} invalide`);
  return n;
};

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function lcuMessage(r) {
  const d = r.data;
  if (d && typeof d === 'object') return d.message || d.errorCode || JSON.stringify(d);
  return d || `HTTP ${r.status}`;
}

// Waits up to ~1.2 s for the client to report the action as done (Riot's server has to confirm
// before the local session says "completed"). Resolves to { done, action }; action is null if it no
// longer exists (champion select over or cancelled).
async function waitCompleted(lcu, id) {
  let action = null;
  for (let i = 0; i < 7; i++) {
    if (i) await new Promise((r) => setTimeout(r, 200));
    const r = await lcu.request('GET', '/lol-champ-select/v1/session');
    if (r.status >= 500) continue; // internal error of the client: ask again
    action = (r.data?.actions || []).flat().find((x) => x.id === id) || null;
    if (!action || action.completed) return { done: true, action };
  }
  return { done: false, action };
}

// Locking in: depending on its version the client accepts POST …/complete, PATCH { completed }
// or a PATCH of the whole action. It may answer 2xx without locking anything, so each method is
// tried in turn, the action is checked after each one and every answer is logged.
async function lockChampion(lcu, id, championId) {
  const base = `/lol-champ-select/v1/session/actions/${id}`;
  const trace = [];
  const note = (label, r) => trace.push(`${label}=${r.status}${r.data ? ` ${String(lcuMessage(r)).slice(0, 100)}` : ''}`);

  note('survol', await lcu.request('PATCH', base, { championId }));
  // Order observed in real games (client 26.x): POST …/complete answers 204 without locking,
  // PATCH { completed: true } does lock. So that one goes first.
  const methods = [
    ['patch', () => lcu.request('PATCH', base, { championId, completed: true })],
    ['complete', () => lcu.request('POST', `${base}/complete`)],
    ['action', (a) => lcu.request('PATCH', base, { ...a, championId, completed: true })],
  ];
  let last = null;
  for (const [label, run] of methods) {
    if (label === 'action' && !last) continue;
    note(label, await run(last));
    const { done, action } = await waitCompleted(lcu, id);
    if (done && !action) {
      console.log(`[action] verrouillage sans objet (action ${id} disparue) : ${trace.join(' | ')}`);
      throw new HttpError(409, 'La sélection des champions est terminée ou annulée');
    }
    // Time ran out meanwhile: the client completed the action with something else.
    if (done && action.championId !== championId) {
      console.log(`[action] action ${id} terminée avec le champion ${action.championId} au lieu de ${championId} : ${trace.join(' | ')}`);
      throw new HttpError(409, 'Trop tard : le client League a terminé ce tour avec un autre choix');
    }
    if (done) {
      console.log(`[action] verrouillé via ${label} (action ${id}, champion ${championId}) : ${trace.join(' | ')}`);
      return;
    }
    last = action;
  }
  const st = last ? `inProgress=${last.isInProgress} champion=${last.championId}` : 'action introuvable';
  console.log(`[action] verrouillage refusé (action ${id}, champion ${championId}, ${st}) : ${trace.join(' | ')}`);
  throw new HttpError(409, 'Le client League n’a pas verrouillé ce champion');
}

export async function runAction(client, body, store) {
  // Timeout or connection lost: say so rather than "internal error".
  const lcu = {
    request: (...args) =>
      client.request(...args).catch((e) => {
        console.log(`[action] ${e.message}`);
        throw new HttpError(504, 'Le client League ne répond pas, réessaie');
      }),
  };
  const call = async (method, p, payload) => {
    const r = await lcu.request(method, p, payload);
    if (r.status >= 400) {
      console.log(`[action] ${method} ${p} → ${r.status} : ${lcuMessage(r)}`);
      throw new HttpError(502, `Client League : ${lcuMessage(r)}`);
    }
    return r.data;
  };

  switch (body?.type) {
    case 'createLobby':
      return call('POST', '/lol-lobby/v2/lobby', { queueId: int(body.queueId, 'queueId') });
    case 'leaveLobby':
      return call('DELETE', '/lol-lobby/v2/lobby');
    case 'setRoles': {
      const first = String(body.first || 'UNSELECTED');
      const second = String(body.second || 'UNSELECTED');
      if (!ROLES.has(first) || !ROLES.has(second)) throw new HttpError(400, 'rôle invalide');
      return call('PUT', '/lol-lobby/v2/lobby/members/localMember/position-preferences', {
        firstPreference: first,
        secondPreference: second,
      });
    }
    case 'startQueue':
      return call('POST', '/lol-lobby/v2/lobby/matchmaking/search');
    case 'stopQueue':
      return call('DELETE', '/lol-lobby/v2/lobby/matchmaking/search');
    case 'accept':
      return call('POST', '/lol-matchmaking/v1/ready-check/accept');
    case 'decline':
      return call('POST', '/lol-matchmaking/v1/ready-check/decline');
    case 'hover': {
      const id = int(body.actionId, 'actionId');
      return call('PATCH', `/lol-champ-select/v1/session/actions/${id}`, {
        championId: int(body.championId, 'championId'),
      });
    }
    case 'lock': {
      const id = int(body.actionId, 'actionId');
      const championId = int(body.championId, 'championId');
      if (!championId) throw new HttpError(400, 'aucun champion sélectionné');
      await lockChampion(lcu, id, championId);
      return null;
    }
    case 'spells':
      return call('PATCH', '/lol-champ-select/v1/session/my-selection', {
        spell1Id: int(body.spell1Id, 'spell1Id'),
        spell2Id: int(body.spell2Id, 'spell2Id'),
      });
    case 'benchSwap':
      return call('POST', `/lol-champ-select/v1/session/bench/swap/${int(body.championId, 'championId')}`);
    case 'reroll':
      return call('POST', '/lol-champ-select/v1/session/my-selection/reroll');
    case 'skin':
      return call('PATCH', '/lol-champ-select/v1/session/my-selection', { selectedSkinId: int(body.skinId, 'skinId') });
    case 'runes':
      return call('PUT', '/lol-perks/v1/currentpage', int(body.pageId, 'pageId'));
    case 'swap': {
      const api = Object.hasOwn(SWAPS, body.kind) && SWAPS[body.kind][1];
      if (!api || !['request', 'accept', 'decline', 'cancel'].includes(body.op)) throw new HttpError(400, 'échange invalide');
      return call('POST', `/lol-champ-select/v1/session/${api}s/${int(body.id, 'id')}/${body.op}`);
    }
    case 'inviteFriend': {
      const summonerId = store.friendKeys.get(body.friend);
      if (!summonerId) throw new HttpError(409, 'Cet ami n’est plus disponible, rouvre la liste');
      return call('POST', '/lol-lobby/v2/lobby/invitations', [{ toSummonerId: summonerId }]);
    }
    case 'invitation': {
      // Only an invitation currently shown: its identifier goes into the address of the request.
      const invite = store.s.invites.find((i) => i.id === body.id);
      if (!invite) throw new HttpError(409, 'Cette invitation a expiré');
      return call('POST', `/lol-lobby/v2/received-invitations/${encodeURIComponent(invite.id)}/${body.accept === true ? 'accept' : 'decline'}`);
    }
    case 'playAgain':
      return call('POST', '/lol-lobby/v2/play-again');
    default:
      throw new HttpError(400, 'action inconnue');
  }
}
