// 本机 HTTP 服务：提供界面，用 SSE 推送实时状态。只监听回环地址。
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, sanitizeConfig } from './config.mjs';
import { Log, report } from './log.mjs';
import { Runtime } from './runtime.mjs';
import { SoundStats } from './stats.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/mouth.js': ['mouth.js', 'text/javascript'],
  '/profile.js': ['profile.js', 'text/javascript'],
  '/guide.js': ['guide.js', 'text/javascript'],
  '/i18n.js': ['i18n.js', 'text/javascript'],
  '/en.js': ['en.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/favicon.ico': ['favicon.ico', 'image/x-icon'],
};
const LIVE_EVERY_MS = 25;
const MAX_BODY = 64 * 1024;
const GAP_LOG_MS = 10_000; // 声音一直断断续续时，这么久才记一条，免得把别的日志挤掉

/** makeUpdater 收到“是否允许自动检查”，返回 lib/update.mjs 的 Updater；不给就没有更新功能 */
export async function createApp({ dataDir, httpPort, vtsPort, capture, detector, makeUpdater, version = '', log = new Log(dataDir) }) {
  const store = new Store(dataDir);
  let config = store.loadConfig();
  if (vtsPort) config.port = vtsPort;
  const runtime = new Runtime(config, store, capture, detector);
  const updater = makeUpdater?.(() => config.checkUpdates);
  const clients = new Set();

  const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const broadcast = (event, data) => { for (const res of clients) send(res, event, data); };
  const stateOf = () => ({ conn: runtime.vts.state, model: runtime.model, problem: runtime.problem, capture: capture.state });

  runtime.on('state', () => broadcast('state', stateOf()));
  updater?.on('change', (d) => broadcast('update', d));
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

  const sound = new SoundStats();
  capture.on('audio', () => sound.audio());
  // 第一次断开马上记，时间才准；之后一段时间内的合成一条
  let gaps = null;
  const endGaps = () => {
    if (gaps?.count) log.write('audio-gap', `${gaps.count} more in ${GAP_LOG_MS / 1000}s, longest ${gaps.longest}ms`);
    clearTimeout(gaps?.timer);
    gaps = null;
  };
  capture.on('gap', (ms) => {
    sound.gap();
    if (gaps) { gaps.count += 1; gaps.longest = Math.max(gaps.longest, ms); return; }
    log.write('audio-gap', `${ms}ms`);
    gaps = { count: 0, longest: 0, timer: setTimeout(endGaps, GAP_LOG_MS).unref() };
  });
  runtime.on('live', (live) => sound.live(live));
  // 系统给的说明不是 UTF-8，会变成乱码，有错误码就够了
  capture.on('exit', ({ code, message }) => log.write('capture-exit', `${code} ${message.replace(/[^\x20-\x7e]+/g, ' ')}`));
  // 窗口标题可能是网页名、聊天对象，不写进日志
  const safeConfig = () => ({ ...config, source: config.source && { ...config.source, title: undefined } });
  const logState = () => {
    if (runtime.vts.state !== 'connecting') log.change('state', `${runtime.vts.state} model=${runtime.model || '-'} problem=${runtime.problem || '-'}`);
    log.change('capture', `${capture.state.state} ${capture.state.detail}`);
  };
  runtime.on('state', logState);
  updater?.on('change', (d) => log.change('update', `${d.phase} latest=${d.latest} ${d.error ?? ''}`));
  log.write('config', JSON.stringify(safeConfig()));

  const exportLog = async () => {
    const ask = (type) => (runtime.vts.state === 'ready' ? runtime.vts.request(type).catch((err) => err.message) : null);
    const devices = await capture.list().then(({ apps, mics }) => ({ mics, apps: apps.length }), (err) => err.message);
    return report({
      name: 'VTS-Mutter', version, log, secrets: [store.loadToken()],
      sections: [
        ['state', { ...stateOf(), speechModel: Boolean(detector), vtubeStudio: await ask('StatisticsRequest'), face: await ask('FaceFoundRequest') }],
        ['config', safeConfig()],
        ['devices', devices],
        ['last two minutes', sound.table()],
      ],
    });
  };

  const api = {
    'GET /api/sources': () => capture.list(),
    'PUT /api/config': (patch) => {
      config = sanitizeConfig({ ...config, ...patch });
      store.saveConfig(config);
      runtime.setConfig(config);
      log.change('config', JSON.stringify(safeConfig()));
      broadcast('config', config);
      return config;
    },
    'POST /api/reconnect': () => { runtime.vts.reconnect(); },
    'POST /api/update/check': () => updater?.check(),
    'POST /api/update/apply': () => { updater?.apply(); }, // 进度从 stream 里看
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
        if (updater) send(res, 'update', updater.state);
        clients.add(res);
        res.on('close', () => clients.delete(res));
        return;
      }
      if (req.method === 'GET' && pathname === '/api/log') {
        const text = await exportLog();
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end(text);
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
      log.write('api-error', `${req.method} ${req.url} ${err.message}`);
      if (!res.headersSent) json(res, 400, { error: err.message });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(httpPort, '127.0.0.1', resolve);
  });
  runtime.start();
  updater?.start();
  if (updater?.state.error) updater.check({ quiet: true }); // 上次没装成：查到新版才有“再试一次”

  return {
    runtime,
    port: server.address().port,
    async close() {
      endGaps();
      updater?.stop();
      await runtime.stop();
      for (const res of clients) res.end();
      server.closeAllConnections();
      await new Promise((r) => { server.close(r); });
    },
  };
}
