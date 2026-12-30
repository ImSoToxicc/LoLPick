// LoLPick icon in the taskbar notification area, shown by the native program (native/window/src/tray.rs).
// It writes clicks to stdout ("open", "reload", "quit") and reads commands from stdin
// ("tip\t<text>", "balloon\t<title>\t<text>", "exit"). If Node disappears, stdin closes and the
// icon goes away with it.
import { spawn } from 'node:child_process';
import readline from 'node:readline';

// onExit: called if the icon disappears unexpectedly (crashed, killed…).
export function startTray({ exe, icon, labels, onCommand, onExit = () => {}, log = () => {} }) {
  const child = spawn(exe, ['--tray', '--icon', icon, '--open', labels.open, '--reload', labels.reload, '--quit', labels.quit], { stdio: ['pipe', 'pipe', 'pipe'] });
  const tray = { alive: true };
  let stopping = false;
  const end = (why) => {
    if (!tray.alive) return;
    tray.alive = false;
    log(`[tray] icône fermée (${why})`);
    if (!stopping) onExit();
  };
  child.on('error', (e) => end(`lancement impossible : ${e.message}`));
  child.on('exit', (code) => end(`code ${code}`));
  child.stdin.on('error', () => {});
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    if (line === 'ready') log('[tray] icône affichée');
    else onCommand(line);
  });
  readline.createInterface({ input: child.stderr }).on('line', (line) => log(`[tray] ${line}`));

  const write = (...parts) => {
    if (tray.alive) child.stdin.write(parts.map((p) => String(p).replace(/[\t\r\n]+/g, ' ')).join('\t') + '\n');
  };
  let lastTip = '';
  tray.tip = (text) => {
    if (text !== lastTip) write('tip', (lastTip = text));
  };
  tray.balloon = (title, text) => write('balloon', title, text);
  tray.stop = () => {
    stopping = true;
    write('exit');
    child.stdin.end();
    setTimeout(() => tray.alive && child.kill(), 1500).unref();
  };
  return tray;
}
