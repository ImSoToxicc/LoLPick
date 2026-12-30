// Shared by the tests: a fake League client, and a real LoLPick server in demo mode.
import { after } from 'node:test';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(read, ok, ms = 40000) {
  for (const deadline = Date.now() + ms; ; await sleep(100)) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`not reached in ${ms} ms: ${ok}`);
  }
}

// --- Fake League client: answers come from (method, path) ---
export const NOT_FOUND = { status: 404, data: null };
export const answer = (data) => ({ status: 200, data });
export function fakeLcu(request) {
  return Object.assign(new EventEmitter(), { connected: true, request: async (...args) => request(...args) });
}
export const champSelect = (over = {}) => ({
  gameId: 1,
  localPlayerCellId: 0,
  myTeam: [],
  theirTeam: [],
  actions: [[{ id: 7, actorCellId: 0, championId: 0, completed: false, isInProgress: true, type: 'ban' }]],
  timer: { phase: 'BAN_PICK', adjustedTimeLeftInPhase: 25000, totalTimeInPhase: 25000, internalNowInEpochMs: 1 },
  ...over,
});

// --- LoLPick itself ---
export const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// Raw request: fetch() would not allow every header and path the tests need.
export const request = (port, urlPath, { method = 'GET', headers = {}, body, host = '127.0.0.1' } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host, port, path: urlPath, method, headers }, (res) => {
      const done = (data) => resolve({ status: res.statusCode, headers: res.headers, body: data, json: () => JSON.parse(data) });
      if (/event-stream/.test(res.headers['content-type'])) return done(Buffer.alloc(0)), res.destroy();
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => done(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.end(body);
  });

export const answers = (port) => request(port, '/api/ping').then((r) => r.body.includes('lolpick'), () => false);

// A failed test must not leave LoLPick running (the test run would wait for it).
const running = new Set();
after(() => running.forEach((child) => child.kill()));

export function run(port, args = [], { exe = process.execPath, script = ['server/index.js'], env = {} } = {}) {
  const child = spawn(exe, [...script, `--port=${port}`, ...args], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, ...env } });
  child.ended = new Promise((resolve) => child.on('exit', resolve));
  running.add(child);
  child.on('exit', () => running.delete(child));
  return child;
}

export async function startDemo() {
  const port = await freePort();
  const child = run(port, ['--mock']);
  await until(() => answers(port), Boolean, 10000);
  const state = async () => (await request(port, '/api/state')).json();
  return {
    port,
    state,
    get: (p, options) => request(port, p, options),
    post: (p, body, options) => request(port, p, { method: 'POST', body: JSON.stringify(body), ...options }),
    act: (type, params) => request(port, '/api/action', { method: 'POST', body: JSON.stringify({ type, ...params }) }),
    until: (ok, ms) => until(state, ok, ms),
    stop: () => child.kill(),
  };
}
