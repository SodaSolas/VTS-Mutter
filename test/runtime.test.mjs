import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../lib/app.mjs';
import { sanitizeConfig } from '../lib/config.mjs';
import { MockVts } from './mock-vts.mjs';
import { fakeCapture, join, silence, vowel } from './synth.mjs';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(check, what, ms = 4000) {
  for (const end = performance.now() + ms; performance.now() < end; await wait(10)) if (check()) return;
  assert.fail(`等不到：${what}`);
}
const APPS = [{ pid: 1, exe: 'song.exe', name: '播放器', title: '歌', audio: true, peak: 0.1 }];

async function setup(t, sound, { face = true } = {}) {
  const mock = await new MockVts().listen(0);
  mock.face = face;
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mutter-test-'));
  const app = await createApp({ dataDir, httpPort: 0, vtsPort: mock.port, capture: await fakeCapture(sound, APPS) });
  t.after(async () => { await app.close(); mock.close(); await fs.rm(dataDir, { recursive: true, force: true }); });
  const base = `http://localhost:${app.port}`;
  const put = async (patch, headers = {}) => fetch(`${base}/api/config`, { method: 'PUT', body: JSON.stringify(patch), headers });
  await until(() => app.runtime.vts.state === 'ready', '连接');
  return { mock, app, base, put, dataDir };
}
const SONG = { source: { kind: 'app', exe: 'song.exe', name: '播放器', title: '歌' } };

test('选好应用后嘴跟着动，说完把嘴还给面捕', async (t) => {
  const { mock, put } = await setup(t, join(vowel('a', { seconds: 0.8 }), silence(3)));
  mock.tracking.MouthOpen = 0.33; // 面捕正给出的值
  await put(SONG);
  await until(() => mock.value('MouthOpen') > 0.6, '张嘴');
  await until(() => mock.value('VoiceA') > 0.5 && mock.value('VoiceVolumePlusMouthOpen') > 0.6, '麦克风口型参数');
  await until(() => mock.injected.get('MouthOpen').weight === 0, '松手');
  assert.equal(mock.value('MouthOpen'), 0.33);
  const sent = mock.calls.length;
  await wait(400);
  assert.ok(mock.calls.length <= sent + 1, '没人说话时不该继续发送');
});

test('没有面捕时，嘴角从自然位置开始，也回到自然位置', async (t) => {
  const { mock, put } = await setup(t, join(silence(0.3), vowel('a', { seconds: 0.6 }), silence(4)), { face: false });
  mock.tracking.MouthSmile = 0; // 没有面捕时真实的 VTube Studio 就是 0
  await put(SONG);
  await until(() => mock.value('MouthOpen') > 0.6, '张嘴');
  await wait(1600);
  const sent = mock.of('InjectParameterDataRequest').map((d) => Object.fromEntries(d.parameterValues.map((p) => [p.id, p])));
  assert.ok(sent.every((p) => p.MouthSmile.weight === 1 && p.MouthSmile.value > 0.35), '嘴角被拽低了');
  assert.ok(sent[0].MouthOpen.value < 0.2, '一上来就张大了');
  assert.deepEqual([sent.at(-1).MouthOpen.value, sent.at(-1).MouthSmile.value], [0, 0.42]);
  const count = mock.calls.length;
  await wait(300);
  assert.equal(mock.calls.length, count, '说完后应停止发送');
});

test('暂停后立刻松手，继续后恢复', async (t) => {
  const { mock, put } = await setup(t, vowel('a', { seconds: 2 }));
  await put(SONG);
  await until(() => mock.value('MouthOpen') > 0.6, '张嘴');
  await put({ enabled: false });
  await until(() => mock.injected.get('MouthOpen').weight === 0, '松手');
  await wait(150);
  assert.equal(mock.injected.get('MouthOpen').weight, 0);
  await put({ enabled: true });
  await until(() => mock.value('MouthOpen') > 0.6, '恢复');
});

test('来源突然没声音数据时也会松手', async (t) => {
  const { mock, app, put } = await setup(t, vowel('a', { seconds: 2 }));
  await put(SONG);
  await until(() => mock.value('MouthOpen') > 0.6, '张嘴');
  app.runtime.capture.stop();
  await until(() => mock.injected.get('MouthOpen').weight === 0, '松手', 1000);
});

test('嘴部参数被别的插件占用时说明原因，对方放开后恢复', async (t) => {
  const { mock, app, put } = await setup(t, vowel('a', { seconds: 2 }));
  mock.taken.add('MouthOpen');
  await put(SONG);
  await until(() => /另一个插件/.test(app.runtime.problem), '提示');
  mock.taken.clear();
  await until(() => app.runtime.problem === '' && mock.value('MouthOpen') > 0.6, '恢复');
});

test('声音断开会写进日志和每秒的表格，连着断只记一条', async (t) => {
  const { app, base, put } = await setup(t, silence(1));
  await put(SONG);
  for (const ms of [40, 0, 90]) app.runtime.capture.emit('gap', ms);
  const text = await (await fetch(`${base}/api/log`)).text();
  assert.equal(text.match(/ audio-gap /g).length, 1);
  assert.match(text, / audio-gap 40ms\n/);
  const rows = text.split('==== last two minutes ====\n')[1].split('\n\n')[0].split('\n').map((l) => l.split('\t'));
  assert.equal(rows[0].at(-1), 'gaps');
  assert.equal(rows.slice(1).reduce((sum, r) => sum + Number(r.at(-1)), 0), 3);
});

test('VTube Studio 重启后自动重连，不重复要授权', async (t) => {
  const { mock, app, put } = await setup(t, vowel('a', { seconds: 2 }));
  await put(SONG);
  mock.dropConnections();
  await until(() => app.runtime.vts.state === 'offline', '断开');
  mock.injected.clear();
  await until(() => mock.value('MouthOpen') > 0.6, '重连后继续', 6000);
  assert.equal(mock.tokens.size, 1);
});

test('设置会保存，不合法的值会被纠正', async (t) => {
  const { put, dataDir } = await setup(t, silence(1));
  assert.equal(sanitizeConfig({}).calibration, 0);
  assert.equal(sanitizeConfig({ calibration: 3 }).calibration, 1);
  const saved = await (await put({ ...SONG, strength: 99, round: 'x', gate: -300, calibration: 0.65 })).json();
  assert.equal(saved.calibration, 0.65);
  assert.equal(saved.pace, 'steady');
  assert.equal((await (await put({ pace: 'quick' })).json()).pace, 'quick');
  assert.equal((await (await put({ pace: 'x' })).json()).pace, 'steady');
  assert.deepEqual([saved.strength, saved.round, saved.gate], [2, 0.6, -80]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir, 'config.json'), 'utf8')), saved);
  assert.equal(sanitizeConfig({ source: { kind: 'app' } }).source, null);
});

test('只接受本机页面的请求', async (t) => {
  const { put, base } = await setup(t, silence(1));
  assert.equal((await put({ enabled: false }, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/api/sources`)).status, 200);
});

test('断流后先到的静音帧不能重新张嘴，下一句仍能接上', async (t) => {
  const { mock, app, put } = await setup(t, vowel('a', { seconds: 2 }));
  await put(SONG);
  await until(() => mock.value('MouthOpen') > 0.6, '张嘴');
  const capture = app.runtime.capture;
  capture.stop();
  await until(() => mock.injected.get('MouthOpen').weight === 0, '断流松手', 1000);
  capture.emit('audio', silence(0.01));
  assert.equal(app.runtime.live.open, 0);
  assert.equal(app.runtime.live.weight, 0);
  capture.use(SONG.source);
  await until(() => mock.value('MouthOpen') > 0.6, '重新说话');
});

test('个人校准按音源保存，只保留有效参数，可停用和删除', async (t) => {
  const { put, dataDir } = await setup(t, silence(1));
  const { sourceKey, prompts } = await import('../public/profile.js');
  const bias = Object.fromEntries(prompts.map(([v]) => [v, v === 'u' ? 0.5 : 0]));
  const key = sourceKey(SONG.source);
  assert.equal(key, sourceKey({ kind: 'app', exe: 'SONG.EXE' }));
  assert.notEqual(key, sourceKey({ kind: 'mic', id: 'song.exe' }));
  assert.equal(sanitizeConfig({}).guided, false);
  assert.equal(sanitizeConfig({ profile: { key, bias: { ...bias, u: 10 } } }).profile, null);
  const saved = await (await put({ guided: true, profile: { key, bias, samples: [1] } })).json();
  assert.deepEqual(saved.profile, { key, bias, enabled: true });
  const off = await (await put({ profile: { key, bias, enabled: false } })).json();
  assert.equal(off.profile.enabled, false);
  await put({ profile: null });
  const disk = JSON.parse(await fs.readFile(path.join(dataDir, 'config.json'), 'utf8'));
  assert.equal(disk.profile, null);
  assert.equal(disk.guided, true);
});

test('导出日志：有设备、音量和连接情况，没有窗口标题和授权令牌', async (t) => {
  const { app, put, base, dataDir } = await setup(t, join(vowel('a', { seconds: 0.8 }), silence(1)));
  await put({ source: { ...SONG.source, title: '和小明的聊天' } });
  await until(() => app.runtime.live?.speaking, '说话');
  await wait(300);
  const res = await fetch(`${base}/api/log`);
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.match(text, /state ready model=/);
  assert.match(text, /"exe": "song\.exe"/);
  assert.match(text, /\d\d:\d\d:\d\d\t[1-9]\d*\t-?\d+\t[1-9]\d*%\t0\.\d+\ta/);
  const token = (await fs.readFile(path.join(dataDir, 'token.txt'), 'utf8')).trim();
  assert.ok(token && !text.includes(token));
  assert.ok(!text.includes('小明'));
  assert.ok(!(await fs.readFile(path.join(dataDir, 'log.txt'), 'utf8')).includes('小明'));
});
