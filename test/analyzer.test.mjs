import test from 'node:test';
import assert from 'node:assert/strict';
import { Analyzer } from '../lib/analyzer.mjs';
import { VOWELS, calibrateVowels } from '../lib/lips.mjs';
import { Mouth, PACE, toParameters } from '../lib/mouth.mjs';
import { beep, drums, hiss, join, mix, sideChords, silence, typing, vowel } from './synth.mjs';

function analyze(sound) {
  const frames = [];
  new Analyzer().push(sound, (f) => frames.push(f));
  return frames;
}
function mouthOf(sound, settings = {}) {
  const mouth = new Mouth();
  Object.assign(mouth.settings, settings);
  return analyze(sound).map((f) => mouth.update(f));
}
const average = (list, key) => list.reduce((s, x) => s + key(x), 0) / list.length;
const shown = (m) => m.open * m.weight;
const middle = (list) => list.slice(Math.floor(list.length * 0.3), Math.floor(list.length * 0.9));

test('韵母校准默认不干预，开启后保持概率总和和其他韵母', () => {
  for (const f of analyze(join(vowel('a'), vowel('o'), vowel('u'), vowel('e')))) {
    const p = f.vowels;
    assert.equal(calibrateVowels(p), p);
    if (!p) continue;
    for (const amount of [0.5, 1]) {
      const q = calibrateVowels(p, amount);
      assert.ok(VOWELS.every((v) => q[v] >= 0 && q[v] <= 1));
      assert.ok(Math.abs(VOWELS.reduce((s, v) => s + q[v] - p[v], 0)) < 1e-8);
      for (const key of ['i', 'v', 'ie']) assert.equal(q[key], p[key]);
    }
  }
});

test('校准可实时调整屋和鹅的口型，关闭后回到原始分布', () => {
  for (const key of ['u', 'e']) {
    const mouth = new Mouth();
    const vowels = Object.fromEntries(VOWELS.map((v) => [v, v === key ? 0.45 : v === 'o' ? 0.55 : 0]));
    const run = (calibration) => {
      mouth.settings.calibration = calibration;
      return Array.from({ length: 50 }, () => mouth.update({ voice: 1, db: -20, vowels })).at(-1);
    };
    const base = run(0);
    const tuned = run(1);
    assert.ok(base.vowels.o > base.vowels[key] && tuned.vowels.o < tuned.vowels[key]);
    assert.ok(Math.abs(run(0).vowels.o - base.vowels.o) < 1e-5);
    assert.equal(vowels.o, 0.55);
  }
});

// 韵母认得准不准要用真人的声音量，见 README 里的 npm run score；这里只查不该随外部条件变的东西
test('男声女声的 a 都认得出，判为人声', () => {
  for (const voice of ['male', 'female']) {
    const frames = middle(analyze(vowel('a', { voice, seconds: 0.6 })));
    assert.ok(average(frames, (f) => f.vowels.a) > 0.8, voice);
    assert.ok(average(frames, (f) => f.voice) > 0.8, voice);
  }
});

test('各韵母的可能性合计为 1，声音大小不影响判断', () => {
  const [soft, loud] = [0.02, 0.5].map((level) => middle(analyze(vowel('o', { level, seconds: 0.6 }))));
  for (const f of loud) assert.ok(Math.abs(VOWELS.reduce((s, v) => s + f.vowels[v], 0) - 1) < 1e-6);
  const guess = (frames) => VOWELS.reduce((a, b) => (average(frames, (f) => f.vowels[a]) >= average(frames, (f) => f.vowels[b]) ? a : b));
  assert.equal(guess(soft), guess(loud));
});

test('双唇闭上的可能性高时，嘴真的合拢', () => {
  const vowels = { a: 1, i: 0, u: 0, e: 0, o: 0, v: 0, ie: 0 };
  const mouth = new Mouth();
  const m = Array.from({ length: 80 }, (_, i) => mouth.update({ db: -20, voice: 1, vowels, sure: 1, closed: i >= 60 ? 1 : 0 }));
  assert.ok(shown(m[59]) > 0.8 && shown(m[79]) < 0.15, `${shown(m[59]).toFixed(2)} ${shown(m[79]).toFixed(2)}`);
});

test('嘴形：a 张得最大，i 咧开，u 收圆', () => {
  const settled = (v) => {
    const mouth = new Mouth();
    const vowels = Object.fromEntries(VOWELS.map((x) => [x, x === v ? 1 : 0]));
    return Array.from({ length: 60 }, () => mouth.update({ db: -20, voice: 1, vowels, sure: 1, closed: 0 })).at(-1);
  };
  const [a, i, u] = ['a', 'i', 'u'].map(settled);
  assert.ok(a.open > i.open + 0.3 && a.open > u.open + 0.3);
  assert.ok(i.smile > 0.6 && u.smile < 0.4);
});

for (const [name, make] of [['白噪声', hiss], ['鼓点', drums], ['键盘声', typing], ['提示音', beep]]) {
  test(`${name}不会让嘴张开`, () => {
    assert.ok(Math.max(...mouthOf(make(3)).map(shown)) < 0.1);
  });
}

test('两侧的伴奏不影响正中间的人声', () => {
  const line = join(...['a', 'i', 'u', 'o', 'a'].flatMap((v) => [vowel(v, { seconds: 0.3 }), silence(0.2)]));
  const clean = mouthOf(line).map(shown);
  const mixed = mouthOf(mix(line, sideChords(2.5, 0.03))).map(shown);
  const drift = clean.reduce((s, x, k) => s + Math.abs(x - mixed[k]), 0) / clean.length;
  assert.ok(drift < 0.12, `平均偏差 ${drift.toFixed(3)}`);
});

test('轻声和大声说话，嘴张得差不多大', () => {
  const run = (level) => average(mouthOf(join(...Array(8).fill([vowel('a', { level }), silence(0.1)]).flat())).slice(200), shown);
  const [soft, loud] = [run(0.03), run(0.5)];
  assert.ok(Math.abs(soft - loud) < 0.12, `${soft.toFixed(2)} 与 ${loud.toFixed(2)}`);
});

test('词间停顿不松手，说完后松手', () => {
  const m = mouthOf(join(vowel('a'), silence(0.4), vowel('o'), silence(1.5)));
  assert.ok(Math.min(...m.slice(12, 118).map((x) => x.weight)) === 1);
  assert.equal(m.at(-1).weight, 0);
});

/** 嘴在短时间内来回拉扯的总路程，张合各一次约为 2 */
const travel = (list) => list.reduce((s, x, k) => s + (k ? Math.abs(shown(x) - shown(list[k - 1])) : 0), 0);

test('人声判断一闪一闪时，嘴不跟着抽', () => {
  const vowels = { a: 1, i: 0, u: 0, e: 0, o: 0, v: 0, ie: 0 };
  const mouth = new Mouth();
  // 音量不变，每 100 毫秒有 40 毫秒认不出人声：嗓音沙哑或伴奏干扰时就是这样
  const m = Array.from({ length: 200 }, (_, i) => mouth.update({ db: -20 + (i % 3), voice: i % 10 < 6 ? 1 : 0, vowels }));
  assert.ok(Math.min(...m.slice(30).map(shown)) > 0.7);
  assert.ok(travel(m) < 1.5, `路程 ${travel(m).toFixed(2)}`);
});

const syllables = (on, off, count) => join(...Array(count).fill([vowel('a', { seconds: on }), silence(off)]).flat());

test('字与字之间嘴收小但不闭死，停顿时才闭上', () => {
  const linked = mouthOf(syllables(0.18, 0.08, 8)).slice(60, 190).map(shown);
  assert.ok(Math.max(...linked) > 0.7, '张得不够');
  assert.ok(Math.min(...linked) > 0.1, '闭死了');
  assert.ok(Math.min(...linked) < Math.max(...linked) * 0.85, '没有起伏');
  const paused = mouthOf(join(vowel('a'), silence(0.4), vowel('a'))).slice(70, 80).map(shown);
  assert.ok(Math.max(...paused) < 0.05, '停顿时没闭上');
});

test('比真人还快的变化不跟着抖', () => {
  const m = mouthOf(syllables(0.05, 0.05, 20)).slice(40, 190); // 每秒 10 次，真人大约 2 到 7 次
  assert.ok(travel(m) / 1.5 < 2, `每秒路程 ${(travel(m) / 1.5).toFixed(2)}`);
});

test('开口延迟在 100 毫秒以内', () => {
  const m = mouthOf(join(silence(0.5), vowel('a', { seconds: 0.5 })));
  const at = m.findIndex((x) => shown(x) > 0.2) * 10 - 500;
  assert.ok(at > 0 && at <= 100, `${at} 毫秒`);
});

test('更快：张嘴略早、合嘴早得多，杂音照样不张嘴，也不比“更稳”更抖', () => {
  const quick = { pace: PACE.quick };
  const sound = join(silence(0.5), vowel('a', { seconds: 0.5 }), silence(0.5));
  const times = [PACE.steady, PACE.quick].map((pace) => {
    const m = mouthOf(sound, { pace }).map(shown);
    const top = Math.max(...m);
    return [m.findIndex((x) => x > top * 0.8), m.findLastIndex((x) => x > top * 0.3)];
  });
  assert.ok(times[0][0] - times[1][0] >= 2, `张开 ${times}`); // 一帧 10 毫秒
  assert.ok(times[0][1] - times[1][1] >= 6, `合上 ${times}`);
  for (const make of [beep, hiss, typing, drums]) assert.equal(Math.max(...mouthOf(make(2), quick).map(shown)), 0, make.name);
  const linked = mouthOf(syllables(0.18, 0.08, 8), quick).slice(60, 190).map(shown);
  assert.ok(Math.min(...linked) > 0.1, '字与字之间闭死了');
  const vowels = { a: 1, i: 0, u: 0, e: 0, o: 0, v: 0, ie: 0 };
  const mouth = new Mouth();
  mouth.settings.pace = PACE.quick;
  const hoarse = Array.from({ length: 200 }, (_, i) => mouth.update({ db: -20 + (i % 3), voice: i % 10 < 6 ? 1 : 0, vowels }));
  assert.ok(travel(hoarse) < 1.5, `路程 ${travel(hoarse).toFixed(2)}`);
});

test('低于设定音量的声音不理会', () => {
  const sound = vowel('a', { level: 0.01 });
  assert.ok(Math.max(...mouthOf(sound, { gate: -80 }).map(shown)) > 0.1);
  assert.equal(Math.max(...mouthOf(sound, { gate: -30 }).map(shown)), 0);
});

test('不管怎么切块，结果都一样', () => {
  const sound = vowel('e');
  const frames = [];
  const analyzer = new Analyzer();
  for (let at = 0; at < sound.length; at += 74) analyzer.push(sound.subarray(at, at + 74), (f) => frames.push(f.db));
  assert.deepEqual(frames, analyze(sound).map((f) => f.db));
});

test('写出的参数都在 0 到 1 之间，元音合计不超过 1', () => {
  for (const m of mouthOf(join(...VOWELS.filter((v) => v !== 'ie').map((v) => vowel(v, { level: 0.9 }))), { strength: 2, round: 1 })) {
    const p = Object.fromEntries(toParameters(m).map((x) => [x.id, x.value]));
    for (const [id, x] of Object.entries(p)) assert.ok(x >= 0 && x <= 1, `${id}=${x}`);
    assert.ok(p.VoiceA + p.VoiceI + p.VoiceU + p.VoiceE + p.VoiceO <= 1.0001);
  }
});

test('单边或明显偏声道的人声保留响度和口型', () => {
  const sound = vowel('a');
  const reference = average(middle(analyze(sound)), (f) => f.db);
  for (const weak of [0, 1]) {
    for (const gain of [0, 0.1, 0.25]) {
      const panned = sound.map((x, i) => i % 2 === weak ? x * gain : x);
      const db = average(middle(analyze(panned)), (f) => f.db);
      assert.ok(Math.abs(db - reference) < 3, `声道 ${weak} 增益 ${gain}，偏差 ${db - reference} dB`);
      assert.ok(average(middle(mouthOf(panned)), shown) > 0.5);
    }
  }
});

test('闭唇时元音跟着收住，再次开口时恢复', () => {
  for (const v of VOWELS) {
    const mouth = new Mouth();
    const vowels = Object.fromEntries(VOWELS.map((key) => [key, Number(v === key)]));
    const run = (closed, count) => {
      let m;
      for (let i = 0; i < count; i++) m = mouth.update({ db: -18, voice: 1, vowels, sure: 1 - closed, closed });
      return Object.fromEntries(toParameters(m).map((p) => [p.id, p.value]));
    };
    const sum = (p) => p.VoiceA + p.VoiceI + p.VoiceU + p.VoiceE + p.VoiceO;
    assert.ok(sum(run(0, 30)) > 0.9);
    const closed = run(1, 10);
    assert.ok(closed.MouthOpen < 0.15 && sum(closed) < 0.15, v);
    assert.ok(closed.VoiceSilence > 0.5);
    assert.ok(sum(run(0, 20)) > 0.9);
  }
});

function phrase() {
  const mouth = new Mouth();
  return (key, frames, db = -20, sure = 1) => {
    const vowels = Object.fromEntries(VOWELS.map((v) => [v, Number(v === key)]));
    let result;
    for (let i = 0; i < frames; i++) {
      result = mouth.update({ voice: key ? 1 : 0, db: key ? db : -120, vowels, sure });
    }
    return result;
  };
}

test('轻声起句和大声后停顿再轻声都能张嘴，句尾不补响度', () => {
  const say = phrase();
  assert.ok(say('a', 20, -48).open > 0.45);
  say('a', 50, -12);
  assert.ok(say('a', 25, -48).level < 0.1);
  say(null, 110);
  assert.ok(say('a', 20, -48).open > 0.45);
  assert.equal(phrase()('a', 50, -56).weight, 0);
});

test('衣和乌之间的单帧误判不拉动嘴角，持续变化在 50 毫秒内跟上', () => {
  for (const [from, to] of [['i', 'u'], ['u', 'i']]) {
    const say = phrase();
    const start = say(from, 40).smile;
    assert.ok(Math.abs(say(to, 1).smile - start) < 0.06);
    assert.ok(say(to, 4).vowels[to] > 0.8);
  }
});

test('快速交替发啊和衣时下巴能收小，也能重新张开', () => {
  const say = phrase();
  say('a', 40);
  for (let i = 0; i < 5; i++) {
    assert.ok(say('i', 10).open < 0.6);
    assert.ok(say('a', 10).open > 0.72);
  }
});

test('个人拟合只接受验证组有改善的参数，拒绝样本不足和无区分度的跟读', async () => {
  const { fitProfile, prompts, applyBias } = await import('../public/profile.js');
  assert.deepEqual(prompts.map(([k]) => k).sort(), [...VOWELS].sort());
  const make = (fn) => Object.fromEntries(VOWELS.map((k) => [k, Array.from({ length: 10 }, () =>
    Object.fromEntries(VOWELS.map((j) => [j, fn(k, j)])))]));
  const clear = make((k, j) => Number(j === k));
  const shifted = make((k, j) => k === 'u' ? (j === 'o' ? 0.6 : j === 'u' ? 0.4 : 0) : Number(j === k));
  const wrong = make((k, j) => Number(j === 'a'));
  assert.equal(fitProfile({}, clear), null);
  assert.equal(fitProfile(clear, clear).bias, null);
  assert.equal(fitProfile(shifted, wrong).bias, null);
  const result = fitProfile(shifted, shifted);
  assert.ok(result.after > result.before);
  const q = applyBias(shifted.u[0], result.bias);
  assert.ok(q.u > q.o && Math.abs(q.u + q.o - 1) < 1e-8);
});
