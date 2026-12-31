// 认口型的小网络：看最近约 0.15 秒的频谱，判断嘴正在发哪个韵母。约 24 万个参数，用普通 JS 计算。
// 参数在 lips.bin，用公开的真人中文录音训练，来源和成绩见 README。
import fs from 'node:fs';

export const VOWELS = ['a', 'i', 'u', 'e', 'o', 'v', 'ie'];
const CLOSED = 7;                       // b、p、m；后面两类是其他声母和没有声音
const SILENT = 9;
const BANDS = 28;
const FRAMES = 15;                      // 一次看这么多个 10 毫秒，其中最后 2 个是“提前看”的，所以结果晚 20 毫秒
const WIDTH = BANDS + 1;
const LAYERS = [WIDTH * FRAMES, 384, 192, 10];

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** 每个频带要累加哪些频点、各占多少。频带按人耳的疏密划分，80～6800 赫兹 */
function makeBands(hzPerBin) {
  const mel = (hz) => 1127 * Math.log(1 + hz / 700);
  const edges = Array.from({ length: BANDS + 2 }, (_, i) => (700 * (Math.exp((mel(80) + ((mel(6800) - mel(80)) * i) / (BANDS + 1)) / 1127) - 1)) / hzPerBin);
  return Array.from({ length: BANDS }, (_, b) => {
    const [low, mid, high] = edges.slice(b, b + 3);
    const list = [];
    for (let k = Math.max(1, Math.floor(low)); k <= Math.ceil(high); k += 1) {
      const w = Math.min((k - low) / (mid - low), (high - k) / (high - mid));
      if (w > 0) list.push([k, w]);
    }
    if (!list.length) list.push([Math.max(1, Math.round(mid)), 1]);
    const sum = list.reduce((s, [, w]) => s + w, 0);
    return list.map(([k, w]) => [k, w / sum]);
  });
}

/** 文件里依次是：每层的偏置和缩放（float32），每层的权重（int16） */
function loadLayers() {
  const { buffer } = new Uint8Array(fs.readFileSync(new URL('lips.bin', import.meta.url)));
  let at = 0;
  const heads = LAYERS.slice(1).map((n) => {
    const all = new Float32Array(buffer, at, n + 1);
    at += (n + 1) * 4;
    return { bias: all.subarray(0, n), scale: all[n] };
  });
  return heads.map(({ bias, scale }, i) => {
    const n = LAYERS[i] * LAYERS[i + 1];
    const weights = Float32Array.from(new Int16Array(buffer, at, n), (w) => w * scale);
    at += n * 2;
    return { bias, weights };
  });
}
const layers = loadLayers();

// 只在两种口型同时有证据时转移概率。系数取自中文合成单字的类别偏差，
// 上限 0.85。各项用原始概率计算，保留总和，不改人声和闭唇判断。
export function calibrateVowels(vowels, amount = 0) {
  if (!amount || !vowels) return vowels;
  const { a, e, o, u } = vowels;
  const scale = clamp(amount, 0, 1);
  const ou = 0.49 * scale * o * u;
  const oe = 0.85 * scale * o * e;
  const ae = 0.85 * scale * a * e;
  return { ...vowels, a: a - ae, o: o - ou - oe, u: u + ou, e: e + oe + ae };
}

export class LipReader {
  #bands;
  #history = null; // 最近 FRAMES 帧的特征，旧的在前
  #loud = -8;      // 最近的响度，网络只看相对大小，所以不受音量影响

  constructor(hzPerBin) { this.#bands = makeBands(hzPerBin); }

  /**
   * 每 10 毫秒喂一次功率谱。wanted 为 false 时只记下来，不计算。
   * @returns {{vowels, sure, closed, silent}} vowels 合计为 1；sure 是现在正发着韵母的可能性，closed 是双唇闭着的可能性
   */
  read(power, wanted = true) {
    const mels = this.#bands.map((list) => Math.log(list.reduce((s, [k, w]) => s + w * power[k], 0) + 1e-7));
    const mean = mels.reduce((s, x) => s + x, 0) / BANDS;
    this.#loud = Math.max(-8, mean > this.#loud ? this.#loud + (mean - this.#loud) * 0.1 : this.#loud - 0.004);
    const frame = [...mels.map((x) => clamp(x - mean, -6, 6) / 2), clamp(mean - this.#loud, -8, 3) / 2];
    this.#history ??= Float32Array.from({ length: LAYERS[0] }, (_, i) => frame[i % WIDTH]);
    this.#history.copyWithin(0, WIDTH);
    this.#history.set(frame, LAYERS[0] - WIDTH);
    if (!wanted) return null;

    let x = this.#history;
    layers.forEach(({ weights, bias }, i) => {
      const out = Float32Array.from(bias);
      for (let j = 0; j < x.length; j += 1) {
        const v = x[j];
        if (v === 0) continue;
        for (let k = 0, w = j * out.length; k < out.length; k += 1, w += 1) out[k] += v * weights[w];
      }
      if (i < layers.length - 1) for (let k = 0; k < out.length; k += 1) if (out[k] < 0) out[k] = 0;
      x = out;
    });
    const top = Math.max(...x);
    const odds = Array.from(x, (v) => Math.exp(v - top));
    const all = odds.reduce((s, v) => s + v, 0);
    const sum = VOWELS.reduce((s, _, i) => s + odds[i], 1e-9);
    return {
      vowels: Object.fromEntries(VOWELS.map((v, i) => [v, odds[i] / sum])),
      sure: sum / all, closed: odds[CLOSED] / all, silent: odds[SILENT] / all,
    };
  }
}
