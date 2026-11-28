// Actions autorisées depuis la page (liste blanche : pas de proxy LCU ouvert).
const ROLES = new Set(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY', 'FILL', 'UNSELECTED']);

const int = (v, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `${name} invalide`);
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

export async function runAction(lcu, body) {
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
      await call('PATCH', `/lol-champ-select/v1/session/actions/${id}`, { championId });
      const r = await lcu.request('POST', `/lol-champ-select/v1/session/actions/${id}/complete`);
      if (r.status < 400) return null;
      // Anciennes versions du client : verrouillage via PATCH completed.
      return call('PATCH', `/lol-champ-select/v1/session/actions/${id}`, { championId, completed: true });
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
    case 'playAgain':
      return call('POST', '/lol-lobby/v2/play-again');
    default:
      throw new HttpError(400, 'action inconnue');
  }
}
