import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.mjs';
import { Capture, buildHelper } from './lib/capture.mjs';
import { installed, lastFailure, runSetup } from './lib/install.mjs';
import { Updater } from './lib/update.mjs';
import { loadVoiceDetector } from './lib/voice.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(root, 'data');
const httpPort = Number(process.env.PORT) || 8790;
const url = `http://localhost:${httpPort}`;
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
// 从源码运行时只提醒有新版本，不替人改代码
const makeUpdater = (enabled) => new Updater({
  repo: 'SodaSolas/VTS-Mutter', version, enabled,
  dir: path.join(os.tmpdir(), 'VTS-Mutter-update'),
  assetName: (v) => `VTS-Mutter-Setup-${v}.exe`,
  install: installed ? (file) => runSetup(file, quit) : null,
});
const openBrowser = () => {
  if (process.argv.includes('--open')) execFile('explorer.exe', [url], () => {});
};

if (process.platform !== 'win32') {
  console.log('这个插件用的是 Windows 的抓声音接口，只能在 Windows 10 2004 以上运行。');
  process.exit(1);
}

let app;
try {
  const [exe, detector] = await Promise.all([
    buildHelper(dataDir),
    loadVoiceDetector().catch((err) => {
      console.log(`人声模型没有加载成功，改用较简单的判断：${err.message}`);
      return null;
    }),
  ]);
  app = await createApp({ dataDir, httpPort, detector, capture: new Capture(exe), makeUpdater, updateFailure: lastFailure });
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    console.log(`端口 ${httpPort} 已被占用，插件多半已经在运行：${url}`);
    openBrowser();
  } else {
    console.log(err.message);
  }
  process.exit(1);
}

console.log(`VTS-Mutter ${version} 已启动`);
console.log(`界面：${url}`);
console.log('关闭这个窗口即退出插件。');
openBrowser();

let closing = false;
async function quit() {
  if (closing) return;
  closing = true;
  await app.close().catch(() => {});
  process.exit(0);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, quit);
// 安装版由托盘程序启动，它关闭输入就是要退出；它意外没了，这里也会跟着退出
if (process.argv.includes('--tray')) process.stdin.on('end', quit).on('error', quit).resume();
