// 用证书库里的 CN=Saisaki 代码签名证书签名，私钥不出证书库。两个项目用同一份，改动时一起改。
// 没有证书的电脑也能打包，只是不签名。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SUBJECT = 'CN=Saisaki';
const KITS = path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');

function findSigner() {
  const thumbprint = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Get-ChildItem Cert:\\CurrentUser\\My -CodeSigningCert | Where-Object { $_.Subject -eq '${SUBJECT}' -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) } | Sort-Object NotAfter -Descending | Select-Object -First 1 -ExpandProperty Thumbprint`,
  ], {
    encoding: 'utf8', windowsHide: true,
    // 从 PowerShell 7 里启动时，继承来的模块路径会让 Windows PowerShell 找不到证书库
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath')),
  }).trim();
  if (!thumbprint) {
    console.warn(`证书库里没有 ${SUBJECT} 的代码签名证书，这次打的包没有签名`);
    return null;
  }
  const versions = fs.existsSync(KITS) ? fs.readdirSync(KITS).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })) : [];
  const tool = versions.map((v) => path.join(KITS, v, 'x64', 'signtool.exe')).find((file) => fs.existsSync(file));
  if (!tool) throw new Error('有签名证书，但没装 Windows SDK，找不到 signtool');
  return { tool, args: ['sign', '/q', '/sha1', thumbprint, '/fd', 'SHA256', '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256'] };
}

let signer;
const getSigner = () => (signer === undefined ? (signer = findSigner()) : signer);

/** 给文件签名并盖时间戳；没有证书时什么都不做。 */
export function sign(...files) {
  const found = getSigner();
  if (found) execFileSync(found.tool, [...found.args, ...files], { stdio: 'inherit' });
}

/** 传给 ISCC 的参数，让它把安装包和卸载程序一起签上。$q、$f 是 Inno Setup 的写法。 */
export function isccSignArgs() {
  const found = getSigner();
  return found ? ['/DSign', `/Ssaisaki=$q${found.tool}$q ${found.args.join(' ')} $f`] : [];
}
