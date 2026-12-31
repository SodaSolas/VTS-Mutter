import test from 'node:test';
import assert from 'node:assert/strict';
import { loadVoiceDetector } from '../lib/voice.mjs';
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
