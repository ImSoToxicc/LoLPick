// LoLPick : interface mobile. État poussé par le serveur (SSE), actions envoyées en POST /api/action.

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const view = $('#view');

// ---------------------------------------------------------------------------------------
// Données
// ---------------------------------------------------------------------------------------
let S = null; // dernier état reçu
let receivedAt = 0; // performance.now() à la réception
let STATIC = { champions: [], spells: [], queues: [], version: -1 };
const champById = new Map();
const spellById = new Map();
const queueById = new Map();

const asset = (p) => (p ? '/asset' + p : '');
const champIcon = (id) => asset(champById.get(id)?.icon || `/lol-game-data/assets/v1/champion-icons/${id}.png`);
const champName = (id) => champById.get(id)?.name || (id ? `#${id}` : '');
const spellIcon = (id) => asset(spellById.get(id)?.icon);

const QUEUE_ORDER = [420, 440, 400, 490, 480, 450];
const QUEUE_FALLBACK = { 420: 'Classée Solo/Duo', 440: 'Classée Flex', 400: 'Normale (draft)', 490: 'Partie rapide', 480: 'Partie rapide', 450: 'ARAM' };
const MAP_NAMES = { 11: "Faille de l'invocateur", 12: 'Abîme hurlant', 30: 'Arène' };
const queueName = (id) => queueById.get(id)?.name || QUEUE_FALLBACK[id] || (id ? `File ${id}` : '');

const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY', 'FILL'];
const ROLE_NAMES = { TOP: 'Haut', JUNGLE: 'Jungle', MIDDLE: 'Milieu', BOTTOM: 'Bas', UTILITY: 'Support', FILL: 'Remplissage', UNSELECTED: '—' };
// Icônes officielles du client (rcp-fe-lol-static-assets/svg/position-*.svg, extraites des
// archives .wad du client), recolorées en currentColor. Remplissage et « non choisi »
// reproduisent les icônes du sélecteur de rôles du salon (rcp-fe-lol-parties).
const FILL_BAR = '4,17 6.5,14.6 27.5,14.6 30,17 27.5,19.4 6.5,19.4';
const ROLE_SVG = {
  TOP: '<path opacity=".5" fill-rule="evenodd" d="M21,14H14v7h7V14Zm5-3V26L11.014,26l-4,4H30V7.016Z"/><polygon points="4 4 4.003 28.045 9 23 9 9 23 9 28.045 4.003 4 4"/>',
  JUNGLE: '<path fill-rule="evenodd" d="M25,3c-2.128,3.3-5.147,6.851-6.966,11.469A42.373,42.373,0,0,1,20,20a27.7,27.7,0,0,1,1-3C21,12.023,22.856,8.277,25,3ZM13,20c-1.488-4.487-4.76-6.966-9-9,3.868,3.136,4.422,7.52,5,12l3.743,3.312C14.215,27.917,16.527,30.451,17,31c4.555-9.445-3.366-20.8-8-28C11.67,9.573,13.717,13.342,13,20Zm8,5a15.271,15.271,0,0,1,0,2l4-4c0.578-4.48,1.132-8.864,5-12C24.712,13.537,22.134,18.854,21,25Z"/>',
  MIDDLE: '<path opacity=".5" fill-rule="evenodd" d="M30,12.968l-4.008,4L26,26H17l-4,4H30ZM16.979,8L21,4H4V20.977L8,17,8,8h8.981Z"/><polygon points="25 4 4 25 4 30 9 30 30 9 30 4 25 4"/>',
  BOTTOM: '<path opacity=".5" fill-rule="evenodd" d="M13,20h7V13H13v7ZM4,4V26.984l3.955-4L8,8,22.986,8l4-4H4Z"/><polygon points="29.997 5.955 25 11 25 25 11 25 5.955 29.997 30 30 29.997 5.955"/>',
  UTILITY: '<path fill-rule="evenodd" d="M26,13c3.535,0,8-4,8-4H23l-3,3,2,7,5-2-3-4h2ZM22,5L20.827,3H13.062L12,5l5,6Zm-5,9-1-1L13,28l4,3,4-3L18,13ZM11,9H0s4.465,4,8,4h2L7,17l5,2,2-7Z"/>',
  FILL: `<polygon points="${FILL_BAR}"/><polygon points="${FILL_BAR}" transform="rotate(60 17 17)"/><polygon points="${FILL_BAR}" transform="rotate(-60 17 17)"/>`,
  UNSELECTED: '<polygon points="17,13.2 20.8,17 17,20.8 13.2,17"/><polygon points="13.8,5.2 20.2,5.2 17,1.8"/><polygon points="13.8,28.8 20.2,28.8 17,32.2"/><polygon points="5.2,13.8 5.2,20.2 1.8,17"/><polygon points="28.8,13.8 28.8,20.2 32.2,17"/>',
};
const roleSvg = (r) => `<svg viewBox="0 0 34 34">${ROLE_SVG[(r || 'UNSELECTED').toUpperCase()] || ROLE_SVG.UNSELECTED}</svg>`;
const roleIco = (r) => `<span class="role-ico">${roleSvg(r)}</span>`;
const POS_TO_ROLE = { top: 'TOP', jungle: 'JUNGLE', middle: 'MIDDLE', bottom: 'BOTTOM', utility: 'UTILITY' };

const store = {
  get favs() {
    try { return new Set(JSON.parse(localStorage.getItem('lolpick.favs') || '[]')); } catch { return new Set(); }
  },
  set favs(set) { localStorage.setItem('lolpick.favs', JSON.stringify([...set])); },
};

// ---------------------------------------------------------------------------------------
// Utilitaires UI
// ---------------------------------------------------------------------------------------
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 5000 : 2500);
}

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

const elapsed = () => (performance.now() - receivedAt) / 1000;

// Remplace le HTML d'un conteneur seulement s'il a changé (évite les clignotements d'images).
function patch(el, html) {
  if (el && el._html !== html) {
    el.innerHTML = html;
    el._html = html;
  }
}

async function act(type, payload = {}, btn = null) {
  btn?.classList.add('busy');
  try {
    const r = await fetch('/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, ...payload }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
    return j;
  } catch (e) {
    toast(e.message, 'error');
    report('action échouée', { type, ...payload, erreur: e.message });
    throw e;
  } finally {
    btn?.classList.remove('busy');
  }
}
const quiet = (p) => p.catch(() => {});
let lockInFlight = false;

// Remonte au journal du PC ce qui se passe côté téléphone (erreurs, appuis ignorés) pour le diagnostic.
function report(event, data = {}) {
  try {
    fetch('/api/clientlog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, ...data, phase: S?.session?.timer?.phase || S?.phase }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* journal indisponible */
  }
}
window.addEventListener('error', (e) => {
  // « Script error. » sans fichier : script d'une autre origine (extension, navigateur), illisible et hors LoLPick.
  if (!e.filename && /^Script error\.?$/.test(e.message || '')) return;
  report('erreur JS', { message: e.message, source: `${e.filename}:${e.lineno}` });
});
window.addEventListener('unhandledrejection', (e) => report('promesse rejetée', { message: String(e.reason?.message || e.reason) }));

function openSheet(html) {
  patch($('#sheet'), html);
  $('#sheetWrap').hidden = false;
}
function closeSheet() {
  $('#sheetWrap').hidden = true;
  patch($('#sheet'), '');
  sheetState = null;
}
let sheetState = null;

function vibrate(pattern) {
  try { navigator.vibrate?.(pattern); } catch { /* non supporté */ }
}
let audioCtx = null;
function beep() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    for (const [i, f] of [[0, 880], [0.18, 1175]]) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i);
      g.gain.exponentialRampToValueAtTime(0.25, t + i + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i + 0.16);
      o.connect(g).connect(audioCtx.destination);
      o.start(t + i);
      o.stop(t + i + 0.18);
    }
  } catch { /* audio bloqué tant que l'utilisateur n'a pas touché la page */ }
}
// Anti-veille : écran du téléphone gardé allumé pendant la file, la partie trouvée et la sélection
// des champions. En veille, la page est coupée du PC : elle ne peut ni sonner ni accepter la partie.
// L'API Wake Lock n'existe qu'en HTTPS (ou sur le PC lui-même) ; LoLPick est servi en http:// sur le
// réseau local, d'où le repli éprouvé : une vidéo noire et muette lue en boucle, que ni Android ni
// iPhone n'interrompent par la mise en veille. Lue depuis un blob : Safari exige sinon que le serveur
// gère les requêtes partielles (Range).
const awake = { want: false, lock: null, video: null, active: false };
function setAwakeActive() {
  const active = !!awake.lock || (!!awake.video && !awake.video.paused);
  if (active !== awake.active) {
    awake.active = active;
    if (current === 'queue') screens.queue.update(S);
  }
}
async function wakeNow() {
  if (!awake.want || document.visibilityState !== 'visible') return;
  if ('wakeLock' in navigator && window.isSecureContext) {
    if (awake.lock) return;
    try {
      awake.lock = await navigator.wakeLock.request('screen');
      awake.lock.addEventListener('release', () => { awake.lock = null; setAwakeActive(); });
      return setAwakeActive();
    } catch { /* refusé (batterie faible…) : repli sur la vidéo */ }
  }
  if (!awake.video) {
    const v = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true });
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.className = 'awake-video';
    v.setAttribute('aria-hidden', 'true');
    ['playing', 'pause'].forEach((t) => v.addEventListener(t, setAwakeActive));
    v.addEventListener('ended', () => awake.want && v.play().catch(() => {}));
    document.body.append(v);
    awake.video = v;
    try {
      v.src = URL.createObjectURL(await (await fetch('/awake.mp4')).blob());
    } catch { return; }
  }
  if (awake.video.paused) awake.video.play().catch(() => { /* attend un appui sur l'écran */ });
}
function keepAwake(on) {
  if (on === awake.want) return;
  awake.want = on;
  if (on) return wakeNow();
  awake.lock?.release().catch(() => {});
  awake.lock = null;
  awake.video?.pause();
  setAwakeActive();
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wakeNow());
// Sans appui préalable, certains téléphones (iPhone en mode économie d'énergie) refusent la lecture.
document.addEventListener('pointerdown', () => awake.want && !awake.active && wakeNow(), true);

// Débloque l'audio au premier contact.
document.addEventListener('pointerdown', () => { if (!audioCtx) try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }, { once: true });

// ---------------------------------------------------------------------------------------
// Écrans
// ---------------------------------------------------------------------------------------
const screens = {};

screens.offline = {
  mount(el) {
    el.innerHTML = '<div class="splash" id="off"></div>';
  },
  update(s) {
    const app = s.app || {};
    patch(
      $('#off'),
      app.launching
        ? `<div class="spinner"></div><h1>Lancement de League…</h1>
           <p>Le client démarre sur le PC.</p>`
        : `<div style="font-size:46px;opacity:.8">⏻</div><h1>League n'est pas lancé</h1>
           <p>${app.canLaunch ? 'Lance le client à distance, ou démarre-le sur le PC : cette page se connectera automatiquement.' : 'Riot Client introuvable sur le PC : lance League à la main, cette page se connectera automatiquement.'}</p>
           ${app.canLaunch ? '<div class="actions"><button class="btn primary" data-act="launchLeague">Lancer League of Legends</button></div>' : ''}`,
    );
  },
};

screens.lost = {
  mount(el) {
    el.innerHTML = `<div class="splash"><div class="spinner"></div><h1>Connexion au PC perdue</h1>
      <p>Vérifie que LoLPick tourne toujours sur le PC et que le téléphone est sur le même Wi-Fi.</p></div>`;
  },
};

// ----- Accueil : choix de la file, des rôles, lancement --------------------------------
let rolesOptimistic = null; // { first, second, until }

screens.home = {
  mount(el) {
    el.innerHTML = `
      <section class="card fixed-card" id="fixedCard" hidden>
        <h2>Lien permanent</h2>
        <p>Ce téléphone utilise l'adresse IP du PC, qui peut changer (redémarrage de la box). Passe sur <b>lolpick.local</b> puis ajoute-le à tes favoris ou à l'écran d'accueil : il restera valable.</p>
        <div class="row"><button class="btn primary" data-act="useFixed">Utiliser lolpick.local</button><button class="btn ghost" data-act="dismissFixed">Plus tard</button></div>
      </section>
      <section class="card"><h2>Mode de jeu</h2><div id="queues"></div></section>
      <section class="card" id="rolesCard" hidden><h2>Rôles</h2>
        <div class="role-label">Principal <b id="r1name"></b></div><div class="roles" id="role1"></div>
        <div id="role2wrap"><div class="role-label">Secondaire <b id="r2name"></b></div><div class="roles" id="role2"></div></div>
      </section>
      <section class="card" id="partyCard" hidden><h2>Groupe</h2><div id="party"></div></section>
      <div class="bottom-bar"><div class="bottom-inner" id="homeBar"></div></div>`;
  },
  update(s) {
    const lobby = s.lobby;
    $('#fixedCard').hidden = !fixedAvailable;
    // Files
    const avail = STATIC.queues.length ? STATIC.queues : QUEUE_ORDER.map((id) => ({ id, name: QUEUE_FALLBACK[id] }));
    const main = QUEUE_ORDER.map((id) => avail.find((q) => q.id === id)).filter(Boolean);
    const seen = new Set();
    const mainUniq = main.filter((q) => !seen.has(q.name) && seen.add(q.name));
    const others = avail.filter((q) => !mainUniq.includes(q)).sort((a, b) => a.name.localeCompare(b.name));
    const qBtn = (q) => `<button class="queue ${lobby?.queueId === q.id ? 'on' : ''}" data-act="queue" data-id="${q.id}">
        <b>${esc(q.name)}</b><small>${q.ranked ? 'Classée' : MAP_NAMES[q.mapId] || ''}</small></button>`;
    const otherOpen = others.some((q) => q.id === lobby?.queueId);
    patch(
      $('#queues'),
      `<div class="queue-grid">${mainUniq.map(qBtn).join('')}</div>` +
        (others.length
          ? `<details class="more" ${otherOpen ? 'open' : ''}><summary>Autres modes (${others.length})</summary><div class="queue-grid">${others.map(qBtn).join('')}</div></details>`
          : ''),
    );

    // Rôles
    const showRoles = !!lobby?.showPositionSelector;
    $('#rolesCard').hidden = !showRoles;
    let first = lobby?.localMember?.first || 'UNSELECTED';
    let second = lobby?.localMember?.second || 'UNSELECTED';
    if (rolesOptimistic && performance.now() < rolesOptimistic.until) ({ first, second } = rolesOptimistic);
    else rolesOptimistic = null;
    if (showRoles) {
      const row = (slot, value, other) =>
        ROLES.map((r) => `<button class="role ${value === r ? 'on' : other === r ? 'other' : ''}" data-act="role" data-slot="${slot}" data-role="${r}" aria-label="${ROLE_NAMES[r]}">
            ${roleSvg(r)}</button>`)
          .join('');
      patch($('#role1'), row(1, first, second));
      patch($('#role2'), row(2, second, first));
      $('#r1name').textContent = ROLE_NAMES[first];
      $('#r2name').textContent = ROLE_NAMES[second];
      $('#role2wrap').hidden = first === 'FILL';
    }

    // Groupe
    const members = lobby?.members || [];
    $('#partyCard').hidden = members.length < 2;
    patch(
      $('#party'),
      members
        .map((m) => `<div class="member"><span class="name">${esc(m.name || 'Joueur')}</span>
          ${m.isLeader ? '<span class="crown">♛ chef</span>' : ''}
          ${lobby.showPositionSelector ? `<span class="prefs">${roleIco(m.first)}${m.first !== 'FILL' ? roleIco(m.second) : ''}</span>` : ''}</div>`)
        .join(''),
    );

    // Barre d'action
    let hint = '';
    let disabled = false;
    if (!lobby) { hint = 'Choisis un mode de jeu'; disabled = true; }
    else if (!lobby.localMember?.isLeader) { hint = 'Seul le chef du groupe peut lancer la file'; disabled = true; }
    else if (showRoles && (first === 'UNSELECTED' || (first !== 'FILL' && second === 'UNSELECTED'))) { hint = 'Choisis tes deux rôles'; disabled = true; }
    else if (lobby.restrictions?.length) { hint = `Restriction : ${lobby.restrictions.join(', ')}`; }
    patch(
      $('#homeBar'),
      `${lobby ? `<button class="btn ghost" data-act="leaveLobby" aria-label="Quitter le lobby">✕</button>` : ''}
       <div class="grow">${hint ? `<div class="bar-hint">${esc(hint)}</div>` : ''}
       <button class="btn primary block" data-act="startQueue" ${disabled ? 'disabled' : ''}>Lancer la recherche</button></div>`,
    );
  },
};

// ----- Recherche en cours ----------------------------------------------------------------
screens.queue = {
  mount(el) {
    el.innerHTML = `<div class="center">
      <div class="q-ring"><div><div class="q-time" id="qTime">0:00</div></div></div>
      <div class="q-est" id="qEst" style="margin-top:-8px"></div>
      <div class="q-name" id="qName" style="margin-top:14px"></div>
      <div class="q-roles" id="qRoles"></div>
      <div class="errors" id="qErr"></div>
      <div class="q-awake" id="qAwake"></div></div>
      <div class="bottom-bar"><div class="bottom-inner"><button class="btn ghost danger block" data-act="stopQueue">Annuler la recherche</button></div></div>`;
  },
  update(s) {
    const l = s.lobby;
    $('#qName').textContent = queueName(l?.queueId || s.gameflow?.queueId);
    patch($('#qRoles'), l?.showPositionSelector ? roleIco(l.localMember?.first) + (l.localMember?.first !== 'FILL' ? roleIco(l.localMember?.second) : '') : '');
    $('#qEst').textContent = s.search?.estimatedQueueTime ? `Temps estimé ${fmt(s.search.estimatedQueueTime)}` : '';
    const errs = [...(s.search?.errors || [])];
    if (s.search?.lowPriority) errs.push({ message: `File basse priorité : ${fmt(s.search.lowPriority.penaltyTime)}` });
    patch(
      $('#qErr'),
      errs.map((e) => `<div class="error-item">${esc(e.message || e.type)}${e.penaltyTimeRemaining ? ` — ${fmt(e.penaltyTimeRemaining)}` : ''}</div>`).join(''),
    );
    const aw = $('#qAwake');
    aw.textContent = awake.active ? 'Écran maintenu allumé jusqu’à la partie' : 'Touche l’écran pour le garder allumé pendant la recherche';
    aw.classList.toggle('on', awake.active);
    this.tick();
  },
  tick() {
    const t = (S?.search?.timeInQueue || 0) + elapsed();
    const el = $('#qTime');
    if (el) el.textContent = fmt(t);
  },
};

// ----- Ready check ---------------------------------------------------------------------------
const RC_TOTAL = 12;
screens.ready = {
  mount(el) {
    el.innerHTML = `<div class="center">
      <div class="ready-title">Partie trouvée</div>
      <div class="ready-ring"><svg viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="44"/><circle class="fg" id="rcFg" cx="50" cy="50" r="44" stroke-dasharray="276.5" stroke-dashoffset="0"/></svg><div class="num" id="rcNum">12</div></div>
      <div class="rc-status" id="rcStatus"></div>
      <div class="ready-buttons" id="rcBtns">
        <button class="btn teal" data-act="accept">Accepter</button>
        <button class="btn ghost danger" data-act="decline">Refuser</button>
      </div></div>`;
    vibrate([400, 150, 400, 150, 700]);
    beep();
    setTimeout(beep, 700);
  },
  update(s) {
    const resp = s.search?.readyCheck?.playerResponse;
    const st = $('#rcStatus');
    if (resp === 'Accepted') { st.textContent = '✓ Acceptée — en attente des autres joueurs…'; st.className = 'rc-status ok'; }
    else if (resp === 'Declined') { st.textContent = '✕ Partie refusée'; st.className = 'rc-status bad'; }
    else { st.textContent = ''; st.className = 'rc-status'; }
    $('#rcBtns').hidden = resp === 'Accepted' || resp === 'Declined';
    this.tick();
  },
  tick() {
    const left = Math.max(0, RC_TOTAL - ((S?.search?.readyCheck?.timer || 0) + elapsed()));
    const num = $('#rcNum');
    if (!num) return;
    num.textContent = Math.ceil(left);
    $('#rcFg').setAttribute('stroke-dashoffset', String(276.5 * (1 - left / RC_TOTAL)));
  },
};

// ----- Champ select ----------------------------------------------------------------------------
const cs = {
  gameId: null,
  planned: { ban: 0, pick: 0 },
  autoHovered: new Set(),
  query: '',
  pos: null, // filtre par poste (TOP…UTILITY), comme le client ; null = tous
  tiles: new Map(),
  gridVersion: -1,
  lastTurnKey: null,
  pending: null, // { actionId, championId, at } : survol envoyé, pas encore confirmé par le client
};

const PHASE_LABEL = { PLANNING: 'Déclaration', BAN_PICK: 'Bans & choix', FINALIZATION: 'Finalisation', GAME_STARTING: 'Lancement' };
const norm = (t) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// État local d'une champ select (préparations, survols envoyés…). Remis à zéro à chaque
// nouvelle champ select : les numéros d'action recommencent à 1 et le gameId peut rester à 0,
// donc ceux d'une champ select précédente (dodge) ne doivent pas être réutilisés.
function resetChampSelect() {
  cs.planned = { ban: 0, pick: 0 };
  cs.autoHovered.clear();
  cs.pending = null;
  cs.lastTurnKey = null;
  cs.query = '';
  const input = $('#csSearch');
  if (input) input.value = '';
}

function csDerive(s) {
  const se = s.session;
  const flat = se.actions.flat();
  const me = se.localPlayerCellId;
  const planning = se.timer?.phase === 'PLANNING';
  // En classée, le client marque déjà les bans « en cours » pendant la déclaration (PLANNING) :
  // ce n'est pas encore le tour de bannir, c'est le moment de déclarer son pick.
  const myCurrent = planning
    ? null
    : flat.find((a) => a.actorCellId === me && a.isInProgress && !a.completed && (a.type === 'ban' || a.type === 'pick'));
  const myPending = flat.filter((a) => a.actorCellId === me && !a.completed && (a.type === 'ban' || a.type === 'pick'));
  let mode = null;
  if (myCurrent) mode = myCurrent.type;
  else if (planning && myPending.some((a) => a.type === 'pick')) mode = 'pick';
  else if (myPending.length) mode = myPending[0].type;
  const banned = new Set(flat.filter((a) => a.type === 'ban' && a.completed && a.championId).map((a) => a.championId));
  const picked = new Set(flat.filter((a) => a.type === 'pick' && a.completed && a.championId).map((a) => a.championId));
  for (const c of [...se.myTeam, ...se.theirTeam]) if (c.championId) picked.add(c.championId);
  const allyHints = new Set();
  for (const c of se.myTeam) if (c.cellId !== me) [c.intent, c.championId].forEach((id) => id && allyHints.add(id));
  for (const a of flat) if (a.isAllyAction && a.type === 'pick' && a.actorCellId !== me && a.championId) allyHints.add(a.championId);
  const inProgressCells = new Map(planning ? [] : flat.filter((a) => a.isInProgress && !a.completed).map((a) => [a.actorCellId, a.type]));
  const myCell = se.myTeam.find((c) => c.cellId === me);
  const myPick = flat.find((a) => a.actorCellId === me && a.type === 'pick');
  return { se, flat, me, myCurrent, myPending, planning, mode, banned, picked, allyHints, inProgressCells, myCell, myPick };
}

function slotHtml(c, d, ally) {
  const pickAct = d.flat.filter((a) => a.type === 'pick' && a.actorCellId === c.cellId);
  const locked = pickAct.some((a) => a.completed) && c.championId;
  const hoverAct = pickAct.find((a) => a.isInProgress && a.championId);
  let champ = c.championId || hoverAct?.championId || 0;
  let cls = locked ? 'locked' : '';
  if (!locked && hoverAct?.championId) { champ = hoverAct.championId; cls = 'hover'; }
  else if (!champ && c.intent) { champ = c.intent; cls = 'intent'; }
  const isMe = ally && c.cellId === d.me;
  const activeType = d.inProgressCells.get(c.cellId);
  const active = !!activeType;
  const role = POS_TO_ROLE[c.position];
  const name = isMe ? 'Toi' : c.name || (ally ? 'Allié' : 'Adversaire');
  const champLabel = champ ? champName(champ) + (cls === 'intent' ? ' (prévu)' : cls === 'hover' ? '…' : '') : active ? (activeType === 'ban' ? 'Bannit…' : 'Choisit…') : '';
  const spells = ally && c.spell1Id ? `<div class="spells-mini"><img src="${spellIcon(c.spell1Id)}" alt=""><img src="${spellIcon(c.spell2Id)}" alt=""></div>` : '';
  return `<div class="slot ${isMe ? 'me' : ''} ${active ? 'active' : ''}">
    <div class="portrait ${cls}">${champ ? `<img src="${champIcon(champ)}" alt="">` : ''}</div>
    <div class="slot-info"><div class="slot-name">${esc(name)}</div>
      <div class="slot-sub">${role ? roleIco(role) : ''}<span>${esc(champLabel || (role ? ROLE_NAMES[role] : ''))}</span></div></div>
    ${spells}</div>`;
}

function bansHtml(d, ally) {
  const bans = d.flat.filter((a) => a.type === 'ban' && a.isAllyAction === ally);
  if (!bans.length) return '';
  return `<div class="bans">${bans
    .map((a) => {
      if (a.completed && a.championId) return `<div class="ban"><img src="${champIcon(a.championId)}" alt="" title="${esc(champName(a.championId))}"></div>`;
      if (a.isInProgress && a.championId && a.actorCellId === d.me) return `<div class="ban hover empty"><img src="${champIcon(a.championId)}" alt=""></div>`;
      return '<div class="ban empty"></div>';
    })
    .join('')}</div>`;
}

screens.cs = {
  mount(el) {
    el.innerHTML = `
      <div class="cs-head">
        <div class="cs-row"><div class="cs-phase" id="csPhase"></div><div class="cs-timer" id="csTimer"></div></div>
        <div class="cs-bar"><i id="csBar"></i></div>
        <div class="cs-status" id="csStatus"></div>
      </div>
      <div class="teams"><div class="team ally" id="teamAlly"></div><div class="team enemy" id="teamEnemy"></div></div>
      <section class="card" id="mePanel"></section>
      <section class="card" id="picker">
        <div class="picker-head"><h2 id="pickerTitle">Champions</h2><span class="planned" id="pickerPlanned"></span></div>
        <div class="search"><input id="csSearch" type="search" placeholder="Rechercher un champion…" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"></div>
        <div class="pos-filter" id="posFilter"></div>
        <div class="grid" id="grid"></div>
      </section>
      <div class="bottom-bar action-bar" id="csActionWrap" hidden><div class="bottom-inner" id="csAction">
        <div class="sel-preview"><div class="portrait" id="selPortrait"></div>
          <div style="min-width:0"><b id="selName"></b><small id="selKind"></small></div></div>
        <button class="btn" id="lockBtn" data-act="lock"></button>
      </div></div>`;
    cs.tiles.clear();
    cs.gridVersion = -1;
    const input = $('#csSearch');
    input.value = cs.query;
    input.addEventListener('input', () => { cs.query = input.value; applyGridFilter(); });
    input.addEventListener('focus', () => setTimeout(() => $('#picker')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250));
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const first = [...cs.tiles.values()].find((t) => !t.classList.contains('hide') && !t.classList.contains('off'));
      if (first) { input.blur(); onChampTap(Number(first.dataset.id)); }
    });
    renderPosFilter();
  },
  update(s) {
    if (!s.session) return;
    const d = csDerive(s);
    if (d.se.gameId !== cs.gameId) {
      cs.gameId = d.se.gameId;
      resetChampSelect();
    }
    this.d = d;
    const mine = d.myCell?.championId || (d.myPick?.completed ? d.myPick.championId : 0);
    if (mine) screens.ingame.lastChamp = mine;

    // Tour qui commence : vibration + survol auto du champion préparé.
    const turnKey = d.myCurrent ? `${d.myCurrent.id}` : null;
    if (turnKey && turnKey !== cs.lastTurnKey) {
      vibrate([200, 100, 200]);
      beep();
    }
    cs.lastTurnKey = turnKey;
    if (d.myCurrent && !d.myCurrent.championId && !cs.autoHovered.has(d.myCurrent.id)) {
      cs.autoHovered.add(d.myCurrent.id);
      const planned = cs.planned[d.myCurrent.type];
      const why = planned && unavailableReason(planned, d.myCurrent.type, d, s);
      if (planned && !why) quiet(act('hover', { actionId: d.myCurrent.id, championId: planned }));
      else if (planned) toast(`${champName(planned)} ${why} : choisis un autre champion`, 'error');
    }

    // En-tête
    const timer = d.se.timer || {};
    $('#csPhase').textContent = PHASE_LABEL[timer.phase] || timer.phase || '';
    const st = $('#csStatus');
    let status = '';
    let cls = 'cs-status';
    if (d.myCurrent) {
      status = d.myCurrent.type === 'ban' ? 'À toi de bannir !' : 'À toi de choisir !';
      cls += ' mine is-' + d.myCurrent.type;
    } else if (d.planning) status = 'Déclare ton champion';
    else if (timer.phase === 'FINALIZATION') status = 'Composition finale';
    else if (timer.phase === 'BAN_PICK') {
      const cur = d.flat.find((a) => a.isInProgress && !a.completed);
      if (cur) status = cur.type === 'ban' ? 'Phase de bans…' : cur.isAllyAction ? 'Ton équipe choisit…' : "L'équipe adverse choisit…";
    }
    st.textContent = status;
    st.className = cls;

    // Équipes
    patch($('#teamAlly'), `<div class="team-head"><span>Ton équipe</span>${bansHtml(d, true)}</div>${d.se.myTeam.map((c) => slotHtml(c, d, true)).join('')}`);
    patch(
      $('#teamEnemy'),
      `<div class="team-head"><span>Adversaires</span>${bansHtml(d, false)}</div>${
        d.se.theirTeam.length ? d.se.theirTeam.map((c) => slotHtml(c, d, false)).join('') : '<div class="muted" style="font-size:13px;text-align:right">Équipe cachée</div>'
      }`,
    );

    // Panneau perso : sorts, banc (ARAM), relance
    const me = d.myCell;
    const lockedPick = d.myPick?.completed ? d.myPick.championId || me?.championId : 0;
    patch(
      $('#mePanel'),
      me
        ? `<div class="me-panel">
            ${lockedPick ? `<div class="portrait locked" style="width:52px;height:52px"><img src="${champIcon(lockedPick)}" alt=""></div>` : ''}
            <div class="grow"><b>${lockedPick ? esc(champName(lockedPick)) : 'Toi'}</b>
              <div class="sub">${me.position ? `${roleIco(POS_TO_ROLE[me.position])} ${ROLE_NAMES[POS_TO_ROLE[me.position]]}` : 'Sans rôle'}${lockedPick ? ' · verrouillé ✓' : ''}</div></div>
            ${d.se.allowRerolling ? `<button class="btn ghost" data-act="reroll" style="min-height:46px;padding:0 12px">🎲 ${d.se.rerollsRemaining}</button>` : ''}
            <button class="spell-btn" data-act="spells" data-slot="1" aria-label="Sort 1">${me.spell1Id ? `<img src="${spellIcon(me.spell1Id)}" alt="">` : ''}<span>D</span></button>
            <button class="spell-btn" data-act="spells" data-slot="2" aria-label="Sort 2">${me.spell2Id ? `<img src="${spellIcon(me.spell2Id)}" alt="">` : ''}<span>F</span></button>
          </div>
          ${d.se.benchEnabled && d.se.benchChampions.length ? `<div class="bench">${d.se.benchChampions.map((id) => `<button data-act="bench" data-id="${id}" title="${esc(champName(id))}"><img src="${champIcon(id)}" alt=""></button>`).join('')}</div>` : ''}`
        : '<span class="muted">Spectateur</span>',
    );

    // Sélecteur de champions
    const picker = $('#picker');
    picker.hidden = !d.mode;
    picker.classList.toggle('mode-ban', d.mode === 'ban');
    if (d.mode) {
      $('#pickerTitle').textContent =
        d.mode === 'ban' ? (d.myCurrent ? 'Bannir un champion' : 'Préparer ton ban') : d.myCurrent ? 'Choisir ton champion' : d.planning ? 'Déclarer ton champion' : 'Préparer ton choix';
      const p = [];
      if (cs.planned.ban && d.myPending.some((a) => a.type === 'ban')) p.push(`Ban prévu : ${champName(cs.planned.ban)}${isAvailable(cs.planned.ban, "ban", d, s) ? "" : " (indisponible)"}`);
      if (cs.planned.pick && !d.myCurrent && d.myPending.some((a) => a.type === 'pick')) p.push(`Pick prévu : ${champName(cs.planned.pick)}${isAvailable(cs.planned.pick, "pick", d, s) ? "" : " (indisponible)"}`);
      $('#pickerPlanned').textContent = p.join(' · ');
      buildGrid();
      updateTiles(d, s);
    }

    // Barre d'action
    renderActionBar(d, s);
    this.tick();
  },
  tick() {
    const t = S?.session?.timer;
    const el = $('#csTimer');
    if (!t || !el) return;
    if (t.isInfinite) { el.textContent = '∞'; return; }
    const left = Math.max(0, t.timeLeft / 1000 - elapsed());
    el.textContent = Math.ceil(left);
    el.classList.toggle('low', left <= 5);
    const ratio = t.total ? Math.min(1, left / (t.total / 1000)) : 0;
    $('#csBar').style.transform = `scaleX(${ratio})`;
  },
};

// Sélection faite sur le téléphone mais pas encore confirmée par le client : on la garde affichée
// quelques secondes, sinon la mise à jour suivante (antérieure au survol) l'effacerait.
const PENDING_MS = 4000;
function pendingFor(actionId) {
  const p = cs.pending;
  return p && p.actionId === actionId && Date.now() - p.at < PENDING_MS ? p.championId : 0;
}

function selectedFor(d) {
  if (d.myCurrent) return pendingFor(d.myCurrent.id) || d.myCurrent.championId || 0;
  if (d.planning && d.mode === 'pick') return pendingFor(d.myPick?.id) || d.myCell?.intent || cs.planned.pick || 0;
  return d.mode ? cs.planned[d.mode] || 0 : 0;
}

// null si le champion est sélectionnable, sinon la raison (affichée au toucher).
// Règles (recalculées à chaque mise à jour de la session) :
// - ban : tout champion qui n'est pas déjà banni ;
// - pick : ni banni, ni déjà choisi, et jouable (possédé ; en partie normale, aussi la rotation gratuite,
//   jamais en classée : le serveur filtre la liste).
function unavailableReason(id, mode, d, s) {
  if (d.banned.has(id)) return 'déjà banni';
  if (mode === 'ban') return null;
  if (d.picked.has(id) && d.myCell?.championId !== id) return 'déjà choisi';
  // pickable : champions jouables dans cette file (voir StateStore._ownedOnly). Le client peut renvoyer [-1]
  // pour dire « tous » : une liste vide ou contenant -1 ne restreint rien.
  const set = pickableSet(s.pickable);
  if (mode === 'pick' && set && !set.has(id)) return 'non possédé';
  return null;
}
// Liste des jouables en Set, recalculée seulement quand le serveur en envoie une nouvelle
// (la grille la consulte pour chaque champion à chaque mise à jour).
let pickableCache = { list: null, set: null };
function pickableSet(list) {
  if (pickableCache.list !== list) pickableCache = { list, set: list?.length && !list.includes(-1) ? new Set(list) : null };
  return pickableCache.set;
}
const isAvailable = (id, mode, d, s) => !unavailableReason(id, mode, d, s);

const POSITIONS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

function renderPosFilter() {
  // Postes : seulement si le client les fournit (sinon le filtre masquerait tout). « Tous » retire le filtre.
  const pos = $('#posFilter');
  pos.hidden = !STATIC.champions.some((c) => c.positions?.length);
  patch(
    pos,
    `<button class="pos all ${cs.pos ? '' : 'on'}" data-act="pos" data-role="" aria-pressed="${!cs.pos}">Tous</button>` +
      POSITIONS.map((r) => `<button class="pos ${cs.pos === r ? 'on' : ''}" data-act="pos" data-role="${r}" aria-label="${ROLE_NAMES[r]}" aria-pressed="${cs.pos === r}">${roleSvg(r)}</button>`).join(''),
  );
}

function buildGrid() {
  const grid = $('#grid');
  if (!grid || (cs.gridVersion === STATIC.version && cs.tiles.size)) return;
  cs.gridVersion = STATIC.version;
  cs.tiles.clear();
  renderPosFilter(); // la rangée des postes dépend des données chargées
  const favs = store.favs;
  const list = [...STATIC.champions].sort((a, b) => (favs.has(b.id) - favs.has(a.id)) || a.name.localeCompare(b.name));
  grid.innerHTML = list.length ? '' : '<div class="grid-empty">Chargement des champions…</div>';
  const frag = document.createDocumentFragment();
  for (const c of list) {
    const b = document.createElement('button');
    b.className = 'tile' + (favs.has(c.id) ? ' fav' : '');
    b.dataset.act = 'champ';
    b.dataset.id = c.id;
    b.dataset.search = norm(c.name) + ' ' + norm(c.alias);
    b.dataset.pos = (c.positions || []).join(' ');
    b.innerHTML = `<div class="img"><img loading="lazy" src="${asset(c.icon)}" alt=""></div><span>${esc(c.name)}</span>`;
    frag.append(b);
    cs.tiles.set(c.id, b);
  }
  grid.append(frag);
  const empty = document.createElement('div');
  empty.className = 'grid-empty';
  empty.id = 'gridEmpty';
  empty.hidden = true;
  empty.textContent = 'Aucun champion trouvé';
  grid.append(empty);
  applyGridFilter();
}

function applyGridFilter() {
  const q = norm(cs.query);
  let shown = 0;
  for (const t of cs.tiles.values()) {
    let ok = !q || t.dataset.search.includes(q);
    if (ok && cs.pos) ok = t.dataset.pos.split(' ').includes(cs.pos);
    t.classList.toggle('hide', !ok);
    if (ok) shown++;
  }
  const empty = $('#gridEmpty');
  if (empty) empty.hidden = shown > 0;
}

function updateTiles(d, s) {
  const sel = selectedFor(d);
  for (const [id, t] of cs.tiles) {
    t.classList.toggle('off', !isAvailable(id, d.mode, d, s));
    t.classList.toggle('sel', id === sel);
    t.classList.toggle('ally', d.mode === 'pick' && d.allyHints.has(id));
  }
}

// La barre d'action garde les mêmes éléments (bouton compris) : seuls leurs contenus changent.
// Remplacer le bouton à chaque mise à jour du client faisait perdre les appuis.
function renderActionBar(d, s) {
  const wrap = $('#csActionWrap');
  if (!d.myCurrent) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  const sel = selectedFor(d);
  const isBan = d.myCurrent.type === 'ban';
  const okSel = !!sel && isAvailable(sel, d.myCurrent.type, d, s);
  patch($('#selPortrait'), sel ? `<img src="${champIcon(sel)}" alt="">` : '');
  $('#selName').textContent = sel ? champName(sel) : 'Touche un champion';
  $('#selKind').textContent = isBan ? 'Ban' : 'Choix';
  const btn = $('#lockBtn');
  btn.className = `btn ${isBan ? 'danger' : 'primary'}${okSel ? '' : ' soft-off'}${lockInFlight ? ' busy' : ''}`;
  btn.textContent = lockInFlight ? (isBan ? 'Bannissement…' : 'Verrouillage…') : isBan ? 'Bannir' : 'Verrouiller';
}

function onChampTap(id) {
  const d = screens.cs.d;
  if (!d?.mode || !S) return report('tap ignoré', { id, raison: 'aucune action en cours' });
  const why = unavailableReason(id, d.mode, d, S);
  if (why) {
    toast(`${champName(id)} : ${why}`, 'error');
    return report('tap ignoré', { id, mode: d.mode, raison: why });
  }
  if (d.myCurrent) {
    // Survol immédiat (visible par l'équipe), verrouillage via le bouton.
    const actionId = d.myCurrent.id;
    cs.pending = { actionId, championId: id, at: Date.now() };
    updateTiles(d, S);
    renderActionBar(d, S);
    act('hover', { actionId, championId: id }).catch(() => {
      if (cs.pending?.actionId === actionId) cs.pending = null;
      if (S) screens.cs.update(S);
    });
  } else if (d.planning && d.mode === 'pick' && d.myPick) {
    cs.planned.pick = id;
    cs.pending = { actionId: d.myPick.id, championId: id, at: Date.now() };
    updateTiles(d, S);
    quiet(act('hover', { actionId: d.myPick.id, championId: id }));
  } else {
    cs.planned[d.mode] = cs.planned[d.mode] === id ? 0 : id;
    updateTiles(d, S);
    screens.cs.update(S);
    if (cs.planned[d.mode]) toast(`${d.mode === 'ban' ? 'Ban' : 'Pick'} prévu : ${champName(id)} (survolé automatiquement à ton tour)`, 'ok');
  }
}

function toggleFav(id) {
  const favs = store.favs;
  if (favs.has(id)) favs.delete(id);
  else favs.add(id);
  store.favs = favs;
  cs.tiles.get(id)?.classList.toggle('fav', favs.has(id));
  toast(favs.has(id) ? `★ ${champName(id)} ajouté aux favoris` : `${champName(id)} retiré des favoris`);
  // Réordonne : favoris en premier.
  cs.gridVersion = -1;
  buildGrid();
  if (screens.cs.d && S) updateTiles(screens.cs.d, S);
}

function openSpells(slot) {
  const me = screens.cs.d?.myCell;
  if (!me) return;
  sheetState = { kind: 'spells', slot };
  renderSpellSheet();
}

function renderSpellSheet() {
  const me = screens.cs.d?.myCell;
  if (!sheetState || !me) return;
  const mode = S?.gameflow?.gameMode || 'CLASSIC';
  const spells = STATIC.spells.filter((sp) => !sp.gameModes?.length || sp.gameModes.includes(mode));
  const cur = sheetState.slot === 1 ? me.spell1Id : me.spell2Id;
  openSheet(`<h3>Sorts d'invocateur</h3>
    <div class="slot-tabs">
      <button class="${sheetState.slot === 1 ? 'on' : ''}" data-act="spellSlot" data-slot="1"><img src="${spellIcon(me.spell1Id)}" alt="">D</button>
      <button class="${sheetState.slot === 2 ? 'on' : ''}" data-act="spellSlot" data-slot="2"><img src="${spellIcon(me.spell2Id)}" alt="">F</button>
    </div>
    <div class="spell-grid">${spells
      .map((sp) => `<button class="spell-opt ${sp.id === cur ? 'on' : ''}" data-act="spellPick" data-id="${sp.id}"><img src="${asset(sp.icon)}" alt="">${esc(sp.name)}</button>`)
      .join('')}</div>`);
}

// ----- En partie / fin de partie ------------------------------------------------------------
function myChampion(s) {
  return s.session?.myTeam?.find((c) => c.cellId === s.session.localPlayerCellId)?.championId || s.gameflow?.myChampionId || screens.ingame.lastChamp || 0;
}

screens.ingame = {
  lastChamp: 0,
  mount(el) {
    el.innerHTML = '<div class="splash" id="ig"></div>';
  },
  update(s) {
    const champ = myChampion(s);
    patch(
      $('#ig'),
      `${champ ? `<div class="big-portrait"><img src="${champIcon(champ)}" alt=""></div>` : '<div class="spinner"></div>'}
       <h1>${s.phase === 'GameStart' ? 'Lancement de la partie…' : 'Partie en cours'}</h1>
       <p>${champ ? `${esc(champName(champ))} — ` : ''}${esc(queueName(s.gameflow?.queueId))}</p><p>Bonne game !</p>`,
    );
  },
};

screens.end = {
  mount(el) {
    el.innerHTML = `<div class="splash"><div style="font-size:52px">🏁</div><h1>Partie terminée</h1>
      <p>Relance une recherche dans le même mode ou reviens à l'accueil.</p>
      <div class="actions"><button class="btn primary" data-act="playAgain">Rejouer</button>
      <button class="btn ghost" data-act="leaveLobby">Accueil</button></div></div>`;
  },
};

screens.loading = {
  mount(el) {
    el.innerHTML = '<div class="splash"><div class="spinner"></div><h1>Chargement…</h1></div>';
  },
};

// ---------------------------------------------------------------------------------------
// Routage des écrans
// ---------------------------------------------------------------------------------------
let current = null;
let link = 'connecting'; // connecting | ok | lost

function screenKey(s) {
  if (link === 'lost' && !s) return 'lost';
  if (!s) return 'loading';
  if (!s.connected) return 'offline';
  switch (s.phase) {
    case 'Matchmaking':
      return 'queue';
    case 'ReadyCheck':
      return 'ready';
    case 'ChampSelect':
      return s.session ? 'cs' : 'loading';
    case 'GameStart':
    case 'InProgress':
    case 'Reconnect':
      return 'ingame';
    case 'WaitingForStats':
    case 'PreEndOfGame':
    case 'EndOfGame':
      return 'end';
    default:
      return 'home';
  }
}

function render() {
  const key = screenKey(S);
  if (key !== current) {
    if (current === 'cs') screens.ingame.lastChamp = myChampion(S || {}) || screens.ingame.lastChamp;
    current = key;
    view.innerHTML = '';
    view._html = null;
    screens[key].mount(view);
    window.scrollTo(0, 0);
    if (sheetState && key !== 'cs') closeSheet();
  }
  keepAwake(key === 'queue' || key === 'ready' || key === 'cs');
  if (S) screens[key].update?.(S);
  if (sheetState?.kind === 'spells') renderSpellSheet();

  // Barre du haut
  $('#dot').className = 'dot ' + (link === 'ok' ? (S?.connected ? 'ok' : 'wait') : '');
  $('#dot').title = link !== 'ok' ? 'Connexion au PC perdue' : S?.connected ? 'Client League connecté' : 'Client League non détecté';
  $('#who').textContent = S?.me ? S.me.gameName + (S.me.tagLine ? ` #${S.me.tagLine}` : '') : '';
  const banner = $('#banner');
  banner.hidden = !(link === 'lost' && S);
  banner.textContent = 'Connexion au PC perdue — reconnexion…';
}

// Horloge : minuteurs locaux entre deux mises à jour.
setInterval(() => screens[current]?.tick?.(), 250);

// ---------------------------------------------------------------------------------------
// Connexion au serveur
// ---------------------------------------------------------------------------------------
let staticLoading = null;
async function loadStatic(version) {
  if (STATIC.version === version || staticLoading === version) return;
  staticLoading = version;
  try {
    const r = await fetch('/api/static');
    if (!r.ok) return;
    STATIC = await r.json();
    champById.clear();
    spellById.clear();
    queueById.clear();
    STATIC.champions.forEach((c) => champById.set(c.id, c));
    STATIC.spells.forEach((sp) => spellById.set(sp.id, sp));
    STATIC.queues.forEach((q) => queueById.set(q.id, q));
    if (current) {
      // Force un rendu complet avec les noms/icônes.
      current = null;
      render();
    }
  } catch {
    /* réessayé à la prochaine mise à jour */
  } finally {
    staticLoading = null;
  }
}

let es = null;
let retryTimer = null;
const retry = () => {
  clearTimeout(retryTimer); // une seule tentative programmée (retour au premier plan + erreur)
  retryTimer = setTimeout(connect, 2000);
};
async function connect() {
  clearTimeout(retryTimer);
  try {
    await fetch('/api/ping', { cache: 'no-store' });
  } catch {
    link = 'lost';
    render();
    return retry();
  }
  es?.close();
  es = new EventSource('/api/events');
  es.addEventListener('state', (e) => {
    const prevPhase = S?.phase;
    S = JSON.parse(e.data);
    if (S.phase === 'ChampSelect' && prevPhase !== 'ChampSelect') resetChampSelect();
    receivedAt = performance.now();
    link = 'ok';
    if (S.staticVersion !== STATIC.version) loadStatic(S.staticVersion);
    render();
  });
  es.onerror = () => {
    link = 'lost';
    render();
    if (es.readyState === EventSource.CLOSED) retry();
  };
}

// Retour au premier plan (téléphone mis en veille) : resynchronise.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (!es || es.readyState === EventSource.CLOSED || link !== 'ok')) connect();
});

// ---------------------------------------------------------------------------------------
// Interactions (délégation)
// ---------------------------------------------------------------------------------------
let longPressTimer = null;
let longPressFired = false;
view.addEventListener('pointerdown', (e) => {
  const tile = e.target.closest('.tile');
  if (!tile) return;
  longPressFired = false;
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => {
    longPressFired = true;
    vibrate(30);
    toggleFav(Number(tile.dataset.id));
  }, 550);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => view.addEventListener(t, () => clearTimeout(longPressTimer)));
view.addEventListener('scroll', () => clearTimeout(longPressTimer), true);
window.addEventListener('scroll', () => clearTimeout(longPressTimer), { passive: true });
view.addEventListener('contextmenu', (e) => { if (e.target.closest('.tile')) e.preventDefault(); });

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const a = el.dataset.act;
  const id = Number(el.dataset.id);
  switch (a) {
    case 'queue':
      if (S?.lobby?.queueId === id) return;
      return quiet(act('createLobby', { queueId: id }, el));
    case 'leaveLobby':
      return quiet(act('leaveLobby', {}, el));
    case 'launchLeague':
      return quiet(act('launchLeague', {}, el));
    case 'useFixed':
      location.href = `http://lolpick.local:${location.port || 80}/`;
      return;
    case 'dismissFixed':
      localStorage.setItem('lolpick.fixedDismissed', '1');
      fixedAvailable = false;
      return render();
    case 'role': {
      const lm = S?.lobby?.localMember || {};
      let first = rolesOptimistic?.first ?? lm.first ?? 'UNSELECTED';
      let second = rolesOptimistic?.second ?? lm.second ?? 'UNSELECTED';
      const r = el.dataset.role;
      if (el.dataset.slot === '1') {
        if (r === second) second = first === 'FILL' ? 'UNSELECTED' : first;
        first = r;
      } else {
        if (r === first) first = second;
        second = r;
      }
      if (first === 'FILL') second = 'UNSELECTED';
      if (first === 'UNSELECTED' && second !== 'UNSELECTED') [first, second] = [second, 'UNSELECTED'];
      rolesOptimistic = { first, second, until: performance.now() + 2500 };
      render();
      return quiet(act('setRoles', { first, second }));
    }
    case 'startQueue':
      return quiet(act('startQueue', {}, el));
    case 'stopQueue':
      return quiet(act('stopQueue', {}, el));
    case 'accept':
    case 'decline':
      return quiet(act(a, {}, el));
    case 'champ':
      if (longPressFired) { longPressFired = false; return; }
      return onChampTap(id);
    case 'pos':
      cs.pos = el.dataset.role && cs.pos !== el.dataset.role ? el.dataset.role : null; // « Tous » ou 2e appui : retire le filtre
      renderPosFilter();
      return applyGridFilter();
    case 'lock': {
      const d = screens.cs.d;
      if (!d?.myCurrent) return report('verrouillage ignoré', { raison: "ce n'est pas mon tour" });
      const champ = selectedFor(d);
      const why = champ ? unavailableReason(champ, d.myCurrent.type, d, S) : 'aucun champion sélectionné';
      if (why) {
        toast(champ ? `${champName(champ)} : ${why}` : 'Touche d’abord un champion dans la liste', 'error');
        return report('verrouillage ignoré', { champ, raison: why });
      }
      // Un seul verrouillage à la fois : le serveur vérifie le résultat (jusqu'à quelques secondes).
      if (lockInFlight) return;
      lockInFlight = true;
      el.textContent = d.myCurrent.type === 'ban' ? 'Bannissement…' : 'Verrouillage…';
      return quiet(
        act('lock', { actionId: d.myCurrent.id, championId: champ }, el)
          .then(() => vibrate(60))
          .finally(() => {
            lockInFlight = false;
            if (S) screens.cs.update(S);
          }),
      );
    }
    case 'spells':
      return openSpells(Number(el.dataset.slot));
    case 'spellSlot':
      sheetState.slot = Number(el.dataset.slot);
      return renderSpellSheet();
    case 'spellPick': {
      const me = screens.cs.d?.myCell;
      if (!me) return;
      let s1 = me.spell1Id;
      let s2 = me.spell2Id;
      if (sheetState.slot === 1) { if (id === s2) s2 = s1; s1 = id; }
      else { if (id === s1) s1 = s2; s2 = id; }
      me.spell1Id = s1;
      me.spell2Id = s2;
      closeSheet();
      return quiet(act('spells', { spell1Id: s1, spell2Id: s2 }));
    }
    case 'bench':
      return quiet(act('benchSwap', { championId: id }, el));
    case 'reroll':
      return quiet(act('reroll', {}, el));
    case 'playAgain':
      return quiet(act('playAgain', {}, el));
    case 'closeSheet':
      return closeSheet();
  }
});

// Appairage (visible seulement sur le PC) : QR code pour le téléphone.
if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
  const btn = $('#pairBtn');
  btn.hidden = false;
  btn.addEventListener('click', async () => {
    try {
      const r = await fetch('/api/pair');
      const j = await r.json();
      if (!j.urls?.length) return toast('Aucune adresse réseau local trouvée sur ce PC.', 'error');
      openSheet(`<div class="pair"><h3>Ouvrir sur le téléphone</h3>
        <div class="qr">${j.qr}</div>
        <p class="muted" style="font-size:13px">Scanne ce QR code avec l'appareil photo du téléphone (même Wi-Fi que le PC).</p>
        ${j.urls.map((u) => `<div style="text-align:left;margin-top:10px;font-size:12px" class="muted">${esc(u.name)}<code>${esc(u.url)}</code></div>`).join('')}
        <button class="btn ghost block" style="margin-top:14px" data-act="closeSheet">Fermer</button></div>`);
    } catch (e) {
      toast(e.message, 'error');
    }
  });
}

// Ouvert via l'IP du PC : si le nom fixe lolpick.local répond depuis ce téléphone, on propose d'y passer.
let fixedAvailable = false;
async function probeFixedName() {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) || localStorage.getItem('lolpick.fixedDismissed')) return;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    await fetch(`http://lolpick.local:${location.port || 80}/api/ping`, { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
    fixedAvailable = true;
    render();
  } catch {
    /* nom non résolu par ce téléphone : on reste sur l'IP */
  } finally {
    clearTimeout(timer);
  }
}

render();
connect();
probeFixedName();
