// LoLPick : serveur HTTP local (accessible depuis le réseau local) qui pilote le client League.
// Mode application (LoLPick.exe, ou --app) : ouvre une fenêtre de statut sur le PC et s'arrête quand on la ferme.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sea from 'node:sea';
import QRCode from 'qrcode';
import { LcuClient } from './lcu.js';
import { MockLcu } from './mock.js';
import { StateStore } from './state.js';
import { runAction, HttpError } from './actions.js';
import { findRiotClient, launchLeague, openAppWindow, openHostWindow } from './launcher.js';
import { startTray } from './tray.js';
import { checkFirewall, fixFirewall } from './firewall.js';
import { startMdns, MDNS_NAME } from './mdns.js';
import { lanInterfaces, isLanAddress } from './lan.js';
import { spawn } from 'node:child_process';

const IS_SEA = sea.isSea();
const APP_MODE = IS_SEA || process.argv.includes('--app');
const MOCK = process.argv.includes('--mock');
const ROOT = IS_SEA ? path.dirname(process.execPath) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
// L'exe est portable : sa config va dans %LOCALAPPDATA%\LoLPick (pas à côté de l'exe).
const DATA_DIR = IS_SEA ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'LoLPick') : path.join(ROOT, 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

// --- Journal : console en développement, fichier en mode application (pas de console visible) ---
// Le fichier n'est (re)créé qu'au démarrage effectif du serveur : une 2e instance ne l'écrase pas.
const LOG_FILE = path.join(DATA_DIR, 'lolpick.log');
let logStream = null;
let logSize = 0;
const LOG_MAX = 5 * 1024 * 1024; // un appareil du réseau qui inonde de requêtes ne doit pas remplir le disque
const log = (...a) => {
  const line = `${new Date().toLocaleTimeString('fr-FR')} ${a.join(' ')}\n`;
  if (logStream) {
    if (logSize < LOG_MAX) {
      logSize += line.length;
      logStream.write(line);
    }
  } else if (!APP_MODE) process.stdout.write(line);
};
if (APP_MODE) {
  console.log = (...a) => log(...a);
  console.error = (...a) => log('[erreur]', ...a);
  process.on('uncaughtException', (e) => log('[exception]', e?.stack || e));
  process.on('unhandledRejection', (e) => log('[rejet]', e?.stack || e));
}

// --- Configuration (port) ------------------------------------------------------------
function loadConfig() {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    /* première exécution */
  }
  // Seul réglage : le port. (Les anciennes clés token / pin / auth sont abandonnées.)
  const merged = { port: Number(cfg.port) || 8787 };
  if (JSON.stringify(merged) !== JSON.stringify(cfg)) fs.writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2));
  return merged;
}
const config = loadConfig();
const portArg = process.argv.find((a) => a.startsWith('--port='));
if (portArg) config.port = Number(portArg.split('=')[1]);
let port = config.port;

// --- Utilitaires HTTP ------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4',
};

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' || Buffer.isBuffer(body) ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    ...headers,
  });
  res.end(buf);
}

function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'requête trop grande'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new HttpError(400, 'JSON invalide'));
      }
    });
    req.on('error', reject);
  });
}

function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

// Accès libre sur le réseau local, mais pas depuis n'importe quelle page web :
// - Host : seulement une adresse IP, localhost, un nom en .local ou le nom du PC. Bloque le
//   « DNS rebinding » (un site dont le nom pointe soudain vers 127.0.0.1 ou l'IP du PC).
// - Origin : une requête envoyée par une autre page (site malveillant ouvert sur le PC ou le
//   téléphone) est refusée ; les pages de LoLPick sont de même origine.
const PC_NAME = os.hostname().toLowerCase();
// Pas d'affichage dans une autre page (clickjacking), pas de contenu chargé depuis l'extérieur.
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; connect-src 'self' http://lolpick.local:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
function hostAllowed(req) {
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (!host) return true; // client HTTP/1.0 sans Host (outils)
  return net.isIP(host) !== 0 || host === 'localhost' || host.endsWith('.local') || host === PC_NAME || host === `${PC_NAME}.lan`;
}
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return !origin; // « null » : page locale / sandbox → refus
  try {
    return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase();
  } catch {
    return false;
  }
}

function lanAddresses() {
  const out = lanInterfaces().map(({ name, address }) => ({ name, address }));
  // Les réseaux domestiques classiques en premier, les adaptateurs virtuels (WSL, VPN…) ensuite.
  const score = (a) =>
    (/^192\.168\./.test(a.address) ? 0 : /^10\./.test(a.address) ? 1 : 2) + (/vEthernet|WSL|VirtualBox|VMware|Hyper-V/i.test(a.name) ? 5 : 0);
  return out.sort((a, b) => score(a) - score(b));
}

const pairUrl = (address) => `http://${address}:${port}/`;

// Fichiers de l'interface : embarqués dans l'exe, ou lus dans public/ en développement.
async function readPublic(rel) {
  if (IS_SEA) {
    try {
      return Buffer.from(sea.getAsset(`public/${rel}`));
    } catch {
      return null;
    }
  }
  try {
    return await fs.promises.readFile(path.join(PUBLIC_DIR, rel));
  } catch {
    return null;
  }
}

// --- Démarrage : instance unique ------------------------------------------------------
function probeExisting(p) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: p, path: '/api/ping', timeout: 800 }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(body.includes('"lolpick"')));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => req.destroy());
  });
}

// 127.0.0.1 plutôt que localhost : localhost peut d'abord tenter ::1 (IPv6), où LoLPick n'écoute pas.
const pcUrl = () => `http://127.0.0.1:${port}/pc.html`;

// --- Fenêtre PC -----------------------------------------------------------------------
// De préférence la fenêtre sans cadre (native/window, WebView2) embarquée dans l'exe ;
// sinon (WebView2 absent, hôte introuvable) le navigateur en mode application.
const BIN_DIR = path.join(DATA_DIR, 'bin');

// Extrait un fichier embarqué dans l'exe vers le dossier de données, s'il a changé.
function extractAsset(name, dest) {
  const data = Buffer.from(sea.getAsset(name));
  try {
    if (fs.readFileSync(dest).equals(data)) return dest;
  } catch {
    /* absent */
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
  return dest;
}

function windowHost() {
  try {
    if (IS_SEA) {
      return {
        exe: extractAsset('bin/lolpick-window.exe', path.join(BIN_DIR, 'lolpick-window.exe')),
        icon: extractAsset('bin/icon.ico', path.join(BIN_DIR, 'icon.ico')),
      };
    }
    const exe = path.join(ROOT, 'native', 'window', 'target', 'release', 'lolpick-window.exe');
    return fs.existsSync(exe) ? { exe, icon: path.join(ROOT, 'assets', 'icon.ico') } : null;
  } catch (e) {
    log(`[fenêtre] hôte indisponible : ${e.message}`);
    return null;
  }
}

let windowIsApp = true;
let hostProc = null;
let hostBroken = false;

function openWindow() {
  const host = !hostBroken && windowHost();
  if (!host) {
    windowIsApp = openAppWindow(pcUrl(), path.join(DATA_DIR, 'window'));
    return;
  }
  const started = Date.now();
  const proc = openHostWindow(host.exe, pcUrl(), { dataDir: path.join(DATA_DIR, 'webview2'), icon: host.icon });
  hostProc = proc;
  windowIsApp = true;
  proc.stdin.on('error', () => {});
  const failed = (why) => {
    if (hostProc === proc) hostProc = null;
    // Échec immédiat (WebView2 absent…) : on bascule sur le navigateur pour toute la session.
    if (Date.now() - started < 5000 && !hostBroken) {
      hostBroken = true;
      log(`[fenêtre] fenêtre native indisponible (${why}) : navigateur en secours`);
      windowIsApp = openAppWindow(pcUrl(), path.join(DATA_DIR, 'window'));
    }
  };
  proc.on('error', (e) => failed(e.message));
  proc.on('exit', (code) => {
    if (code) failed(`code ${code}`);
    else if (hostProc === proc) hostProc = null;
  });
}

// Ferme la fenêtre native si elle est ouverte (arrêt, rechargement).
function closeHostWindow() {
  if (hostProc) {
    hostProc.stdin.write('close\n');
    hostProc = null;
  }
}

// (pas de top-level await : le bundle de l'exe est en CommonJS)
// Instance unique : LoLPick a pu prendre un port voisin si 8787 était occupé.
async function findRunning() {
  if (!APP_MODE) return false;
  for (let p = config.port; p < config.port + 11; p++) {
    if (await probeExisting(p)) {
      port = p;
      return true;
    }
  }
  return false;
}
findRunning().then((running) => {
  if (running) {
    // LoLPick tourne déjà : on lui demande de montrer sa fenêtre.
    log('[app] déjà lancé, affichage de la fenêtre existante');
    const req = http.request({ host: '127.0.0.1', port, path: '/api/show', method: 'POST', timeout: 1500 }, () => process.exit(0));
    req.on('error', () => {
      openWindow();
      setTimeout(() => process.exit(0), 300);
    });
    req.end();
  } else start();
});

function start() {
  if (APP_MODE) {
    // La session précédente est gardée (lolpick.prev.log), utile après un plantage.
    try {
      fs.renameSync(LOG_FILE, path.join(DATA_DIR, 'lolpick.prev.log'));
    } catch {
      /* pas de journal précédent */
    }
    logStream = fs.createWriteStream(LOG_FILE, { flags: 'w' });
  }
  const lcu = MOCK ? new MockLcu({ log }) : new LcuClient({ log });
  const store = new StateStore(lcu, { log });
  lcu.start();

  // --- Lancement de League ---------------------------------------------------------------
  let launchTimer = null;
  const refreshCanLaunch = () => store.setApp({ canLaunch: MOCK || !!findRiotClient(), mock: MOCK });
  refreshCanLaunch();
  lcu.on('connect', () => {
    clearTimeout(launchTimer);
    store.setApp({ launching: false });
  });
  function doLaunch() {
    if (lcu.connected || store.app.launching) return;
    if (MOCK) lcu.launch();
    else {
      try {
        launchLeague({ log });
      } catch (e) {
        throw new HttpError(400, e.message);
      }
    }
    log('[app] lancement de League of Legends');
    store.setApp({ launching: true });
    clearTimeout(launchTimer);
    launchTimer = setTimeout(() => store.setApp({ launching: false }), 180000); // = délai de launchLeague
  }

  // --- Pare-feu Windows (vérifié au démarrage et à chaque ouverture de la fenêtre PC) --------
  let firewallCheckedAt = 0;
  async function refreshFirewall(force = false) {
    if (!force && Date.now() - firewallCheckedAt < 30000) return;
    firewallCheckedAt = Date.now();
    const fw = await checkFirewall(process.execPath);
    if (fw.status !== store.app.firewall?.status) log(`[pare-feu] ${fw.status} (réseau ${fw.network || '?'})`);
    store.setApp({ firewall: fw });
  }
  refreshFirewall(true);
  startMdns({ log });
  let clientLogWindow = 0;
  let clientLogCount = 0;

  // --- Assets du client (icônes champions / sorts) via proxy en cache -----------------
  const assetCache = new Map();
  const ASSET_CACHE_MAX = 64 * 1024 * 1024;
  let assetCacheSize = 0;
  const assetLoading = new Map(); // une seule lecture par icône, même demandée par plusieurs téléphones
  async function fetchAsset(urlPath) {
    const r = await lcu.request('GET', urlPath, undefined, { raw: true });
    if (r.status !== 200) return null;
    const hit = { data: r.data, type: r.contentType || 'image/png' };
    assetCache.set(urlPath, hit);
    // Les plus anciennes d'abord : la mémoire reste bornée quoi qu'un appareil demande.
    for (assetCacheSize += hit.data.length; assetCacheSize > ASSET_CACHE_MAX; ) {
      const [key, old] = assetCache.entries().next().value;
      assetCache.delete(key);
      assetCacheSize -= old.data.length;
    }
    return hit;
  }
  async function serveAsset(req, res, urlPath) {
    // Pas de « % » : aucun encodage ne peut contourner le filtre (« ..%2f »).
    if (!/^\/lol-game-data\/assets\/[\w\-./]+\.(png|jpe?g|svg|webp)$/i.test(urlPath) || urlPath.includes('..')) return send(res, 400, 'chemin invalide');
    let hit = assetCache.get(urlPath);
    if (!hit) {
      if (!lcu.connected) return send(res, 503, 'client League non connecté');
      let loading = assetLoading.get(urlPath);
      if (!loading) {
        loading = fetchAsset(urlPath).finally(() => assetLoading.delete(urlPath));
        assetLoading.set(urlPath, loading);
      }
      hit = await loading.catch(() => null);
      if (!hit) return send(res, 404, 'introuvable');
    }
    res.writeHead(200, { 'Content-Type': hit.type, 'Content-Length': hit.data.length, 'Cache-Control': 'private, max-age=604800' });
    res.end(hit.data);
  }

  // --- SSE ------------------------------------------------------------------------------
  const clients = new Map(); // res -> { pc, local }
  const MAX_STREAMS = 100;
  let pcSeen = false;
  let quitTimer = null;
  const countPhones = () => [...clients.values()].filter((c) => !c.pc && !c.local).length;

  store.on('change', (snap) => {
    const msg = `event: state\ndata: ${JSON.stringify(snap)}\n\n`;
    for (const res of clients.keys()) stream(res, msg);
  });
  setInterval(() => {
    for (const res of clients.keys()) stream(res, ': ping\n\n');
  }, 15000);
  // Un client qui ne lit plus ferait grossir la file d'envoi sans limite : on le déconnecte.
  function stream(res, data) {
    if (res.writableLength > 1024 * 1024) res.destroy();
    else res.write(data);
  }

  const pcOpen = () => [...clients.values()].some((c) => c.pc);
  let hiddenNotified = false;
  let lastPcCount = 0;

  function onClientsChanged() {
    store.setApp({ phones: countPhones() });
    if (!APP_MODE || !pcSeen) return;
    const n = [...clients.values()].filter((c) => c.pc).length;
    const before = lastPcCount;
    if (n === before) return; // un téléphone qui se (dé)connecte ne concerne pas la fenêtre PC
    log(`[app] fenêtres PC ouvertes : ${(lastPcCount = n)}`);
    clearTimeout(quitTimer);
    if (n > 0) return;
    // Fenêtre fermée (délai pour laisser passer un rechargement de la page) : LoLPick reste dans
    // la zone de notification ; sans icône (PowerShell indisponible), il s'arrête comme avant.
    quitTimer = setTimeout(() => {
      if (tray?.alive) {
        if (!hiddenNotified) {
          hiddenNotified = true;
          tray.balloon('LoLPick tourne toujours', "Le téléphone garde la main. Clic sur l'icône pour rouvrir la fenêtre.");
        }
        log('[app] fenêtre fermée : LoLPick reste dans la zone de notification');
      } else {
        log('[app] fenêtre fermée : arrêt');
        process.exit(0);
      }
    }, 2500);
  }

  // Demande aux fenêtres PC ouvertes de se fermer (event SSE « close »).
  function closePcWindows() {
    for (const [res, c] of clients) if (c.pc) res.write('event: close\ndata: {}\n\n');
  }

  // Ouvre la fenêtre, ou la ramène devant : on ferme l'ancienne et on en rouvre une neuve,
  // seul moyen fiable de la mettre au premier plan depuis un autre processus.
  let lastShow = 0;
  function showWindow() {
    if (Date.now() - lastShow < 1500) return;
    lastShow = Date.now();
    // Fenêtre native ouverte : on la ramène simplement devant.
    if (hostProc) {
      hostProc.stdin.write('show\n');
      return;
    }
    // Navigateur de secours : fermer puis rouvrir est le seul moyen fiable de passer devant.
    // Sans navigateur Chromium, la « fenêtre » est un onglet du navigateur par défaut, qu'on ne
    // peut pas fermer à distance : on en ouvre simplement un nouveau.
    if (pcOpen() && windowIsApp) {
      closePcWindows();
      setTimeout(openWindow, 400);
    } else openWindow();
  }

  function quitApp() {
    log('[app] arrêt demandé');
    closePcWindows();
    closeHostWindow();
    tray?.stop();
    setTimeout(() => process.exit(0), 400);
  }

  // « Recharger » : relance complète du processus (nouvelle connexion au client, nouvelle fenêtre).
  function restartApp() {
    log('[app] rechargement');
    closePcWindows();
    closeHostWindow();
    tray?.stop();
    const args = process.argv.slice(1).filter((a) => a !== process.execPath);
    setTimeout(() => {
      server.closeAllConnections?.();
      server.close(() => {
        spawn(process.execPath, args, { detached: true, stdio: 'ignore', cwd: process.cwd() }).unref();
        process.exit(0);
      });
    }, 400);
  }

  // --- Icône de la zone de notification (mode application) --------------------------------
  // Relancée automatiquement (3 fois max) si PowerShell disparaît sans qu'on l'ait demandé :
  // sans icône, fermer la fenêtre arrêterait LoLPick.
  let trayRestarts = 0;
  const createTray = () =>
    startTray({
        // Un vrai fichier .ico (extrait de l'exe) : sert aussi d'icône aux notifications.
        iconPath: windowHost()?.icon || (IS_SEA ? process.execPath : path.join(ROOT, 'assets', 'icon.ico')),
        scriptDir: DATA_DIR,
        log,
        onCommand: (cmd) => {
          if (cmd === 'open') showWindow();
          else if (cmd === 'reload') restartApp();
          else if (cmd === 'quit') quitApp();
        },
        onExit: () => {
          if (trayRestarts++ >= 3) return;
          log("[tray] relance de l'icône");
          setTimeout(() => {
            tray = createTray();
            updateTip(store.snapshot());
          }, 2000);
        },
      });
  let tray = APP_MODE ? createTray() : null;
  const updateTip = (s) => {
    const lol = s.connected ? 'League connecté' : s.app?.launching ? 'lancement de League…' : 'League non lancé';
    const phones = s.app?.phones ? ` · ${s.app.phones} tél.` : '';
    tray?.tip(`LoLPick — ${lol}${phones}`);
  };
  store.on('change', updateTip);
  updateTip(store.snapshot());

  // --- Routeur ----------------------------------------------------------------------------
  async function handle(req, res) {
    if (!isLanAddress(req.socket.remoteAddress)) return send(res, 403, { error: 'réservé au réseau local' });
    if (!hostAllowed(req)) return send(res, 421, 'Nom d’hôte non autorisé');
    let url;
    try {
      url = new URL(req.url, 'http://x');
    } catch {
      return send(res, 400, { error: 'adresse invalide' });
    }
    const p = url.pathname;

    // /api/ping reste lisible sans origine : la page s'en sert pour tester lolpick.local.
    if (p.startsWith('/api/') && p !== '/api/ping' && !originAllowed(req)) {
      log(`[http] requête refusée : origine ${req.headers.origin} sur ${p}`);
      return send(res, 403, { error: 'origine non autorisée' });
    }

    if (p === '/api/ping') return send(res, 200, { app: 'lolpick' });

    // Mode application : sur le PC, seule la fenêtre de statut est disponible ; l'interface
    // de pilotage est réservée au téléphone.
    if (APP_MODE && isLocal(req) && req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(302, { Location: '/pc.html' });
      return res.end();
    }

    // Fichiers de l'interface.
    if (req.method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/asset/')) {
      const rel = p === '/' ? 'index.html' : p.slice(1);
      if (!/^[\w\-.]+$/.test(rel)) return send(res, 404, 'introuvable');
      const data = await readPublic(rel);
      if (!data) return send(res, 404, 'introuvable');
      return send(res, 200, data, { 'Content-Type': MIME[path.extname(rel)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    }

    if (p === '/api/state' && req.method === 'GET') return send(res, 200, store.snapshot());

    if (p === '/api/static' && req.method === 'GET') return send(res, 200, { ...store.static, version: store.s.staticVersion });

    if (p === '/api/events' && req.method === 'GET') {
      // Plafond (très au-dessus d'un usage normal) : un appareil du réseau ne peut pas épuiser la mémoire.
      if (clients.size >= MAX_STREAMS) return send(res, 503, { error: 'trop de connexions' });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const pc = url.searchParams.get('pc') === '1' && isLocal(req);
      if (pc) {
        pcSeen = true;
        refreshFirewall();
      }
      res.on('error', () => clients.delete(res)); // écriture vers un client tout juste parti
      clients.set(res, { pc, local: isLocal(req) });
      onClientsChanged();
      res.write(`retry: 1500\nevent: state\ndata: ${JSON.stringify(store.snapshot())}\n\n`);
      req.on('close', () => {
        clients.delete(res);
        onClientsChanged();
      });
      return;
    }

    if (p === '/api/action' && req.method === 'POST') {
      const body = await readBody(req);
      if (body?.type === 'launchLeague') {
        refreshCanLaunch();
        doLaunch();
        return send(res, 200, { ok: true });
      }
      // Chaque action est journalisée avec son résultat (diagnostic des soucis côté téléphone).
      const { type, ...params } = body || {};
      if (!lcu.connected) throw new HttpError(503, "League n'est pas lancé (ou pas encore connecté)");
      const t0 = Date.now();
      const who = isLocal(req) ? 'PC' : req.socket.remoteAddress?.replace('::ffff:', '');
      // Contenu fourni par l'appelant : nettoyé et tronqué avant d'aller au journal.
      const what = `${String(type).replace(/\W/g, '').slice(0, 40)} ${JSON.stringify(params).slice(0, 200)} (${who})`;
      try {
        const data = await runAction(lcu, body);
        log(`[action] ${what} -> ok ${Date.now() - t0} ms`);
        store.refresh('phase', 'lobby', 'search', 'session');
        return send(res, 200, { ok: true, data: data ?? null });
      } catch (e) {
        log(`[action] ${what} -> ÉCHEC : ${e.message}`);
        throw e;
      }
    }

    // Rapports du téléphone (erreurs, appuis ignorés), limités pour ne pas noyer le journal.
    if (p === '/api/clientlog' && req.method === 'POST') {
      const body = await readBody(req, 4096);
      const now = Date.now();
      if (now - clientLogWindow > 60000) {
        clientLogWindow = now;
        clientLogCount = 0;
      }
      if (++clientLogCount <= 40) log(`[téléphone] ${JSON.stringify(body).slice(0, 400)}`);
      return send(res, 204, '');
    }

    if (p === '/api/pair' && req.method === 'GET') {
      if (!isLocal(req)) return send(res, 403, { error: 'réservé au PC' });
      const urls = lanAddresses().map((a) => ({ ...a, url: pairUrl(a.address) }));
      const qr = urls[0] ? await QRCode.toString(urls[0].url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null;
      return send(res, 200, { urls, qr, fixed: `http://${MDNS_NAME}:${port}/`, mock: MOCK, appMode: APP_MODE });
    }

    if (p === '/api/quit' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'réservé au PC' });
      send(res, 200, { ok: true });
      quitApp();
      return;
    }

    if (p === '/api/restart' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'réservé au PC' });
      send(res, 200, { ok: true });
      restartApp();
      return;
    }

    // Autorise LoLPick dans le pare-feu Windows (demande UAC sur le PC).
    if (p === '/api/firewall/fix' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'réservé au PC' });
      try {
        await fixFirewall(process.execPath);
      } catch (e) {
        throw new HttpError(400, e.message);
      }
      log('[pare-feu] règle LoLPick ajoutée');
      await refreshFirewall(true);
      return send(res, 200, { ok: true, firewall: store.app.firewall });
    }

    // Une 2e instance de l'exe demande à celle-ci de montrer sa fenêtre.
    if (p === '/api/show' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'réservé au PC' });
      showWindow();
      return send(res, 200, { ok: true });
    }

    if (p.startsWith('/asset/') && req.method === 'GET') return serveAsset(req, res, p.slice('/asset'.length));

    return send(res, 404, { error: 'introuvable' });
  }

  const server = http.createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    handle(req, res).catch((e) => {
      const status = e instanceof HttpError ? e.status : 500;
      if (status >= 500) log(`[http] ${req.method} ${req.url} : ${e.message}`);
      if (!res.headersSent) send(res, status, { error: e instanceof HttpError ? e.message : 'erreur interne' });
      else res.end();
    });
  });

  let tries = 0;
  server.on('error', (e) => {
    // Port occupé par un autre programme : en mode application on essaie les suivants.
    if (e.code === 'EADDRINUSE' && APP_MODE && tries < 10) {
      tries++;
      port++;
      return server.listen(port, '0.0.0.0');
    }
    if (e.code === 'EADDRINUSE') {
      log(`Le port ${port} est déjà utilisé (LoLPick tourne peut-être déjà).`);
      log(`Change "port" dans ${CONFIG_FILE} ou lance avec --port=XXXX.`);
      process.exit(1);
    }
    throw e;
  });

  server.listen(port, '0.0.0.0', async () => {
    log(`[app] LoLPick ${MOCK ? '(démo) ' : ''}en écoute sur le port ${port} — données : ${DATA_DIR}`);
    if (APP_MODE) {
      openWindow();
      return;
    }
    const addrs = lanAddresses();
    console.log('\n  LoLPick' + (MOCK ? ' (MODE DÉMO, client simulé)' : '') + '\n');
    console.log(`  Fenêtre PC     : ${pcUrl()}`);
    for (const a of addrs) console.log(`  Réseau (${a.name}) : ${pairUrl(a.address)}`);
    if (addrs[0]) {
      console.log('\n  Scanne ce QR code avec ton téléphone (même Wi-Fi) :\n');
      console.log(await QRCode.toString(pairUrl(addrs[0].address), { type: 'terminal', small: true }));
    }
    console.log('  Ctrl+C pour arrêter.\n');
  });
}
