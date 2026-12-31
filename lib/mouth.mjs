// 把分析结果变成嘴的动作：适应音量大小、平滑、没人说话时把嘴还给面捕。
import { HOP } from './analyzer.mjs';
import { VOWELS, calibrateVowels } from './lips.mjs';
import { applyBias } from '../public/profile.js';

const FRAME_MS = HOP / 16;

// open: 嘴张多大；wide: 1 咧开，-1 收圆；quiet: 这个韵母天生比 a 轻多少分贝
const SHAPE = {
  a: { open: 1, wide: 0.1, quiet: 0 }, ie: { open: 0.6, wide: 0.45, quiet: 5 }, e: { open: 0.55, wide: 0.1, quiet: 5 },
  o: { open: 0.6, wide: -0.6, quiet: 3 }, i: { open: 0.35, wide: 0.8, quiet: 10 },
  u: { open: 0.32, wide: -0.9, quiet: 8 }, v: { open: 0.27, wide: -0.8, quiet: 10 },
};
// 嘴跟得多紧。平滑越少跟得越快，也越容易抖。只影响动作，不影响有没有人在说话的判断
export const PACE = {
  steady: { open: 34, close: 52, snap: 30, link: 100 },
  quick: { open: 14, close: 22, snap: 13, link: 60 }, // 念长句时平均晚 48 毫秒，更稳是 80。再快小抖动就多了
}; // snap：发 b、p、m 时双唇合得更快；link：停顿超过这么久才真正闭上
const LINK = 0.3;         // 字与字之间，嘴最多收到刚才张开幅度的这个比例，不会每个字都闭死
const DIP_MS = 40;         // 比这还短的间隙嘴来不及动，不理会
const RECENT_MS = 220;     // “刚才张开多大”按这么久的平均算
const VOWEL_MS = 35;
const ONSET_MS = 200;      // 新一句的前段用峰值重新估计响度
const START_FRAMES = 4;     // 连续几帧像人声才算开口。要等分析窗口（40 毫秒）填满，否则提示音刚响时会误判
const BRIDGE_MS = 120;     // 刚说过话这么久以内，对人声的要求放宽
const BRIDGE_DB = 12;      // 音量掉了这么多才算字与字之间的间隙，比如 b、p 之前
const SHUT = 0.25;         // 双唇闭上的可能性到这么高，就按完全合拢算。划得更低会连带把韵母也收小
const STEADY = 0.05;       // 目标变化小于这个就不动，免得嘴在长音上发颤
const HOLD_MS = 700;       // 词与词之间的停顿不算说完，换气时不把嘴交出去
const FADE_IN_MS = 80;
const FADE_OUT_MS = 300;
const QUIETEST_LOUD = -42; // 自动音量最多放大到把这个响度当成正常说话

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const toward = (from, to, ms) => from + (to - from) * (1 - Math.exp(-FRAME_MS / ms));

/** 连续两次平滑：起步和停下都是缓的，不像只平滑一次那样会突然拐弯。 */
class Glide {
  value = 0;
  #first = 0;
  #target = 0;
  /** snap：0 到 1，越大合得越快 */
  to(target, pace, snap = 0) {
    if (Math.abs(target - this.#target) > STEADY || target === 0) this.#target = target;
    const ms = this.#target > this.value ? pace.open : pace.close + (pace.snap - pace.close) * snap;
    this.#first = toward(this.#first, this.#target, ms);
    this.value = toward(this.value, this.#first, ms);
    return this.value;
  }
}

export class Mouth {
  /** strength: 张嘴幅度倍数；round: 嘴形变化幅度 0~1；gate: 低于多少分贝不理会 */
  settings = { strength: 1, round: 0.6, gate: -55, pace: PACE.steady };
  #loud = -25;     // 这个人正常说话有多响，随声音自动调整
  #onsetLeft = 0;
  #onsetPeak = QUIETEST_LOUD;
  #previousVowel = null;
  #open = new Glide();
  #level = new Glide();
  #recent = 0;     // 刚才平均张开多大
  #target = { open: 0, level: 0, db: -120 }; // 最近一次认出人声时的目标
  #weight = 0;
  #quietFor = Infinity;
  #run = 0;
  #vowels = Object.fromEntries(VOWELS.map((v) => [v, 0]));

  /** @returns {{speaking, weight, open, smile, level, vowels}} weight 为 0 时不该控制嘴 */
  update(frame) {
    const { strength, round, gate, pace = PACE.steady } = this.settings;
    const shut = clamp((frame.closed ?? 0) / SHUT);
    // 开口要求严，开口后放宽，不在边界上来回跳
    const talking = this.#quietFor < BRIDGE_MS;
    const audible = frame.db > gate;
    const likely = audible && frame.voice > (talking ? 0.2 : 0.5);
    // 本地特征和人声模型并行确认，避免模型确认后再从头等四帧。
    this.#run = likely || (audible && frame.pendingVoice) ? Math.min(START_FRAMES, this.#run + 1) : 0;
    const voiced = likely && (this.#run >= START_FRAMES || this.#quietFor < HOLD_MS);
    if (voiced && this.#quietFor >= HOLD_MS) {
      this.#onsetLeft = ONSET_MS;
      this.#onsetPeak = QUIETEST_LOUD;
    }
    if (voiced) this.#quietFor = 0;
    else this.#quietFor += FRAME_MS;
    const speaking = this.#quietFor < HOLD_MS;
    let narrow = false;
    if (!voiced) this.#previousVowel = null;

    if (voiced) {
      // 刚开口时直接摆好口型；发声母时韵母认不准，基本保持原来的口型
      const sure = frame.sure ?? 1;
      const vowels = this.settings.bias ? applyBias(frame.vowels, this.settings.bias)
        : calibrateVowels(frame.vowels, this.settings.calibration);
      const key = sure >= 0.7 && shut < 0.2 ? VOWELS.find((v) => vowels[v] >= 0.65) : null;
      // 单帧跳变先少跟一点，连续两帧明确指向同一韵母时再加快过渡。
      const confirmed = Boolean(key && key === this.#previousVowel);
      this.#previousVowel = key;
      let ms = VOWEL_MS / Math.max(0.1, sure);
      if (this.#level.value < 0.05) ms = 5;
      else if (key && this.#vowels[key] < 0.8) ms = confirmed ? 19 : 100;
      narrow = confirmed && SHAPE[key].open <= 0.35;
      for (const v of VOWELS) this.#vowels[v] = toward(this.#vowels[v], vowels[v], ms);
      const mix = (key) => VOWELS.reduce((sum, v) => sum + this.#vowels[v] * SHAPE[v][key], 0);
      const db = frame.db + mix('quiet');
      // 起句时允许重新适应轻声，取峰值避免追着每个音节的起伏放大尾音。
      if (this.#onsetLeft > 0) this.#onsetPeak = Math.max(this.#onsetPeak, db);
      if (db > this.#loud) this.#loud = toward(this.#loud, db, 80);
      else if (this.#onsetLeft > 0) {
        this.#loud = toward(this.#loud, Math.min(this.#loud, this.#onsetPeak), 70);
      } else this.#loud = Math.max(QUIETEST_LOUD, this.#loud - 0.002 * FRAME_MS);
      const level = clamp((db - this.#loud + 28) / 22);
      // 发 b、p、m 时双唇合拢，发别的声母时下巴也收一些
      const apart = (1 - shut) * (0.5 + 0.5 * (frame.sure ?? 1));
      const wanted = level * mix('open') * apart;
      this.#recent = toward(this.#recent, wanted, RECENT_MS);
      this.#target = { level: level * (1 - shut), open: Math.max(wanted, this.#recent * LINK * apart), db: frame.db };
    } else if (this.#quietFor > pace.link) {
      this.#recent = 0;
      this.#target = { level: 0, open: 0, db: this.#target.db };
    } else if (this.#quietFor > DIP_MS && frame.db < this.#target.db - BRIDGE_DB) {
      this.#target = { ...this.#target, open: Math.min(this.#target.open, this.#recent * LINK) };
    }
    // 元音映射也按闭唇速度收住，保留各韵母本身的张口比例。
    const level = this.#level.to(this.#target.level, pace, shut);
    this.#onsetLeft = Math.max(0, this.#onsetLeft - FRAME_MS);
    const open = this.#open.to(this.#target.open, pace, narrow ? Math.max(shut, 0.8) : shut);
    this.#weight = clamp(this.#weight + (speaking ? FRAME_MS / FADE_IN_MS : -FRAME_MS / FADE_OUT_MS));

    const wide = VOWELS.reduce((sum, v) => sum + this.#vowels[v] * SHAPE[v].wide, 0);
    return {
      speaking,
      weight: this.#weight,
      open: clamp(open * strength),
      smile: clamp(0.5 + 0.5 * wide * round * clamp(level * 3)),
      level,
      vowels: { ...this.#vowels },
    };
  }
}

const REST_SMILE = 0.42; // VTube Studio 没有面捕时，嘴角自然停留的位置

/**
 * 换成 VTube Studio 的输入参数。自带的麦克风口型参数也一起写，这样用哪种嘴部映射的模型都能动。
 * 有面捕时按 weight 与面捕混合。没有面捕时那边的值是 0，混合会把嘴角拽到最低，
 * 所以改成完全由插件控制，自己从自然嘴形渐变过去再渐变回来。
 */
export function toParameters({ open, smile, level, weight, vowels }, face = true) {
  if (!face) {
    open *= weight;
    level *= weight;
    smile = REST_SMILE + (smile - REST_SMILE) * weight;
    weight = 1;
  }
  const v = (id, value) => ({ id, value, weight });
  return [
    v('MouthOpen', open), v('VoiceVolume', open), v('VoiceVolumePlusMouthOpen', open),
    v('MouthSmile', smile), v('VoiceFrequency', smile), v('VoiceFrequencyPlusMouthSmile', smile),
    v('VoiceA', vowels.a * level), v('VoiceI', vowels.i * level), v('VoiceU', (vowels.u + vowels.v) * level),
    v('VoiceE', (vowels.e + vowels.ie) * level), v('VoiceO', vowels.o * level),
    v('VoiceSilence', 1 - clamp(level * 3)),
  ];
}
