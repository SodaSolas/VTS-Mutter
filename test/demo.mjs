// 演示：不需要 VTube Studio，也不抓真的声音，用来看界面。
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createApp } from '../lib/app.mjs';
import { MockVts } from './mock-vts.mjs';
import { fakeCapture, join, silence, vowel } from './synth.mjs';

const app = (pid, exe, name, title, audio, peak = 0) => ({ pid, exe, name, title, audio, peak });
const apps = [
  app(1, 'player.exe', '示例播放器', '一首歌 - 某位歌手', true, 0.2), app(2, 'chat.exe', '示例语音', '三人通话', true),
  app(3, 'browser.exe', '示例浏览器', '一个标题特别特别长的网页，用来看左栏放不下的时候会不会撑破', false), app(4, 'notes.exe', '记事本', '无标题', false),
];
const word = (s) => [...s].flatMap((v) => [vowel(v, { seconds: 0.22 }), silence(0.05)]);
const sound = join(...word('aieou'), silence(0.8), ...word('vaoiea'), silence(1.2));
const mock = await new MockVts().listen(0);
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mutter-demo-'));
const { port } = await createApp({ dataDir, httpPort: Number(process.env.PORT) || 8791, vtsPort: mock.port, capture: await fakeCapture(sound, apps) });
console.log(`演示界面：http://localhost:${port}`);
