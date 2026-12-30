// Gathers the useful client state (phase, lobby, queue, ready check, champion select),
// fed by the LCU WebSocket events plus a fallback poll. The snapshot is what the pages receive.
import { EventEmitter } from 'node:events';

// Event URI prefix -> resources to reload.
const EVENT_ROUTES = [
  ['/lol-gameflow/v1/gameflow-phase', ['phase']],
  ['/lol-gameflow/v1/session', ['gameflow']],
  ['/lol-lobby/v2/lobby', ['lobby']],
  ['/lol-matchmaking/v1/search', ['search']],
  ['/lol-matchmaking/v1/ready-check', ['search']],
  ['/lol-champ-select/v1/session', ['session']],
  ['/lol-champ-select/v1/pickable-champion-ids', ['pickable']],
  ['/lol-champ-select/v1/skin-carousel-skins', ['skins']],
  ['/lol-champ-select/v1/ongoing-', ['ongoing']],
  ['/lol-perks/v1/pages', ['runes']],
  ['/lol-perks/v1/currentpage', ['runes']],
  ['/lol-lobby/v2/received-invitations', ['invites']],
  ['/lol-summoner/v1/current-summoner', ['me']],
];

const PHASE_RESOURCES = {
  None: ['lobby'],
  Lobby: ['lobby', 'search'],
  Matchmaking: ['lobby', 'search'],
  ReadyCheck: ['search'],
  ChampSelect: ['session', 'pickable', 'gameflow'],
  GameStart: ['gameflow'],
  InProgress: ['gameflow'],
};
// Bigger or rarely changing resources: loaded when the phase starts and on events, then only every
// 10 s as a safety net.
const SLOW_RESOURCES = { ChampSelect: ['skins', 'runes', 'ongoing'] };
const SLOW_EVERY = 5; // polls

// Swaps between allies: kind -> [list in the champion select session, name in the API paths].
// Names used by the client's own interface (rcp-fe-lol-champ-select, client 26.x).
export const SWAPS = {
  champion: ['trades', 'champion-swap'],
  order: ['pickOrderSwaps', 'pick-order-swap'],
  position: ['positionSwaps', 'position-swap'],
};

const myChampion = (session) => session?.myTeam.find((c) => c.cellId === session.localPlayerCellId)?.championId || 0;

const blank = () => ({
  connected: false,
  phase: 'None',
  me: null,
  lobby: null,
  search: null,
  session: null,
  gameflow: null,
  pickable: [],
  skins: [],
  runes: [],
  ongoing: [],
  invites: [],
  staticVersion: 0,
});

export class StateStore extends EventEmitter {
  constructor(lcu, { log = console.log } = {}) {
    super();
    this.lcu = lcu;
    this.log = log;
    this.s = blank();
    this.static = { champions: [], spells: [], queues: [], perks: {} };
    this.names = new Map(); // summonerId -> display name (null = lookup in progress)
    this.pending = new Set();
    this.flushTimer = null;
    this.changeTimer = null;
    this.started = {}; // resource -> number of the last read started
    this.applied = {}; // resource -> number of the last read applied
    this.failures = {}; // resource -> last error logged
    this.timerKey = null; // champion select countdown: last values from the client…
    this.timerEnd = 0; // …and when it ends
    this.version = 0;
    this.polls = 0;
    this.friendKeys = new Map(); // key given to the phone -> summonerId, for the last list sent
    this.app = { launching: false, canLaunch: false, phones: 0 };

    lcu.on('connect', () => this._onConnect());
    lcu.on('disconnect', () => {
      this.lastPhase = null;
      this.owned = null; // another account may sign in next
      this.s = { ...blank(), staticVersion: this.s.staticVersion };
      this._changed();
    });
    lcu.on('event', (e) => this._onEvent(e));
    setInterval(() => this._poll(), 2000);
  }

  snapshot() {
    const s = this.s;
    // Time left computed when sending: the client only refreshes it when the session changes.
    const session = s.session?.timer ? { ...s.session, timer: { ...s.session.timer, timeLeft: Math.max(0, this.timerEnd - Date.now()) } } : s.session;
    return { ...s, session, app: this.app, version: this.version };
  }

  // State of the application itself (League launching, phones connected…).
  setApp(patch) {
    const next = { ...this.app, ...patch };
    if (JSON.stringify(next) === JSON.stringify(this.app)) return;
    this.app = next;
    this._changed();
  }

  _changed() {
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => {
      this.version++;
      this.emit('change', this.snapshot());
    }, 20);
  }

  _onConnect() {
    this.s.connected = true;
    this.names.clear();
    this._changed();
    this.refresh('phase', 'me', 'lobby', 'search', 'session', 'gameflow', 'invites');
    this._loadStatic();
  }

  _onEvent({ uri }) {
    if (!uri) return;
    for (const [prefix, res] of EVENT_ROUTES) {
      if (uri.startsWith(prefix)) this.refresh(...res);
    }
  }

  _poll() {
    if (!this.lcu.connected) return;
    const slow = ++this.polls % SLOW_EVERY === 0;
    // During the game nothing changes until its end, which the client announces: leave the PC alone.
    if (this.s.phase === 'InProgress' && !slow) return;
    this.refresh('phase', ...(PHASE_RESOURCES[this.s.phase] || []));
    if (!this.s.me) this.refresh('me');
    if (slow) this.refresh('invites', ...(SLOW_RESOURCES[this.s.phase] || []));
    // Right after the client starts, some services (queues, spells) answer empty:
    // reload while something is missing, at most every 10 s.
    const st = this.static;
    if ((!st.champions.length || !st.queues.length || !st.spells.length) && Date.now() - (this.staticAt || 0) > 10000) {
      this._loadStatic();
    }
  }

  // Debounced, grouped reload of the requested resources.
  refresh(...names) {
    for (const n of names) this.pending.add(n);
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const list = [...this.pending];
      this.pending.clear();
      // Two resources of the same reload that need the same address share a single request.
      const requests = new Map();
      const get = (p) => {
        if (!requests.has(p)) requests.set(p, this._get(p));
        return requests.get(p);
      };
      for (const n of list) this._fetch(n, get).catch((e) => this._failed(n, e));
    }, 40);
  }

  // Logged once: a failing resource is read again every 2 s.
  _failed(name, e) {
    if (!this.lcu.connected || this.failures[name] === e.message) return;
    this.failures[name] = e.message;
    this.log(`[state] ${name} : ${e.message}`);
  }

  // null when the client says there is nothing (404: no lobby, no champion select). An internal
  // error of the client says nothing about the state: throws, and what is displayed stays.
  async _get(p) {
    const r = await this.lcu.request('GET', p);
    if (r.status >= 500) throw new Error(`${p} : HTTP ${r.status}`);
    return r.status >= 200 && r.status < 300 ? r.data : null;
  }

  _set(key, value) {
    if (JSON.stringify(this.s[key]) === JSON.stringify(value)) return;
    this.s[key] = value;
    this._changed();
  }

  // Each read of a resource gets a number; one that arrives after a more recent read is ignored.
  // (Two concurrent reads of the session could cross: the older one arrived after the newer
  // one and displayed a stale state again, e.g. a cancelled hover.) Reads overtaken but not yet
  // replaced do count: with a slow client, waiting for the latest one would never end.
  async _fetch(name, get) {
    if (!this.lcu.connected) return;
    const mySeq = (this.started[name] = (this.started[name] || 0) + 1);
    const result = await this._read(name, get);
    if (result === undefined || mySeq < (this.applied[name] || 0) || !this.lcu.connected) return;
    this.applied[name] = mySeq;
    delete this.failures[name];
    if (name === 'session') {
      this._startCountdown(result[0][1]);
      // Another champion (picked, swapped): its skins, without waiting for the next reload.
      if (myChampion(result[0][1]) !== myChampion(this.s.session)) this.refresh('skins');
    }
    for (const [key, value] of result) this._set(key, value);
    if (name === 'phase') this._afterPhase(result[0][1]);
  }

  // New values from the client: the countdown starts again from there.
  _startCountdown(session) {
    const key = JSON.stringify([session?.gameId, session?.timer]);
    if (key === this.timerKey) return;
    this.timerKey = key;
    this.timerEnd = Date.now() + (session?.timer?.timeLeft || 0);
  }

  _afterPhase(phase) {
    if (phase === this.lastPhase) return;
    this.lastPhase = phase;
    this.refresh('invites', ...(PHASE_RESOURCES[phase] || []), ...(SLOW_RESOURCES[phase] || []));
    if (phase !== 'ChampSelect') {
      this.refresh('session');
      for (const key of ['skins', 'runes', 'ongoing']) this._set(key, []);
    }
    if (phase !== 'Matchmaking' && phase !== 'ReadyCheck') this.refresh('search');
  }

  // Reads a resource and returns the [key, value] pairs to apply (undefined: nothing to do).
  async _read(name, get) {
    switch (name) {
      case 'phase':
        return [['phase', (await this._get('/lol-gameflow/v1/gameflow-phase')) || 'None']];
      case 'me': {
        const me = await this._get('/lol-summoner/v1/current-summoner');
        // Only what the page displays is sent over the network; account identifiers stay here.
        this.myPuuid = me?.puuid;
        return [['me', me && { gameName: me.gameName || me.displayName, tagLine: me.tagLine }]];
      }
      case 'lobby':
        return [['lobby', this._trimLobby(await this._get('/lol-lobby/v2/lobby'))]];
      case 'search': {
        const s = await this._get('/lol-matchmaking/v1/search');
        return [
          [
            'search',
            s && {
              searchState: s.searchState,
              timeInQueue: s.timeInQueue,
              estimatedQueueTime: s.estimatedQueueTime,
              errors: (s.errors || []).map((e) => ({
                type: e.errorType,
                message: e.message,
                penaltyTimeRemaining: e.penaltyTimeRemaining,
              })),
              lowPriority: s.lowPriorityData?.penaltyTime ? s.lowPriorityData : null,
              readyCheck: s.readyCheck && {
                state: s.readyCheck.state,
                playerResponse: s.readyCheck.playerResponse,
                timer: s.readyCheck.timer,
                declinerIds: s.readyCheck.declinerIds,
              },
            },
          ],
        ];
      }
      case 'session':
        return [['session', this._trimSession(await this._get('/lol-champ-select/v1/session'))]];
      case 'pickable': {
        const [ids, g] = await Promise.all([get('/lol-champ-select/v1/pickable-champion-ids'), get('/lol-gameflow/v1/session')]);
        return [['pickable', g?.gameData?.queue?.isRanked ? await this._ownedOnly(ids || []) : ids || []]];
      }
      case 'gameflow': {
        const g = await get('/lol-gameflow/v1/session');
        const q = g?.gameData?.queue;
        const mine = (g?.gameData?.playerChampionSelections || []).find((p) => this.myPuuid && p.puuid === this.myPuuid);
        return [['gameflow', g && { queueId: q?.id, gameMode: q?.gameMode || g.map?.gameMode, mapId: g.map?.id, myChampionId: mine?.championId || 0 }]];
      }
      case 'skins': {
        if (this.s.phase !== 'ChampSelect') return undefined;
        const usable = (s) => s?.unlocked && !s.disabled;
        const skins = (await this._get('/lol-champ-select/v1/skin-carousel-skins')) || [];
        return [
          [
            'skins',
            skins.filter(usable).map((s) => ({
              id: s.id,
              name: s.name,
              tile: s.tilePath || s.splashPath,
              chromas: (s.childSkins || []).filter(usable).map((c) => ({ id: c.id, name: c.name, colors: (c.colors || []).filter((x) => /^#[0-9a-f]{3,8}$/i.test(x)).slice(0, 2) })),
            })),
          ],
        ];
      }
      case 'runes': {
        if (this.s.phase !== 'ChampSelect') return undefined;
        const pages = (await this._get('/lol-perks/v1/pages')) || [];
        const current = await this._get('/lol-perks/v1/currentpage');
        return [
          [
            'runes',
            pages
              .filter((p) => p.isValid !== false || p.id === current?.id)
              .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
              .map((p) => ({ id: p.id, name: p.name, on: p.id === current?.id, perks: [p.selectedPerkIds?.[0], p.primaryStyleId, p.subStyleId].filter((x) => x > 0) })),
          ],
        ];
      }
      case 'ongoing': {
        if (this.s.phase !== 'ChampSelect') return undefined;
        const found = await Promise.all(Object.entries(SWAPS).map(async ([kind, [, api]]) => ({ kind, swap: await this._get(`/lol-champ-select/v1/ongoing-${api}`) })));
        return [['ongoing', found.filter(({ swap }) => swap?.id >= 0 && ['RECEIVED', 'SENT'].includes(swap.state)).map(({ kind, swap }) => ({ kind, id: swap.id, state: swap.state }))]];
      }
      case 'invites': {
        const list = (await this._get('/lol-lobby/v2/received-invitations')) || [];
        return [
          [
            'invites',
            list
              .filter((i) => i.state === 'Pending')
              .map((i) => ({ id: String(i.invitationId), from: i.fromSummonerName || this._name(i.fromSummonerId), queueId: i.gameConfig?.queueId, allowed: i.canAcceptInvitation !== false })),
          ],
        ];
      }
      default:
        return undefined;
    }
  }

  // Friends currently in the League client. The phone gets a key, not the account identifier, and
  // only someone from this list can be invited.
  async friends() {
    const list = (await this._get('/lol-chat/v1/friends')) || [];
    this.friendKeys = new Map();
    return list
      .filter((f) => f.summonerId && !['offline', 'mobile', ''].includes(f.availability || '') && (!f.product || f.product === 'league_of_legends'))
      .map((f, i) => {
        this.friendKeys.set(i + 1, f.summonerId);
        return { key: i + 1, name: f.gameName || f.name || '?', busy: f.availability === 'dnd' };
      })
      .sort((a, b) => a.busy - b.busy || a.name.localeCompare(b.name));
  }

  // In ranked games the free rotation is not playable: keep owned champions only (list cached
  // for 1 min). If the owned list cannot be read, or the result would be empty, keep the
  // client's list rather than blocking every pick.
  async _ownedOnly(ids) {
    if (!this.owned || Date.now() - this.owned.at > 60000) {
      const list = (await this._get('/lol-champions/v1/owned-champions-minimal').catch(() => null)) || [];
      const owned = new Set(list.filter((c) => c?.ownership?.owned === true).map((c) => c.id));
      if (owned.size) this.owned = { at: Date.now(), ids: owned };
    }
    const owned = this.owned?.ids;
    if (!owned || !ids.length) return ids;
    const out = ids.includes(-1) ? [...owned] : ids.filter((id) => owned.has(id));
    const msg = `[state] classée : ${out.length} champions jouables (possédés) sur ${ids.includes(-1) ? 'tous' : ids.length} proposés par le client`;
    if (msg !== this.lastOwnedMsg) this.log((this.lastOwnedMsg = msg));
    return out.length ? out : ids;
  }

  // Summoner name (cached); starts a lookup if unknown, then broadcasts again.
  _name(summonerId) {
    if (!summonerId) return null;
    if (this.names.has(summonerId)) return this.names.get(summonerId);
    this.names.set(summonerId, null);
    const retryLater = () => setTimeout(() => this.names.get(summonerId) === null && this.names.delete(summonerId), 15000);
    this._get(`/lol-summoner/v1/summoners/${summonerId}`)
      .then((s) => {
        const n = s && (s.gameName || s.displayName);
        if (!n) return retryLater();
        this.names.set(summonerId, n);
        this.refresh('lobby', 'session', 'invites');
      })
      .catch(retryLater);
    return null;
  }

  _trimLobby(l) {
    if (!l) return null;
    const member = (m) => ({
      name: m.gameName || m.summonerName || this._name(m.summonerId),
      isLeader: m.isLeader,
      first: m.firstPositionPreference,
      second: m.secondPositionPreference,
    });
    return {
      queueId: l.gameConfig?.queueId,
      gameMode: l.gameConfig?.gameMode,
      isCustom: l.gameConfig?.isCustom,
      showPositionSelector: !!l.gameConfig?.showPositionSelector,
      canStartActivity: l.canStartActivity,
      canInvite: !!l.localMember?.allowedInviteOthers && !l.gameConfig?.isCustom,
      localMember: l.localMember && member(l.localMember),
      members: (l.members || []).map(member),
      restrictions: (l.restrictions || []).map((r) => r.restrictionCode),
    };
  }

  _trimSession(s) {
    if (!s) return null;
    const cell = (c, ally) => ({
      cellId: c.cellId,
      championId: c.championId,
      intent: c.championPickIntent,
      position: c.assignedPosition,
      spell1Id: c.spell1Id,
      spell2Id: c.spell2Id,
      name:
        ally && c.nameVisibilityType !== 'HIDDEN'
          ? c.gameName || this._name(c.summonerId)
          : null,
    });
    return {
      gameId: s.gameId,
      localPlayerCellId: s.localPlayerCellId,
      isSpectating: s.isSpectating,
      benchEnabled: s.benchEnabled,
      benchChampions: (s.benchChampions || []).map((b) => b.championId),
      allowRerolling: s.allowRerolling,
      rerollsRemaining: s.rerollsRemaining,
      // null: skins cannot be chosen; 0: none chosen yet.
      mySkinId: s.allowSkinSelection === false ? null : (s.myTeam || []).find((c) => c.cellId === s.localPlayerCellId)?.selectedSkinId || 0,
      swaps: Object.entries(SWAPS).flatMap(([kind, [list]]) => (s[list] || []).map((x) => ({ kind, id: x.id, cellId: x.cellId, state: x.state }))),
      myTeam: (s.myTeam || []).map((c) => cell(c, true)),
      theirTeam: (s.theirTeam || []).map((c) => cell(c, false)),
      actions: (s.actions || []).map((group) =>
        group.map((a) => ({
          id: a.id,
          actorCellId: a.actorCellId,
          championId: a.championId,
          completed: a.completed,
          isAllyAction: a.isAllyAction,
          isInProgress: a.isInProgress,
          type: a.type,
        })),
      ),
      timer: s.timer && {
        phase: s.timer.phase,
        timeLeft: s.timer.adjustedTimeLeftInPhase,
        stamp: s.timer.internalNowInEpochMs, // when the client computed timeLeft
        total: s.timer.totalTimeInPhase,
        isInfinite: s.timer.isInfinite,
      },
    };
  }

  async _loadStatic() {
    if (this.loadingStatic || !this.lcu.connected) return;
    this.loadingStatic = true;
    this.staticAt = Date.now();
    try {
      const [champs, spells, queues, positions, perks, styles] = await Promise.all([
        this._get('/lol-game-data/assets/v1/champion-summary.json'),
        this._get('/lol-game-data/assets/v1/summoner-spells.json'),
        this._get('/lol-game-queues/v1/queues'),
        // Recommended positions per champion, the ones behind the client's role filter: { "103": { recommendedPositions: ["MIDDLE"] } }.
        this._get('/lol-perks/v1/recommended-champion-positions').catch(() => null),
        this._get('/lol-game-data/assets/v1/perks.json').catch(() => null),
        this._get('/lol-game-data/assets/v1/perkstyles.json').catch(() => null),
      ]);
      if (!Array.isArray(champs) || !champs.length) return;
      this.static = {
        champions: champs
          // Ids >= 10000 are variants for special modes (e.g. Jade_Aatrox = 60266).
          .filter((c) => c.id > 0 && c.id < 10000)
          .map((c) => ({
            id: c.id,
            name: c.name,
            alias: c.alias,
            positions: positions?.[c.id]?.recommendedPositions || [],
            icon: c.squarePortraitPath,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        spells: (spells || [])
          .filter((s) => s.id > 0 && s.iconPath && (s.gameModes || []).length)
          .map((s) => ({ id: s.id, name: s.name, icon: s.iconPath, gameModes: s.gameModes })),
        queues: (queues || [])
          // Queues that can be started from a normal lobby: no TFT, tutorials or Clash (700-799, separate sign-up).
          .filter(
            (q) =>
              q.queueAvailability === 'Available' &&
              q.category === 'PvP' &&
              (q.description || q.shortName || q.name) &&
              q.gameMode !== 'TFT' &&
              !String(q.gameMode).startsWith('TUTORIAL') &&
              !(q.id >= 700 && q.id < 800),
          )
          .map((q) => ({
            id: q.id,
            name: q.description || q.shortName || q.name,
            gameMode: q.gameMode,
            mapId: q.mapId,
            ranked: !!q.isRanked,
          })),
        // Runes and rune paths: id -> icon.
        perks: Object.fromEntries([...(perks || []), ...(styles?.styles || [])].filter((p) => p?.id && p.iconPath).map((p) => [p.id, p.iconPath])),
      };
      this.s.staticVersion++;
      this._changed();
      this.log(`[state] données statiques : ${this.static.champions.length} champions, ${this.static.queues.length} files`);
    } catch (e) {
      this.log(`[state] données statiques : ${e.message}`);
    } finally {
      this.loadingStatic = false;
    }
  }
}
