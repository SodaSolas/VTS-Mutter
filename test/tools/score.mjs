// 给韵母识别打分：用 Windows 自带的中文语音合成单字（只写临时文件，不出声），逐帧和已知韵母比对。
// 用法：npm run score。没有中文语音包时会提示。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Analyzer } from '../../lib/analyzer.mjs';
import { VOWELS, calibrateVowels } from '../../lib/lips.mjs';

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
  const counter = () => ({ frames: 0, base: 0, tuned: 0 });
  const add = (target, part) => {
    for (const key of Object.keys(target)) target[key] += part[key];
  };
  const format = ({ frames, base, tuned }) => frames
    ? [(100 * base / frames).toFixed(1), (100 * tuned / frames).toFixed(1)].join('% → ') + '%  (' + frames + ' 帧)'
    : '没有有效帧';
  console.log('按相同帧比较韵母校准关闭 → 100%');
  for (const heldOut of [false, true]) {
    const total = counter();
    const classes = Object.fromEntries(VOWELS.map((v) => [v, counter()]));
    console.log(heldOut ? '留出单字' : '原有单字');
    for (const voice of voices) {
      const score = counter();
      const wrong = [];
      for (const item of items.filter((i) => Boolean(i.heldOut) === heldOut)) {
        const all = [];
        new Analyzer().push(load(path.join(wav, voice + '-' + item.id + '.wav')), (f) => all.push(f));
        const loudest = Math.max(...all.map((f) => f.db));
        const voiced = all.filter((f) => f.db > loudest - 12 && f.voice > 0.5);
        const steady = voiced.slice(Math.floor(voiced.length * 0.3), Math.floor(voiced.length * 0.95));
        const right = (p) => VOWELS.every((v) => p[v] <= p[item.vowel]);
        const part = counter();
        for (const { vowels } of steady) {
          part.frames++;
          part.base += Number(right(vowels));
          part.tuned += Number(right(calibrateVowels(vowels, 1)));
        }
        add(classes[item.vowel], part);
        add(score, part);
        if (!part.frames || part.tuned < part.frames * 0.7) wrong.push(item.text[0]);
      }
      add(total, score);
      console.log(voice, format(score), '校准后偏弱或无有效帧', wrong.join(' ') || '无');
    }
    if (total.frames) {
      console.log('合计', format(total));
      for (const v of VOWELS) console.log(' ', v, format(classes[v]));
    }
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
