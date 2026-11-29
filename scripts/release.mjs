// Publie la version de package.json : release sur le dépôt privé (code) et sur le dépôt public
// de téléchargement, badge de version du README public, puis vérification sans connexion.
//
//   npm run release -- <notes-public.md> [notes-privé.md]   (sans notes privées : les publiques)
//   npm run release -- --badge                             (badge à jour + vérification, sans publier)
//
// Avant : version augmentée dans package.json, `npm run build`, tout commité et poussé.
// Le jeton GitHub vient de Git Credential Manager et n'est jamais affiché.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'ImSoToxicc';
const PRIVATE = 'LoLPick';
const PUBLIC = 'LoLPick-releases';
const EXE = path.join(ROOT, 'dist', 'LoLPick.exe');
const API = 'https://api.github.com/repos/' + OWNER;
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const TAG = `v${version}`;
// Badge figé : son adresse change à chaque version, donc aucun cache (shields.io, proxy d'images
// de GitHub, navigateur) ne peut afficher l'ancienne. Un badge dynamique restait périmé un moment.
const BADGE = `https://img.shields.io/badge/version-${TAG}-0ac8b9`;
const BADGE_RE = /https:\/\/img\.shields\.io\/(?:github\/v\/release\/[^"?)]+(?:\?[^")]*)?|badge\/version-v[\d.]+-[0-9a-f]{6})/;

const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();
const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};
const ok = (msg) => console.log(`✓ ${msg}`);

const cred = execFileSync('git', ['credential', 'fill'], {
  input: 'protocol=https\nhost=github.com\n\n',
  encoding: 'utf8',
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
});
const token = cred.match(/^password=(.+)$/m)?.[1];
if (!token) fail('aucun identifiant GitHub enregistré (git credential)');
const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'lolpick-release' };
async function api(method, url, body, extra = {}) {
  const r = await fetch(url.startsWith('http') ? url : API + url, { method, headers: { ...headers, ...extra }, body });
  const text = await r.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: r.status, data };
}
const must = async (...a) => {
  const r = await api(...a);
  if (r.status >= 300) fail(`${a[0]} ${a[1]} → ${r.status} ${r.data?.message || ''}`);
  return r.data;
};

async function updateBadge() {
  const file = await must('GET', `/${PUBLIC}/contents/README.md`);
  const text = Buffer.from(file.content, 'base64').toString('utf8');
  if (!BADGE_RE.test(text)) fail('badge de version introuvable dans le README public');
  const next = text.replace(BADGE_RE, BADGE);
  if (next === text) return ok(`badge déjà en ${TAG}`);
  await must('PUT', `/${PUBLIC}/contents/README.md`, JSON.stringify({ message: `Badge de version : ${TAG}`, content: Buffer.from(next).toString('base64'), sha: file.sha }));
  ok(`badge du README public : ${TAG}`);
}

async function publish(repo, notes, target) {
  const rel = await must('POST', `/${repo}/releases`, JSON.stringify({ tag_name: TAG, target_commitish: target, name: `LoLPick ${version}`, body: notes, draft: false, prerelease: false, make_latest: 'true' }));
  const data = fs.readFileSync(EXE);
  const asset = await must('POST', rel.upload_url.replace(/\{.*\}$/, '') + '?name=LoLPick.exe', data, {
    'Content-Type': 'application/vnd.microsoft.portable-executable',
    'Content-Length': String(data.length),
  });
  if (asset.size !== data.length) fail(`${repo} : exe envoyé incomplet (${asset.size} / ${data.length} octets)`);
  ok(`${repo} : ${rel.html_url}`);
}

// Vérifie ce que voit quelqu'un sans compte GitHub.
async function verifyPublic() {
  const latest = await (await fetch(`${API}/${PUBLIC}/releases/latest`, { headers: { 'User-Agent': 'lolpick-release' } })).json();
  if (latest.tag_name !== TAG) fail(`dernière version publique : ${latest.tag_name}, attendu ${TAG}`);
  const dl = await fetch(`https://github.com/${OWNER}/${PUBLIC}/releases/latest/download/LoLPick.exe`, { method: 'HEAD', redirect: 'follow' });
  const size = Number(dl.headers.get('content-length'));
  if (!dl.ok || size !== fs.statSync(EXE).size) fail(`lien de téléchargement public : ${dl.status}, ${size} octets`);
  ok(`lien public → ${TAG} (${size} octets, sans connexion)`);
  const badge = await (await fetch(BADGE)).text();
  if (!badge.includes(TAG)) fail('le badge ne montre pas la bonne version');
  ok(`badge : ${TAG}`);
}

if (process.argv.includes('--badge')) {
  await updateBadge();
  await verifyPublic();
  process.exit(0);
}

// --- Vérifications avant publication ---
const [publicNotesFile, privateNotesFile] = process.argv.slice(2);
if (!publicNotesFile) fail('usage : npm run release -- <notes-public.md> [notes-privé.md]');
const publicNotes = fs.readFileSync(publicNotesFile, 'utf8').trim();
const privateNotes = privateNotesFile ? fs.readFileSync(privateNotesFile, 'utf8').trim() : publicNotes;
if (!publicNotes) fail('notes vides');

if (git('status', '--porcelain')) fail('modifications non commitées');
if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('pas sur la branche main');
git('fetch', '-q', 'origin', 'main');
const head = git('rev-parse', 'HEAD');
if (head !== git('rev-parse', 'origin/main')) fail('main n’est pas poussée (ou pas à jour)');
if (/co-authored-by/i.test(git('log', '-1', '--format=%B'))) fail('le dernier commit a une ligne Co-Authored-By');

if (!fs.existsSync(EXE)) fail('dist/LoLPick.exe absent : npm run build');
const exeVersion = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Item '${EXE}').VersionInfo.FileVersion`], { encoding: 'utf8' }).trim();
if (exeVersion !== version) fail(`l’exe est en ${exeVersion}, package.json en ${version} : npm run build`);
// Fichiers qui entrent dans l'exe (dates des fichiers et non des commits : on compile avant de commiter).
const sources = git('ls-files', 'server', 'public', 'native/window/src', 'native/window/Cargo.toml', 'assets', 'scripts/build-exe.mjs', 'package.json').split('\n');
const newest = sources.reduce((a, f) => (fs.statSync(path.join(ROOT, f)).mtimeMs > a.t ? { f, t: fs.statSync(path.join(ROOT, f)).mtimeMs } : a), { f: '', t: 0 });
if (fs.statSync(EXE).mtimeMs < newest.t) fail(`l’exe est plus ancien que ${newest.f} : npm run build`);
ok(`exe ${version} à jour`);

for (const repo of [PRIVATE, PUBLIC]) {
  if ((await api('GET', `/${repo}/releases/tags/${TAG}`)).status !== 404) fail(`${repo} a déjà une release ${TAG}`);
}

// --- Publication ---
await publish(PRIVATE, privateNotes, head);
await publish(PUBLIC, publicNotes, 'main');
await updateBadge();

// Copie locale du dépôt public (à côté du projet), remise à jour si elle existe.
const local = path.join(ROOT, '..', PUBLIC);
if (fs.existsSync(path.join(local, '.git'))) {
  execFileSync('git', ['-C', local, 'pull', '-q', '--ff-only'], { stdio: 'ignore' });
  ok(`copie locale ${PUBLIC} à jour`);
}

await verifyPublic();
console.log(`\nLoLPick ${version} publié.`);
