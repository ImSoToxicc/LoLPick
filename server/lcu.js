// Connection to the League client (LCU): finds the credentials, REST requests, event WebSocket.
// The client listens on 127.0.0.1 only, with a random port and password written for each session.
import { EventEmitter } from 'node:events';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import WebSocket from 'ws';
import { POWERSHELL, leagueInstallDirs } from './winpaths.js';

// WebSocket events we subscribe to (the REST path with "/" replaced by "_").
const SUBSCRIPTIONS = [
  '/lol-gameflow/v1/gameflow-phase',
  '/lol-gameflow/v1/session',
  '/lol-lobby/v2/lobby',
  '/lol-matchmaking/v1/search',
  '/lol-matchmaking/v1/ready-check',
  '/lol-champ-select/v1/session',
  '/lol-champ-select/v1/pickable-champion-ids',
  '/lol-champ-select/v1/skin-carousel-skins',
  '/lol-champ-select/v1/ongoing-champion-swap',
  '/lol-champ-select/v1/ongoing-pick-order-swap',
  '/lol-champ-select/v1/ongoing-position-swap',
  '/lol-perks/v1/pages',
  '/lol-perks/v1/currentpage',
  '/lol-lobby/v2/received-invitations',
  '/lol-summoner/v1/current-summoner',
].map((p) => 'OnJsonApiEvent' + p.replaceAll('/', '_'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

export class LcuClient extends EventEmitter {
  constructor({ log = console.log } = {}) {
    super();
    this.log = log;
    this.creds = null;
    this.ws = null;
    this.connected = false;
    this.installDir = null;
    this.lastPsLookup = 0;
    this.agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true, maxSockets: 16 });
  }

  start() {
    this._loop();
  }

  async _loop() {
    for (;;) {
      if (!this.connected) {
        try {
          const creds = await this._discover();
          if (creds) await this._connect(creds);
        } catch (e) {
          this.log(`[lcu] ${e.message}`);
        }
      }
      await sleep(this.connected ? 5000 : 2500);
    }
  }

  // --- Discovery: lockfile (fast), then the command line of LeagueClientUx.exe (PowerShell).
  async _discover() {
    const dirs = [this.installDir, ...leagueInstallDirs()].filter(Boolean);
    for (const dir of dirs) {
      const creds = this._readLockfile(dir);
      if (creds) return creds;
    }
    // PowerShell costs ~0.5 s of CPU: when the League folder is known its lockfile is enough and
    // the process lookup is only a safety net (once a minute); otherwise every 10 s.
    const knownInstall = dirs.some((d) => fs.existsSync(path.join(d, 'LeagueClient.exe')));
    if (Date.now() - this.lastPsLookup < (knownInstall ? 60000 : 10000)) return null;
    this.lastPsLookup = Date.now();
    return this._fromProcess();
  }

  _readLockfile(dir) {
    try {
      const raw = fs.readFileSync(path.join(dir, 'lockfile'), 'utf8').trim();
      const [, pid, port, password, protocol] = raw.split(':');
      if (!port || !password || !pidAlive(Number(pid))) return null;
      this.installDir = dir;
      return { port: Number(port), password, protocol: protocol || 'https' };
    } catch {
      return null;
    }
  }

  _fromProcess() {
    return new Promise((resolve) => {
      execFile(
        POWERSHELL,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Get-CimInstance Win32_Process -Filter \"name='LeagueClientUx.exe'\" | Select-Object -ExpandProperty CommandLine",
        ],
        { windowsHide: true, timeout: 8000 },
        (err, stdout) => {
          if (err || !stdout) return resolve(null);
          const port = stdout.match(/--app-port=(\d+)/)?.[1];
          const password = stdout.match(/--remoting-auth-token=([\w-]+)/)?.[1];
          const dir = stdout.match(/--install-directory=(.+?)(?:"|\s--)/)?.[1];
          if (dir) this.installDir = dir.trim();
          if (!port || !password) return resolve(null);
          resolve({ port: Number(port), password, protocol: 'https' });
        },
      );
    });
  }

  _authHeader(creds = this.creds) {
    return 'Basic ' + Buffer.from(`riot:${creds.password}`).toString('base64');
  }

  _connect(creds) {
    return new Promise((resolve) => {
      const ws = new WebSocket(`wss://127.0.0.1:${creds.port}/`, 'wamp', {
        headers: { Authorization: this._authHeader(creds) },
        rejectUnauthorized: false,
        // Client starting up or frozen: the port accepts the connection and never answers. Without a
        // timeout this promise never settled and LoLPick did not reconnect until it was restarted.
        handshakeTimeout: 8000,
      });
      let opened = false;
      ws.on('open', () => {
        opened = true;
        this.creds = creds;
        this.ws = ws;
        this.connected = true;
        for (const sub of SUBSCRIPTIONS) ws.send(JSON.stringify([5, sub]));
        this.log(`[lcu] connecté au client (port ${creds.port})`);
        this.emit('connect');
        resolve();
      });
      ws.on('message', (buf) => {
        const text = buf.toString();
        if (!text) return;
        try {
          const msg = JSON.parse(text);
          if (msg[0] === 8 && msg[2]) this.emit('event', msg[2]);
        } catch {
          /* not JSON: ignored */
        }
      });
      ws.on('error', (e) => {
        if (!opened) {
          resolve();
        } else {
          this.log(`[lcu] websocket : ${e.message}`);
        }
      });
      ws.on('close', () => {
        if (!opened) return resolve();
        if (this.ws === ws) {
          this.ws = null;
          this.connected = false;
          this.creds = null;
          this.log('[lcu] déconnecté du client');
          this.emit('disconnect');
        }
      });
    });
  }

  // REST request. Resolves to { status, data }; data = parsed JSON, a Buffer (raw) or null.
  // The client uses a self-signed certificate; we only ever talk to 127.0.0.1.
  request(method, urlPath, body, { raw = false, timeout = 6000 } = {}) {
    if (!this.connected || !this.creds) return Promise.reject(new Error('Client League non connecté'));
    const creds = this.creds;
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          host: '127.0.0.1',
          port: creds.port,
          method,
          path: urlPath,
          agent: this.agent,
          timeout,
          headers: {
            Authorization: this._authHeader(creds),
            Accept: raw ? '*/*' : 'application/json',
            // Explicit Content-Length, even without a body.
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : { 'Content-Length': 0 }),
          },
        },
        (res) => {
          const chunks = [];
          // Response cut halfway (client crashing or closing): without this the request would stay
          // pending forever.
          res.on('error', reject);
          res.on('close', () => res.complete || reject(new Error(`réponse interrompue ${method} ${urlPath}`)));
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const buf = Buffer.concat(chunks);
            if (raw) return resolve({ status: res.statusCode, data: buf, contentType: res.headers['content-type'] });
            let data = null;
            if (buf.length) {
              try {
                data = JSON.parse(buf.toString('utf8'));
              } catch {
                data = buf.toString('utf8');
              }
            }
            resolve({ status: res.statusCode, data });
          });
        },
      );
      req.on('timeout', () => req.destroy(new Error(`timeout ${method} ${urlPath}`)));
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }
}
