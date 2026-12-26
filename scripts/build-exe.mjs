// Construit dist/LoLPick.exe : un seul exécutable portable (Node embarqué, interface incluse, sans console).
// Usage : npm run build
// Étapes : bundle esbuild (CommonJS) -> blob Single Executable Application -> copie de node.exe
//          -> icône (rcedit) -> injection du blob (postject) -> sous-système Windows GUI (pas de console).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { inject } from 'postject';
import { rcedit } from 'rcedit';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = path.join(ROOT, 'build');
const DIST = path.join(ROOT, 'dist');
const EXE = path.join(DIST, 'LoLPick.exe');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const step = (m) => console.log(`\n▸ ${m}`);

fs.rmSync(BUILD, { recursive: true, force: true });
fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(DIST, { recursive: true });

step('Bundle du serveur');
await build({
  entryPoints: [path.join(ROOT, 'server/index.js')],
  outfile: path.join(BUILD, 'lolpick.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: true,
  legalComments: 'none',
  external: ['bufferutil', 'utf-8-validate'], // dépendances optionnelles de ws
  define: { 'import.meta.url': '__importMetaUrl' },
  banner: { js: 'const __importMetaUrl = require("node:url").pathToFileURL(__filename).href;' },
  logLevel: 'warning',
});

step('Fenêtre sans cadre (native/window, Rust)');
const HOST = path.join(ROOT, 'native', 'window', 'target', 'release', 'lolpick-window.exe');
// Les messages d'erreur de Rust contiennent le chemin des sources : sans ces remplacements, l'exe
// publié porterait le nom du compte Windows de la personne qui l'a compilé.
const cargoHome = process.env.CARGO_HOME || path.join(os.homedir(), '.cargo');
const rustflags = [`--remap-path-prefix=${cargoHome}=cargo`, `--remap-path-prefix=${ROOT}=lolpick`].join('\x1f');
try {
  execFileSync('cargo', ['build', '--release', '--locked', '--quiet'], {
    cwd: path.join(ROOT, 'native', 'window'),
    stdio: 'inherit',
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: rustflags },
  });
} catch (e) {
  if (process.env.CI) throw e; // une release ne doit jamais sortir sans sa fenêtre
  console.warn(`  cargo indisponible ou échec (${e.message.split('\n')[0]})`);
}
if (!fs.existsSync(HOST)) console.warn('  hôte absent : l\'exe utilisera le navigateur en mode application pour sa fenêtre.');

step("Blob SEA (interface embarquée)");
const assets = {};
for (const f of fs.readdirSync(path.join(ROOT, 'public'))) {
  if (fs.statSync(path.join(ROOT, 'public', f)).isFile()) assets[`public/${f}`] = path.join(ROOT, 'public', f);
}
if (fs.existsSync(HOST)) {
  assets['bin/lolpick-window.exe'] = HOST;
  assets['bin/icon.ico'] = path.join(ROOT, 'assets', 'icon.ico');
}
// Chemins relatifs : Node inscrit celui de « main » dans l'exe.
const seaConfig = {
  main: 'lolpick.cjs',
  output: 'sea-prep.blob',
  disableExperimentalSEAWarning: true,
  useCodeCache: false,
  assets,
};
fs.writeFileSync(path.join(BUILD, 'sea-config.json'), JSON.stringify(seaConfig, null, 2));
execFileSync(process.execPath, ['--experimental-sea-config', 'sea-config.json'], { cwd: BUILD, stdio: 'inherit' });

step('Copie de node.exe');
// Un LoLPick.exe qui vient d'être quitté peut rester verrouillé une ou deux secondes.
for (let attempt = 1; ; attempt++) {
  try {
    fs.copyFileSync(process.execPath, EXE);
    break;
  } catch (e) {
    if ((e.code === 'EBUSY' || e.code === 'EPERM') && attempt < 6) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    if (e.code === 'EBUSY' || e.code === 'EPERM') {
      console.error(`\n${EXE} est en cours d'utilisation : quitte LoLPick (clic droit sur son icône → Quitter) puis relance la compilation.`);
      process.exit(1);
    }
    throw e;
  }
}

step('Icône et métadonnées');
const ico = path.join(ROOT, 'assets', 'icon.ico');
await rcedit(EXE, {
  ...(fs.existsSync(ico) ? { icon: ico } : {}),
  'version-string': {
    ProductName: 'LoLPick',
    FileDescription: 'LoLPick - télécommande League of Legends',
    CompanyName: 'LoLPick',
    LegalCopyright: 'MIT License - ImSoToxicc',
    OriginalFilename: 'LoLPick.exe',
    InternalName: 'LoLPick',
  },
  'file-version': pkg.version,
  'product-version': pkg.version,
});

step('Injection du blob');
await inject(EXE, 'NODE_SEA_BLOB', fs.readFileSync(path.join(BUILD, seaConfig.output)), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
});

step('Sous-système GUI (pas de fenêtre console)');
const buf = fs.readFileSync(EXE);
const pe = buf.readUInt32LE(0x3c);
if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('en-tête PE introuvable');
const subsystemOffset = pe + 24 + 68; // en-tête optionnel + 68 (identique PE32 / PE32+)
if (buf.readUInt16LE(subsystemOffset) !== 3) throw new Error(`sous-système inattendu : ${buf.readUInt16LE(subsystemOffset)}`);
buf.writeUInt16LE(2, subsystemOffset); // 2 = IMAGE_SUBSYSTEM_WINDOWS_GUI
fs.writeFileSync(EXE, buf);

fs.rmSync(BUILD, { recursive: true, force: true }); // fichiers intermédiaires
if (fs.readFileSync(EXE).includes(os.homedir())) throw new Error(`l'exe contient le chemin ${os.homedir()}`);
const mb = (fs.statSync(EXE).size / 1024 / 1024).toFixed(1);
console.log(`\n✓ ${path.relative(ROOT, EXE)} (${mb} Mo)`);
