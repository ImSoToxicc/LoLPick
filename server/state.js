// Agrégation de l'état utile du client (phase, lobby, file, ready check, champ select)
// alimentée par les événements WebSocket du LCU + un sondage de secours.
import { EventEmitter } from 'node:events';

// Préfixe d'URI d'événement -> ressources à recharger.
const EVENT_ROUTES = [
  ['/lol-gameflow/v1/gameflow-phase', ['phase']],
  ['/lol-gameflow/v1/session', ['gameflow']],
  ['/lol-lobby/v2/lobby', ['lobby']],
  ['/lol-matchmaking/v1/search', ['search']],
  ['/lol-matchmaking/v1/ready-check', ['search']],
  ['/lol-champ-select/v1/session', ['session']],
  ['/lol-champ-select/v1/pickable-champion-ids', ['pickable']],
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

const blank = () => ({
  connected: false,
  phase: 'None',
  me: null,
  lobby: null,
  search: null,
  session: null,
  gameflow: null,
  pickable: [],
  staticVersion: 0,
});

export class StateStore extends EventEmitter {
  constructor(lcu, { log = console.log } = {}) {
    super();
    this.lcu = lcu;
    this.log = log;
    this.s = blank();
    this.static = { champions: [], spells: [], queues: [] };
    this.names = new Map(); // summonerId -> nom affiché (null = en cours de recherche)
    this.pending = new Set();
    this.flushTimer = null;
    this.changeTimer = null;
    this.version = 0;
    this.app = { launching: false, canLaunch: false, phones: 0 };

    lcu.on('connect', () => this._onConnect());
    lcu.on('disconnect', () => {
      this.lastPhase = null;
      this.s = { ...blank(), staticVersion: this.s.staticVersion };
      this._changed();
    });
    lcu.on('event', (e) => this._onEvent(e));
    setInterval(() => this._poll(), 2000);
  }

  snapshot() {
    return { ...this.s, app: this.app, version: this.version };
  }

  // Infos de l'application elle-même (lancement de League, téléphones connectés…).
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
    this.refresh('phase', 'me', 'lobby', 'search', 'session', 'gameflow');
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
    this.refresh('phase', ...(PHASE_RESOURCES[this.s.phase] || []));
    if (!this.s.me) this.refresh('me');
    // Juste après le démarrage du client, certains services (files, sorts) répondent vide :
    // on recharge tant qu'il manque quelque chose, au plus toutes les 10 s.
    const st = this.static;
    if ((!st.champions.length || !st.queues.length || !st.spells.length) && Date.now() - (this.staticAt || 0) > 10000) {
      this._loadStatic();
    }
  }

  // Recharge groupée (anti-rebond) des ressources demandées.
  refresh(...names) {
    for (const n of names) this.pending.add(n);
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const list = [...this.pending];
      this.pending.clear();
      for (const n of list) this._fetch(n).catch((e) => this.log(`[state] ${n} : ${e.message}`));
    }, 40);
  }

  async _get(p) {
    const r = await this.lcu.request('GET', p);
    return r.status >= 200 && r.status < 300 ? r.data : null;
  }

  _set(key, value) {
    if (JSON.stringify(this.s[key]) === JSON.stringify(value)) return;
    this.s[key] = value;
    this._changed();
  }

  // Chaque lecture d'une ressource reçoit un numéro ; seule la plus récente a le droit d'écrire.
  // (Deux lectures concurrentes de la session pouvaient se croiser : la plus ancienne arrivait
  // après la plus récente et réaffichait un état périmé, ex. un survol annulé.)
  async _fetch(name) {
    if (!this.lcu.connected) return;
    this.seq ||= {};
    const mySeq = (this.seq[name] = (this.seq[name] || 0) + 1);
    const result = await this._read(name);
    if (result === undefined || this.seq[name] !== mySeq || !this.lcu.connected) return;
    for (const [key, value] of result) this._set(key, value);
    if (name === 'phase') this._afterPhase(result[0][1]);
  }

  _afterPhase(phase) {
    if (phase === this.lastPhase) return;
    this.lastPhase = phase;
    this.refresh(...(PHASE_RESOURCES[phase] || []));
    if (phase !== 'ChampSelect') this.refresh('session');
    if (phase !== 'Matchmaking' && phase !== 'ReadyCheck') this.refresh('search');
  }

  // Lit une ressource et renvoie les [clé, valeur] à appliquer (undefined : rien à faire).
  async _read(name) {
    switch (name) {
      case 'phase':
        return [['phase', (await this._get('/lol-gameflow/v1/gameflow-phase')) || 'None']];
      case 'me': {
        const me = await this._get('/lol-summoner/v1/current-summoner');
        return [
          [
            'me',
            me && {
              summonerId: me.summonerId,
              puuid: me.puuid,
              gameName: me.gameName || me.displayName,
              tagLine: me.tagLine,
              profileIconId: me.profileIconId,
              level: me.summonerLevel,
            },
          ],
        ];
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
        const ids = (await this._get('/lol-champ-select/v1/pickable-champion-ids')) || [];
        const g = await this._get('/lol-gameflow/v1/session');
        return [['pickable', g?.gameData?.queue?.isRanked ? await this._ownedOnly(ids) : ids]];
      }
      case 'gameflow': {
        const g = await this._get('/lol-gameflow/v1/session');
        const q = g?.gameData?.queue;
        const mine = (g?.gameData?.playerChampionSelections || []).find((p) => this.s.me && p.puuid === this.s.me.puuid);
        return [['gameflow', g && { queueId: q?.id, gameMode: q?.gameMode || g.map?.gameMode, mapId: g.map?.id, myChampionId: mine?.championId || 0 }]];
      }
      default:
        return undefined;
    }
  }

  // En classée, la rotation gratuite n'est pas jouable : on ne garde que les champions possédés
  // (liste mise en cache 1 min). Si la liste des possédés est illisible ou que le résultat serait
  // vide, on garde celle du client plutôt que de bloquer tous les picks.
  async _ownedOnly(ids) {
    if (!this.owned || Date.now() - this.owned.at > 60000) {
      const list = (await this._get('/lol-champions/v1/owned-champions-minimal')) || [];
      this.owned = { at: Date.now(), ids: new Set(list.filter((c) => c?.ownership?.owned === true).map((c) => c.id)) };
    }
    const owned = this.owned.ids;
    if (!owned.size) return ids;
    const out = ids.includes(-1) ? [...owned] : ids.filter((id) => owned.has(id));
    const msg = `[state] classée : ${out.length} champions jouables (possédés) sur ${ids.includes(-1) ? 'tous' : ids.length} proposés par le client`;
    if (msg !== this.lastOwnedMsg) this.log((this.lastOwnedMsg = msg));
    return out.length ? out : ids;
  }

  // Nom d'invocateur (cache) ; lance la recherche si inconnu puis rediffuse.
  _name(summonerId) {
    if (!summonerId) return null;
    if (this.names.has(summonerId)) return this.names.get(summonerId);
    this.names.set(summonerId, null);
    this._get(`/lol-summoner/v1/summoners/${summonerId}`)
      .then((s) => {
        const n = s && (s.gameName || s.displayName);
        if (!n) return;
        this.names.set(summonerId, n);
        this.refresh('lobby', 'session');
      })
      .catch(() => {});
    return null;
  }

  _trimLobby(l) {
    if (!l) return null;
    const member = (m) => ({
      summonerId: m.summonerId,
      puuid: m.puuid,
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
      summonerId: c.summonerId,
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
      const [champs, spells, queues, positions] = await Promise.all([
        this._get('/lol-game-data/assets/v1/champion-summary.json'),
        this._get('/lol-game-data/assets/v1/summoner-spells.json'),
        this._get('/lol-game-queues/v1/queues'),
        // Postes recommandés par champion, ceux du filtre par rôle du client : { "103": { recommendedPositions: ["MIDDLE"] } }.
        this._get('/lol-perks/v1/recommended-champion-positions'),
      ]);
      if (!Array.isArray(champs) || !champs.length) return;
      this.static = {
        champions: champs
          // Les ids >= 10000 sont des variantes de modes spéciaux (ex. Jade_Aatrox = 60266).
          .filter((c) => c.id > 0 && c.id < 10000)
          .map((c) => ({
            id: c.id,
            name: c.name,
            alias: c.alias,
            roles: c.roles || [],
            positions: positions?.[c.id]?.recommendedPositions || [],
            icon: c.squarePortraitPath,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        spells: (spells || [])
          .filter((s) => s.id > 0 && s.iconPath && (s.gameModes || []).length)
          .map((s) => ({ id: s.id, name: s.name, icon: s.iconPath, gameModes: s.gameModes })),
        queues: (queues || [])
          // Files jouables depuis un lobby normal : pas de TFT, didacticiels ni Clash (700-799, inscription dédiée).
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
