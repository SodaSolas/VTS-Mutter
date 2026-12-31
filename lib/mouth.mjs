// 把分析结果变成嘴的动作：适应音量大小、平滑、没人说话时把嘴还给面捕。
import { HOP, VOWELS } from './analyzer.mjs';

const FRAME_MS = HOP / 16;

// open: 嘴张多大；wide: 1 咧开，-1 收圆；quiet: 这个韵母天生比 a 轻多少分贝
const SHAPE = {
  a: { open: 1, wide: 0.1, quiet: 0 }, ie: { open: 0.6, wide: 0.45, quiet: 5 }, e: { open: 0.55, wide: 0.1, quiet: 5 },
  o: { open: 0.6, wide: -0.6, quiet: 3 }, i: { open: 0.35, wide: 0.8, quiet: 10 },
  u: { open: 0.32, wide: -0.9, quiet: 8 }, v: { open: 0.27, wide: -0.8, quiet: 10 },
};
const OPEN_MS = 25;
const CLOSE_MS = 45;
const VOWEL_MS = 40;
const START_FRAMES = 3;     // 连续几帧像人声才算开口，滤掉按键声和提示音
const HOLD_MS = 350;       // 词与词之间的停顿不算说完
const FADE_IN_MS = 50;
const FADE_OUT_MS = 200;
const QUIETEST_LOUD = -42; // 自动音量最多放大到把这个响度当成正常说话

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const toward = (from, to, ms) => from + (to - from) * (1 - Math.exp(-FRAME_MS / ms));

export class Mouth {
  /** strength: 张嘴幅度倍数；round: 嘴形变化幅度 0~1；gate: 低于多少分贝不理会 */
  settings = { strength: 1, round: 0.6, gate: -55 };
  #loud = -25;     // 这个人正常说话有多响，随声音自动调整
  #open = 0;
  #level = 0;
  #weight = 0;
  #quietFor = Infinity;
  #run = 0;
  #vowels = Object.fromEntries(VOWELS.map((v) => [v, 0]));

  /** @returns {{speaking, weight, open, smile, level, vowels}} weight 为 0 时不该控制嘴 */
  update(frame) {
    const { strength, round, gate } = this.settings;
    const likely = frame.voice > 0.5 && frame.db > gate;
    this.#run = likely ? this.#run + 1 : 0;
    const voiced = likely && (this.#run >= START_FRAMES || this.#quietFor < HOLD_MS);
    if (voiced) this.#quietFor = 0;
    else this.#quietFor += FRAME_MS;
    const speaking = this.#quietFor < HOLD_MS;

    let level = 0;
    let open = 0;
    if (voiced) {
      for (const v of VOWELS) this.#vowels[v] = toward(this.#vowels[v], frame.vowels[v], this.#level < 0.05 ? 5 : VOWEL_MS);
      const mix = (key) => VOWELS.reduce((sum, v) => sum + this.#vowels[v] * SHAPE[v][key], 0);
      const db = frame.db + mix('quiet');
      // 变响时很快跟上，变轻时每秒只降 2 分贝，免得一句话的尾音被放大
      this.#loud = Math.max(QUIETEST_LOUD, db > this.#loud ? toward(this.#loud, db, 80) : this.#loud - 0.002 * FRAME_MS);
      level = clamp((db - this.#loud + 28) / 22);
      open = level * mix('open');
    }
    this.#level = toward(this.#level, level, level > this.#level ? OPEN_MS : CLOSE_MS);
    this.#open = toward(this.#open, open, open > this.#open ? OPEN_MS : CLOSE_MS);
    this.#weight = clamp(this.#weight + (speaking ? FRAME_MS / FADE_IN_MS : -FRAME_MS / FADE_OUT_MS));

    const wide = VOWELS.reduce((sum, v) => sum + this.#vowels[v] * SHAPE[v].wide, 0);
    return {
      speaking,
      weight: this.#weight,
      open: clamp(this.#open * strength),
      smile: clamp(0.5 + 0.5 * wide * round * clamp(this.#level * 3)),
      level: this.#level,
      vowels: { ...this.#vowels },
    };
  }
}

/** 换成 VTube Studio 的输入参数。自带的麦克风口型参数也一起写，这样用哪种嘴部映射的模型都能动。 */
export function toParameters({ open, smile, level, weight, vowels }) {
  const v = (id, value) => ({ id, value, weight });
  return [
    v('MouthOpen', open), v('VoiceVolume', open), v('VoiceVolumePlusMouthOpen', open),
    v('MouthSmile', smile), v('VoiceFrequency', smile), v('VoiceFrequencyPlusMouthSmile', smile),
    v('VoiceA', vowels.a * level), v('VoiceI', vowels.i * level), v('VoiceU', (vowels.u + vowels.v) * level),
    v('VoiceE', (vowels.e + vowels.ie) * level), v('VoiceO', vowels.o * level),
    v('VoiceSilence', 1 - clamp(level * 3)),
  ];
}
