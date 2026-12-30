// Launches League of Legends through the Riot Client, and opens the PC window.
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import os from 'node:os';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { REG, EXPLORER, TASKLIST, findRiotClient } from './winpaths.js';

export { findRiotClient };

// Starts an independent program. Without an "error" handler, a missing or blocked (antivirus)
// executable would crash LoLPick.
function detachedSpawn(exe, args, opts = {}) {
  const child = spawn(exe, args, { detached: true, stdio: 'ignore', ...opts });
  child.on('error', (e) => console.error(`lancement impossible (${path.basename(exe)}) : ${e.message}`));
  child.unref();
  return child;
}

// Launches League. The --launch-product arguments are enough when the Riot Client starts from
// scratch, but if it was already running in the background (common after closing League) it only
// opens its window and waits for a click on "Play". So we watch its local API and, if League
// has not started, request the launch ourselves (same as the "Play" button).
// onNote: what the player should know while waiting; onFail: launch given up, with the reason.
export function launchLeague({ log = console.log, onNote = () => {}, onFail = () => {} } = {}) {
  const exe = findRiotClient();
  if (!exe) throw new Error('Riot Client introuvable sur ce PC');
  detachedSpawn(exe, ['--launch-product=league_of_legends', '--launch-patchline=live'], { cwd: path.dirname(exe) });
  ensureLeagueStarts({ log, onNote, onFail }).catch((e) => {
    log(`[app] lancement via le Riot Client : ${e.message}`);
    onFail('Le lancement a échoué. Regarde sur le PC, ou réessaie.');
  });
}

const RC_LOCKFILE = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'Riot Games',
  'Riot Client',
  'Config',
  'lockfile',
);
const rcAgent = new https.Agent({ rejectUnauthorized: false }); // the Riot Client uses a self-signed certificate

// Request to the Riot Client's local API. Credentials are read from its lockfile every time:
// the port changes when it goes from background mode to full mode.
function rcRequest(method, urlPath, timeout = 3000) {
  let port, pass;
  try {
    [, , port, pass] = fs.readFileSync(RC_LOCKFILE, 'utf8').split(':');
  } catch {
    return Promise.resolve({ status: 0, data: null });
  }
  if (!Number(port) || !pass) return Promise.resolve({ status: 0, data: null }); // file being written
  return new Promise((resolve) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path: urlPath,
        method,
        agent: rcAgent,
        timeout,
        headers: {
          Authorization: 'Basic ' + Buffer.from(`riot:${pass}`).toString('base64'),
          Accept: 'application/json',
          'Content-Length': 0,
        },
      },
      (res) => {
        let d = '';
        res.on('error', (e) => resolve({ status: -1, data: e.message }));
        res.on('close', () => res.complete || resolve({ status: -1, data: 'réponse interrompue' }));
        res.on('data', (c) => (d += c));
        res.on('end', () => {
          let data = d;
          try {
            data = JSON.parse(d);
          } catch {
            /* plain text */
          }
          resolve({ status: res.statusCode, data });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: -1, data: e.message }));
    req.end();
  });
}

function leagueProcessRunning() {
  return new Promise((resolve) => {
    execFile(TASKLIST, ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq LeagueClient.exe'], { windowsHide: true }, (err, out) =>
      resolve(!err && /LeagueClient\.exe/i.test(out || '')),
    );
  });
}

const SIGN_IN = 'Le Riot Client attend ta connexion : identifie-toi sur le PC.';

let ensuring = false;
async function ensureLeagueStarts({ log, onNote, onFail }) {
  if (ensuring) return;
  ensuring = true;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Generous delays: cold start of the Riot Client on a slow PC (hard drive), automatic sign-in,
  // possible League update before the launch.
  const DEADLINE_MS = 180000;
  const GRACE_MS = 4000; // given to the Riot Client to launch League by itself once ready
  const RETRY_MS = 20000; // second attempt if the first one launched nothing
  const SIGN_IN_MS = 25000; // not signed in after that long: the player has to do it
  try {
    let readySince = 0;
    let attempts = 0;
    let lastAttempt = 0;
    let signedOutSince = 0;
    let seen = 'injoignable'; // last state seen, to explain a failure
    for (const deadline = Date.now() + DEADLINE_MS; Date.now() < deadline; await sleep(1500)) {
      if (await leagueProcessRunning()) return; // League is starting (on its own or after our request)
      // In the background the Riot Client only exposes a minimal API (404 everywhere); once started
      // with the player signed in, /rso-auth/v1/authorization answers 200.
      const auth = await rcRequest('GET', '/rso-auth/v1/authorization');
      if (auth.status !== 200) {
        if (auth.status > 0) {
          seen = 'non connecté (écran de connexion ?)';
          signedOutSince ||= Date.now();
          if (Date.now() - signedOutSince > SIGN_IN_MS) onNote(SIGN_IN);
        }
        readySince = 0;
        continue;
      }
      if (seen !== 'connecté') onNote('');
      seen = 'connecté';
      signedOutSince = 0;
      if (!readySince) readySince = Date.now();
      if (Date.now() - readySince < GRACE_MS) continue;
      if (attempts >= 2 || (attempts && Date.now() - lastAttempt < RETRY_MS)) continue;
      attempts++;
      lastAttempt = Date.now();
      // Same as the "Play" button. Answers once the game has started: long timeout.
      const r = await rcRequest('POST', '/product-launcher/v1/products/league_of_legends/patchlines/live', 60000);
      const ok = (r.status >= 200 && r.status < 300) || (await leagueProcessRunning());
      log(`[app] lancement demandé au Riot Client (essai ${attempts}) : ${ok ? 'ok' : `${r.status} ${JSON.stringify(r.data)}`}`);
      if (ok) return;
    }
    log(`[app] League ne s’est pas lancé en ${DEADLINE_MS / 1000} s — Riot Client ${seen}`);
    onFail(
      seen === 'injoignable'
        ? 'Le Riot Client ne répond pas. Regarde sur le PC, ou réessaie.'
        : seen === 'connecté'
          ? 'Le Riot Client n’a pas lancé League (mise à jour en cours ?). Regarde sur le PC, ou réessaie.'
          : SIGN_IN,
    );
  } finally {
    ensuring = false;
  }
}

// Path registered in the registry (App Paths) for an executable, user first, then machine.
function appPath(exe) {
  for (const hive of ['HKCU', 'HKLM']) {
    try {
      const out = execFileSync(REG, ['query', `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`, '/ve'], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const m = out.match(/REG_(?:EXPAND_)?SZ\s+(.+)/);
      if (m) return m[1].trim().replace(/^"|"$/g, '').replace(/%([^%]+)%/g, (_, v) => process.env[v] || '');
    } catch {
      /* no such key */
    }
  }
  return null;
}

// Chromium browser able to run in "app" mode (window without address bar):
// Edge (on Windows 10/11 unless uninstalled), else Chrome, Brave or Vivaldi.
let browserCache;
function findAppBrowser() {
  if (browserCache !== undefined) return browserCache;
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  browserCache =
    [
      appPath('msedge.exe'),
      path.join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
      appPath('chrome.exe'),
      path.join(pf, 'Google\\Chrome\\Application\\chrome.exe'),
      local && path.join(local, 'Google\\Chrome\\Application\\chrome.exe'),
      appPath('brave.exe'),
      path.join(pf, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
      local && path.join(local, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
      appPath('vivaldi.exe'),
      local && path.join(local, 'Vivaldi\\Application\\vivaldi.exe'),
    ].find((p) => p && fs.existsSync(p)) || null;
  return browserCache;
}

// Frameless window (native/window: WebView2 through tao + wry). Returns the process; LoLPick
// writes "show" / "close" to its stdin. Fails fast (code ≠ 0) if WebView2 is missing.
export function openHostWindow(hostExe, url, { dataDir, icon }) {
  const args = ['--url', url, '--data-dir', dataDir];
  if (icon) args.push('--icon', icon);
  return spawn(hostExe, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: false });
}

// Fallback (browser in app mode). Returns true for a real window (LoLPick can close it),
// false if we had to fall back to a tab of the default browser.
export function openAppWindow(url, profileDir) {
  const browser = findAppBrowser();
  if (browser) {
    detachedSpawn(
      browser,
      [
        `--app=${url}`,
        `--user-data-dir=${profileDir}`,
        '--window-size=420,700',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
        '--disable-features=Translate,msEdgeSidebarV2,msEdgeFRE',
      ],
    );
    return true;
  }
  detachedSpawn(EXPLORER, [url]);
  return false;
}
