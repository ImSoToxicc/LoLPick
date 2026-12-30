// Tells the player when a newer LoLPick has been released. The only Internet request LoLPick makes:
// it reads the version number of the latest GitHub release and sends nothing about the PC or the
// player. Nothing is downloaded or installed. "checkUpdates": false in config.json turns it off.
import https from 'node:https';

export const RELEASE_PAGE = 'https://github.com/ImSoToxicc/LoLPick/releases/latest';
const EVERY_MS = 12 * 3600 * 1000;

function latestVersion() {
  return new Promise((resolve, reject) => {
    const req = https.get(
      'https://api.github.com/repos/ImSoToxicc/LoLPick/releases/latest',
      { headers: { 'User-Agent': 'LoLPick', Accept: 'application/vnd.github+json' }, timeout: 10000 },
      (res) => {
        let body = '';
        res.on('error', reject);
        res.on('data', (c) => body.length < 1e6 && (body += c));
        res.on('end', () => {
          try {
            // Nothing else is read from the answer, and only a plain version number is accepted.
            const version = /^v?(\d+\.\d+\.\d+)$/.exec(JSON.parse(body).tag_name)?.[1];
            version ? resolve(version) : reject(new Error(`HTTP ${res.statusCode}`));
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

export function isNewer(candidate, current) {
  const [a, b] = [candidate, current].map((v) => v.split('.').map(Number));
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] > b[i];
}

export function watchUpdates({ current, onUpdate, log = () => {} }) {
  const check = async () => {
    try {
      const version = await latestVersion();
      if (isNewer(version, current)) onUpdate(version);
    } catch (e) {
      log(`[maj] vérification impossible : ${e.message}`); // offline: tried again later
    }
  };
  setTimeout(check, 5000);
  setInterval(check, EVERY_MS);
}
