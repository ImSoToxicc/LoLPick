// Windows and Riot paths, valid on any PC: system tools by absolute path (no reliance on PATH),
// install folders read from the Riot Client metadata.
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

// Possible League install folders, from the most reliable to the most generic. Called every few
// seconds while League is closed: the default locations are only tried if Riot's own files lead
// nowhere, because a disconnected network drive can block the read for several seconds.
export function leagueInstallDirs() {
  const dirs = [];
  // 1. Product metadata (written by the Riot Client on install / update).
  for (const patchline of ['live', 'pbe']) {
    try {
      const yaml = fs.readFileSync(
        path.join(RIOT_DATA, 'Metadata', `league_of_legends.${patchline}`, `league_of_legends.${patchline}.product_settings.yaml`),
        'utf8',
      );
      const m = yaml.match(/^product_install_full_path:\s*"?([^"\r\n]+)"?/m);
      if (m) dirs.push(m[1].trim());
    } catch {
      /* not there */
    }
  }
  // 2. Game folder -> Riot Client association.
  const installs = readJson(path.join(RIOT_DATA, 'RiotClientInstalls.json'));
  if (installs?.associated_client) dirs.push(...Object.keys(installs.associated_client));
  if (dirs.some((d) => fs.existsSync(path.join(d, 'LeagueClient.exe')))) return unique(dirs);
  // 3. Default locations.
  for (const drive of ['C', 'D', 'E', 'F', 'G']) dirs.push(`${drive}:\\Riot Games\\League of Legends`);
  dirs.push('C:\\Program Files\\Riot Games\\League of Legends');
  return unique(dirs);
}

function unique(dirs) {
  const seen = new Set();
  return dirs
    .map((d) => path.normalize(d).replace(/[\\/]+$/, ''))
    .filter((d) => !seen.has(d.toLowerCase()) && seen.add(d.toLowerCase()));
}

// Path of RiotClientServices.exe (used to launch League).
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
