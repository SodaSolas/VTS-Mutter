import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.mjs';
import { Capture, buildHelper } from './lib/capture.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(root, 'data');
const httpPort = Number(process.env.PORT) || 8790;
const url = `http://localhost:${httpPort}`;
const openBrowser = () => {
  if (process.argv.includes('--open')) execFile('explorer.exe', [url], () => {});
};

if (process.platform !== 'win32') {
  console.log('这个插件用的是 Windows 的抓声音接口，只能在 Windows 10 2004 以上运行。');
  process.exit(1);
}

let app;
try {
  app = await createApp({ dataDir, httpPort, capture: new Capture(await buildHelper(dataDir)) });
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    console.log(`端口 ${httpPort} 已被占用，插件多半已经在运行：${url}`);
    openBrowser();
  } else {
    console.log(err.message);
  }
  process.exit(1);
}

console.log('VTS-Mutter 已启动');
console.log(`界面：${url}`);
console.log('关闭这个窗口即退出插件。');
openBrowser();

let closing = false;
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, async () => {
    if (closing) return;
    closing = true;
    await app.close().catch(() => {});
    process.exit(0);
  });
}
