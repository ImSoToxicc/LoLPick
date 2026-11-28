// Lancement de League of Legends via le Riot Client, et ouverture de la fenêtre PC.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { REG, EXPLORER, findRiotClient } from './winpaths.js';

export { findRiotClient };

// Lance un programme indépendant. Sans gestionnaire « error », un exécutable introuvable ou
// bloqué (antivirus) ferait planter LoLPick.
function detachedSpawn(exe, args, opts = {}) {
  const child = spawn(exe, args, { detached: true, stdio: 'ignore', ...opts });
  child.on('error', (e) => console.error(`lancement impossible (${path.basename(exe)}) : ${e.message}`));
  child.unref();
  return child;
}

export function launchLeague() {
  const exe = findRiotClient();
  if (!exe) throw new Error('Riot Client introuvable sur ce PC');
  detachedSpawn(exe, ['--launch-product=league_of_legends', '--launch-patchline=live'], { cwd: path.dirname(exe) });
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
