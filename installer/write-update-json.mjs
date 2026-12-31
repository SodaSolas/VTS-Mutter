// 生成 dist/update.json，发布时和安装包一起上传。lib/update.mjs 靠它知道有新版本，漏传的话用户收不到更新。
import { createHash } from 'node:crypto';
import fs from 'node:fs';

/** @param {string} version @param {Record<string, string>} files 发布里的文件名 → 本机路径 */
export function writeUpdateJson(out, version, files) {
  const entries = Object.entries(files).map(([name, file]) => {
    const body = fs.readFileSync(file);
    return [name, { size: body.length, sha256: createHash('sha256').update(body).digest('hex') }];
  });
  fs.writeFileSync(out, `${JSON.stringify({ version, files: Object.fromEntries(entries) }, null, 2)}\n`);
}
