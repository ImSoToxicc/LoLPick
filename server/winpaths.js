// Chemins Windows et Riot, indépendants du PC : outils système en chemin absolu (pas de dépendance
// au PATH), dossiers d'installation lus dans les métadonnées du Riot Client.
import fs from 'node:fs';
import path from 'node:path';

const SYSTEM_ROOT = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
const sys32 = (...p) => path.join(SYSTEM_ROOT, 'System32', ...p);
const existsOr = (p, fallback) => (fs.existsSync(p) ? p : fallback);

export const POWERSHELL = existsOr(sys32('WindowsPowerShell', 'v1.0', 'powershell.exe'), 'powershell.exe');
export const REG = existsOr(sys32('reg.exe'), 'reg.exe');
export const EXPLORER = existsOr(path.join(SYSTEM_ROOT, 'explorer.exe'), 'explorer.exe');
export const TASKLIST = existsOr(sys32('tasklist.exe'), 'tasklist.exe');

const RIOT_DATA = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Riot Games');

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

// Dossiers d'installation possibles de League, du plus fiable au plus générique.
export function leagueInstallDirs() {
  const dirs = [];
  // 1. Métadonnées du produit (écrites par le Riot Client à l'installation / mise à jour).
  for (const patchline of ['live', 'pbe']) {
    try {
      const yaml = fs.readFileSync(
        path.join(RIOT_DATA, 'Metadata', `league_of_legends.${patchline}`, `league_of_legends.${patchline}.product_settings.yaml`),
        'utf8',
      );
      const m = yaml.match(/^product_install_full_path:\s*"?([^"\r\n]+)"?/m);
      if (m) dirs.push(m[1].trim());
    } catch {
      /* absent */
    }
  }
  // 2. Association dossier de jeu -> Riot Client.
  const installs = readJson(path.join(RIOT_DATA, 'RiotClientInstalls.json'));
  if (installs?.associated_client) dirs.push(...Object.keys(installs.associated_client));
  // 3. Emplacements par défaut.
  for (const drive of ['C', 'D', 'E', 'F', 'G']) dirs.push(`${drive}:\\Riot Games\\League of Legends`);
  dirs.push('C:\\Program Files\\Riot Games\\League of Legends');
  const seen = new Set();
  return dirs
    .map((d) => path.normalize(d).replace(/[\\/]+$/, ''))
    .filter((d) => !seen.has(d.toLowerCase()) && seen.add(d.toLowerCase()));
}

// Chemin de RiotClientServices.exe (sert à lancer League).
export function findRiotClient() {
  const candidates = [];
  const installs = readJson(path.join(RIOT_DATA, 'RiotClientInstalls.json'));
  if (installs) {
    candidates.push(installs.rc_default, installs.rc_live, ...Object.values(installs.associated_client || {}), ...Object.values(installs.patchlines || {}));
  }
  for (const drive of ['C', 'D', 'E', 'F', 'G']) candidates.push(`${drive}:\\Riot Games\\Riot Client\\RiotClientServices.exe`);
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  candidates.push(path.join(pf, 'Riot Games', 'Riot Client', 'RiotClientServices.exe'));
  return candidates.filter(Boolean).map((p) => path.normalize(p)).find((p) => fs.existsSync(p)) || null;
}
