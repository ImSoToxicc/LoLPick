// LoLPick: phone interface. State pushed by the server (SSE), actions sent as POST /api/action.
// No framework: each screen is mounted once, then updated in place on every state change.

import { t, translatePage, setupLangButton } from './i18n.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const view = $('#view');

// ---------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------
let S = null; // last state received
let receivedAt = 0; // performance.now() when it was received
let STATIC = { champions: [], spells: [], queues: [], perks: {}, version: -1 };
const champById = new Map();
const spellById = new Map();
const queueById = new Map();

const asset = (p) => (p ? '/asset' + p : '');
const champIcon = (id) => asset(champById.get(id)?.icon || `/lol-game-data/assets/v1/champion-icons/${id}.png`);
const champName = (id) => champById.get(id)?.name || (id ? `#${id}` : '');
const spellIcon = (id) => asset(spellById.get(id)?.icon);

const QUEUE_ORDER = [420, 440, 400, 490, 480, 450];
const QUEUE_FALLBACK = { 420: t('Classée Solo/Duo'), 440: t('Classée Flex'), 400: t('Normale (draft)'), 490: t('Partie rapide'), 480: t('Partie rapide'), 450: t('ARAM') };
const MAP_NAMES = { 11: t("Faille de l'invocateur"), 12: t('Abîme hurlant'), 30: t('Arène') };
const queueName = (id) => queueById.get(id)?.name || QUEUE_FALLBACK[id] || (id ? t('File {0}', id) : '');

const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY', 'FILL'];
const ROLE_NAMES = { TOP: t('Haut'), JUNGLE: t('Jungle'), MIDDLE: t('Milieu'), BOTTOM: t('Bas'), UTILITY: t('Support'), FILL: t('Remplissage'), UNSELECTED: '—' };
// The client's own position icons (rcp-fe-lol-static-assets/svg/position-*.svg, extracted from the
// client's .wad archives), recoloured with currentColor. "Fill" and "none" reproduce the icons of
// the lobby role selector (rcp-fe-lol-parties). Property of Riot Games, not covered by our licence.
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

// ---------------------------------------------------------------------------------------
// UI helpers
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

// For the clocks: touching the page only when the text really changes.
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

const elapsed = () => (performance.now() - receivedAt) / 1000;

// Replace a container's HTML only if it changed (avoids flickering images).
function patch(el, html) {
  if (el && el._html !== html) {
    el.innerHTML = html;
    el._html = html;
  }
}

// fetch that gives up: on a dead connection the browser would wait for minutes.
async function fetchWithin(ms, url, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { ...options, signal: ctrl.signal });
    return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
  } catch {
    throw new Error(t('Le PC ne répond pas : vérifie le Wi-Fi et réessaie'));
  } finally {
    clearTimeout(timer);
  }
}

async function act(type, payload = {}, btn = null) {
  btn?.classList.add('busy');
  try {
    const r = await fetchWithin(20000, '/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, ...payload }),
    });
    if (!r.ok) throw new Error(t(r.body.error || `Erreur ${r.status}`));
    return r.body;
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

// Send what happens on the phone (errors, ignored taps) to the PC's log, for diagnosis.
function report(event, data = {}) {
  try {
    fetch('/api/clientlog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, ...data, phase: S?.session?.timer?.phase || S?.phase }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* log unavailable */
  }
}
window.addEventListener('error', (e) => {
  // "Script error." without a file: a script from another origin (extension, browser), unreadable and not ours.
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
  try { navigator.vibrate?.(pattern); } catch { /* not supported */ }
}
// Phones only allow sound after a tap, and suspend it again when the page goes to the background:
// every tap (re)enables it, so that the ready check can ring.
let audioCtx = null;
function unlockAudio() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
  } catch { /* no audio on this browser */ }
}
['pointerdown', 'click'].forEach((t) => document.addEventListener(t, unlockAudio, true));
function beep() {
  try {
    unlockAudio();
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
  } catch { /* audio stays blocked until the user touches the page */ }
}
// Keep awake: the phone screen stays on during the queue, the ready check and champion select.
// A sleeping page is cut off from the PC: it can neither ring nor accept the game.
// The Wake Lock API only exists over HTTPS (or on the PC itself) and LoLPick is served over http://
// on the local network, hence the usual workaround: a muted black video playing in a loop, which
// stops the phone from going to sleep. It is played from a blob because Safari otherwise requires
// the server to support Range requests.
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
    } catch { /* refused (low battery…): fall back to the video */ }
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
    } catch {
      v.remove();
      awake.video = null; // tried again on the next tap
      return;
    }
  }
  if (awake.video.paused) awake.video.play().catch(() => { /* waits for a tap on the screen */ });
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
// Without a prior tap some phones (iPhone in Low Power Mode) refuse to play it.
document.addEventListener('pointerdown', () => awake.want && !awake.active && wakeNow(), true);

// An icon that failed to load (client busy) is asked for again instead of staying broken.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img?.tagName !== 'IMG' || !img.getAttribute('src')?.startsWith('/asset/')) return;
  const tries = Number(img.dataset.tries || 0) + 1;
  if (tries > 4) return;
  img.dataset.tries = tries;
  setTimeout(() => (img.src = `${img.getAttribute('src').split('?')[0]}?${tries}`), 1000 * tries);
}, true);

// ---------------------------------------------------------------------------------------
// Screens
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
        ? `<div class="spinner"></div><h1>${t('Lancement de League…')}</h1>
           <p>${esc(t(app.launchNote || 'Le client démarre sur le PC.'))}</p>`
        : `<div style="font-size:46px;opacity:.8">⏻</div><h1>${t("League n'est pas lancé")}</h1>
           <p>${app.canLaunch ? t('Lance le client à distance, ou démarre-le sur le PC : cette page se connectera automatiquement.') : t('Riot Client introuvable sur le PC : lance League à la main, cette page se connectera automatiquement.')}</p>
           ${app.launchNote ? `<p class="error-item">${esc(t(app.launchNote))}</p>` : ''}
           ${app.canLaunch ? `<div class="actions"><button class="btn primary" data-act="launchLeague">${t('Lancer League of Legends')}</button></div>` : ''}`,
    );
  },
};

screens.lost = {
  mount(el) {
    el.innerHTML = `<div class="splash"><div class="spinner"></div><h1>${t('Connexion au PC perdue')}</h1>
      <p>${t('Vérifie que LoLPick tourne toujours sur le PC et que le téléphone est sur le même Wi-Fi.')}</p></div>`;
  },
};

// ----- Home: queue, roles, start --------------------------------------------------
let rolesOptimistic = null; // { first, second, until }

screens.home = {
  mount(el) {
    el.innerHTML = `
      <section class="card fixed-card" id="fixedCard" hidden>
        <h2>${t('Lien permanent')}</h2>
        <p>${t("Ce téléphone utilise l'adresse IP du PC, qui peut changer (redémarrage de la box). Passe sur lolpick.local puis ajoute-le à tes favoris ou à l'écran d'accueil : il restera valable.").replace('lolpick.local', '<b>lolpick.local</b>')}</p>
        <div class="row"><button class="btn primary" data-act="useFixed">${t('Utiliser lolpick.local')}</button><button class="btn ghost" data-act="dismissFixed">${t('Plus tard')}</button></div>
      </section>
      <section class="card"><h2>${t('Mode de jeu')}</h2><div id="queues"></div></section>
      <section class="card" id="rolesCard" hidden><h2>${t('Rôles')}</h2>
        <div class="role-label">${t('Principal')} <b id="r1name"></b></div><div class="roles" id="role1"></div>
        <div id="role2wrap"><div class="role-label">${t('Secondaire')} <b id="r2name"></b></div><div class="roles" id="role2"></div></div>
      </section>
      <section class="card" id="partyCard" hidden><h2>${t('Groupe')}</h2><div id="party"></div></section>
      <div class="bottom-bar"><div class="bottom-inner" id="homeBar"></div></div>`;
  },
  update(s) {
    const lobby = s.lobby;
    $('#fixedCard').hidden = !fixedAvailable || !s.app?.fixedName; // the name may lead to another PC
    const guest = !!lobby && (lobby.members || []).length > 1 && !lobby.localMember?.isLeader;
    // Queues
    const avail = STATIC.queues.length ? STATIC.queues : QUEUE_ORDER.map((id) => ({ id, name: QUEUE_FALLBACK[id] }));
    const main = QUEUE_ORDER.map((id) => avail.find((q) => q.id === id)).filter(Boolean);
    const seen = new Set();
    const mainUniq = main.filter((q) => !seen.has(q.name) && seen.add(q.name));
    const others = avail.filter((q) => !mainUniq.includes(q)).sort((a, b) => a.name.localeCompare(b.name));
    const qBtn = (q) => `<button class="queue ${lobby?.queueId === q.id ? 'on' : ''}" data-act="queue" data-id="${q.id}" ${guest ? 'disabled' : ''}>
        <b>${esc(q.name)}</b><small>${q.ranked ? t('Classée') : MAP_NAMES[q.mapId] || ''}</small></button>`;
    const otherOpen = others.some((q) => q.id === lobby?.queueId);
    patch(
      $('#queues'),
      `<div class="queue-grid">${mainUniq.map(qBtn).join('')}</div>` +
        (others.length
          ? `<details class="more" ${otherOpen ? 'open' : ''}><summary>${t('Autres modes ({0})', others.length)}</summary><div class="queue-grid">${others.map(qBtn).join('')}</div></details>`
          : ''),
    );

    // Roles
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

    // Party
    const members = lobby?.members || [];
    const canInvite = !!lobby?.canInvite && s.phase === 'Lobby';
    $('#partyCard').hidden = members.length < 2 && !canInvite;
    patch(
      $('#party'),
      (members.length < 2 ? [] : members)
        .map((m) => `<div class="member"><span class="name">${esc(m.name || t('Joueur'))}</span>
          ${m.isLeader ? `<span class="crown">♛ ${t('chef')}</span>` : ''}
          ${lobby.showPositionSelector ? `<span class="prefs">${roleIco(m.first)}${m.first !== 'FILL' ? roleIco(m.second) : ''}</span>` : ''}</div>`)
        .join('') + (canInvite ? `<button class="btn ghost block invite-btn" data-act="friends">${t('Inviter un ami')}</button>` : ''),
    );

    // Action bar
    let hint = '';
    let disabled = false;
    if (!lobby) { hint = t('Choisis un mode de jeu'); disabled = true; }
    else if (!lobby.localMember?.isLeader) { hint = t('Seul le chef du groupe choisit le mode et lance la file'); disabled = true; }
    else if (showRoles && (first === 'UNSELECTED' || (first !== 'FILL' && second === 'UNSELECTED'))) { hint = t('Choisis tes deux rôles'); disabled = true; }
    else if (lobby.restrictions?.length) { hint = t('Restriction : {0}', lobby.restrictions.join(', ')); }
    patch(
      $('#homeBar'),
      `${lobby ? `<button class="btn ghost" data-act="leaveLobby" aria-label="${t('Quitter le lobby')}">✕</button>` : ''}
       <div class="grow">${hint ? `<div class="bar-hint">${esc(hint)}</div>` : ''}
       <button class="btn primary block" data-act="startQueue" ${disabled ? 'disabled' : ''}>${t('Lancer la recherche')}</button></div>`,
    );
  },
};

// ----- Searching -----------------------------------------------------------------
screens.queue = {
  mount(el) {
    el.innerHTML = `<div class="center">
      <div class="q-ring"><div><div class="q-time" id="qTime">0:00</div></div></div>
      <div class="q-est" id="qEst" style="margin-top:-8px"></div>
      <div class="q-name" id="qName" style="margin-top:14px"></div>
      <div class="q-roles" id="qRoles"></div>
      <div class="errors" id="qErr"></div>
      <div class="q-awake" id="qAwake"></div></div>
      <div class="bottom-bar"><div class="bottom-inner"><button class="btn ghost danger block" data-act="stopQueue">${t('Annuler la recherche')}</button></div></div>`;
  },
  update(s) {
    const l = s.lobby;
    $('#qName').textContent = queueName(l?.queueId || s.gameflow?.queueId);
    patch($('#qRoles'), l?.showPositionSelector ? roleIco(l.localMember?.first) + (l.localMember?.first !== 'FILL' ? roleIco(l.localMember?.second) : '') : '');
    $('#qEst').textContent = s.search?.estimatedQueueTime ? t('Temps estimé {0}', fmt(s.search.estimatedQueueTime)) : '';
    const errs = [...(s.search?.errors || [])];
    if (s.search?.lowPriority) errs.push({ message: t('File basse priorité : {0}', fmt(s.search.lowPriority.penaltyTime)) });
    patch(
      $('#qErr'),
      errs.map((e) => `<div class="error-item">${esc(e.message || e.type)}${e.penaltyTimeRemaining ? ` — ${fmt(e.penaltyTimeRemaining)}` : ''}</div>`).join(''),
    );
    const aw = $('#qAwake');
    aw.textContent = awake.active ? t('Écran maintenu allumé jusqu’à la partie') : t('Touche l’écran pour le garder allumé pendant la recherche');
    aw.classList.toggle('on', awake.active);
    this.tick();
  },
  tick() {
    const t = (S?.search?.timeInQueue || 0) + elapsed();
    const el = $('#qTime');
    if (el) setText(el, fmt(t));
  },
};

// ----- Ready check ---------------------------------------------------------------
const RC_TOTAL = 12;
screens.ready = {
  mount(el) {
    el.innerHTML = `<div class="center">
      <div class="ready-title">${t('Partie trouvée')}</div>
      <div class="ready-ring"><svg viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="44"/><circle class="fg" id="rcFg" cx="50" cy="50" r="44" stroke-dasharray="276.5" stroke-dashoffset="0"/></svg><div class="num" id="rcNum">12</div></div>
      <div class="rc-status" id="rcStatus"></div>
      <div class="ready-buttons" id="rcBtns">
        <button class="btn teal" data-act="accept">${t('Accepter')}</button>
        <button class="btn ghost danger" data-act="decline">${t('Refuser')}</button>
      </div></div>`;
    vibrate([400, 150, 400, 150, 700]);
    beep();
    setTimeout(beep, 700);
  },
  update(s) {
    const resp = s.search?.readyCheck?.playerResponse;
    const st = $('#rcStatus');
    if (resp === 'Accepted') { st.textContent = t('✓ Acceptée — en attente des autres joueurs…'); st.className = 'rc-status ok'; }
    else if (resp === 'Declined') { st.textContent = t('✕ Partie refusée'); st.className = 'rc-status bad'; }
    else { st.textContent = ''; st.className = 'rc-status'; }
    $('#rcBtns').hidden = resp === 'Accepted' || resp === 'Declined';
    this.tick();
  },
  tick() {
    const left = Math.max(0, RC_TOTAL - ((S?.search?.readyCheck?.timer || 0) + elapsed()));
    const num = $('#rcNum');
    if (!num) return;
    setText(num, String(Math.ceil(left)));
    $('#rcFg').setAttribute('stroke-dashoffset', String(276.5 * (1 - left / RC_TOTAL)));
  },
};

// ----- Champion select -----------------------------------------------------------
const cs = {
  gameId: null,
  planned: { ban: 0, pick: 0 },
  autoHovered: new Set(),
  query: '',
  pos: null, // position filter (TOP…UTILITY), like the client; null = all
  tiles: new Map(),
  gridVersion: -1,
  favs: null, // favourites the grid is sorted by
  lastTurnKey: null,
  pending: null, // { actionId, championId, at }: hover sent, not yet confirmed by the client
};

const PHASE_LABEL = { PLANNING: t('Déclaration'), BAN_PICK: t('Bans & choix'), FINALIZATION: t('Finalisation'), GAME_STARTING: t('Lancement') };
const norm = (t) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Local state of one champion select (planned picks, hovers sent…). Reset for every new one:
// action numbers restart at 1 and gameId may stay 0, so those of a previous champion select
// (dodge) must not be reused.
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
  // In ranked, the client already marks bans "in progress" during PLANNING: it is not yet the turn
  // to ban, it is the moment to declare a pick.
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
  const name = isMe ? t('Toi') : c.name || (ally ? t('Allié') : t('Adversaire'));
  const champLabel = champ ? cls === 'intent' ? t('{0} (prévu)', champName(champ)) : champName(champ) + (cls === 'hover' ? '…' : '') : active ? (activeType === 'ban' ? t('Bannit…') : t('Choisit…')) : '';
  const spells = ally && c.spell1Id ? `<div class="spells-mini"><img src="${spellIcon(c.spell1Id)}" alt=""><img src="${spellIcon(c.spell2Id)}" alt=""></div>` : '';
  // An ally one can swap with: the whole slot is the button.
  const canSwap = ally && !isMe && swapsWith(c, d).length > 0;
  const tag = canSwap ? 'button' : 'div';
  return `<${tag} class="slot ${isMe ? 'me' : ''} ${active ? 'active' : ''}" ${canSwap ? `data-act="swapSheet" data-id="${c.cellId}" title="${t('Échanger')}"` : ''}>
    <div class="portrait ${cls}">${champ ? `<img src="${champIcon(champ)}" alt="">` : ''}${canSwap ? '<i class="swap-badge"><svg viewBox="0 0 24 24"><path d="M7 4 3 8l4 4V9h9V7H7zm10 8v3H8v2h9v3l4-4z"/></svg></i>' : ''}</div>
    <div class="slot-info"><div class="slot-name">${esc(name)}</div>
      <div class="slot-sub">${role ? roleIco(role) : ''}<span>${esc(champLabel || (role ? ROLE_NAMES[role] : ''))}</span></div></div>
    ${spells}</${tag}>`;
}

// Swaps: what can be asked from this ally now. Same conditions as the client: champions once both
// have picked, pick order and role while neither has.
const SWAP_LABEL = { champion: t('Échanger les champions'), order: t("Échanger l'ordre de choix"), position: t('Échanger les rôles') };
const SWAP_ASK = { champion: '{0} veut échanger son champion avec toi', order: '{0} veut échanger son ordre de choix avec toi', position: '{0} veut échanger son rôle avec toi' };
function swapsWith(cell, d) {
  if (activeSwap()) return [];
  const picked = (c) => {
    const picks = d.flat.filter((a) => a.type === 'pick' && a.actorCellId === c.cellId);
    return picks.length ? picks.every((a) => a.completed) : !!c.championId;
  };
  if (!d.myCell) return [];
  const [mine, theirs] = [picked(d.myCell), picked(cell)];
  const early = ['PLANNING', 'BAN_PICK'].includes(d.se.timer?.phase);
  return (d.se.swaps || []).filter((x) => x.cellId === cell.cellId && x.state === 'AVAILABLE' && (x.kind === 'champion' ? mine && theirs : early && !mine && !theirs));
}
// Swap waiting for an answer (ours or the ally's), with the ally's cell when known.
function activeSwap() {
  const listed = S?.session?.swaps || [];
  const swap = listed.find((x) => x.state === 'RECEIVED' || x.state === 'SENT') || S?.ongoing?.[0];
  if (!swap) return null;
  const cellId = swap.cellId ?? listed.find((x) => x.kind === swap.kind && x.id === swap.id)?.cellId;
  const cell = S.session.myTeam.find((c) => c.cellId === cellId);
  return { ...swap, name: cell?.name || (cell?.championId ? champName(cell.championId) : t('Allié')) };
}
function swapHtml(swap) {
  if (!swap) return '';
  const button = (op, label, cls) => `<button class="btn ${cls}" data-act="swap" data-kind="${swap.kind}" data-id="${swap.id}" data-op="${op}">${label}</button>`;
  return swap.state === 'RECEIVED'
    ? `<p>${esc(t(SWAP_ASK[swap.kind], swap.name))}</p><div class="row">${button('accept', t('Accepter'), 'teal')}${button('decline', t('Refuser'), 'ghost')}</div>`
    : `<p>${esc(t('Demande d’échange envoyée à {0}…', swap.name))}</p><div class="row">${button('cancel', t('Annuler'), 'ghost')}</div>`;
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
      <section class="card notice" id="csSwap" hidden></section>
      <div class="teams"><div class="team ally" id="teamAlly"></div><div class="team enemy" id="teamEnemy"></div></div>
      <section class="card" id="mePanel"></section>
      <section class="card" id="picker">
        <div class="picker-head"><h2 id="pickerTitle">Champions</h2><span class="planned" id="pickerPlanned"></span></div>
        <div class="search"><input id="csSearch" type="search" placeholder="${t('Rechercher un champion…')}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"></div>
        <div class="pos-filter" id="posFilter"></div>
        <p class="fav-hint" id="favHint" hidden></p>
        <div class="grid" id="grid"></div>
      </section>
      <div class="bottom-bar action-bar" id="csActionWrap" hidden><div class="bottom-inner" id="csAction">
        <div class="sel-preview"><div class="portrait" id="selPortrait"></div>
          <div style="min-width:0"><b id="selName"></b><small id="selKind"></small></div></div>
        <button class="btn" id="lockBtn" data-act="lock"></button>
      </div></div>`;
    cs.tiles.clear();
    cs.gridVersion = -1;
    cs.favs = null;
    const input = $('#csSearch');
    input.value = cs.query;
    input.addEventListener('input', () => { cs.query = input.value; applyGridFilter(); });
    input.addEventListener('focus', () => setTimeout(() => $('#picker')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250));
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const first = $('#grid').querySelector('.tile:not(.hide):not(.off)');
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

    // Turn starting: vibrate + automatically hover the planned champion.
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
      else if (planned) toast(t('{0} : {1}. Choisis un autre champion.', champName(planned), t(why)), 'error');
    }

    // Header
    const timer = d.se.timer || {};
    $('#csPhase').textContent = PHASE_LABEL[timer.phase] || timer.phase || '';
    const st = $('#csStatus');
    let status = '';
    let cls = 'cs-status';
    if (d.myCurrent) {
      status = d.myCurrent.type === 'ban' ? t('À toi de bannir !') : t('À toi de choisir !');
      cls += ' mine is-' + d.myCurrent.type;
    } else if (d.planning) status = t('Déclare ton champion');
    else if (timer.phase === 'FINALIZATION') status = t('Composition finale');
    else if (timer.phase === 'BAN_PICK') {
      const cur = d.flat.find((a) => a.isInProgress && !a.completed);
      if (cur) status = cur.type === 'ban' ? t('Phase de bans…') : cur.isAllyAction ? t('Ton équipe choisit…') : t("L'équipe adverse choisit…");
    }
    st.textContent = status;
    st.className = cls;

    // Swap request
    const swap = activeSwap();
    if (swap?.state === 'RECEIVED' && cs.swapSeen !== `${swap.kind}${swap.id}`) {
      cs.swapSeen = `${swap.kind}${swap.id}`;
      vibrate([100, 60, 100]);
      beep();
    } else if (!swap) cs.swapSeen = null;
    $('#csSwap').hidden = !swap;
    patch($('#csSwap'), swapHtml(swap));

    // Teams
    patch($('#teamAlly'), `<div class="team-head"><span>${t('Ton équipe')}</span>${bansHtml(d, true)}</div>${d.se.myTeam.map((c) => slotHtml(c, d, true)).join('')}`);
    patch(
      $('#teamEnemy'),
      `<div class="team-head"><span>${t('Adversaires')}</span>${bansHtml(d, false)}</div>${
        d.se.theirTeam.length ? d.se.theirTeam.map((c) => slotHtml(c, d, false)).join('') : `<div class="muted" style="font-size:13px;text-align:right">${t('Équipe cachée')}</div>`
      }`,
    );

    // Own panel: spells, bench (ARAM), reroll
    const me = d.myCell;
    const lockedPick = d.myPick?.completed ? d.myPick.championId || me?.championId : 0;
    patch(
      $('#mePanel'),
      me
        ? `<div class="me-panel">
            ${lockedPick ? `<div class="portrait locked" style="width:52px;height:52px"><img src="${champIcon(lockedPick)}" alt=""></div>` : ''}
            <div class="grow"><b>${lockedPick ? esc(champName(lockedPick)) : t('Toi')}</b>
              <div class="sub">${me.position ? `${roleIco(POS_TO_ROLE[me.position])} ${ROLE_NAMES[POS_TO_ROLE[me.position]]}` : t('Sans rôle')}${lockedPick ? ` · ${t('verrouillé')} ✓` : ''}</div></div>
            ${d.se.allowRerolling ? `<button class="btn ghost" data-act="reroll" style="min-height:46px;padding:0 12px">🎲 ${d.se.rerollsRemaining}</button>` : ''}
            <button class="spell-btn" data-act="spells" data-slot="1" aria-label="${t('Sort {0}', 1)}">${me.spell1Id ? `<img src="${spellIcon(me.spell1Id)}" alt="">` : ''}<span>D</span></button>
            <button class="spell-btn" data-act="spells" data-slot="2" aria-label="${t('Sort {0}', 2)}">${me.spell2Id ? `<img src="${spellIcon(me.spell2Id)}" alt="">` : ''}<span>F</span></button>
          </div>
          ${loadoutHtml(s)}
          ${d.se.benchEnabled && d.se.benchChampions.length ? `<div class="bench">${d.se.benchChampions.map((id) => `<button data-act="bench" data-id="${id}" title="${esc(champName(id))}"><img src="${champIcon(id)}" alt=""></button>`).join('')}</div>` : ''}`
        : `<span class="muted">${t('Spectateur')}</span>`,
    );

    // Champion picker
    const picker = $('#picker');
    picker.hidden = !d.mode;
    picker.classList.toggle('mode-ban', d.mode === 'ban');
    if (d.mode) {
      $('#pickerTitle').textContent =
        d.mode === 'ban' ? (d.myCurrent ? t('Bannir un champion') : t('Préparer ton ban')) : d.myCurrent ? t('Choisir ton champion') : d.planning ? t('Déclarer ton champion') : t('Préparer ton choix');
      const p = [];
      const label = (id, mode) => (isAvailable(id, mode, d, s) ? champName(id) : t('{0} (indisponible)', champName(id)));
      if (cs.planned.ban && d.myPending.some((a) => a.type === 'ban')) p.push(t('Ban prévu : {0}', label(cs.planned.ban, 'ban')));
      if (cs.planned.pick && !d.myCurrent && d.myPending.some((a) => a.type === 'pick')) p.push(t('Pick prévu : {0}', label(cs.planned.pick, 'pick')));
      $('#pickerPlanned').textContent = p.join(' · ');
      buildGrid();
      updateTiles(d, s);
    }

    // Action bar
    renderActionBar(d, s);
    this.tick();
  },
  tick() {
    const t = S?.session?.timer;
    const el = $('#csTimer');
    if (!t || !el) return;
    if (t.isInfinite) return setText(el, '∞');
    const left = Math.max(0, t.timeLeft / 1000 - elapsed());
    setText(el, String(Math.ceil(left)));
    el.classList.toggle('low', left <= 5);
    const ratio = t.total ? Math.min(1, left / (t.total / 1000)) : 0;
    $('#csBar').style.transform = `scaleX(${ratio})`;
  },
};

// Selection made on the phone but not yet confirmed by the client: keep showing it for a few
// seconds, otherwise the next update (older than the hover) would erase it.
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

// null if the champion can be selected, otherwise the reason (shown on tap).
// Rules (recomputed on every session update):
// - ban: any champion not banned yet;
// - pick: neither banned nor taken, and playable (owned; outside ranked also the free rotation,
//   never in ranked: the server filters the list).
function unavailableReason(id, mode, d, s) {
  if (d.banned.has(id)) return 'déjà banni';
  if (mode === 'ban') return null;
  if (d.picked.has(id) && d.myCell?.championId !== id) return 'déjà choisi';
  // pickable: champions playable in this queue (see StateStore._ownedOnly). The client may send [-1]
  // meaning "all": an empty list or one containing -1 restricts nothing.
  const set = pickableSet(s.pickable);
  if (mode === 'pick' && set && !set.has(id)) return 'non possédé';
  return null;
}
// Playable list as a Set, rebuilt only when the server sends a new one (the grid looks it up for
// every champion on every update).
let pickableCache = { list: null, set: null };
function pickableSet(list) {
  if (pickableCache.list !== list) pickableCache = { list, set: list?.length && !list.includes(-1) ? new Set(list) : null };
  return pickableCache.set;
}
const isAvailable = (id, mode, d, s) => !unavailableReason(id, mode, d, s);

const POSITIONS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

function renderPosFilter() {
  // Positions: only if the client provides them (otherwise the filter would hide everything). "All" clears it.
  const pos = $('#posFilter');
  pos.hidden = !STATIC.champions.some((c) => c.positions?.length);
  patch(
    pos,
    `<button class="pos all ${cs.pos ? '' : 'on'}" data-act="pos" data-role="" aria-pressed="${!cs.pos}">${t('Tous')}</button>` +
      POSITIONS.map((r) => `<button class="pos ${cs.pos === r ? 'on' : ''}" data-act="pos" data-role="${r}" aria-label="${ROLE_NAMES[r]}" aria-pressed="${cs.pos === r}">${roleSvg(r)}</button>`).join(''),
  );
}

function buildGrid() {
  const grid = $('#grid');
  if (!grid || (cs.gridVersion === STATIC.version && cs.tiles.size)) return;
  cs.gridVersion = STATIC.version;
  cs.tiles.clear();
  cs.favs = null;
  renderPosFilter(); // the position row depends on the loaded data
  const list = [...STATIC.champions].sort((a, b) => a.name.localeCompare(b.name));
  grid.innerHTML = list.length ? '' : `<div class="grid-empty">${t('Chargement des champions…')}</div>`;
  const frag = document.createDocumentFragment();
  for (const c of list) {
    const b = document.createElement('button');
    b.className = 'tile';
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
  empty.textContent = t('Aucun champion trouvé');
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

// Favourites: one list per role, and one for bans (kept on the PC).
const favList = (d) => (d.mode === 'ban' ? 'BAN' : POS_TO_ROLE[d.myCell?.position] || 'ANY');

// Favourites of the current list first, in the order they were added, then everyone by name.
function sortTiles(d, s) {
  const list = favList(d);
  const favs = s.app?.favorites?.[list] || [];
  const key = `${list} ${favs}`;
  if (cs.favs === key || !cs.tiles.size) return;
  cs.favs = key;
  for (const [id, t] of cs.tiles) t.classList.toggle('fav', favs.includes(id));
  $('#grid').prepend(...new Set([...favs.map((id) => cs.tiles.get(id)).filter(Boolean), ...cs.tiles.values()]));
  const hint = $('#favHint');
  hint.hidden = favs.length > 0;
  hint.textContent = list === 'BAN' ? t('★ Appui long sur un champion : tes bans habituels restent en tête') : t('★ Appui long sur un champion : tes favoris restent en tête ({0})', list === 'ANY' ? t('sans rôle') : ROLE_NAMES[list]);
}

function updateTiles(d, s) {
  sortTiles(d, s);
  const sel = selectedFor(d);
  for (const [id, t] of cs.tiles) {
    t.classList.toggle('off', !isAvailable(id, d.mode, d, s));
    t.classList.toggle('sel', id === sel);
    t.classList.toggle('ally', d.mode === 'pick' && d.allyHints.has(id));
  }
}

// The action bar keeps the same elements (button included), only their content changes:
// replacing the button on every client update lost taps.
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
  $('#selName').textContent = sel ? champName(sel) : t('Touche un champion');
  $('#selKind').textContent = isBan ? t('Ban') : t('Choix');
  const btn = $('#lockBtn');
  btn.className = `btn ${isBan ? 'danger' : 'primary'}${okSel ? '' : ' soft-off'}${lockInFlight ? ' busy' : ''}`;
  btn.textContent = lockInFlight ? (isBan ? t('Bannissement…') : t('Verrouillage…')) : isBan ? t('Bannir') : t('Verrouiller');
}

function onChampTap(id) {
  const d = screens.cs.d;
  if (!d?.mode || !S) return report('tap ignoré', { id, raison: 'aucune action en cours' });
  const why = unavailableReason(id, d.mode, d, S);
  if (why) {
    toast(t('{0} : {1}', champName(id), t(why)), 'error');
    return report('tap ignoré', { id, mode: d.mode, raison: why });
  }
  if (d.myCurrent) {
    // Immediate hover (visible to the team); locking in goes through the button.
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
    if (cs.planned[d.mode]) toast(t(d.mode === 'ban' ? 'Ban prévu : {0}' : 'Pick prévu : {0}', t('{0} (survolé automatiquement à ton tour)', champName(id))), 'ok');
  }
}

async function saveFavorites(change) {
  const r = await fetchWithin(5000, '/api/favorites', { method: 'POST', body: JSON.stringify(change) });
  if (!r.ok) throw new Error(t(r.body.error || `Erreur ${r.status}`));
}

async function toggleFav(id) {
  const d = screens.cs.d;
  if (!d?.mode) return;
  const list = favList(d);
  const on = !S?.app?.favorites?.[list]?.includes(id);
  try {
    await saveFavorites({ [on ? 'add' : 'remove']: { [list]: [id] } }); // the grid follows the live state
    const what = list === 'BAN' ? (on ? '★ {0} ajouté à tes bans habituels' : '{0} retiré de tes bans habituels') : on ? '★ {0} ajouté aux favoris' : '{0} retiré des favoris';
    toast(t(what, champName(id)));
  } catch (e) {
    toast(e.message, 'error');
  }
}

// Up to version 1.6 favourites had no role and lived in this browser: sent once to the PC, each
// under the roles its champion is played in.
async function moveOldFavorites() {
  const old = localStorage.getItem('lolpick.favs');
  if (!old || !STATIC.champions.length) return;
  const add = { ANY: [] };
  try {
    for (const id of JSON.parse(old)) {
      for (const list of ['ANY', ...(champById.get(id)?.positions || [])]) (add[list] ||= []).push(id);
    }
    await saveFavorites({ add });
    localStorage.removeItem('lolpick.favs');
  } catch {
    /* tried again next time */
  }
}

// Sheets that follow the live state while they are open.
const SHEETS = { spells: renderSpellSheet, runes: renderRuneSheet, skins: renderSkinSheet, swap: renderSwapSheet };
const renderSheet = () => SHEETS[sheetState?.kind]?.();
function openLiveSheet(kind, data = {}) {
  sheetState = { kind, ...data };
  renderSheet();
}

// ----- Runes and skin -------------------------------------------------------------
const perkIcons = (page) => page.perks.map((id) => STATIC.perks?.[id]).filter(Boolean).map((p) => `<img src="${asset(p)}" alt="">`).join('');
const allSkins = (s) => (s.skins || []).flatMap((k) => [k, ...k.chromas.map((c) => ({ ...c, tile: k.tile }))]);

function loadoutHtml(s) {
  const page = s.runes?.find((p) => p.on) || s.runes?.[0];
  const keystone = STATIC.perks?.[page?.perks[0]];
  const skins = allSkins(s);
  const skin = skins.find((k) => k.id === s.session.mySkinId) || skins[0];
  const button = (act, title, icon, name) => `<button class="loadout-btn" data-act="${act}">${icon}<span><small>${title}</small>${esc(name)}</span></button>`;
  const out =
    (page ? button('runes', t('Runes'), keystone ? `<img src="${asset(keystone)}" alt="">` : '', page.name) : '') +
    (skins.length > 1 && s.session.mySkinId !== null ? button('skins', t('Skin'), skin.tile ? `<img src="${asset(skin.tile)}" alt="">` : '', skin.name) : '');
  return out && `<div class="loadout">${out}</div>`;
}

function renderRuneSheet() {
  if (!S?.runes?.length) return closeSheet();
  openSheet(`<h3>${t('Page de runes')}</h3><div class="list">${S.runes
    .map((p) => `<button class="list-row ${p.on ? 'on' : ''}" data-act="runePick" data-id="${p.id}"><span class="perks">${perkIcons(p)}</span><b>${esc(p.name)}</b></button>`)
    .join('')}</div>`);
}

function renderSkinSheet() {
  if (!S?.skins?.length || !S.session) return closeSheet();
  const mine = S.session.mySkinId;
  openSheet(`<h3>${t('Skin')}</h3><div class="skin-grid">${S.skins
    .map((k) => {
      const on = [k, ...k.chromas].some((x) => x.id === mine);
      const dots = k.chromas.length
        ? `<div class="chromas">${[{ id: k.id, colors: [] }, ...k.chromas]
            .map((c) => `<button class="chroma ${c.id === mine ? 'on' : ''}" data-act="skinPick" data-id="${c.id}" aria-label="${esc(c.name || k.name)}" style="background:${c.colors.length ? `linear-gradient(135deg, ${c.colors[0]} 50%, ${c.colors[1] || c.colors[0]} 50%)` : 'var(--panel)'}"></button>`)
            .join('')}</div>`
        : '';
      return `<div class="skin ${on ? 'on' : ''}"><button data-act="skinPick" data-id="${k.id}">${k.tile ? `<img loading="lazy" src="${asset(k.tile)}" alt="">` : ''}<span>${esc(k.name)}</span></button>${dots}</div>`;
    })
    .join('')}</div>`);
}

function renderSwapSheet() {
  const d = screens.cs.d;
  const cell = d?.se.myTeam.find((c) => c.cellId === sheetState.cellId);
  const swaps = cell ? swapsWith(cell, d) : [];
  if (!swaps.length) return closeSheet(); // no longer possible
  openSheet(`<h3>${esc(t('Échanger avec {0}', cell.name || t('Allié')))}</h3><div class="list">${swaps
    .map((x) => `<button class="list-row" data-act="swap" data-kind="${x.kind}" data-id="${x.id}" data-op="request"><b>${SWAP_LABEL[x.kind]}</b></button>`)
    .join('')}</div>`);
}

// ----- Party: friends and invitations ----------------------------------------------
async function openFriends() {
  let list;
  try {
    const r = await fetchWithin(8000, '/api/friends', { cache: 'no-store' });
    if (!r.ok) throw new Error(t(r.body.error || `Erreur ${r.status}`));
    list = r.body;
  } catch (e) {
    return toast(e.message, 'error');
  }
  sheetState = { kind: 'friends' };
  const inParty = new Set((S?.lobby?.members || []).map((m) => m.name));
  const rows = list.filter((f) => !inParty.has(f.name));
  openSheet(`<h3>${t('Inviter un ami')}</h3>${
    rows.length
      ? `<div class="list">${rows.map((f) => `<div class="list-row"><b>${esc(f.name)}${f.busy ? ` <small class="muted">${t('occupé')}</small>` : ''}</b><button class="btn ghost" data-act="invite" data-id="${f.key}">${t('Inviter')}</button></div>`).join('')}</div>`
      : `<p class="muted">${t('Aucun ami en ligne dans le client League.')}</p>`
  }<button class="btn ghost block" style="margin-top:14px" data-act="closeSheet">${t('Fermer')}</button>`);
}

// Received invitations, above the screen; hidden where joining would not make sense.
let invitesSeen = new Set();
function renderInvites() {
  const el = $('#invites');
  const list = S?.connected && ['home', 'queue', 'end'].includes(current) ? S.invites || [] : [];
  if (list.some((i) => !invitesSeen.has(i.id))) {
    vibrate([200, 100, 200]);
    beep();
  }
  if (list.length || !S?.invites?.length) invitesSeen = new Set(list.map((i) => i.id));
  el.hidden = !list.length;
  patch(
    el,
    list
      .map((i) => `<section class="card notice"><p><b>${esc(t('{0} t’invite', i.from || t('Un ami')))}</b><br><span class="muted">${esc(queueName(i.queueId))}${i.allowed ? '' : ` · ${t('Tu ne peux pas rejoindre ce mode de jeu')}`}</span></p>
        <div class="row">${i.allowed ? `<button class="btn teal" data-act="joinInvite" data-id="${esc(i.id)}">${t('Rejoindre')}</button>` : ''}<button class="btn ghost" data-act="refuseInvite" data-id="${esc(i.id)}">${t('Refuser')}</button></div></section>`)
      .join(''),
  );
}

function renderSpellSheet() {
  const me = screens.cs.d?.myCell;
  if (!sheetState || !me) return;
  const mode = S?.gameflow?.gameMode || 'CLASSIC';
  const spells = STATIC.spells.filter((sp) => !sp.gameModes?.length || sp.gameModes.includes(mode));
  const cur = sheetState.slot === 1 ? me.spell1Id : me.spell2Id;
  openSheet(`<h3>${t("Sorts d'invocateur")}</h3>
    <div class="slot-tabs">
      <button class="${sheetState.slot === 1 ? 'on' : ''}" data-act="spellSlot" data-slot="1"><img src="${spellIcon(me.spell1Id)}" alt="">D</button>
      <button class="${sheetState.slot === 2 ? 'on' : ''}" data-act="spellSlot" data-slot="2"><img src="${spellIcon(me.spell2Id)}" alt="">F</button>
    </div>
    <div class="spell-grid">${spells
      .map((sp) => `<button class="spell-opt ${sp.id === cur ? 'on' : ''}" data-act="spellPick" data-id="${sp.id}"><img src="${asset(sp.icon)}" alt="">${esc(sp.name)}</button>`)
      .join('')}</div>`);
}

// ----- In game / end of game -----------------------------------------------------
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
       <h1>${s.phase === 'GameStart' ? t('Lancement de la partie…') : t('Partie en cours')}</h1>
       <p>${champ ? `${esc(champName(champ))} — ` : ''}${esc(queueName(s.gameflow?.queueId))}</p><p>${t('Bonne game !')}</p>`,
    );
  },
};

screens.end = {
  mount(el) {
    el.innerHTML = `<div class="splash"><div style="font-size:52px">🏁</div><h1>${t('Partie terminée')}</h1>
      <p>${t("Relance une recherche dans le même mode ou reviens à l'accueil.")}</p>
      <div class="actions"><button class="btn primary" data-act="playAgain">${t('Rejouer')}</button>
      <button class="btn ghost" data-act="leaveLobby">${t('Accueil')}</button></div></div>`;
  },
};

screens.loading = {
  mount(el) {
    el.innerHTML = `<div class="splash"><div class="spinner"></div><h1>${t('Chargement…')}</h1></div>`;
  },
};

// ---------------------------------------------------------------------------------------
// Screen routing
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
    if (sheetState) closeSheet();
  }
  keepAwake(key === 'queue' || key === 'ready' || key === 'cs');
  if (S) screens[key].update?.(S);
  renderSheet();
  renderInvites();

  // Top bar
  $('#dot').className = 'dot ' + (link === 'ok' ? (S?.connected ? 'ok' : 'wait') : '');
  $('#dot').title = link !== 'ok' ? t('Connexion au PC perdue') : S?.connected ? t('Client League connecté') : t('Client League non détecté');
  $('#who').textContent = S?.me ? S.me.gameName + (S.me.tagLine ? ` #${S.me.tagLine}` : '') : '';
  const banner = $('#banner');
  banner.hidden = !(link === 'lost' && S);
  banner.textContent = t('Connexion au PC perdue — reconnexion…');
}

// Clock: local timers between two updates.
setInterval(() => screens[current]?.tick?.(), 250);

// ---------------------------------------------------------------------------------------
// Connection to the server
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
    moveOldFavorites();
    if (current) {
      // Force a full re-render with the names and icons.
      current = null;
      render();
    }
  } catch {
    /* retried on the next update */
  } finally {
    staticLoading = null;
  }
}

let es = null;
let lastSeen = 0; // last message from the server (it sends a heartbeat every 2 s)
const SILENCE_MS = 6000;
let retryTimer = null;
const retry = () => {
  clearTimeout(retryTimer); // a single scheduled attempt (return to foreground + error)
  retryTimer = setTimeout(connect, 500);
};
let attempts = 0;
async function connect() {
  clearTimeout(retryTimer);
  attempts++;
  // After a silent cut the browser still holds up to 6 dead connections and would try them one by
  // one: as many requests at once get rid of all of them. More patient at each attempt.
  const pings = Array.from({ length: link === 'lost' ? 6 : 1 }, () => fetchWithin(Math.min(5000, 1500 * attempts), '/api/ping', { cache: 'no-store' }));
  try {
    await Promise.any(pings);
    attempts = 0;
  } catch {
    link = 'lost';
    render();
    return retry();
  }
  es?.close();
  es = new EventSource('/api/events');
  lastSeen = performance.now();
  es.addEventListener('ping', () => (lastSeen = performance.now()));
  es.addEventListener('state', (e) => {
    lastSeen = performance.now();
    const prevPhase = S?.phase;
    const prevVersion = S?.app?.version;
    S = JSON.parse(e.data);
    // LoLPick was updated on the PC while this page stayed open: load the matching page.
    if (prevVersion && S.app.version !== prevVersion) return location.reload();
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

// A connection can die without any error (Wi-Fi change, sleep): the page would keep showing an old
// state. No heartbeat any more: say so and reconnect.
function checkSilence() {
  if (!es || es.readyState === EventSource.CLOSED || performance.now() - lastSeen < SILENCE_MS) return;
  es.close();
  link = 'lost';
  render();
  connect();
}
setInterval(checkSilence, 1000);

// Back to the foreground (phone was asleep): resynchronise.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!es || es.readyState === EventSource.CLOSED || link !== 'ok') connect();
  else checkSilence();
});

// ---------------------------------------------------------------------------------------
// Interactions (event delegation)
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
      cs.pos = el.dataset.role && cs.pos !== el.dataset.role ? el.dataset.role : null; // "All" or a second tap clears the filter
      renderPosFilter();
      return applyGridFilter();
    case 'lock': {
      const d = screens.cs.d;
      if (!d?.myCurrent) return report('verrouillage ignoré', { raison: "ce n'est pas mon tour" });
      const champ = selectedFor(d);
      const why = champ ? unavailableReason(champ, d.myCurrent.type, d, S) : 'aucun champion sélectionné';
      if (why) {
        toast(champ ? t('{0} : {1}', champName(champ), t(why)) : t('Touche d’abord un champion dans la liste'), 'error');
        return report('verrouillage ignoré', { champ, raison: why });
      }
      // One lock at a time: the server checks the result (up to a few seconds).
      if (lockInFlight) return;
      lockInFlight = true;
      el.textContent = d.myCurrent.type === 'ban' ? t('Bannissement…') : t('Verrouillage…');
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
      return screens.cs.d?.myCell && openLiveSheet('spells', { slot: Number(el.dataset.slot) });
    case 'spellSlot':
      sheetState.slot = Number(el.dataset.slot);
      return renderSpellSheet();
    case 'spellPick': {
      const me = screens.cs.d?.myCell;
      if (!me) return;
      const before = { spell1Id: me.spell1Id, spell2Id: me.spell2Id };
      let s1 = me.spell1Id;
      let s2 = me.spell2Id;
      if (sheetState.slot === 1) { if (id === s2) s2 = s1; s1 = id; }
      else { if (id === s1) s1 = s2; s2 = id; }
      me.spell1Id = s1;
      me.spell2Id = s2;
      closeSheet();
      if (S) screens.cs.update(S);
      return act('spells', { spell1Id: s1, spell2Id: s2 }).catch(() => {
        Object.assign(me, before); // refused: show the real ones again
        if (S && current === 'cs') screens.cs.update(S);
      });
    }
    case 'runes':
    case 'skins':
      return openLiveSheet(a);
    case 'runePick':
      return quiet(act('runes', { pageId: id }, el).then(closeSheet));
    case 'skinPick':
      return quiet(act('skin', { skinId: id }, el));
    case 'swapSheet':
      return openLiveSheet('swap', { cellId: id });
    case 'swap':
      return quiet(act('swap', { kind: el.dataset.kind, id, op: el.dataset.op }, el).then(() => sheetState?.kind === 'swap' && closeSheet()));
    case 'friends':
      return openFriends();
    case 'invite':
      return quiet(act('inviteFriend', { friend: id }, el).then(() => Object.assign(el, { disabled: true, textContent: t('Invité ✓') })));
    case 'joinInvite':
    case 'refuseInvite':
      return quiet(act('invitation', { id: el.dataset.id, accept: a === 'joinInvite' }, el));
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

translatePage();
setupLangButton($('#langBtn'));

// Pairing (only visible on the PC): QR code for the phone.
if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
  const btn = $('#pairBtn');
  btn.hidden = false;
  btn.addEventListener('click', async () => {
    try {
      const r = await fetch('/api/pair');
      const j = await r.json();
      if (!j.urls?.length) return toast(t('Aucune adresse réseau local trouvée sur ce PC.'), 'error');
      openSheet(`<div class="pair"><h3>${t('Ouvrir sur le téléphone')}</h3>
        <div class="qr">${j.qr}</div>
        <p class="muted" style="font-size:13px">${t("Scanne ce QR code avec l'appareil photo du téléphone (même Wi-Fi que le PC).")}</p>
        ${j.urls.map((u) => `<div style="text-align:left;margin-top:10px;font-size:12px" class="muted">${esc(u.name)}<code>${esc(u.url)}</code></div>`).join('')}
        <button class="btn ghost block" style="margin-top:14px" data-act="closeSheet">${t('Fermer')}</button></div>`);
    } catch (e) {
      toast(e.message, 'error');
    }
  });
}

// Opened through the PC's IP: if lolpick.local answers from this phone, offer to switch to it.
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
    /* name not resolved by this phone: stay on the IP */
  } finally {
    clearTimeout(timer);
  }
}

render();
connect();
probeFixedName();
