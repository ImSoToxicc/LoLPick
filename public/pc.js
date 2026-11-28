// Fenêtre PC de LoLPick : état du client League, lancement, QR code pour le téléphone.
const $ = (s) => document.querySelector(s);

// Fenêtre sans cadre (hôte WebView2 de LoLPick) : la barre de titre est dessinée ici et pilote
// la fenêtre via window.ipc. Avec le navigateur de secours, Windows garde sa barre native.
if (window.__LOLPICK_WINDOW__ && window.ipc) {
  const send = (m) => window.ipc.postMessage(m);
  $('#winControls').hidden = false;
  $('#winControls').addEventListener('click', (e) => {
    const b = e.target.closest('[data-win]');
    if (b) send(b.dataset.win);
  });
  // Hauteur de la fenêtre = hauteur du contenu (pas de zone vide en bas), recalculée quand un
  // élément apparaît ou disparaît (bouton Lancer, encadré pare-feu…). Plafonnée à l'écran.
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
    sub = [s.me?.gameName && `${s.me.gameName}${s.me.tagLine ? ' #' + s.me.tagLine : ''}`, PHASES[s.phase] || s.phase].filter(Boolean).join(' · ');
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
  $('#lolTitle').textContent = title;
  $('#lolSub').textContent = sub;

  const btn = $('#launchBtn');
  btn.hidden = !linkOk || s.connected;
  btn.disabled = !app.canLaunch || app.launching;
  btn.textContent = app.launching ? 'Lancement en cours…' : 'Lancer League of Legends';
  const hint = $('#launchHint');
  hint.hidden = btn.hidden;
  hint.textContent = !app.canLaunch
    ? 'Riot Client introuvable sur ce PC.'
    : app.launching
      ? 'Si le Riot Client demande de te connecter, fais-le sur ce PC.'
      : 'Le jeu peut aussi être lancé depuis le téléphone.';

  const n = app.phones || 0;
  const ph = $('#phones');
  ph.className = 'phones' + (n ? ' on' : '');
  ph.innerHTML = n
    ? `<span class="dot ok" style="width:8px;height:8px"></span>${n} téléphone${n > 1 ? 's' : ''} connecté${n > 1 ? 's' : ''}`
    : 'Aucun téléphone connecté';
  $('#mode').textContent = app.mock ? 'Mode démo' : '';

  // Pare-feu : alerte seulement si rien ne prouve que le téléphone passe (aucun connecté).
  const fw = app.firewall;
  const fwBad = linkOk && !n && fw && (fw.status === 'blocked' || fw.status === 'missing');
  $('#fwCard').hidden = !fwBad || fwFixing;
  if (fwBad) {
    const net = fw.network === 'Public' ? 'public' : fw.network === 'Private' ? 'privé' : fw.network === 'Domain' ? "d'entreprise" : '';
    $('#fwText').textContent =
      (fw.status === 'blocked'
        ? 'Le pare-feu Windows bloque LoLPick : le téléphone ne pourra pas se connecter.'
        : `LoLPick n'est pas autorisé dans le pare-feu Windows${net ? ` pour ce réseau (${net})` : ''} : le téléphone risque de ne pas pouvoir se connecter.`) +
      ' Windows va demander les droits administrateur.';
  }
}
let fwFixing = false;

$('#fwBtn').addEventListener('click', async () => {
  const btn = $('#fwBtn');
  btn.disabled = true;
  btn.textContent = 'Confirme la demande de Windows…';
  try {
    const r = await fetch('/api/firewall/fix', { method: 'POST' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
    if (j.firewall?.status === 'ok' || j.firewall?.status === 'off') {
      toast('LoLPick est autorisé dans le pare-feu', 'ok');
      fwFixing = true;
      $('#fwCard').hidden = true;
    } else toast("La règle a été ajoutée mais Windows ne la voit pas encore active : réessaie ou vérifie l'antivirus.", 'error');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Autoriser LoLPick';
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
  // LoLPick ramène sa fenêtre au premier plan, se recharge ou s'arrête : il ferme celle-ci.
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
    $('#url').textContent = u ? u.url : 'Aucun réseau local détecté';
    $('#url').title = (j.urls || []).map((x) => `${x.name} : ${x.url}`).join('\n');
    $('#fixed').textContent = j.fixed ? `Lien permanent (si l'IP change) : ${j.fixed.replace('http://', '').replace(/\/$/, '')}` : '';
  } catch {
    setTimeout(loadPair, 2000);
  }
}

$('#launchBtn').addEventListener('click', async () => {
  $('#launchBtn').disabled = true;
  try {
    const r = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'launchLeague' }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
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
  toast('Lien copié', 'ok');
});

$('#quit').addEventListener('click', async () => {
  await fetch('/api/quit', { method: 'POST' }).catch(() => {});
  window.close();
  document.body.innerHTML = '<div class="splash"><h1>LoLPick est arrêté</h1><p>Tu peux fermer cette fenêtre.</p></div>';
});

render(null);
loadPair();
connect();
// Les adresses réseau peuvent changer (Wi-Fi reconnecté) : rafraîchit le QR de temps en temps.
setInterval(loadPair, 60000);
