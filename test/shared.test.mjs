// 两个项目各放一份的文件要一模一样。旁边有另一个项目时才查，自动测试的机器上没有，会跳过。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const other = ['VTS-Fidget', 'VTS-Mutter'].map((name) => path.join(root, '..', name)).find((dir) => dir !== root && fs.existsSync(path.join(dir, 'package.json')));
const SHARED = ['lib/log.mjs', 'lib/update.mjs', 'public/i18n.js', 'installer/sign.mjs', 'installer/zh-CN.isl',
  'test/literals.mjs', 'test/log.test.mjs', 'test/shared.test.mjs', '.github/workflows/test.yml'];

for (const file of SHARED) {
  test(`两边一致：${file}`, { skip: !other && '旁边没有另一个项目' }, () => {
    const read = (dir) => fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(read(root) === read(other), `${file} 和 ${path.basename(other)} 里的不一样，改动要两边一起改`);
  });
}
