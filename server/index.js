// LoLPick: local HTTP server, reachable from the local network, that drives the League client.
// App mode (LoLPick.exe, or --app): opens a status window on the PC and lives in the notification area.
// Without it (npm start / npm run demo) everything runs in the console, for development.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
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
import { watchUpdates, downloadUpdate, swapIn, swapBack, cleanUpdate, RELEASE_PAGE } from './update.js';
import { Favorites } from './favorites.js';
import { autostartEnabled, setAutostart, refreshAutostart } from './autostart.js';
import { EXPLORER } from './winpaths.js';
import pkg from '../package.json' with { type: 'json' };
import { spawn } from 'node:child_process';

const IS_SEA = sea.isSea();
const APP_MODE = IS_SEA || process.argv.includes('--app');
const MOCK = process.argv.includes('--mock');
const BACKGROUND = process.argv.includes('--background'); // started with Windows: icon only, no window
// Notifications and icon menu follow the language of Windows; the pages follow the browser's.
const FRENCH = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('fr');
const tr = (fr, en) => (FRENCH ? fr : en);
const ROOT = IS_SEA ? path.dirname(process.execPath) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
// The exe is portable: its settings live in %LOCALAPPDATA%\LoLPick, not next to the exe.
const DATA_DIR = IS_SEA ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'LoLPick') : path.join(ROOT, 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

// --- Logging: console in development, file in app mode (there is no visible console) ---
// The file is only (re)created once the server really starts, so a 2nd instance does not wipe it.
const LOG_FILE = path.join(DATA_DIR, 'lolpick.log');
let logStream = null;
let logSize = 0;
const LOG_MAX = 5 * 1024 * 1024; // a device flooding the server with requests must not fill the disk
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

// --- Settings -------------------------------------------------------------------------
function loadConfig() {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    /* first run */
  }
  // Keys written by older versions are dropped.
  const merged = { port: validPort(cfg?.port) || 8787, checkUpdates: cfg?.checkUpdates !== false };
  if (JSON.stringify(merged) !== JSON.stringify(cfg)) {
    try {
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2));
    } catch {
      /* read-only file: the setting still applies */
    }
  }
  return merged;
}
// A mistyped port must not prevent LoLPick from starting.
function validPort(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 0;
}
const config = loadConfig();
const portArg = process.argv.find((a) => a.startsWith('--port='));
if (portArg) config.port = validPort(portArg.split('=')[1]) || config.port;
let port = config.port;
// App mode falls back to other ports: the next ones if a program uses the first, then distant ones
// because Windows (Hyper-V, WSL, Docker) reserves whole blocks of about 100 ports.
const PORTS = [...Array.from({ length: 11 }, (_, i) => config.port + i), 18787, 28787, 38787].filter(validPort);

// --- HTTP helpers --------------------------------------------------------------------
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

// Text sent to every page (interface files, champion list): compressed once, and a browser that
// already has this exact content only gets a "304 Not Modified".
function prepare(data, type) {
  return {
    data,
    gzip: /text|json|svg/.test(type) ? zlib.gzipSync(data) : null,
    headers: { 'Content-Type': type, 'Cache-Control': 'no-cache', ETag: `"${crypto.createHash('sha256').update(data).digest('base64url').slice(0, 22)}"`, Vary: 'Accept-Encoding' },
  };
}
function sendPrepared(req, res, { data, gzip, headers }) {
  if (req.headers['if-none-match']?.includes(headers.ETag)) {
    res.writeHead(304, headers);
    return res.end();
  }
  if (gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) return send(res, 200, gzip, { ...headers, 'Content-Encoding': 'gzip' });
  return send(res, 200, data, headers);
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

// Open to the local network, but not to any web page:
// - Host: only an IP address, localhost, a .local name or this PC's name. This blocks
//   "DNS rebinding" (a website whose name suddenly points to 127.0.0.1 or to the PC's IP).
// - Origin: a request sent by another page (a malicious site opened on the PC or the phone)
//   is refused; LoLPick's own pages are same-origin.
const PC_NAME = os.hostname().toLowerCase();
// Never shown inside another page (clickjacking), nothing loaded from the outside.
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; connect-src 'self' http://lolpick.local:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
function hostAllowed(req) {
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (!host) return true; // HTTP/1.0 client without a Host header (tools)
  return net.isIP(host) !== 0 || host === 'localhost' || host.endsWith('.local') || host === PC_NAME || host === `${PC_NAME}.lan`;
}
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return !origin; // "null" origin = local file or sandboxed frame: refused
  try {
    return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase();
  } catch {
    return false;
  }
}

function lanAddresses() {
  const out = lanInterfaces().map(({ name, address }) => ({ name, address }));
  // Typical home networks first, virtual adapters (WSL, VPN…) last.
  const score = (a) =>
    (/^192\.168\./.test(a.address) ? 0 : /^10\./.test(a.address) ? 1 : 2) + (/vEthernet|WSL|VirtualBox|VMware|Hyper-V/i.test(a.name) ? 5 : 0);
  return out.sort((a, b) => score(a) - score(b));
}

const pairUrl = (address) => `http://${address}:${port}/`;

// Interface files: embedded in the exe (prepared once), or read from public/ in development (each
// time, to see the changes).
const publicFiles = new Map();
async function readPublic(rel) {
  if (publicFiles.has(rel)) return publicFiles.get(rel);
  try {
    const data = IS_SEA ? Buffer.from(sea.getAsset(`public/${rel}`)) : await fs.promises.readFile(path.join(PUBLIC_DIR, rel));
    const file = prepare(data, MIME[path.extname(rel)] || 'application/octet-stream');
    if (IS_SEA) publicFiles.set(rel, file);
    return file;
  } catch {
    return null;
  }
}

// --- Startup: single instance ----------------------------------------------------------
// Who answers on this port of the PC: 'lolpick', 'other' (another program) or null (nobody).
function probe(p) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: p, path: '/api/ping', timeout: 800 }, (res) => {
      let body = '';
      res.on('data', (c) => body.length < 1000 && (body += c));
      res.on('error', () => resolve('other'));
      res.on('end', () => resolve(body.includes('"lolpick"') ? 'lolpick' : 'other'));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => req.destroy());
  });
}

// 127.0.0.1 rather than localhost: localhost may try ::1 (IPv6) first, where LoLPick does not listen.
const pcUrl = () => `http://127.0.0.1:${port}/pc.html`;

// --- PC window and icon ------------------------------------------------------------------
// Both come from the native program (native/window) embedded in the exe. Without WebView2 the
// window opens in a browser in "app" mode instead.
const BIN_DIR = path.join(DATA_DIR, 'bin');

// Writes a file embedded in the exe to the data folder, if it changed.
function extractAsset(name, dest) {
  const data = Buffer.from(sea.getAsset(name));
  try {
    if (fs.readFileSync(dest).equals(data)) return dest;
    // Another version may still be running from this file: Windows then refuses to overwrite it, but
    // not to move it aside.
    fs.renameSync(dest, `${dest}.old`);
  } catch {
    /* not there yet */
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
  return dest;
}

function nativeHost() {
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
    log(`[app] programme natif indisponible : ${e.message}`);
    return null;
  }
}

let windowIsApp = true;
let hostProc = null;
let hostBroken = false;

function openWindow() {
  const host = !hostBroken && nativeHost();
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
    // Immediate failure (no WebView2…): use the browser for the rest of the session.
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

// Closes the native window if it is open (quit, reload).
function closeHostWindow() {
  if (hostProc) {
    hostProc.stdin.write('close\n');
    hostProc = null;
  }
}

// LoLPick is already running: ask it to show its window.
function handOver(p) {
  if (BACKGROUND) process.exit(0);
  const req = http.request({ host: '127.0.0.1', port: p, path: '/api/show', method: 'POST', timeout: 1500 }, () => process.exit(0));
  req.on('timeout', () => req.destroy());
  req.on('error', () => process.exit(0));
  req.end();
}

const tryListen = (server, p) =>
  new Promise((resolve) => {
    const failed = (e) => resolve(e.code || e.message);
    server.once('error', failed);
    server.listen(p, '0.0.0.0', () => {
      server.removeListener('error', failed);
      resolve(null);
    });
  });

// The port is taken before anything else starts (log, icon, connection to League): two instances
// launched at the same time cannot both run, the second one finds the first on its port.
// (no top-level await: the exe bundle is CommonJS)
async function boot() {
  if (APP_MODE) {
    const found = await Promise.all(PORTS.map(probe));
    const running = PORTS[found.indexOf('lolpick')];
    if (running) return handOver(running);
  }
  const server = http.createServer();
  const starting = (req, res) => send(res, 200, { app: 'lolpick' }); // until start() takes over
  server.on('request', starting);
  const errors = [];
  for (const p of APP_MODE ? PORTS : [config.port]) {
    const error = await tryListen(server, p);
    const who = await probe(p);
    // Listening, and 127.0.0.1 leads here: a program listening on 127.0.0.1 only would let us
    // take the port for the network while keeping the PC window for itself.
    if (!error && who !== 'other') {
      port = p;
      server.removeListener('request', starting);
      return start(server, errors);
    }
    if (error && APP_MODE && who === 'lolpick') return handOver(p);
    errors.push(`port ${p} indisponible (${error || 'utilisé par un autre programme'})`);
    if (!error) {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  }
  openLog();
  errors.forEach((e) => log(`[app] ${e}`));
  log(`Change "port" dans ${CONFIG_FILE} ou lance avec --port=XXXX.`);
  setTimeout(() => process.exit(1), 200); // lets the log reach the disk
}

function openLog() {
  if (!APP_MODE) return;
  // The previous session's log is kept (lolpick.prev.log), useful after a crash.
  try {
    fs.renameSync(LOG_FILE, path.join(DATA_DIR, 'lolpick.prev.log'));
  } catch {
    /* no previous log */
  }
  logStream = fs.createWriteStream(LOG_FILE, { flags: 'w' });
  logStream.on('error', () => {}); // disk full, file locked: LoLPick works without a log
}

function start(server, portErrors) {
  openLog();
  fs.rmSync(path.join(DATA_DIR, 'tray.ps1'), { force: true }); // icon script of the versions up to 1.6
  portErrors.forEach((e) => log(`[app] ${e}`));
  const lcu = MOCK ? new MockLcu({ log }) : new LcuClient({ log });
  const store = new StateStore(lcu, { log });
  lcu.start();

  // --- Launching League -----------------------------------------------------------------
  let launchTimer = null;
  const refreshCanLaunch = () => store.setApp({ canLaunch: MOCK || !!findRiotClient(), mock: MOCK });
  refreshCanLaunch();
  lcu.on('connect', () => {
    clearTimeout(launchTimer);
    store.setApp({ launching: false, launchNote: '' });
  });
  // Launch given up: the button comes back, with the reason.
  const launchFailed = (launchNote) => {
    clearTimeout(launchTimer);
    if (!lcu.connected) store.setApp({ launching: false, launchNote });
  };
  function doLaunch() {
    if (lcu.connected || store.app.launching) return;
    if (MOCK) lcu.launch();
    else {
      try {
        launchLeague({ log, onNote: (launchNote) => !lcu.connected && store.setApp({ launchNote }), onFail: launchFailed });
      } catch (e) {
        throw new HttpError(400, e.message);
      }
    }
    log('[app] lancement de League of Legends');
    store.setApp({ launching: true, launchNote: '' });
    clearTimeout(launchTimer);
    // A little longer than launchLeague's own deadline, which gives a more precise reason.
    launchTimer = setTimeout(() => launchFailed('League met trop de temps à démarrer (mise à jour en cours ?). Regarde sur le PC, ou réessaie.'), 200000);
  }

  // --- Windows Firewall (checked at startup and whenever the PC window opens) ------------
  let firewallCheckedAt = 0;
  async function refreshFirewall(force = false) {
    if (!force && Date.now() - firewallCheckedAt < 30000) return;
    firewallCheckedAt = Date.now();
    const fw = await checkFirewall(process.execPath);
    if (fw.status !== store.app.firewall?.status) log(`[pare-feu] ${fw.status} (réseau ${fw.network || '?'})`);
    store.setApp({ firewall: fw });
  }
  refreshFirewall(true);
  let fixedName = false;
  startMdns({
    log,
    onOwner: (mine) => {
      fixedName = mine;
      store.setApp({ fixedName: mine });
    },
  });
  store.setApp({ version: pkg.version });

  const favorites = new Favorites(MOCK ? null : path.join(DATA_DIR, 'favorites.json'));
  store.setApp({ favorites: favorites.lists });

  // --- New version, start with Windows (the exe only: they make no sense for a source checkout) ---
  let release = null; // newer than this one
  let updating = false;
  if (IS_SEA) setTimeout(() => updating || cleanUpdate(process.execPath), 8000);
  if (IS_SEA && config.checkUpdates) {
    let announced = null;
    watchUpdates({
      current: pkg.version,
      log,
      onUpdate: (latest) => {
        release = latest;
        const { version } = latest;
        store.setApp({ update: version });
        if (announced === version) return;
        announced = version;
        log(`[maj] version ${version} disponible`);
        tray?.balloon(tr(`LoLPick ${version} est disponible`, `LoLPick ${version} is available`), tr('Ouvre la fenêtre de LoLPick pour l’installer.', 'Open the LoLPick window to install it.'));
      },
    });
  }
  const refreshAutostartState = async () => IS_SEA && store.setApp({ autostart: await autostartEnabled() });
  if (IS_SEA) refreshAutostart(process.execPath).then(refreshAutostartState);

  let clientLogWindow = 0;
  let clientLogCount = 0;

  // --- Client assets (champion / spell icons) through a caching proxy -------------------
  const assetCache = new Map();
  const ASSET_CACHE_MAX = 64 * 1024 * 1024;
  let assetCacheSize = 0;
  const assetLoading = new Map(); // one read per icon, even when several phones ask for it
  async function fetchAsset(urlPath) {
    const r = await lcu.request('GET', urlPath, undefined, { raw: true });
    if (r.status !== 200) return null;
    const hit = { data: r.data, type: r.contentType || 'image/png' };
    assetCache.set(urlPath, hit);
    // Oldest first: memory stays bounded whatever a device asks for.
    for (assetCacheSize += hit.data.length; assetCacheSize > ASSET_CACHE_MAX; ) {
      const [key, old] = assetCache.entries().next().value;
      assetCache.delete(key);
      assetCacheSize -= old.data.length;
    }
    return hit;
  }
  async function serveAsset(req, res, urlPath) {
    // No "%" allowed: no encoding can slip past the filter ("..%2f"). Images only.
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

  // --- Server-Sent Events: live state pushed to the pages ---------------------------------
  const clients = new Map(); // response -> { pc, local }
  const MAX_STREAMS = 100;
  let pcSeen = false;
  let quitTimer = null;
  const countPhones = () => [...clients.values()].filter((c) => !c.pc && !c.local).length;

  store.on('change', (snap) => {
    const msg = `event: state\ndata: ${JSON.stringify(snap)}\n\n`;
    for (const res of clients.keys()) stream(res, msg);
  });
  // Heartbeat, visible to the page: without it a phone whose connection died silently (Wi-Fi
  // change, sleep) would keep showing an old state. Frequent: a ready check only lasts 12 s.
  setInterval(() => {
    for (const res of clients.keys()) stream(res, 'event: ping\ndata: {}\n\n');
  }, 2000);
  // A client that stopped reading would grow the send queue forever: drop it.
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
    if (n === before) return; // a phone (dis)connecting does not concern the PC window
    log(`[app] fenêtres PC ouvertes : ${(lastPcCount = n)}`);
    clearTimeout(quitTimer);
    if (n > 0) return;
    // Window closed (delayed, so that a page reload does not count): LoLPick stays in the
    // notification area; without an icon there, it quits.
    quitTimer = setTimeout(() => {
      if (tray?.alive) {
        if (!hiddenNotified) {
          hiddenNotified = true;
          tray.balloon(
            tr('LoLPick tourne toujours', 'LoLPick is still running'),
            tr("Le téléphone garde la main. Clic sur l'icône pour rouvrir la fenêtre.", 'Your phone stays in control. Click the icon to reopen the window.'),
          );
        }
        log('[app] fenêtre fermée : LoLPick reste dans la zone de notification');
      } else {
        log('[app] fenêtre fermée : arrêt');
        process.exit(0);
      }
    }, 2500);
  }

  // Asks the open PC windows to close themselves (SSE "close" event).
  function closePcWindows() {
    for (const [res, c] of clients) if (c.pc) res.write('event: close\ndata: {}\n\n');
  }

  // Opens the window, or brings it to the front: with the fallback browser the old one is closed
  // and a new one opened, the only reliable way to get focus from another process.
  let lastShow = 0;
  function showWindow() {
    if (Date.now() - lastShow < 1500) return;
    lastShow = Date.now();
    // Native window already open: just bring it to the front.
    if (hostProc) {
      hostProc.stdin.write('show\n');
      return;
    }
    // Fallback browser: close then reopen.
    // Without a Chromium browser the "window" is a tab of the default browser, which cannot be
    // closed remotely: simply open a new one.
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

  // "Reload": restarts the whole process (new connection to the client, new window).
  // onStarted: what to do with the new process, otherwise this one simply ends.
  function restartApp(onStarted = () => process.exit(0)) {
    log('[app] rechargement');
    pcSeen = false; // the window closing is not the player quitting
    clearTimeout(quitTimer);
    closePcWindows();
    closeHostWindow();
    tray?.stop();
    setTimeout(() => {
      server.closeAllConnections?.();
      server.close(() => onStarted(startAgain()));
    }, 400);
  }
  function startAgain() {
    const args = process.argv.slice(1).filter((a) => a !== process.execPath && a !== '--background');
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', cwd: process.cwd() });
    child.on('error', (e) => log(`[app] ${e.message}`));
    child.unref();
    return child;
  }

  // One-click update: download, check, swap the files, restart. This version only leaves once the new
  // one answers; if it does not, it takes its place back.
  async function installUpdate() {
    if (updating || !release) return;
    updating = true;
    const exe = process.execPath;
    try {
      log(`[maj] téléchargement de la version ${release.version}`);
      store.setApp({ updating: 0, updateError: undefined });
      const file = await downloadUpdate(release, exe, (percent) => store.setApp({ updating: percent }));
      // Never while the phone may be needed at any second.
      while (['ReadyCheck', 'ChampSelect'].includes(store.s.phase)) await new Promise((r) => setTimeout(r, 2000));
      swapIn(file, exe);
    } catch (e) {
      log(`[maj] échec : ${e.message}`);
      const readOnly = ['EPERM', 'EACCES', 'EROFS'].includes(e.code);
      store.setApp({ updating: undefined, updateError: readOnly ? 'LoLPick ne peut pas se remplacer dans ce dossier : télécharge la nouvelle version à la main.' : 'La mise à jour a échoué. Réessaie, ou télécharge-la à la main.' });
      updating = false;
      return;
    }
    log('[maj] vérifiée et installée, redémarrage');
    restartApp(async (child) => {
      let failed = false;
      child.on('error', () => (failed = true));
      child.on('exit', () => (failed = true));
      for (const deadline = Date.now() + 30000; !failed && Date.now() < deadline; await new Promise((r) => setTimeout(r, 300))) {
        if ((await Promise.all(PORTS.map(probe))).includes('lolpick')) process.exit(0);
      }
      log('[maj] la nouvelle version ne démarre pas : retour à la précédente');
      child.kill();
      await new Promise((r) => setTimeout(r, 1000));
      try {
        swapBack(exe);
      } catch (e) {
        log(`[maj] ${e.message}`);
      }
      startAgain();
      process.exit(0);
    });
  }

  // --- Notification area icon (app mode) ---------------------------------------------------
  // Restarted automatically (3 times at most) if it disappears unexpectedly: without the icon,
  // closing the window would stop LoLPick.
  let trayRestarts = 0;
  // No icon at all (program blocked by an antivirus…): never run without anything to see.
  const withoutTray = () => {
    if (!hostProc && !pcOpen()) showWindow();
    return null;
  };
  const createTray = () => {
    const host = nativeHost();
    if (!host) return withoutTray();
    return startTray({
      ...host,
      labels: { open: tr('Ouvrir LoLPick', 'Open LoLPick'), reload: tr('Recharger', 'Reload'), quit: tr('Quitter LoLPick', 'Quit LoLPick') },
      log,
      onCommand: (cmd) => {
        if (cmd === 'open') showWindow();
        else if (cmd === 'reload') restartApp();
        else if (cmd === 'quit') quitApp();
      },
      onExit: () => {
        if (trayRestarts++ >= 3) return withoutTray();
        log("[tray] relance de l'icône");
        setTimeout(() => {
          tray = createTray();
          updateTip(store.snapshot());
        }, 2000);
      },
    });
  };
  let tray = null;
  if (APP_MODE) {
    if (!BACKGROUND) showWindow();
    tray = createTray();
  }
  const updateTip = (s) => {
    const lol = s.connected
      ? tr('League connecté', 'League connected')
      : s.app?.launching
        ? tr('lancement de League…', 'starting League…')
        : tr('League non lancé', 'League not running');
    const phones = s.app?.phones ? ` · ${s.app.phones} ${tr('tél.', s.app.phones > 1 ? 'phones' : 'phone')}` : '';
    tray?.tip(`LoLPick — ${lol}${phones}`);
  };
  store.on('change', updateTip);
  updateTip(store.snapshot());

  // --- Router ------------------------------------------------------------------------------
  let staticData = null; // champions, spells and queues, prepared for the current version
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

    // /api/ping stays readable without that check: the page uses it to probe lolpick.local.
    if (p.startsWith('/api/') && p !== '/api/ping' && !originAllowed(req)) {
      log(`[http] requête refusée : origine ${req.headers.origin} sur ${p}`);
      return send(res, 403, { error: 'origine non autorisée' });
    }

    if (p === '/api/ping') return send(res, 200, { app: 'lolpick' });

    // App mode: on the PC itself only the status window is served; the controls are
    // meant for the phone.
    if (APP_MODE && isLocal(req) && req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(302, { Location: '/pc.html' });
      return res.end();
    }

    // Interface files.
    if (req.method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/asset/')) {
      const rel = p === '/' ? 'index.html' : p.slice(1);
      if (!/^[\w\-.]+$/.test(rel)) return send(res, 404, 'introuvable');
      const file = await readPublic(rel);
      return file ? sendPrepared(req, res, file) : send(res, 404, 'introuvable');
    }

    if (p === '/api/state' && req.method === 'GET') return send(res, 200, store.snapshot());

    if (p === '/api/static' && req.method === 'GET') {
      const version = store.s.staticVersion;
      if (staticData?.version !== version) staticData = { version, file: prepare(Buffer.from(JSON.stringify({ ...store.static, version })), MIME['.json']) };
      return sendPrepared(req, res, staticData.file);
    }

    if (p === '/api/events' && req.method === 'GET') {
      // Cap far above normal use: a device on the network cannot exhaust the memory.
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
        refreshAutostartState(); // may have been changed in the Task Manager
      }
      res.on('error', () => clients.delete(res)); // writing to a client that has just left
      req.socket.setKeepAlive(true, 10000); // a phone that vanished stops being counted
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
      // Every action is logged with its result (to diagnose problems seen on the phone).
      const { type, ...params } = body || {};
      if (!lcu.connected) throw new HttpError(503, "League n'est pas lancé (ou pas encore connecté)");
      const t0 = Date.now();
      const who = isLocal(req) ? 'PC' : req.socket.remoteAddress?.replace('::ffff:', '');
      // Caller-provided content: cleaned and truncated before it reaches the log.
      const what = `${String(type).replace(/\W/g, '').slice(0, 40)} ${JSON.stringify(params).slice(0, 200)} (${who})`;
      try {
        const data = await runAction(lcu, body, store);
        log(`[action] ${what} -> ok ${Date.now() - t0} ms`);
        store.refresh('phase', 'lobby', 'search', 'session');
        return send(res, 200, { ok: true, data: data ?? null });
      } catch (e) {
        log(`[action] ${what} -> ÉCHEC : ${e.message}`);
        throw e;
      }
    }

    // Friends who can be invited: read when the list is opened, never part of the live state.
    if (p === '/api/friends' && req.method === 'GET') {
      if (!lcu.connected) throw new HttpError(503, "League n'est pas lancé (ou pas encore connecté)");
      return send(res, 200, await store.friends());
    }

    // Favourite champions, changed from any phone: { add: { MIDDLE: [103] }, remove: {…} }
    if (p === '/api/favorites' && req.method === 'POST') {
      store.setApp({ favorites: favorites.change(await readBody(req)) });
      return send(res, 200, { ok: true });
    }

    // Reports from the phone (errors, ignored taps), rate limited to keep the log readable.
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
      return send(res, 200, { urls, qr, fixed: fixedName ? `http://${MDNS_NAME}:${port}/` : null, mock: MOCK, appMode: APP_MODE });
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

    // Allows LoLPick in Windows Firewall (UAC prompt on the PC).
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

    if (p === '/api/autostart' && req.method === 'POST') {
      if (!isLocal(req) || !IS_SEA) return send(res, 403, { error: 'réservé au PC' });
      const { enabled } = await readBody(req);
      try {
        await setAutostart(enabled === true, process.execPath);
      } catch (e) {
        throw new HttpError(400, e.message);
      }
      log(`[app] démarrage avec Windows : ${enabled === true ? 'oui' : 'non'}`);
      await refreshAutostartState();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/update/install' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'réservé au PC' });
      installUpdate(); // progress and result: in the live state
      return send(res, 200, { ok: true });
    }

    // Opens the download page in the PC's browser (fixed address).
    if (p === '/api/update/open' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'réservé au PC' });
      spawn(EXPLORER, [RELEASE_PAGE], { detached: true, stdio: 'ignore' }).on('error', (e) => log(`[maj] ${e.message}`)).unref();
      return send(res, 200, { ok: true });
    }

    // A 2nd instance of the exe asks this one to show its window.
    if (p === '/api/show' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'réservé au PC' });
      showWindow();
      return send(res, 200, { ok: true });
    }

    if (p.startsWith('/asset/') && req.method === 'GET') return serveAsset(req, res, p.slice('/asset'.length));

    return send(res, 404, { error: 'introuvable' });
  }

  server.on('request', (req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    handle(req, res).catch((e) => {
      const status = e instanceof HttpError ? e.status : 500;
      if (status >= 500) log(`[http] ${req.method} ${req.url} : ${e.message}`);
      if (!res.headersSent) send(res, status, { error: e instanceof HttpError ? e.message : 'erreur interne' });
      else res.end();
    });
  });

  server.on('error', (e) => log(`[http] ${e.message}`));

  log(`[app] LoLPick ${MOCK ? '(démo) ' : ''}en écoute sur le port ${port} — données : ${DATA_DIR}`);
  if (!APP_MODE) printConsoleHelp();
}

async function printConsoleHelp() {
  const addrs = lanAddresses();
  console.log('\n  LoLPick' + (MOCK ? ' (MODE DÉMO, client simulé)' : '') + '\n');
  console.log(`  Fenêtre PC     : ${pcUrl()}`);
  for (const a of addrs) console.log(`  Réseau (${a.name}) : ${pairUrl(a.address)}`);
  if (addrs[0]) {
    console.log('\n  Scanne ce QR code avec ton téléphone (même Wi-Fi) :\n');
    console.log(await QRCode.toString(pairUrl(addrs[0].address), { type: 'terminal', small: true }));
  }
  console.log('  Ctrl+C pour arrêter.\n');
}

boot();
