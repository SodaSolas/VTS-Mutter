// 装上下载好的新版本。安装包要等托盘程序和 node 都退出才能换文件，所以由更新助手接手：
// 它是托盘程序的一份副本（installer/tray.cs 的 Update），等旧版退出、备份、运行安装包，
// 没装成就还原，最后重新打开插件。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const tray = path.join(root, 'VTS-Mutter.exe');

/** 是不是安装版：由托盘程序启动，并且旁边有卸载程序 */
export const installed = process.argv.includes('--tray') && fs.existsSync(path.join(root, 'unins000.exe'));

/** 上次更新没有装成，更新助手重新打开旧版时会带上这个参数 */
export const lastFailure = process.argv.includes('--update-failed') ? '没有装上，已经恢复到原来的版本。可以到下载页手动更新' : null;

/** quit 要让这个进程正常退出，托盘程序会跟着退出。 */
export async function runSetup(file, quit) {
  const helper = path.join(path.dirname(file), 'updater.exe');
  fs.copyFileSync(tray, helper);
  await new Promise((resolve, reject) => {
    const cannot = () => reject(new Error('更新程序打不开，可能被杀毒软件拦了。可以到下载页手动更新'));
    try {
      spawn(helper, ['--update', file, root], { detached: true, stdio: 'ignore', cwd: path.dirname(file) })
        .once('spawn', resolve).once('error', cannot).unref();
    } catch { cannot(); } // 文件损坏时 spawn 会直接抛错
  });
  await quit();
}
