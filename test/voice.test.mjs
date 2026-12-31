import test from 'node:test';
import assert from 'node:assert/strict';
import { loadVoiceDetector } from '../lib/voice.mjs';
import { Analyzer, withSpeech } from '../lib/analyzer.mjs';
import { Mouth } from '../lib/mouth.mjs';
import { drums, hiss, join, mix, sideChords, silence, typing, vowel } from './synth.mjs';

const detector = await loadVoiceDetector();
/** 按真实的节奏一小块一小块喂，返回判为说话的比例 */
async function share(sound) {
  detector.reset();
  let yes = 0;
  let all = 0;
  for (let at = 0; at < sound.length; at += 320) {
    detector.push(sound.subarray(at, at + 320));
    await detector.settled();
    yes += detector.speech;
    all += 1;
  }
  return yes / all;
}
const talk = join(...['a', 'i', 'u', 'e', 'o', 'a', 'e', 'i'].flatMap((v) => [vowel(v, { seconds: 0.18 }), silence(0.04)]));

test('说话判为有人声', async () => { assert.ok(await share(talk) > 0.6, String(await share(talk))); });

for (const [name, sound] of [
  ['白噪声', hiss(3)], ['键盘声', typing(3)], ['鼓点', drums(3)], ['伴奏', mix(sideChords(3), drums(3))], ['没有声音', silence(2)],
]) {
  test(`${name}判为没有人声`, async () => { assert.ok(await share(sound) < 0.05); });
}

test('换来源后不受之前的声音影响', async () => {
  await share(talk);
  detector.reset();
  assert.equal(detector.speech, false);
});

test('只在左侧或右侧说话时人声判断与居中一致', async () => {
  const centered = await share(talk);
  for (const side of [0, 1]) {
    assert.equal(await share(talk.map((x, i) => i % 2 === side ? x : 0)), centered);
  }
});

test('起音可以预先计数，但模型未确认、音量不足或中间断开都不能提前开口', () => {
  const frame = { voice: 1, voicing: 1, db: -18, vowels: { a: 1, i: 0, e: 0, u: 0, o: 0, v: 0, ie: 0 } };
  for (const last of [frame, { ...frame, db: -80 }, { ...frame, voice: 0 }]) {
    const mouth = new Mouth();
    for (let i = 0; i < 10; i++) {
      const m = mouth.update(withSpeech(i === 9 ? last : frame, false));
      assert.equal(m.weight, 0);
      assert.equal(m.open, 0);
    }
    assert.equal(mouth.update(withSpeech(frame, true)).speaking, last === frame);
  }
});

test('含人声模型的合成 a 开口延迟中位数不超过 100 毫秒', async () => {
  const delays = [];
  // 10 ms 一包，覆盖相对 32 ms 模型窗口的 16 种起音位置。
  for (const voice of ['male', 'female']) {
    for (let lead = 480; lead < 640; lead += 10) {
      detector.reset();
      const sound = join(silence(lead / 1000), vowel('a', { voice }));
      const analyzer = new Analyzer();
      const mouth = new Mouth();
      let delay;
      for (let i = 0; i < sound.length && delay === undefined; i += 320) {
        const chunk = sound.subarray(i, i + 320);
        detector.push(chunk);
        // 与 Runtime 一致，当前包用上一轮完成的推理结果。
        analyzer.push(chunk, (frame) => {
          const m = mouth.update(withSpeech(frame, detector.speech));
          if (m.open * m.weight > 0.2) delay = i / 32 + 10 - lead;
        });
        await detector.settled();
      }
      assert.ok(delay > 0 && delay <= 120, `${voice} 前导 ${lead} ms，延迟 ${delay} ms`);
      delays.push(delay);
    }
  }
  delays.sort((a, b) => a - b);
  assert.ok((delays[15] + delays[16]) / 2 <= 100, delays.join(', '));
});
