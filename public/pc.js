// LoLPick's PC window: League client state, launch button, QR code for the phone.
import { t, translatePage, setupLangButton } from './i18n.js';

const $ = (s) => document.querySelector(s);
translatePage();
setupLangButton($('#langBtn'));

// Frameless window (LoLPick's WebView2 host): the title bar is drawn here and drives the window
// through window.ipc. With the fallback browser, Windows keeps its native title bar.
if (window.__LOLPICK_WINDOW__ && window.ipc) {
  const send = (m) => window.ipc.postMessage(m);
  $('#winControls').hidden = false;
  $('#winControls').addEventListener('click', (e) => {
    const b = e.target.closest('[data-win]');
    if (b) send(b.dataset.win);
  });
  // Window height = content height (no empty area at the bottom), recomputed when an element
  // appears or disappears (launch button, firewall card…). Capped to the screen.
  const main = $('main.pc');
  let lastHeight = 0;
  const fit = () => {
    const h = Math.min(Math.ceil($('#titlebar').offsetHeight + main.scrollHeight), screen.availHeight - 40);
    if (Math.abs(h - lastHeight) >= 1) {
      lastHeight = h;
      send(`size:${h}`);
    }
  };
  const ro = new ResizeObserver(fit);
  for (const child of main.children) ro.observe(child);
  window.addEventListener('load', fit);
  fit();

  const bar = $('#titlebar');
  bar.addEventListener('mousedown', (e) => {
    if (e.button === 0 && !e.target.closest('.win-controls') && e.detail === 1) send('drag');
  });
}

const PHASES = {
  None: 'Accueil du client',
  Lobby: 'Dans le salon',
  Matchmaking: 'Recherche de partie…',
  ReadyCheck: 'Partie trouvée !',
  ChampSelect: 'Sélection des champions',
  GameStart: 'Lancement de la partie',
  InProgress: 'En partie',
  Reconnect: 'Reconnexion à la partie',
  WaitingForStats: 'Fin de partie',
  PreEndOfGame: 'Fin de partie',
  EndOfGame: 'Fin de partie',
};

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 3500);
}

let linkOk = false;
let fixedName;
function render(s) {
  const dot = $('#lolDot');
  const app = s?.app || {};
  let title, sub = '', cls;
  if (!linkOk) {
    title = 'LoLPick ne répond plus';
    cls = '';
  } else if (s.connected) {
    title = 'Connecté';
    cls = 'ok';
    sub = [s.me?.gameName && `${s.me.gameName}${s.me.tagLine ? ' #' + s.me.tagLine : ''}`, PHASES[s.phase] ? t(PHASES[s.phase]) : s.phase].filter(Boolean).join(' · ');
  } else if (app.launching) {
    title = 'Lancement…';
    cls = 'wait';
    sub = 'En attente du client League';
  } else {
    title = 'Non lancé';
    cls = 'off';
    sub = 'Client League non détecté';
  }
  dot.className = `dot ${cls}`;
  $('#lolTitle').textContent = t(title);
  $('#lolSub').textContent = s?.connected ? sub : t(sub);

  const btn = $('#launchBtn');
  btn.hidden = !linkOk || s.connected;
  btn.disabled = !app.canLaunch || app.launching;
  btn.textContent = app.launching ? t('Lancement en cours…') : t('Lancer League of Legends');
  const hint = $('#launchHint');
  hint.hidden = btn.hidden;
  hint.textContent = t(
    !app.canLaunch
      ? 'Riot Client introuvable sur ce PC.'
      : app.launchNote || (app.launching ? 'Le client démarre…' : 'Le jeu peut aussi être lancé depuis le téléphone.'),
  );

  // Exe only: new version, start with Windows.
  $('#updateCard').hidden = !app.update;
  if (app.update) {
    const busy = app.updating !== undefined;
    $('#updateText').textContent = app.updateError && !busy ? t(app.updateError) : t('LoLPick {0} est disponible (tu as la {1}). LoLPick la télécharge, la vérifie puis redémarre.', app.update, app.version);
    $('#updateBtn').disabled = busy;
    $('#updateBtn').textContent = !busy ? t('Mettre à jour') : app.updating < 100 ? t('Téléchargement… {0} %', app.updating) : t('Installation…');
  }
  $('#autostartRow').hidden = app.autostart === undefined;
  if (!$('#autostart').disabled) $('#autostart').checked = !!app.autostart;

  // lolpick.local starts or stops leading to this PC: refresh the permanent link.
  if (s && app.fixedName !== fixedName) {
    fixedName = app.fixedName;
    loadPair();
  }

  const n = app.phones || 0;
  const ph = $('#phones');
  ph.className = 'phones' + (n ? ' on' : '');
  ph.innerHTML = n
    ? `<span class="dot ok" style="width:8px;height:8px"></span>${t(n > 1 ? '{0} téléphones connectés' : '{0} téléphone connecté', n)}`
    : t('Aucun téléphone connecté');
  $('#mode').textContent = app.mock ? t('Mode démo') : '';

  // Firewall: warn only if nothing proves the phone can get through (none connected).
  const fw = app.firewall;
  const fwBad = linkOk && !n && fw && (fw.status === 'blocked' || fw.status === 'missing');
  $('#fwCard').hidden = !fwBad || fwFixing;
  if (fwBad) {
    const why =
      fw.status === 'blocked'
        ? 'Le pare-feu Windows bloque LoLPick : le téléphone ne pourra pas se connecter.'
        : "LoLPick n'est pas autorisé dans le pare-feu Windows : le téléphone risque de ne pas pouvoir se connecter.";
    $('#fwText').textContent = `${t(why)} ${t('Windows va demander les droits administrateur.')}`;
  }
}
let fwFixing = false;

$('#fwBtn').addEventListener('click', async () => {
  const btn = $('#fwBtn');
  btn.disabled = true;
  btn.textContent = t('Confirme la demande de Windows…');
  try {
    const r = await fetch('/api/firewall/fix', { method: 'POST' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(t(j.error || `Erreur ${r.status}`));
    if (j.firewall?.status === 'ok' || j.firewall?.status === 'off') {
      toast(t('LoLPick est autorisé dans le pare-feu'), 'ok');
      fwFixing = true;
      $('#fwCard').hidden = true;
    } else toast(t("La règle a été ajoutée mais Windows ne la voit pas encore active : réessaie ou vérifie l'antivirus."), 'error');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = t('Autoriser LoLPick');
  }
});

let last = null;
function connect() {
  const es = new EventSource('/api/events?pc=1');
  es.addEventListener('state', (e) => {
    linkOk = true;
    last = JSON.parse(e.data);
    render(last);
  });
  // LoLPick brings its window back, reloads or quits: it closes this one.
  es.addEventListener('close', () => {
    es.close();
    if (window.__LOLPICK_WINDOW__ && window.ipc) window.ipc.postMessage('close');
    else window.close();
  });
  es.onerror = () => {
    linkOk = false;
    render(last);
  };
}

async function loadPair() {
  try {
    const j = await (await fetch('/api/pair')).json();
    const u = j.urls?.[0];
    $('#qr').innerHTML = j.qr || '';
    $('#url').textContent = u ? u.url : t('Aucun réseau local détecté');
    $('#url').title = (j.urls || []).map((x) => `${x.name} : ${x.url}`).join('\n');
    $('#fixed').textContent = j.fixed ? t("Lien permanent (si l'IP change) : {0}", j.fixed.replace('http://', '').replace(/\/$/, '')) : '';
  } catch {
    setTimeout(loadPair, 2000);
  }
}

$('#launchBtn').addEventListener('click', async () => {
  $('#launchBtn').disabled = true;
  try {
    const r = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'launchLeague' }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(t(j.error || `Erreur ${r.status}`));
  } catch (e) {
    toast(e.message, 'error');
    $('#launchBtn').disabled = false;
  }
});

$('#copy').addEventListener('click', async () => {
  const text = $('#url').textContent;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast(t('Lien copié'), 'ok');
});

$('#updateBtn').addEventListener('click', () => fetch('/api/update/install', { method: 'POST' }).catch(() => {}));
$('#updatePage').addEventListener('click', () => fetch('/api/update/open', { method: 'POST' }).catch(() => {}));

$('#autostart').addEventListener('change', async (e) => {
  const box = e.target;
  box.disabled = true;
  try {
    const r = await fetch('/api/autostart', { method: 'POST', body: JSON.stringify({ enabled: box.checked }) });
    if (!r.ok) throw new Error(t((await r.json().catch(() => ({}))).error || `Erreur ${r.status}`));
  } catch (err) {
    toast(err.message, 'error');
  }
  box.disabled = false;
  render(last); // what Windows really recorded
});

$('#quit').addEventListener('click', async () => {
  await fetch('/api/quit', { method: 'POST' }).catch(() => {});
  window.close();
  document.body.innerHTML = '<div class="splash"><h1>' + t('LoLPick est arrêté') + '</h1><p>' + t('Tu peux fermer cette fenêtre.') + '</p></div>';
});

render(null);
loadPair();
connect();
// Network addresses can change (Wi-Fi reconnected): refresh the QR code now and then.
setInterval(loadPair, 60000);
