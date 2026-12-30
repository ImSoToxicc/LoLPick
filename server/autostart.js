// "Start with Windows": the usual per-user registry entry (no administrator rights), written only
// when the player ticks the box and removed when they untick it.
import { execFile } from 'node:child_process';
import { REG } from './winpaths.js';

const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
// Where Windows remembers that an entry was disabled from the Task Manager.
const APPROVED = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';
const NAME = 'LoLPick';
const command = (exe) => `"${exe}" --background`;

const reg = (...args) =>
  new Promise((resolve) => execFile(REG, args, { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve(err ? null : stdout || '')));

export async function autostartEnabled() {
  if ((await reg('query', RUN, '/v', NAME)) === null) return false;
  const state = await reg('query', APPROVED, '/v', NAME);
  const flag = parseInt(state?.match(/REG_BINARY\s+([0-9A-F]{2})/i)?.[1] || '02', 16);
  return flag % 2 === 0; // odd: disabled by the player in the Task Manager
}

export async function setAutostart(enabled, exe) {
  if (!enabled) await reg('delete', RUN, '/v', NAME, '/f');
  else if ((await reg('add', RUN, '/v', NAME, '/t', 'REG_SZ', '/d', command(exe), '/f')) === null) {
    throw new Error('Windows a refusé le démarrage automatique');
  }
  await reg('delete', APPROVED, '/v', NAME, '/f');
}

// The exe is portable: if it was moved, the entry follows it.
export async function refreshAutostart(exe) {
  const current = await reg('query', RUN, '/v', NAME);
  if (current !== null && !current.includes(command(exe))) await reg('add', RUN, '/v', NAME, '/t', 'REG_SZ', '/d', command(exe), '/f');
}
