import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Updater, isNewer, parseProxy } from '../lib/update.mjs';

const REPO = 'someone/app';
const body = Buffer.alloc(300_000, 'installer');
const sha = (b) => `sha256:${createHash('sha256').update(b).digest('hex')}`;

const listen = async (t, handler) => {
  const server = http.createServer(handler);
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { server, url: `http://127.0.0.1:${server.address().port}` };
};

/** 假的 GitHub：接口和下载都在一起，下载会先跳转一次 */
async function github(t, { tag = 'v1.2.0', asset = {}, file = body, status = 200, moved = '/cdn', site } = {}) {
  const seen = [];
  const { url } = await listen(t, (req, res) => {
    seen.push(req.url);
    if (req.url === `/repos/${REPO}/releases/latest`) {
      res.writeHead(status);
      res.end(JSON.stringify({
        tag_name: tag,
        assets: asset ? [{
          name: 'app-1.2.0.exe', size: body.length, digest: sha(body),
          browser_download_url: `${site ?? url}/${REPO}/releases/download/v1.2.0/app-1.2.0.exe`, ...asset,
        }] : [],
      }));
    } else if (req.url.startsWith(`/${REPO}/releases/download/`)) {
      res.writeHead(302, { location: moved }).end();
    } else if (req.url === '/cdn') {
      res.end(file);
    } else res.writeHead(404).end();
  });
  return { url, seen };
}

function setup(t, url, over = {}) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vts-up-')), 'update');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const installs = [];
  const updater = new Updater({
    repo: REPO, version: '1.1.0', dir, api: url, site: url, proxy: async () => null,
    assetName: (v) => `app-${v}.exe`,
    install: async (file) => { installs.push(fs.readFileSync(file)); },
    ...over,
  });
  return { updater, installs, dir };
}

test('版本号按数字比较，认不出的一律不算新', () => {
  for (const [a, b, want] of [
    ['v1.2.0', '1.1.9', true], ['1.10.0', '1.9.0', true], ['2.0.0', '1.99.99', true],
    ['1.1.0', '1.1.0', false], ['1.0.9', '1.1.0', false], ['1.2.0-beta', '1.1.0', false], [undefined, '1.1.0', false],
  ]) assert.equal(isNewer(a, b), want, `${a} 对 ${b}`);
});

test('系统代理的几种写法', () => {
  assert.equal(parseProxy('localhost:7890'), 'http://localhost:7890');
  assert.equal(parseProxy('http=a:1;https=b:2;ftp=c:3'), 'http://b:2');
  assert.equal(parseProxy('http://localhost:7890'), 'http://localhost:7890');
  for (const none of ['', undefined, 'socks=a:1', 'socks5://a:1']) assert.equal(parseProxy(none), null, String(none));
});

describe('更新', { concurrency: true }, () => {

test('查到新版，下载、核对，再交给安装', async (t) => {
  const { url } = await github(t);
  const { updater, installs } = setup(t, url);
  const phases = new Set();
  const progress = [];
  updater.on('change', (s) => { phases.add(s.phase); progress.push(s.progress); });
  await updater.check();
  assert.equal(updater.state.latest, '1.2.0');
  assert.equal(updater.state.page, `${url}/${REPO}/releases/tag/v1.2.0`);
  assert.equal(installs.length, 0, '只查不装');
  await updater.apply();
  assert.ok(installs[0].equals(body));
  assert.deepEqual([...phases], ['checking', 'idle', 'downloading', 'installing']);
  assert.equal(progress.at(-1), 100);
  assert.ok(progress.every((p, i) => !i || p >= progress[i - 1]));
});

test('已经是最新，或者新版的文件还没传上去，都不提醒', async (t) => {
  for (const over of [{ tag: 'v1.1.0' }, { asset: null }, { asset: { name: 'other.zip' } }]) {
    const { url } = await github(t, over);
    const { updater, installs } = setup(t, url);
    await updater.check();
    await updater.apply();
    assert.deepEqual([updater.state.latest, updater.state.error, installs.length], [null, null, 0]);
  }
});

test('内容被换、变长、变短、缺校验值、地址不对，都不会安装', async (t) => {
  const changed = Buffer.from(body);
  changed[1000] ^= 1;
  for (const [over, reason] of [
    [{ file: changed }, /不一致/],
    [{ file: Buffer.concat([body, body]) }, /不一致/],
    [{ file: body.subarray(0, 1000) }, /不一致/],
    [{ asset: { digest: null } }, /校验值/],
    [{ asset: { browser_download_url: 'http://example.test/app.exe' } }, /地址不对/],
    [{ moved: `/${REPO}/releases/download/again` }, /跳转/],
  ]) {
    const { url } = await github(t, over);
    const { updater, installs, dir } = setup(t, url);
    await updater.check();
    await updater.apply();
    assert.match(updater.state.error, reason);
    assert.equal(updater.state.phase, 'idle');
    assert.equal(installs.length, 0);
    assert.equal(fs.existsSync(dir), false, '不留下坏文件');
  }
});

test('没装成会说明原因，可以再试', async (t) => {
  const { url } = await github(t);
  let times = 0;
  const { updater } = setup(t, url, { install: async () => { if (!times++) throw new Error('没有装上'); } });
  await updater.check();
  await updater.apply();
  assert.deepEqual([updater.state.phase, updater.state.error, updater.state.latest], ['idle', '没有装上', '1.2.0']);
  await updater.apply();
  assert.deepEqual([times, updater.state.error], [2, null]);

  // 装到一半失败，旧版被重新打开：自动检查查到新版时，原因还在
  const again = setup(t, url, { error: '没有装上' }).updater;
  await again.check({ quiet: true });
  assert.deepEqual([again.state.latest, again.state.error], ['1.2.0', '没有装上']);
});

test('连不上时，自动检查不出声，手动检查才说原因', async (t) => {
  const { url } = await github(t, { status: 403 });
  const { updater } = setup(t, url);
  await updater.check({ quiet: true });
  assert.equal(updater.state.error, null);
  await updater.check();
  assert.match(updater.state.error, /过一会儿/);
  const gone = setup(t, 'http://127.0.0.1:1').updater;
  await gone.check();
  assert.match(gone.state.error, /连不上/);
});

test('从源码运行只提醒，不下载', async (t) => {
  const { url, seen } = await github(t);
  const { updater } = setup(t, url, { install: null });
  await updater.check();
  await updater.apply();
  assert.deepEqual([updater.state.latest, updater.state.canInstall, seen.length], ['1.2.0', false, 1]);
});

test('开着系统代理时，检查和下载都走代理', async (t) => {
  const { url } = await github(t, { site: 'http://github.test' });
  const seen = [];
  const relay = await listen(t, (req, res) => {
    seen.push(req.url);
    // 只有代理知道 github.test 在哪
    http.get(url + new URL(req.url).pathname, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  });
  const { updater, installs } = setup(t, 'http://github.test', { proxy: async () => relay.url });
  await updater.check();
  assert.equal(updater.state.latest, '1.2.0');
  await updater.apply();
  assert.equal(updater.state.error, null);
  assert.ok(installs[0].equals(body));
  assert.equal(seen.length, 3, '接口、下载、跳转后的地址');
  assert.ok(seen.every((u) => u.startsWith('http://github.test/')));
});

});
