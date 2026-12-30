// Simulated League client (node server/index.js --mock): try the interface without the game.
// Reproduces the shape of the LCU responses for the endpoints LoLPick uses.
import { EventEmitter } from 'node:events';

const CHAMPS = [
  [266, 'Aatrox'], [103, 'Ahri'], [84, 'Akali'],
  [12, 'Alistar'], [32, 'Amumu'], [1, 'Annie'], [22, 'Ashe'],
  [53, 'Blitzcrank'], [51, 'Caitlyn'], [122, 'Darius'],
  [119, 'Draven'], [245, 'Ekko'], [81, 'Ezreal'],
  [86, 'Garen'], [104, 'Graves'], [39, 'Irelia'],
  [202, 'Jhin'], [222, 'Jinx'], [145, "Kai'Sa"],
  [55, 'Katarina'], [64, 'Lee Sin'], [89, 'Leona'],
  [99, 'Lux'], [54, 'Malphite'], [21, 'Miss Fortune'],
  [111, 'Nautilus'], [61, 'Orianna'], [875, 'Sett'],
  [517, 'Sylas'], [412, 'Thresh'], [254, 'Vi'],
  [234, 'Viego'], [157, 'Yasuo'], [238, 'Zed'],
  [142, 'Zoe'], [350, 'Yuumi'], [11, 'Master Yi'],
  [25, 'Morgana'], [887, 'Gwen'], [910, 'Hwei'],
];
// Positions recommended by the client (/lol-perks/v1/recommended-champion-positions), taken from
// a real client: T top, J jungle, M middle, B bottom, S support.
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

const RUNES = [
  { id: 50, name: 'Électrocution (défaut)', primaryStyleId: 8100, subStyleId: 8300, selectedPerkIds: [8112], isValid: true, order: 0 },
  { id: 901, name: 'Mage', primaryStyleId: 8200, subStyleId: 8300, selectedPerkIds: [8229], isValid: true, order: 1 },
  { id: 902, name: 'Conquérant', primaryStyleId: 8000, subStyleId: 8400, selectedPerkIds: [8010], isValid: true, order: 2 },
  { id: 903, name: 'Page incomplète', primaryStyleId: 8000, subStyleId: 0, selectedPerkIds: [], isValid: false, order: 3 },
];
const PERK_IDS = [8000, 8100, 8200, 8300, 8400, 8010, 8112, 8229];
const FRIENDS = [
  { summonerId: 2001, gameName: 'Moustache', availability: 'chat', product: 'league_of_legends' },
  { summonerId: 2002, gameName: 'Baguette', availability: 'dnd', product: 'league_of_legends' },
  { summonerId: 2003, gameName: 'SurTéléphone', availability: 'mobile', product: 'league_of_legends' },
  { summonerId: 2004, gameName: 'HorsLigne', availability: 'offline', product: '' },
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
    this.selection = { spell1Id: 4, spell2Id: 14, selectedSkinId: 0 };
    this.runePage = 50;
    this.invitations = [];
    this.timers = [];
  }

  // The simulated client starts "closed": the "Launch League" button connects it.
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
      // An invitation from a friend, shortly after the start.
      setTimeout(() => {
        this.invitations = [{ invitationId: 'demo-1', fromSummonerId: 2001, fromSummonerName: 'Moustache', state: 'Pending', canAcceptInvitation: true, gameConfig: { queueId: 450 } }];
        this._emit('/lol-lobby/v2/received-invitations', this.invitations);
      }, 15000);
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

  // --- Clock: queue, ready check, champion select -----------------------------------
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

  // --- Simulated champion select -----------------------------------------------------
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
      trades: [],
      pickOrderSwaps: [0, 1, 3, 4].map((cellId, i) => ({ id: 100 + i, cellId, state: 'AVAILABLE' })),
      positionSwaps: [0, 1, 3, 4].map((cellId, i) => ({ id: 200 + i, cellId, state: 'AVAILABLE' })),
      timer: { phase: 'PLANNING', adjustedTimeLeftInPhase: 8000, totalTimeInPhase: 8000, isInfinite: false },
    };
    this.groupIndex = -1;
    this.phaseEnd = Date.now() + 8000;
    // Like the real client in ranked: bans are already "in progress" during the planning phase.
    for (const a of this.session.actions[0]) a.isInProgress = true;
    // Allies' intents during the planning phase.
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

  _swaps() {
    const s = this.session;
    return [['champion', s.trades], ['pick-order', s.pickOrderSwaps], ['position', s.positionSwaps]].flatMap(([kind, list]) => list.map((swap) => ({ kind, swap })));
  }

  // Exchange between the player and an ally, once accepted.
  _doSwap(kind, swap) {
    const mine = this._cell(LOCAL_CELL);
    const ally = this._cell(swap.cellId);
    if (kind === 'champion') [mine.championId, ally.championId] = [ally.championId, mine.championId];
    else if (kind === 'position') [mine.assignedPosition, ally.assignedPosition] = [ally.assignedPosition, mine.assignedPosition];
    else {
      const [a, b] = [LOCAL_CELL, swap.cellId].map((c) => this.session.actions.flat().find((x) => x.type === 'pick' && x.actorCellId === c));
      if (!a.completed && !b.completed) [a.actorCellId, b.actorCellId] = [b.actorCellId, a.actorCellId];
    }
    swap.state = 'AVAILABLE';
    this._pushSession();
  }

  _startGroup(i) {
    const s = this.session;
    this.groupIndex = i;
    // An ally asks to exchange pick order at the start of the bans.
    if (i === 0) this._later(4000, () => ((s.pickOrderSwaps[0].state = 'RECEIVED'), this._pushSession()));
    const group = s.actions[i];
    if (!group) {
      s.timer = { phase: 'FINALIZATION', totalTimeInPhase: 25000, isInfinite: false };
      this.phaseEnd = Date.now() + 25000;
      s.trades = [0, 1, 3, 4].map((cellId, k) => ({ id: 300 + k, cellId, state: 'AVAILABLE' }));
      s.pickOrderSwaps = [];
      this._pushSession();
      return;
    }
    if (group[0].type === 'ten_bans_reveal') {
      group[0].completed = true;
      return this._startGroup(i + 1);
    }
    s.timer = { phase: 'BAN_PICK', totalTimeInPhase: 25000, isInfinite: false };
    this.phaseEnd = Date.now() + 25000;
    for (const a of group) {
      a.isInProgress = true;
      if (a.actorCellId === LOCAL_CELL) continue;
      // Bots hover, then lock in.
      const hoverAt = 800 + Math.random() * 2500;
      this._later(hoverAt, () => {
        if (a.completed) return;
        a.championId = a.type === 'pick' && a.isAllyAction ? this._cell(a.actorCellId).championPickIntent || this._randomFree() : this._randomFree();
        if (this._taken().has(a.championId)) a.championId = this._randomFree();
        this._pushSession();
      });
      this._later(hoverAt + 1500 + Math.random() * 3000, () => this._complete(a, a.championId && !this._taken().has(a.championId) ? a.championId : this._randomFree()));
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

  // --- Simulated REST ------------------------------------------------------------------
  async request(method, p, body, { raw = false } = {}) {
    await new Promise((r) => setTimeout(r, 15));
    const ok = (data = null) => ({ status: data == null ? 204 : 200, data });
    const notFound = () => ({ status: 404, data: { errorCode: 'RPC_ERROR', message: 'not found' } });
    const bad = (message) => ({ status: 400, data: { errorCode: 'RPC_ERROR', message } });
    let m;

    if (raw) {
      m = p.match(/champion-icons\/(\d+)\.png$/);
      if (m) return { status: 200, data: iconSvg(Number(m[1])), contentType: 'image/svg+xml' };
      m = p.match(/(?:perk-images|champion-tiles)\/(\d+)\.(?:png|jpg)$/);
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
          { id: -1, name: 'Aucun', alias: 'None', squarePortraitPath: '/lol-game-data/assets/v1/champion-icons/-1.png' },
          ...CHAMPS.map(([id, name]) => ({ id, name, alias: name.replace(/\W/g, ''), squarePortraitPath: `/lol-game-data/assets/v1/champion-icons/${id}.png` })),
        ]);
      case 'GET /lol-perks/v1/recommended-champion-positions':
        return ok(Object.fromEntries(Object.entries(RECOMMENDED).map(([id, p]) => [id, { recommendedPositions: [...p].map((c) => POSITION_CODES[c]) }])));
      case 'GET /lol-game-data/assets/v1/summoner-spells.json':
        return ok(SPELLS.map(([id, name, file]) => ({ id, name, iconPath: `/lol-game-data/assets/DATA/Spells/Icons2D/${file}.png`, gameModes: ['CLASSIC', 'ARAM'] })));
      case 'GET /lol-game-queues/v1/queues':
        return ok(QUEUES.map(([id, description, gameMode, isRanked]) => ({ id, description, shortName: description, gameMode, isRanked, category: 'PvP', queueAvailability: 'Available', mapId: gameMode === 'ARAM' ? 12 : 11 })));

      case 'GET /lol-game-data/assets/v1/perks.json':
        return ok(PERK_IDS.filter((id) => id % 100).map((id) => ({ id, name: String(id), iconPath: `/lol-game-data/assets/v1/perk-images/${id}.png` })));
      case 'GET /lol-game-data/assets/v1/perkstyles.json':
        return ok({ styles: PERK_IDS.filter((id) => id % 100 === 0).map((id) => ({ id, name: String(id), iconPath: `/lol-game-data/assets/v1/perk-images/${id}.png` })) });
      case 'GET /lol-perks/v1/pages':
        return ok(RUNES);
      case 'GET /lol-perks/v1/currentpage':
        return ok(RUNES.find((r) => r.id === this.runePage));
      case 'PUT /lol-perks/v1/currentpage':
        if (!RUNES.some((r) => r.id === body)) return notFound();
        this.runePage = body;
        this._emit('/lol-perks/v1/currentpage', body);
        return ok();
      case 'GET /lol-champ-select/v1/skin-carousel-skins': {
        const id = this.session && this._cell(LOCAL_CELL).championId;
        if (!id) return ok([]);
        const skin = (n, extra = {}) => ({ id: id * 1000 + n, championId: id, name: `${CHAMPS.find((c) => c[0] === id)[1]}${n ? ` skin ${n}` : ''}`, tilePath: `/lol-game-data/assets/v1/champion-tiles/${id * 7 + n}.jpg`, unlocked: true, disabled: false, childSkins: [], ...extra });
        return ok([skin(0), skin(1, { childSkins: [skin(2, { colors: ['#D33528', '#D33528'] }), skin(3, { colors: ['#27448F', '#54209B'], unlocked: false })] }), skin(4), skin(5, { unlocked: false })]);
      }
      case 'GET /lol-chat/v1/friends':
        return ok(FRIENDS);
      case 'POST /lol-lobby/v2/lobby/invitations': {
        const friend = FRIENDS.find((f) => f.summonerId === body?.[0]?.toSummonerId);
        if (!this.lobby || !friend) return bad('invitation impossible');
        this._later(2000, () => {
          if (!this.lobby || this.lobby.members.length > 1) return;
          this.lobby.members.push({ summonerId: friend.summonerId, gameName: friend.gameName, isLeader: false, firstPositionPreference: 'TOP', secondPositionPreference: 'FILL' });
          this._emit('/lol-lobby/v2/lobby', this.lobby);
        });
        return ok();
      }
      case 'GET /lol-lobby/v2/received-invitations':
        return ok(this.invitations);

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
          allowedInviteOthers: true,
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

    m = p.match(/^\/lol-lobby\/v2\/received-invitations\/([\w-]+)\/(accept|decline)$/);
    if (m && method === 'POST') {
      const invite = this.invitations.find((i) => i.invitationId === m[1]);
      if (!invite) return notFound();
      this.invitations = [];
      this._emit('/lol-lobby/v2/received-invitations', []);
      if (m[2] === 'decline') return ok();
      await this.request('POST', '/lol-lobby/v2/lobby', { queueId: invite.gameConfig.queueId });
      Object.assign(this.lobby.localMember, { isLeader: false, allowedInviteOthers: false });
      this.lobby.members.unshift({ summonerId: 2001, gameName: 'Moustache', isLeader: true, firstPositionPreference: 'TOP', secondPositionPreference: 'FILL' });
      this._emit('/lol-lobby/v2/lobby', this.lobby);
      return ok();
    }

    m = p.match(/^\/lol-champ-select\/v1\/session\/(champion|pick-order|position)-swaps\/(\d+)\/(request|accept|decline|cancel)$/);
    if (m && method === 'POST' && this.session) {
      const { swap } = this._swaps().find((x) => x.kind === m[1] && x.swap.id === Number(m[2])) || {};
      if (!swap || swap.state !== { request: 'AVAILABLE', cancel: 'SENT' }[m[3]] && (m[3] === 'request' || m[3] === 'cancel' || swap.state !== 'RECEIVED')) return bad('échange impossible');
      if (m[3] === 'accept') this._doSwap(m[1], swap);
      else {
        swap.state = m[3] === 'request' ? 'SENT' : 'AVAILABLE';
        this._pushSession();
        if (m[3] === 'request') this._later(2500, () => swap.state === 'SENT' && this.session && this._doSwap(m[1], swap)); // the ally accepts
      }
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
      // Like the real client (observed in games, ban and pick): 204 without locking anything.
      if (method === 'POST' && m[2]) return ok();
    }
    return notFound();
  }
}
