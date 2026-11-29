// Actions autorisées depuis la page (liste blanche : pas de proxy LCU ouvert).
const ROLES = new Set(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY', 'FILL', 'UNSELECTED']);

// Entier positif raisonnable, en nombre ou en texte de chiffres (null, [] ou 1e300 refusés).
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

// État de l'action côté client, attendu jusqu'à ~1,2 s (le serveur de Riot doit confirmer
// avant que la session locale passe « completed »). Renvoie { done, action }.
async function waitCompleted(lcu, id) {
  let action = null;
  for (let i = 0; i < 7; i++) {
    if (i) await new Promise((r) => setTimeout(r, 200));
    const r = await lcu.request('GET', '/lol-champ-select/v1/session');
    if (r.status >= 400) return { done: true, action: null }; // plus de session : rien à verrouiller
    action = (r.data?.actions || []).flat().find((x) => x.id === id) || null;
    if (!action || action.completed) return { done: true, action };
  }
  return { done: false, action };
}

// Verrouillage : le client accepte selon les versions POST …/complete, PATCH { completed } ou
// PATCH de l'action entière. Il peut répondre 2xx sans rien verrouiller : on essaie donc chaque
// méthode en vérifiant l'action après chacune, et on journalise toutes les réponses.
async function lockChampion(lcu, id, championId) {
  const base = `/lol-champ-select/v1/session/actions/${id}`;
  const trace = [];
  const note = (label, r) => trace.push(`${label}=${r.status}${r.data ? ` ${String(lcuMessage(r)).slice(0, 100)}` : ''}`);

  note('survol', await lcu.request('PATCH', base, { championId }));
  // Ordre constaté en partie (client 26.x) : POST …/complete répond 204 sans verrouiller,
  // PATCH { completed: true } verrouille. On commence donc par lui.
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
    case 'playAgain':
      return call('POST', '/lol-lobby/v2/play-again');
    default:
      throw new HttpError(400, 'action inconnue');
  }
}
