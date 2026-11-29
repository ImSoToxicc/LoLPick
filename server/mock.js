// Client League simulé (node server/index.js --mock) : permet d'essayer l'interface sans lancer le jeu.
// Reproduit les formes de réponse du LCU pour les endpoints utilisés par LoLPick.
import { EventEmitter } from 'node:events';

const CHAMPS = [
  [266, 'Aatrox', ['fighter', 'tank']], [103, 'Ahri', ['mage', 'assassin']], [84, 'Akali', ['assassin']],
  [12, 'Alistar', ['tank', 'support']], [32, 'Amumu', ['tank']], [1, 'Annie', ['mage']], [22, 'Ashe', ['marksman', 'support']],
  [53, 'Blitzcrank', ['tank', 'support']], [51, 'Caitlyn', ['marksman']], [122, 'Darius', ['fighter', 'tank']],
  [119, 'Draven', ['marksman']], [245, 'Ekko', ['assassin', 'mage']], [81, 'Ezreal', ['marksman', 'mage']],
  [86, 'Garen', ['fighter', 'tank']], [104, 'Graves', ['marksman']], [39, 'Irelia', ['fighter', 'assassin']],
  [202, 'Jhin', ['marksman', 'mage']], [222, 'Jinx', ['marksman']], [145, "Kai'Sa", ['marksman']],
  [55, 'Katarina', ['assassin', 'mage']], [64, 'Lee Sin', ['fighter', 'assassin']], [89, 'Leona', ['tank', 'support']],
  [99, 'Lux', ['mage', 'support']], [54, 'Malphite', ['tank', 'fighter']], [21, 'Miss Fortune', ['marksman']],
  [111, 'Nautilus', ['tank', 'support']], [61, 'Orianna', ['mage']], [875, 'Sett', ['fighter', 'tank']],
  [517, 'Sylas', ['mage', 'assassin']], [412, 'Thresh', ['support', 'fighter']], [254, 'Vi', ['fighter', 'assassin']],
  [234, 'Viego', ['assassin', 'fighter']], [157, 'Yasuo', ['fighter', 'assassin']], [238, 'Zed', ['assassin']],
  [142, 'Zoe', ['mage', 'support']], [350, 'Yuumi', ['support', 'mage']], [11, 'Master Yi', ['assassin', 'fighter']],
  [25, 'Morgana', ['mage', 'support']], [887, 'Gwen', ['fighter', 'assassin']], [910, 'Hwei', ['mage']],
];
// Postes recommandés par le client (/lol-perks/v1/recommended-champion-positions), relevés sur
// un vrai client : T haut, J jungle, M milieu, B bas, S support.
const RECOMMENDED = {
  266: 'JT', 103: 'M', 84: 'MT', 12: 'S', 32: 'JS', 1: 'MS', 22: 'BS', 53: 'S', 51: 'B', 122: 'JT', 119: 'B', 245: 'JM',
  81: 'B', 86: 'T', 104: 'J', 39: 'MT', 202: 'B', 222: 'B', 145: 'B', 55: 'M', 64: 'J', 89: 'S', 99: 'MS', 54: 'JMTS',
  21: 'B', 111: 'S', 61: 'M', 875: 'T', 517: 'JM', 412: 'S', 254: 'J', 234: 'J', 157: 'BMT', 238: 'JM', 142: 'MS',
  350: 'S', 11: 'JT', 25: 'S', 887: 'JMT', 910: 'BMS',
};
const POSITION_CODES = { T: 'TOP', J: 'JUNGLE', M: 'MIDDLE', B: 'BOTTOM', S: 'UTILITY' };
const OWNED = new Set(CHAMPS.map((c) => c[0]).filter((id) => ![887, 910, 11].includes(id)));

const SPELLS = [
  [4, 'Flash', 'SummonerFlash'], [14, 'Embrasement', 'SummonerIgnite'], [12, 'Téléportation', 'SummonerTeleport'],
  [7, 'Soins', 'SummonerHeal'], [3, 'Fatigue', 'SummonerExhaust'], [21, 'Barrière', 'SummonerBarrier'],
  [11, 'Châtiment', 'SummonerSmite'], [1, 'Purge', 'SummonerBoost'], [6, 'Fantôme', 'SummonerHaste'],
];

const QUEUES = [
  [420, 'Classée Solo/Duo', 'CLASSIC', true], [440, 'Classée Flex', 'CLASSIC', true],
  [400, 'Normale (draft)', 'CLASSIC', false], [490, 'Partie rapide', 'CLASSIC', false], [450, 'ARAM', 'ARAM', false],
];

const NAMES = ['Kiwi', 'Moustache', 'Toi', 'NoFlashNoFun', 'Baguette'];
const POSITIONS = ['top', 'jungle', 'middle', 'bottom', 'utility'];
const LOCAL_CELL = 2;

const rand = (a) => a[Math.floor(Math.random() * a.length)];

function iconSvg(id) {
  const champ = CHAMPS.find((c) => c[0] === id);
  const label = champ ? champ[1].replace(/[^A-Za-z]/g, '').slice(0, 2) : String(id);
  const hue = (id * 47) % 360;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},55%,42%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},60%,22%)"/></linearGradient></defs><rect width="120" height="120" fill="url(#g)"/><text x="60" y="76" font-family="Segoe UI,Arial" font-size="46" font-weight="700" fill="rgba(255,255,255,.9)" text-anchor="middle">${label}</text></svg>`,
  );
}

export class MockLcu extends EventEmitter {
  constructor({ log = console.log } = {}) {
    super();
    this.log = log;
    this.connected = false;
    this.phase = 'None';
    this.lobby = null;
    this.search = null;
    this.session = null;
    this.selection = { spell1Id: 4, spell2Id: 14 };
    this.timers = [];
  }

  // Le client simulé démarre « fermé » : le bouton « Lancer League » le connecte.
  start() {
    setInterval(() => this._tick(), 1000);
  }

  launch() {
    if (this.connected || this.launchTimer) return;
    this.log('[mock] lancement du client simulé…');
    this.launchTimer = setTimeout(() => {
      this.launchTimer = null;
      this.connected = true;
      this.log('[mock] client simulé connecté');
      this.emit('connect');
    }, 3000);
  }

  _emit(uri, data) {
    this.emit('event', { uri, eventType: data == null ? 'Delete' : 'Update', data });
  }

  _setPhase(p) {
    this.phase = p;
    this._emit('/lol-gameflow/v1/gameflow-phase', p);
  }

  _later(ms, fn) {
    const t = setTimeout(fn, ms);
    this.timers.push(t);
  }

  _clearTimers() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }

  // --- Boucle d'horloge : file, ready check, champ select ---------------------------
  _tick() {
    if (this.phase === 'Matchmaking' && this.search) {
      this.search.timeInQueue += 1;
      this._emit('/lol-matchmaking/v1/search', this.search);
      if (this.search.timeInQueue >= 6) {
        this.search.searchState = 'Found';
        this.search.readyCheck = { state: 'InProgress', playerResponse: 'None', timer: 0, declinerIds: [] };
        this._setPhase('ReadyCheck');
      }
    } else if (this.phase === 'ReadyCheck' && this.search?.readyCheck) {
      const rc = this.search.readyCheck;
      rc.timer += 1;
      this._emit('/lol-matchmaking/v1/ready-check', rc);
      if (rc.timer >= 12 && rc.playerResponse === 'None') {
        this.log('[mock] ready check expiré');
        this.search = null;
        this._setPhase('Lobby');
      }
    } else if (this.phase === 'ChampSelect' && this.session) {
      this._csTick();
    }
  }

  // --- Champ select simulé -------------------------------------------------------------
  _startChampSelect() {
    let id = 1;
    const act = (cell, type) => ({ id: id++, actorCellId: cell, championId: 0, completed: false, isAllyAction: cell < 5, isInProgress: false, type, pickTurn: 0 });
    const cell = (cellId) => ({
      cellId,
      championId: 0,
      championPickIntent: 0,
      assignedPosition: POSITIONS[cellId % 5],
      spell1Id: cellId === LOCAL_CELL ? this.selection.spell1Id : 4,
      spell2Id: cellId === LOCAL_CELL ? this.selection.spell2Id : rand([14, 12, 7, 11, 3]),
      summonerId: cellId < 5 ? 1000 + cellId : 0,
      gameName: cellId < 5 ? NAMES[cellId] : '',
      nameVisibilityType: cellId < 5 ? 'VISIBLE' : 'HIDDEN',
      selectedSkinId: 0,
    });
    this.session = {
      gameId: Date.now(),
      localPlayerCellId: LOCAL_CELL,
      isSpectating: false,
      benchEnabled: false,
      benchChampions: [],
      allowRerolling: false,
      rerollsRemaining: 0,
      myTeam: [0, 1, 2, 3, 4].map(cell),
      theirTeam: [5, 6, 7, 8, 9].map(cell),
      actions: [
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => act(c, 'ban')),
        [{ ...act(-1, 'ten_bans_reveal') }],
        [act(0, 'pick')],
        [act(5, 'pick'), act(6, 'pick')],
        [act(1, 'pick'), act(2, 'pick')],
        [act(7, 'pick'), act(8, 'pick')],
        [act(3, 'pick'), act(4, 'pick')],
        [act(9, 'pick')],
      ],
      timer: { phase: 'PLANNING', adjustedTimeLeftInPhase: 8000, totalTimeInPhase: 8000, isInfinite: false },
    };
    this.groupIndex = -1;
    this.phaseEnd = Date.now() + 8000;
    // Comme le vrai client en classée : les bans sont déjà « en cours » pendant la déclaration.
    for (const a of this.session.actions[0]) a.isInProgress = true;
    // Intentions des alliés pendant la déclaration.
    for (const c of this.session.myTeam) if (c.cellId !== LOCAL_CELL && Math.random() < 0.7) c.championPickIntent = rand(CHAMPS)[0];
    this._setPhase('ChampSelect');
    this._pushSession();
  }

  _pushSession() {
    const t = this.session.timer;
    t.adjustedTimeLeftInPhase = Math.max(0, this.phaseEnd - Date.now());
    this._emit('/lol-champ-select/v1/session', this.session);
  }

  _taken() {
    const ids = new Set();
    for (const g of this.session.actions) for (const a of g) if (a.completed && a.championId) ids.add(a.championId);
    return ids;
  }

  _randomFree() {
    const taken = this._taken();
    return rand(CHAMPS.filter((c) => !taken.has(c[0])))[0];
  }

  _startGroup(i) {
    const s = this.session;
    this.groupIndex = i;
    const group = s.actions[i];
    if (!group) {
      s.timer = { phase: 'FINALIZATION', totalTimeInPhase: 15000, isInfinite: false };
      this.phaseEnd = Date.now() + 15000;
      this._pushSession();
      return;
    }
    if (group[0].type === 'ten_bans_reveal') {
      group[0].completed = true;
      return this._startGroup(i + 1);
    }
    const dur = group[0].type === 'ban' ? 25000 : 25000;
    s.timer = { phase: 'BAN_PICK', totalTimeInPhase: dur, isInfinite: false };
    this.phaseEnd = Date.now() + dur;
    for (const a of group) {
      a.isInProgress = true;
      if (a.actorCellId === LOCAL_CELL) continue;
      // Les bots survolent puis valident.
      const hoverAt = 800 + Math.random() * 2500;
      this._later(hoverAt, () => {
        if (a.completed) return;
        a.championId = a.type === 'pick' && a.isAllyAction ? this._cell(a.actorCellId).championPickIntent || this._randomFree() : this._randomFree();
        if (this._taken().has(a.championId)) a.championId = this._randomFree();
        this._pushSession();
      });
      this._later(hoverAt + 1500 + Math.random() * 3000, () => this._complete(a, a.championId || this._randomFree()));
    }
    this._pushSession();
  }

  _cell(cellId) {
    return [...this.session.myTeam, ...this.session.theirTeam].find((c) => c.cellId === cellId);
  }

  _complete(a, championId) {
    if (a.completed || this.phase !== 'ChampSelect') return;
    a.championId = championId;
    a.completed = true;
    a.isInProgress = false;
    if (a.type === 'pick') this._cell(a.actorCellId).championId = championId;
    const group = this.session.actions[this.groupIndex];
    if (group.every((x) => x.completed)) this._startGroup(this.groupIndex + 1);
    else this._pushSession();
  }

  _csTick() {
    const s = this.session;
    const left = this.phaseEnd - Date.now();
    if (left > 0) return this._pushSession();
    if (s.timer.phase === 'PLANNING') return this._startGroup(0);
    if (s.timer.phase === 'BAN_PICK') {
      for (const a of s.actions[this.groupIndex] || []) {
        if (!a.completed) this._complete(a, a.type === 'ban' ? a.championId : a.championId || this._randomFree());
      }
      return;
    }
    if (s.timer.phase === 'FINALIZATION') {
      this.session = null;
      this._emit('/lol-champ-select/v1/session', null);
      this._setPhase('GameStart');
      this._later(3000, () => this._setPhase('InProgress'));
      this._later(25000, () => this._setPhase('EndOfGame'));
    }
  }

  // --- REST simulé ------------------------------------------------------------------------
  async request(method, p, body, { raw = false } = {}) {
    await new Promise((r) => setTimeout(r, 15));
    const ok = (data = null) => ({ status: data == null ? 204 : 200, data });
    const notFound = () => ({ status: 404, data: { errorCode: 'RPC_ERROR', message: 'not found' } });
    const bad = (message) => ({ status: 400, data: { errorCode: 'RPC_ERROR', message } });
    let m;

    if (raw) {
      m = p.match(/champion-icons\/(\d+)\.png$/);
      if (m) return { status: 200, data: iconSvg(Number(m[1])), contentType: 'image/svg+xml' };
      m = p.match(/Summoner(\w+)\.png$/);
      if (m) {
        const sp = SPELLS.find((s) => p.includes(s[2]));
        const hue = ((sp?.[0] || 1) * 67) % 360;
        return {
          status: 200,
          contentType: 'image/svg+xml',
          data: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="6" fill="hsl(${hue},50%,35%)"/><text x="32" y="42" font-family="Arial" font-size="26" font-weight="700" fill="#fff" text-anchor="middle">${(sp?.[1] || '?')[0]}</text></svg>`),
        };
      }
      return notFound();
    }

    const key = `${method} ${p}`;
    switch (key) {
      case 'GET /lol-gameflow/v1/gameflow-phase':
        return ok(this.phase);
      case 'GET /lol-gameflow/v1/session':
        return ok({ gameData: { queue: { id: this.lobby?.gameConfig.queueId || 420, gameMode: 'CLASSIC' } }, map: { id: 11 } });
      case 'GET /lol-summoner/v1/current-summoner':
        return ok({ summonerId: 1000 + LOCAL_CELL, puuid: 'mock-puuid', gameName: 'Toi', tagLine: 'EUW', profileIconId: 29, summonerLevel: 312 });
      case 'GET /lol-lobby/v2/lobby':
        return this.lobby ? ok(this.lobby) : notFound();
      case 'GET /lol-matchmaking/v1/search':
        return this.search ? ok(this.search) : notFound();
      case 'GET /lol-champ-select/v1/session':
        if (!this.session) return notFound();
        this.session.timer.adjustedTimeLeftInPhase = Math.max(0, this.phaseEnd - Date.now());
        return ok(this.session);
      case 'GET /lol-champ-select/v1/pickable-champion-ids':
        return ok(this.session ? [...OWNED] : []);
      case 'GET /lol-game-data/assets/v1/champion-summary.json':
        return ok([
          { id: -1, name: 'Aucun', alias: 'None', squarePortraitPath: '/lol-game-data/assets/v1/champion-icons/-1.png', roles: [] },
          ...CHAMPS.map(([id, name, roles]) => ({ id, name, alias: name.replace(/\W/g, ''), squarePortraitPath: `/lol-game-data/assets/v1/champion-icons/${id}.png`, roles })),
        ]);
      case 'GET /lol-perks/v1/recommended-champion-positions':
        return ok(Object.fromEntries(Object.entries(RECOMMENDED).map(([id, p]) => [id, { recommendedPositions: [...p].map((c) => POSITION_CODES[c]) }])));
      case 'GET /lol-game-data/assets/v1/summoner-spells.json':
        return ok(SPELLS.map(([id, name, file]) => ({ id, name, iconPath: `/lol-game-data/assets/DATA/Spells/Icons2D/${file}.png`, gameModes: ['CLASSIC', 'ARAM'] })));
      case 'GET /lol-game-queues/v1/queues':
        return ok(QUEUES.map(([id, description, gameMode, isRanked]) => ({ id, description, shortName: description, gameMode, isRanked, category: 'PvP', queueAvailability: 'Available', mapId: gameMode === 'ARAM' ? 12 : 11 })));

      case 'POST /lol-lobby/v2/lobby': {
        if (!['None', 'Lobby'].includes(this.phase)) return bad('impossible maintenant');
        const q = QUEUES.find((x) => x[0] === body?.queueId);
        if (!q) return bad('file inconnue');
        const prev = this.lobby?.localMember;
        const member = {
          summonerId: 1000 + LOCAL_CELL,
          puuid: 'mock-puuid',
          gameName: 'Toi',
          isLeader: true,
          firstPositionPreference: prev?.firstPositionPreference || 'UNSELECTED',
          secondPositionPreference: prev?.secondPositionPreference || 'UNSELECTED',
        };
        this.lobby = {
          canStartActivity: true,
          gameConfig: { queueId: q[0], gameMode: q[2], isCustom: false, showPositionSelector: q[2] === 'CLASSIC' && q[0] !== 490 },
          localMember: member,
          members: [member],
          restrictions: [],
        };
        this.search = null;
        this._emit('/lol-lobby/v2/lobby', this.lobby);
        this._setPhase('Lobby');
        return ok(this.lobby);
      }
      case 'DELETE /lol-lobby/v2/lobby':
        this.lobby = null;
        this.search = null;
        this._emit('/lol-lobby/v2/lobby', null);
        this._setPhase('None');
        return ok();
      case 'PUT /lol-lobby/v2/lobby/members/localMember/position-preferences': {
        if (!this.lobby) return notFound();
        const lm = this.lobby.localMember;
        lm.firstPositionPreference = body.firstPreference;
        lm.secondPositionPreference = body.secondPreference;
        this._emit('/lol-lobby/v2/lobby', this.lobby);
        return ok();
      }
      case 'POST /lol-lobby/v2/lobby/matchmaking/search': {
        if (!this.lobby || this.phase !== 'Lobby') return bad('pas de lobby');
        const lm = this.lobby.localMember;
        if (this.lobby.gameConfig.showPositionSelector && (lm.firstPositionPreference === 'UNSELECTED' || (lm.firstPositionPreference !== 'FILL' && lm.secondPositionPreference === 'UNSELECTED'))) {
          return bad('Choisis tes rôles avant de lancer la file');
        }
        this.search = { searchState: 'Searching', timeInQueue: 0, estimatedQueueTime: 94, errors: [], lowPriorityData: { penaltyTime: 0 }, readyCheck: { state: 'Invalid', playerResponse: 'None', timer: 0 } };
        this._setPhase('Matchmaking');
        return ok();
      }
      case 'DELETE /lol-lobby/v2/lobby/matchmaking/search':
        this.search = null;
        this._setPhase('Lobby');
        return ok();
      case 'POST /lol-matchmaking/v1/ready-check/accept':
      case 'POST /lol-matchmaking/v1/ready-check/decline': {
        if (this.phase !== 'ReadyCheck') return bad('pas de ready check');
        const accept = p.endsWith('accept');
        this.search.readyCheck.playerResponse = accept ? 'Accepted' : 'Declined';
        this._emit('/lol-matchmaking/v1/ready-check', this.search.readyCheck);
        this._later(accept ? 2500 : 800, () => {
          this.search = null;
          if (accept) this._startChampSelect();
          else this._setPhase('Lobby');
        });
        return ok();
      }
      case 'PATCH /lol-champ-select/v1/session/my-selection':
        Object.assign(this.selection, body);
        if (this.session) Object.assign(this._cell(LOCAL_CELL), body);
        this.session && this._pushSession();
        return ok();
      case 'POST /lol-lobby/v2/play-again':
        if (!this.lobby) return bad('pas de lobby');
        this._clearTimers();
        this._setPhase('Lobby');
        return ok();
    }

    m = p.match(/^\/lol-champ-select\/v1\/session\/actions\/(\d+)(\/complete)?$/);
    if (m && this.session) {
      const a = this.session.actions.flat().find((x) => x.id === Number(m[1]));
      if (!a || a.actorCellId !== LOCAL_CELL) return notFound();
      if (a.completed) return bad('action déjà terminée');
      if (method === 'PATCH') {
        const cid = body?.championId ?? a.championId;
        if (cid && this._taken().has(cid)) return bad('champion indisponible');
        if (this.session.timer.phase === 'PLANNING' && a.type === 'pick') {
          this._cell(LOCAL_CELL).championPickIntent = cid;
        } else {
          if (!a.isInProgress) return bad("ce n'est pas ton tour");
          a.championId = cid;
          if (body.completed) return this._complete(a, cid), ok();
        }
        this._pushSession();
        return ok();
      }
      // Comme le vrai client (constaté en partie, ban et pick) : 204 sans rien verrouiller.
      if (method === 'POST' && m[2]) return ok();
    }
    return notFound();
  }
}
