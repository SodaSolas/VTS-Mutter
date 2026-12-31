import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Log, report, scrub } from '../lib/log.mjs';

function setup(t, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new Log(dir, options);
}
const lines = (log) => log.read().trim().split('\n').map((l) => l.replace(/^\S+ \S+ /, ''));

test('日志：重复的合并，状态没变不记，多行压成一行', (t) => {
  const log = setup(t);
  log.write('a', 1);
  for (let i = 0; i < 5; i++) log.write('retry', 'offline');
  log.change('state', 'x');
  log.write('b', 'one\r\n  two');
  log.change('state', 'x');
  log.change('state', 'y');
  assert.deepEqual(lines(log), ['a 1', 'retry offline', '(x4 more) retry offline', 'state x', 'b one | two', 'state y']);
});

test('日志：太大就轮换，只留两份，导出时接在一起', (t) => {
  const log = setup(t, { maxBytes: 1000 });
  for (let i = 0; i < 200; i++) { log.write('n', i); log.flush(); }
  const kept = lines(log);
  assert.equal(kept.at(-1), 'n 199');
  assert.ok(kept.length > 20 && kept.length < 100, `${kept.length}`);
  assert.deepEqual(kept.map((l) => Number(l.slice(2))), kept.map((_, i) => 200 - kept.length + i));
});

test('日志：写不进去也不影响插件', () => {
  const log = new Log(path.join(process.execPath, 'nowhere'));
  log.write('a');
  assert.equal(log.read(), '');
});

test('日志：用户名和授权令牌不会出现', (t) => {
  const log = setup(t);
  log.write('crash', 'at C:\\Users\\Zhang San\\AppData\\x.mjs file:///C:/Users/Zhang%20San/y.mjs token=SECRET');
  assert.ok(!fs.existsSync(log.file) && !log.read().includes('Zhang'));
  const text = report({ name: 'X', version: '1.0.0', log, secrets: ['SECRET', null], sections: [['s', { path: 'C:\\Users\\Zhang San\\z', token: 'SECRET' }]] });
  assert.ok(!text.includes('Zhang') && !text.includes('SECRET'), text);
  assert.match(text, /^X 1\.0\.0\n/);
  assert.match(text, /AppData/);
  assert.equal(scrub('D:/Games/a'), 'D:/Games/a');
});
