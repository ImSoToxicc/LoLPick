// Lancement de League of Legends via le Riot Client, et ouverture de la fenêtre PC.
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import os from 'node:os';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { REG, EXPLORER, TASKLIST, findRiotClient } from './winpaths.js';

export { findRiotClient };

// Lance un programme indépendant. Sans gestionnaire « error », un exécutable introuvable ou
// bloqué (antivirus) ferait planter LoLPick.
function detachedSpawn(exe, args, opts = {}) {
  const child = spawn(exe, args, { detached: true, stdio: 'ignore', ...opts });
  child.on('error', (e) => console.error(`lancement impossible (${path.basename(exe)}) : ${e.message}`));
  child.unref();
  return child;
}

// Lance League. Les arguments --launch-product suffisent quand le Riot Client démarre de zéro,
// mais s'il tournait déjà en arrière-plan (cas courant après avoir fermé League), il ne fait
// qu'ouvrir sa fenêtre et attend un clic sur « Jouer ». On surveille donc son API locale et,
// si League n'a pas démarré, on lui demande le lancement (équivalent du bouton « Jouer »).
export function launchLeague({ log = console.log } = {}) {
  const exe = findRiotClient();
  if (!exe) throw new Error('Riot Client introuvable sur ce PC');
  detachedSpawn(exe, ['--launch-product=league_of_legends', '--launch-patchline=live'], { cwd: path.dirname(exe) });
  ensureLeagueStarts(log).catch((e) => log(`[app] lancement via le Riot Client : ${e.message}`));
}

const RC_LOCKFILE = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'Riot Games',
  'Riot Client',
  'Config',
  'lockfile',
);
const rcAgent = new https.Agent({ rejectUnauthorized: false }); // certificat auto-signé du Riot Client

// Requête à l'API locale du Riot Client (identifiants lus dans son lockfile à chaque appel :
// le port change quand il passe du mode arrière-plan au mode complet).
function rcRequest(method, urlPath, timeout = 3000) {
  let port, pass;
  try {
    [, , port, pass] = fs.readFileSync(RC_LOCKFILE, 'utf8').split(':');
  } catch {
    return Promise.resolve({ status: 0, data: null });
  }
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
            /* texte brut */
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

let ensuring = false;
async function ensureLeagueStarts(log) {
  if (ensuring) return;
  ensuring = true;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Délais larges : démarrage à froid du Riot Client sur un PC lent (disque dur), connexion
  // automatique, éventuelle mise à jour de League avant le lancement.
  const DEADLINE_MS = 180000;
  const GRACE_MS = 4000; // laissé au Riot Client pour lancer League lui-même une fois prêt
  const RETRY_MS = 20000; // second essai si le premier n'a rien lancé
  try {
    let readySince = 0;
    let attempts = 0;
    let lastAttempt = 0;
    let seen = 'injoignable'; // dernier état vu, pour expliquer un échec
    for (const deadline = Date.now() + DEADLINE_MS; Date.now() < deadline; await sleep(1500)) {
      if (await leagueProcessRunning()) return; // League démarre (de lui-même ou après notre demande)
      // En arrière-plan, le Riot Client n'expose qu'une API minimale (404 partout) ; une fois
      // démarré et le joueur connecté, /rso-auth/v1/authorization répond 200.
      const auth = await rcRequest('GET', '/rso-auth/v1/authorization');
      if (auth.status !== 200) {
        if (auth.status > 0) seen = 'non connecté (écran de connexion ?)';
        readySince = 0;
        continue;
      }
      seen = 'connecté';
      if (!readySince) readySince = Date.now();
      if (Date.now() - readySince < GRACE_MS) continue;
      if (attempts >= 2 || (attempts && Date.now() - lastAttempt < RETRY_MS)) continue;
      attempts++;
      lastAttempt = Date.now();
      // Équivalent du bouton « Jouer ». Répond une fois le jeu démarré : délai long.
      const r = await rcRequest('POST', '/product-launcher/v1/products/league_of_legends/patchlines/live', 60000);
      const ok = (r.status >= 200 && r.status < 300) || (await leagueProcessRunning());
      log(`[app] lancement demandé au Riot Client (essai ${attempts}) : ${ok ? 'ok' : `${r.status} ${JSON.stringify(r.data)}`}`);
      if (ok) return;
    }
    log(`[app] League ne s’est pas lancé en ${DEADLINE_MS / 1000} s — Riot Client ${seen}`);
  } finally {
    ensuring = false;
  }
}

// Chemin déclaré dans le registre (App Paths) pour un exécutable, utilisateur puis machine.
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
      /* clé absente */
    }
  }
  return null;
}

// Navigateur Chromium capable du mode « application » (fenêtre sans barre d'adresse) :
// Edge (présent sur Windows 10/11, sauf désinstallation), sinon Chrome, Brave ou Vivaldi.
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

// Fenêtre sans cadre (native/window : WebView2 via tao + wry). Renvoie le processus ;
// LoLPick lui écrit "show" / "close" sur stdin. Échoue vite (code ≠ 0) si WebView2 manque.
export function openHostWindow(hostExe, url, { dataDir, icon }) {
  const args = ['--url', url, '--data-dir', dataDir];
  if (icon) args.push('--icon', icon);
  return spawn(hostExe, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: false });
}

// Secours (navigateur en mode application). Renvoie true si c'est une vraie fenêtre
// (fermable par LoLPick), false si on a dû se rabattre sur un onglet du navigateur par défaut.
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
