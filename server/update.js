// New versions: tells the player when one is out, and installs it when they ask for it. The only
// Internet requests LoLPick makes: they read the latest GitHub release and send nothing about the PC
// or the player. "checkUpdates": false in config.json turns them off.
import crypto from 'node:crypto';
import fs from 'node:fs';

const API = 'https://api.github.com/repos/ImSoToxicc/LoLPick/releases/latest';
const DOWNLOAD = 'https://github.com/ImSoToxicc/LoLPick/releases/download';
export const RELEASE_PAGE = 'https://github.com/ImSoToxicc/LoLPick/releases/latest';
const EVERY_MS = 12 * 3600 * 1000;
const STALLED_MS = 30000;

// Only what is needed is kept from the answer, and only if it looks exactly as expected.
export async function latestRelease() {
  const r = await fetch(API, { headers: { 'User-Agent': 'LoLPick', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) });
  const { tag_name: tag, assets } = await r.json();
  const version = /^v?(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
  if (!version) throw new Error(`HTTP ${r.status}`);
  const file = assets?.find((a) => a.name === 'LoLPick.exe');
  return { version, sha256: /^sha256:([0-9a-f]{64})$/.exec(file?.digest)?.[1], size: Number(file?.size) || 0 };
}

export function isNewer(candidate, current) {
  const [a, b] = [candidate, current].map((v) => v.split('.').map(Number));
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] > b[i];
}

export function watchUpdates({ current, onUpdate, log = () => {} }) {
  const check = async () => {
    try {
      const release = await latestRelease();
      if (isNewer(release.version, current)) onUpdate(release);
    } catch (e) {
      log(`[maj] vérification impossible : ${e.message}`); // offline: tried again later
    }
  };
  setTimeout(check, 5000);
  setInterval(check, EVERY_MS);
}

// Downloads a release next to the running exe. The file is only kept if its SHA-256 is the one
// GitHub announces for this release. Returns its path.
export async function downloadUpdate({ version, sha256, size }, exe, onProgress = () => {}) {
  if (!sha256 || !size) throw new Error('empreinte absente de la version publiée');
  const dest = `${exe}.new`;
  const out = await fs.promises.open(dest, 'w'); // fails at once if the folder is read-only
  try {
    const stalled = new AbortController();
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stalled.abort(new Error('téléchargement interrompu')), STALLED_MS);
    };
    try {
      alive();
      const r = await fetch(`${DOWNLOAD}/v${version}/LoLPick.exe`, { headers: { 'User-Agent': 'LoLPick' }, signal: stalled.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const hash = crypto.createHash('sha256');
      let received = 0;
      for await (const chunk of r.body) {
        alive();
        received += chunk.length;
        if (received > size) break;
        hash.update(chunk);
        await out.writeFile(chunk);
        onProgress(Math.floor((received / size) * 100));
      }
      if (received !== size || hash.digest('hex') !== sha256) throw new Error('fichier reçu incomplet ou modifié');
      await out.sync();
    } finally {
      clearTimeout(timer);
      await out.close();
    }
    return dest;
  } catch (e) {
    fs.rmSync(dest, { force: true });
    throw e;
  }
}

// Windows does not allow a running exe to be overwritten, but it can be renamed: the current
// version steps aside (.old) until the new one has proved that it starts.
export function swapIn(downloaded, exe) {
  fs.renameSync(exe, `${exe}.old`);
  try {
    fs.renameSync(downloaded, exe);
  } catch (e) {
    fs.renameSync(`${exe}.old`, exe);
    throw e;
  }
}
export function swapBack(exe) {
  fs.rmSync(exe, { force: true });
  fs.renameSync(`${exe}.old`, exe);
}

// Files left by a previous update. The old version may still be closing: tried again on next start.
export function cleanUpdate(exe) {
  for (const file of [`${exe}.old`, `${exe}.new`]) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      /* still in use */
    }
  }
}
