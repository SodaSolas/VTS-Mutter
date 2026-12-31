// 本机 HTTP 服务：提供界面，用 SSE 推送实时状态。只监听回环地址。
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, sanitizeConfig } from './config.mjs';
import { Runtime } from './runtime.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/mouth.js': ['mouth.js', 'text/javascript'],
  '/profile.js': ['profile.js', 'text/javascript'],
  '/guide.js': ['guide.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/favicon.ico': ['favicon.ico', 'image/x-icon'],
};
const LIVE_EVERY_MS = 25;
const MAX_BODY = 64 * 1024;

/**
 * makeUpdater 收到“是否允许自动检查”，返回 lib/update.mjs 的 Updater；不给就没有更新功能。
 * updateFailure：上次更新没装成的原因，一直显示到再次检查或更新。
 */
export async function createApp({ dataDir, httpPort, vtsPort, capture, detector, makeUpdater, updateFailure = null }) {
  const store = new Store(dataDir);
  let config = store.loadConfig();
  if (vtsPort) config.port = vtsPort;
  const runtime = new Runtime(config, store, capture, detector);
  const updater = makeUpdater?.(() => config.checkUpdates);
  const updateOf = () => ({ ...updater.state, error: updater.state.error ?? updateFailure });
  const clients = new Set();

  const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const broadcast = (event, data) => { for (const res of clients) send(res, event, data); };
  const stateOf = () => ({ conn: runtime.vts.state, model: runtime.model, problem: runtime.problem, capture: capture.state });

  runtime.on('state', () => broadcast('state', stateOf()));
  updater?.on('change', () => broadcast('update', updateOf()));
  let lastLive = 0;
  let lastWeight = 0;
  runtime.on('live', (live) => {
    const now = performance.now();
    const letGo = live.weight === 0 && lastWeight > 0; // 松手那一帧不能漏，否则界面上的嘴停在半空
    if (now - lastLive < LIVE_EVERY_MS && !letGo) return;
    lastLive = now;
    lastWeight = live.weight;
    broadcast('live', live);
  });

  const api = {
    'GET /api/sources': () => capture.list(),
    'PUT /api/config': (patch) => {
      config = sanitizeConfig({ ...config, ...patch });
      store.saveConfig(config);
      runtime.setConfig(config);
      broadcast('config', config);
      return config;
    },
    'POST /api/reconnect': () => { runtime.vts.reconnect(); },
    'POST /api/update/check': () => { updateFailure = null; return updater?.check(); },
    'POST /api/update/apply': () => { updateFailure = null; updater?.apply(); }, // 进度从 stream 里看
  };

  // 监听回环地址还不够：别的网页也能向 localhost 发请求，所以要核对 Host 和 Origin
  const isLocal = (host) => /^(127\.0\.0\.1|localhost):\d+$/.test(host ?? '');
  const allowed = (req) => isLocal(req.headers.host)
    && (!req.headers.origin || req.headers.origin === `http://${req.headers.host}`);
  const json = (res, code, body) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body ?? {}));
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (!allowed(req)) { json(res, 403, { error: '只接受本机页面的请求' }); return; }
      const { pathname } = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && FILES[pathname]) {
        const [file, type] = FILES[pathname];
        const body = await fs.readFile(path.join(PUBLIC, file));
        res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
        res.end(body);
        return;
      }
      if (req.method === 'GET' && pathname === '/api/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        send(res, 'config', config);
        send(res, 'state', stateOf());
        if (updater) send(res, 'update', updateOf());
        clients.add(res);
        res.on('close', () => clients.delete(res));
        return;
      }
      const handler = api[`${req.method} ${pathname}`];
      if (!handler) { json(res, 404, { error: '没有这个地址' }); return; }
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > MAX_BODY) { json(res, 413, { error: '内容太大' }); req.destroy(); return; }
      }
      json(res, 200, await handler(raw ? JSON.parse(raw) : {}));
    } catch (err) {
      if (!res.headersSent) json(res, 400, { error: err.message });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(httpPort, '127.0.0.1', resolve);
  });
  runtime.start();
  updater?.start();
  if (updateFailure) updater?.check({ quiet: true }); // 查到新版才有“再试一次”

  return {
    runtime,
    port: server.address().port,
    async close() {
      updater?.stop();
      await runtime.stop();
      for (const res of clients) res.end();
      server.closeAllConnections();
      await new Promise((r) => { server.close(r); });
    },
  };
}
