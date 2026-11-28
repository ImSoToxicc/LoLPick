// Extrait les icônes officielles de rôles depuis les fichiers .wad du client League installé.
// Usage : node scripts/extract-role-icons.mjs [dossier de League]   (détecté automatiquement par défaut)
// Écrit scripts/role-icons/<role>.svg (copiées ensuite dans ROLE_SVG de public/app.js). Format WAD v3 : chemins hachés en xxHash64 (minuscules).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { leagueInstallDirs } from '../server/winpaths.js';

const M = (1n << 64n) - 1n;
const P1 = 11400714785074694791n, P2 = 14029467366897019727n, P3 = 1609587929392839161n, P4 = 9650029242287828579n, P5 = 2870177450012600261n;
const rotl = (x, r) => ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M;
const round = (acc, v) => (rotl((acc + v * P2) & M, 31) * P1) & M;
const merge = (acc, v) => (((acc ^ round(0n, v)) * P1 + P4) & M);

function xxh64(buf, seed = 0n) {
  const len = buf.length;
  let i = 0, h;
  const u64 = (o) => buf.readBigUInt64LE(o);
  if (len >= 32) {
    let v1 = (seed + P1 + P2) & M, v2 = (seed + P2) & M, v3 = seed, v4 = (seed - P1) & M;
    for (; i + 32 <= len; i += 32) {
      v1 = round(v1, u64(i)); v2 = round(v2, u64(i + 8)); v3 = round(v3, u64(i + 16)); v4 = round(v4, u64(i + 24));
    }
    h = (rotl(v1, 1) + rotl(v2, 7) + rotl(v3, 12) + rotl(v4, 18)) & M;
    h = merge(h, v1); h = merge(h, v2); h = merge(h, v3); h = merge(h, v4);
  } else h = (seed + P5) & M;
  h = (h + BigInt(len)) & M;
  for (; i + 8 <= len; i += 8) h = ((rotl(h ^ round(0n, u64(i)), 27) * P1) + P4) & M;
  if (i + 4 <= len) { h = ((rotl(h ^ ((BigInt(buf.readUInt32LE(i)) * P1) & M), 23) * P2) + P3) & M; i += 4; }
  for (; i < len; i++) h = (rotl(h ^ ((BigInt(buf[i]) * P5) & M), 11) * P1) & M;
  h ^= h >> 33n; h = (h * P2) & M; h ^= h >> 29n; h = (h * P3) & M; h ^= h >> 32n;
  return h;
}

function readWad(file) {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(272);
  fs.readSync(fd, head, 0, 272, 0);
  if (head.toString('latin1', 0, 2) !== 'RW' || head[2] !== 3) throw new Error(`WAD non supporté : ${file}`);
  const count = head.readUInt32LE(268);
  const toc = Buffer.alloc(count * 32);
  fs.readSync(fd, toc, 0, toc.length, 272);
  const entries = new Map();
  for (let k = 0; k < count; k++) {
    const o = k * 32;
    entries.set(toc.readBigUInt64LE(o), { offset: toc.readUInt32LE(o + 8), csize: toc.readUInt32LE(o + 12), size: toc.readUInt32LE(o + 16), type: toc[o + 20] & 0x0f });
  }
  return {
    has: (p) => entries.has(xxh64(Buffer.from(p.toLowerCase()))),
    read(p) {
      const e = entries.get(xxh64(Buffer.from(p.toLowerCase())));
      if (!e) return null;
      const raw = Buffer.alloc(e.csize);
      fs.readSync(fd, raw, 0, e.csize, e.offset);
      if (e.type === 0) return raw;
      if (e.type === 1) return zlib.gunzipSync(raw);
      if (e.type === 3 || e.type === 4) return zlib.zstdDecompressSync(raw);
      throw new Error(`compression ${e.type} non gérée`);
    },
  };
}

const install = process.argv[2] || leagueInstallDirs().find((d) => fs.existsSync(path.join(d, 'Plugins')));
if (!install) {
  console.log('Dossier de League introuvable : passe-le en argument.');
  process.exit(1);
}
const ROLES = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'middle', BOTTOM: 'bottom', UTILITY: 'utility', FILL: 'fill' };
const PLUGINS = ['rcp-fe-lol-static-assets', 'rcp-fe-lol-parties', 'rcp-fe-lol-clash', 'rcp-fe-lol-champ-select', 'rcp-fe-lol-uikit'];
const PATTERNS = [
  'svg/position-{r}.svg',
  'images/position-selector/positions/icon-position-{r}.svg',
  'images/position-selector/positions/icon-position-{r}.png',
  'assets/images/position-selector/positions/icon-position-{r}.png',
  'images/role-icons/{r}.svg',
  'images/position-icons/position-{r}.svg',
];

const out = path.resolve('scripts/role-icons');
fs.mkdirSync(out, { recursive: true });
for (const plugin of PLUGINS) {
  let wad;
  try { wad = readWad(path.join(install, 'Plugins', plugin, 'assets.wad')); } catch (e) { console.log(`${plugin} : ${e.message}`); continue; }
  for (const pat of PATTERNS) {
    const probe = `plugins/${plugin}/global/default/${pat.replace('{r}', 'top')}`;
    if (!wad.has(probe)) continue;
    console.log(`trouvé : ${probe}`);
    for (const [role, r] of Object.entries(ROLES)) {
      const p = `plugins/${plugin}/global/default/${pat.replace('{r}', r)}`;
      const data = wad.read(p);
      if (!data) { console.log(`  manquant : ${p}`); continue; }
      const dest = path.join(out, `${role.toLowerCase()}${path.extname(p)}`);
      fs.writeFileSync(dest, data);
      console.log(`  -> ${dest} (${data.length} o)`);
    }
    process.exit(0);
  }
}
console.log('Aucune icône trouvée.');
process.exit(1);
