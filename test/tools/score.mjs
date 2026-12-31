// 给韵母识别打分：用 Windows 自带的中文语音合成单字（只写临时文件，不出声），逐帧和已知韵母比对。
// 用法：npm run score。没有中文语音包时会提示。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Analyzer } from '../../lib/analyzer.mjs';
import { VOWELS } from '../../lib/lips.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mutter-score-'));

function load(file) {
  const b = fs.readFileSync(file);
  let at = 12;
  while (b.toString('latin1', at, at + 4) !== 'data') at += 8 + b.readUInt32LE(at + 4);
  const out = new Float32Array(b.length - at - 8);
  for (let i = 0; i < out.length / 2; i += 1) out[i * 2] = out[i * 2 + 1] = b.readInt16LE(at + 8 + i * 2) / 32768;
  return out;
}

try {
  // 拷到临时目录再运行，避开 PowerShell 5 的路径长度限制
  for (const f of ['make-voice-samples.ps1', 'voice-samples.json']) fs.copyFileSync(path.join(here, f), path.join(tmp, f));
  const wav = path.join(tmp, 'wav');
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(tmp, 'make-voice-samples.ps1'), '-OutDir', wav]);
  const items = JSON.parse(fs.readFileSync(path.join(here, 'voice-samples.json'), 'utf8')).filter((i) => i.vowel);
  const voices = [...new Set(fs.readdirSync(wav).map((f) => f.split('-')[0]))];
  if (!voices.length) console.log('没有中文语音，请在 Windows 的语音设置里添加。');
  const total = [0, 0];
  for (const voice of voices) {
    const score = [0, 0];
    const wrong = [];
    for (const item of items) {
      const all = [];
      new Analyzer().push(load(path.join(wav, `${voice}-${item.id}.wav`)), (f) => all.push(f));
      const loudest = Math.max(...all.map((f) => f.db));
      const voiced = all.filter((f) => f.db > loudest - 12 && f.voice > 0.5);
      const steady = voiced.slice(Math.floor(voiced.length * 0.3), Math.floor(voiced.length * 0.95)); // 去掉声母和收尾
      const right = steady.filter((f) => VOWELS.every((v) => f.vowels[v] <= f.vowels[item.vowel])).length;
      score[0] += right; score[1] += steady.length;
      if (right < steady.length * 0.7) wrong.push(item.text[0]);
    }
    total[0] += score[0]; total[1] += score[1];
    console.log(`${voice}  ${((score[0] / score[1]) * 100).toFixed(1)}%  较弱：${wrong.join(' ') || '无'}`);
  }
  if (total[1]) console.log(`合计  ${((total[0] / total[1]) * 100).toFixed(1)}%，共 ${total[1]} 帧`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
