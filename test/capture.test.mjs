// 真的编译并运行抓声音的小程序，但不播放声音，也不碰麦克风。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Capture, SAMPLE_RATE, buildHelper, matchApp } from '../lib/capture.mjs';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const windows = { skip: process.platform !== 'win32' && '只能在 Windows 上运行' };

// GitHub 的机器没有声卡，抓不了声音；自己的电脑上抓不到就是出错了
const noSound = ({ state }) => Boolean(process.env.GITHUB_ACTIONS) && state === 'error';

test('按标题、有声音、同名的顺序找回应用', () => {
  const app = (pid, title, audio, exe = 'a.exe') => ({ pid, title, audio, exe });
  const apps = [app(1, '别的', false), app(2, '听歌', true), app(3, '目标', false), app(4, '目标', true, 'b.exe')];
  assert.equal(matchApp(apps, { exe: 'A.EXE', title: '目标' }).pid, 3);
  assert.equal(matchApp(apps, { exe: 'a.exe', title: '改过的标题' }).pid, 2);
  assert.equal(matchApp(apps, { exe: 'c.exe', title: '目标' }), null);
});

test('编译、列出来源、抓全机声音、换来源、停止', windows, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mutter-exe-'));
  const capture = new Capture(await buildHelper(dir));
  t.after(async () => { capture.stop(); await wait(300); await fs.rm(dir, { recursive: true, force: true }); });

  const { apps, mics } = await capture.list();
  assert.ok(Array.isArray(apps) && Array.isArray(mics));

  let frames = 0;
  capture.on('audio', (f) => { frames += f.length / 2; });
  capture.use({ kind: 'system' });
  await wait(1500);
  if (noSound(capture.state)) { t.skip('这台机器没有声卡'); return; }
  assert.equal(capture.state.state, 'capturing');
  assert.ok(frames > SAMPLE_RATE * 0.8, `只收到 ${frames} 帧`);

  capture.use({ kind: 'app', exe: 'no-such-app.exe', title: '' });
  await wait(1200);
  assert.equal(capture.state.state, 'waiting');
  capture.stop();
  frames = 0;
  await wait(200);
  assert.equal(frames, 0);
});

test('声音中间断了会报告，正常时不报', windows, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mutter-exe-'));
  const child = spawn(await buildHelper(dir), ['system'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => { child.on('exit', r); });
  t.after(async () => { child.kill(); await exited; await fs.rm(dir, { recursive: true, force: true }); });
  let said = '';
  child.stderr.setEncoding('utf8').on('data', (text) => { said += text; });
  child.stdout.resume();
  await wait(1500);
  if (process.env.GITHUB_ACTIONS && child.exitCode) { t.skip('这台机器没有声卡'); return; }
  assert.equal(said.trim(), 'ready');
  // 不读它的输出，管道塞满后它来不及取声音，系统就会丢掉一段
  child.stdout.pause();
  await wait(3000);
  child.stdout.resume();
  await wait(500);
  const gaps = [...said.matchAll(/^gap (\d+)\r?$/gm)].map((m) => Number(m[1]));
  assert.ok(gaps.some((ms) => ms > 100 && ms < 3500), said);
});

test('父进程不在了，小程序自己退出', windows, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mutter-exe-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const child = spawn(await buildHelper(dir), ['system'], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  const exited = new Promise((r) => { child.on('exit', r); });
  await wait(800);
  if (process.env.GITHUB_ACTIONS && child.exitCode) { t.skip('这台机器没有声卡'); return; }
  child.stdin.end();
  assert.equal(await Promise.race([exited, wait(3000).then(() => '没有退出')]), 0);
});
