// 打安装包：npm run setup。需要 Inno Setup 6。包里的 Node.js 就是运行这个脚本的那一份。
// 发布时 dist 里的安装包和 update.json 要一起上传，标签是 v 加版本号。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHelper } from '../lib/capture.mjs';
import { isccSignArgs, sign } from './sign.mjs';
import { writeUpdateJson } from './write-update-json.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const iscc = [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'), process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
  .filter(Boolean).map((dir) => path.join(dir, 'Inno Setup 6', 'ISCC.exe')).find((file) => fs.existsSync(file));
if (!iscc) throw new Error('没有找到 Inno Setup 6：https://jrsoftware.org/isdl.php');

// 在临时目录里打包，避开 260 个字符的路径长度限制
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mutter-setup-'));
const stage = path.join(tmp, 'app');
try {
  fs.mkdirSync(stage);
  for (const name of ['lib', 'public', 'native', 'vendor', 'server.mjs', 'package.json', 'README.md']) fs.cpSync(path.join(root, name), path.join(stage, name), { recursive: true });
  fs.copyFileSync(process.execPath, path.join(stage, 'node.exe'));
  fs.copyFileSync(path.join(path.dirname(process.execPath), 'LICENSE'), path.join(stage, 'node-LICENSE.txt'));
  const helper = await buildHelper(path.join(stage, 'data')); // 提前编译好，对方电脑上不用再编译

  fs.writeFileSync(path.join(tmp, 'tray.cs'), fs.readFileSync(path.join(here, 'tray.cs'), 'utf8').replace('VERSION', version));
  const csc = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  execFileSync(csc, ['/nologo', '/utf8output', '/codepage:65001', '/optimize', '/target:winexe', '/platform:x64', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
    `/win32icon:${path.join(stage, 'public', 'favicon.ico')}`, `/out:${path.join(stage, 'VTS-Mutter.exe')}`, 'tray.cs'], { cwd: tmp, stdio: 'inherit' });
  sign(helper, path.join(stage, 'VTS-Mutter.exe')); // node.exe 自带 Node.js 官方的签名，不动它

  for (const name of fs.readdirSync(here).filter((f) => /\.(png|isl)$/.test(f))) fs.copyFileSync(path.join(here, name), path.join(tmp, name));
  fs.writeFileSync(path.join(tmp, 'setup.iss'), `\ufeff${fs.readFileSync(path.join(here, 'setup.iss'), 'utf8')}`); // 有 BOM 才按 UTF-8 读
  execFileSync(iscc, ['/Qp', `/DVersion=${version}`, `/DStage=${stage}`, `/DOut=${tmp}`, ...isccSignArgs(), 'setup.iss'], { cwd: tmp, stdio: 'inherit' });
  const name = `VTS-Mutter-Setup-${version}.exe`;
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  fs.copyFileSync(path.join(tmp, name), path.join(root, 'dist', name));
  writeUpdateJson(path.join(root, 'dist', 'update.json'), version, { [name]: path.join(root, 'dist', name) });
  console.log(`dist/${name}  ${(fs.statSync(path.join(root, 'dist', name)).size / 1048576).toFixed(1)} MB，带 Node.js ${process.version}，还有 dist/update.json`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
