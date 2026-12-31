// 声音分析：每 10 毫秒给出音量、像不像人声、嘴正在发哪个韵母。只做计算。
//
// 双声道的歌里人声通常在正中间，先压掉两侧的成分，伴奏会弱一些；单声道不受影响。
import { LipReader } from './lips.mjs';
import { channelFill } from './stereo.mjs';

export const HOP = 160;        // 10 毫秒
const WINDOW = 640;            // 40 毫秒，够放下低沉男声的两三个周期
const SIZE = 1024;
const RATE = 16000;
const BIN = RATE / SIZE;
const QUIET = -90; // 低于这个分贝当作没有声音

const window = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1)));
const cosTable = Float64Array.from({ length: SIZE }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE));
const sinTable = Float64Array.from({ length: SIZE }, (_, i) => Math.sin((2 * Math.PI * i) / SIZE));
const reversed = Uint16Array.from({ length: SIZE }, (_, i) => {
  let r = 0;
  for (let b = 1, x = i; b < SIZE; b <<= 1, x >>= 1) r = (r << 1) | (x & 1);
  return r;
});

function fft(re, im) {
  for (let i = 0; i < SIZE; i += 1) {
    const j = reversed[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let half = 1; half < SIZE; half <<= 1) {
    const step = SIZE / (half * 2);
    for (let from = 0; from < SIZE; from += half * 2) {
      for (let k = 0; k < half; k += 1) {
        const c = cosTable[k * step];
        const s = -sinTable[k * step];
        const a = from + k;
        const b = a + half;
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y;
        re[a] += x; im[a] += y;
      }
    }
  }
}

// 窗函数自身的自相关，用来抵消长延迟处的衰减
const windowCorr = Float64Array.from({ length: 240 }, (_, lag) => {
  let sum = 0;
  for (let i = lag; i < WINDOW; i += 1) sum += window[i] * window[i - lag];
  return sum;
});

const ramp = (x, from, to) => Math.min(1, Math.max(0, (x - from) / (to - from)));

/**
 * 结合模型的判断：模型说有人在说话时，只要嗓子在振动就算（杂音里也不漏）；模型说没有就一律不算。
 * 没有模型时退回 frame.voice，只靠声音特征判断。
 */
export const withSpeech = (frame, speech) => ({
  ...frame,
  // 等待模型判断时，保留本地特征给起音计数用。只有模型确认后才能驱动嘴。
  pendingVoice: !speech && frame.voice > 0.5,
  voice: speech ? ramp(frame.voicing, 0.25, 0.45) : 0,
});

export class Analyzer {
  #ring = new Float32Array(WINDOW * 2); // 双声道交错
  #fresh = 0;
  #re = new Float64Array(SIZE);
  #im = new Float64Array(SIZE);
  #power = new Float64Array(SIZE / 2 + 1);
  #lips = new LipReader(BIN);

  /** 喂入任意长度的双声道交错数据，每满 10 毫秒回调一次 onFrame(分析结果)。 */
  push(samples, onFrame) {
    let at = 0;
    while (at < samples.length) {
      const take = Math.min(samples.length - at, (HOP - this.#fresh) * 2);
      this.#ring.copyWithin(0, take);
      this.#ring.set(samples.subarray(at, at + take), this.#ring.length - take);
      at += take;
      this.#fresh += take / 2;
      if (this.#fresh === HOP) {
        this.#fresh = 0;
        onFrame(this.#analyze());
      }
    }
  }

  #analyze() {
    const re = this.#re;
    const im = this.#im;
    const power = this.#power;
    re.fill(0);
    im.fill(0);
    // 左声道放实部、右声道放虚部，一次变换得到两个声道的频谱
    const fill = channelFill(this.#ring);
    for (let i = 0; i < WINDOW; i += 1) {
      const l = this.#ring[i * 2];
      const r = this.#ring[i * 2 + 1];
      re[i] = (fill < 0 ? l + fill * (l - r) : l) * window[i];
      im[i] = (fill > 0 ? r + fill * (l - r) : r) * window[i];
    }
    fft(re, im);
    let voiceBand = 0;
    let total = 1e-12;
    let top = 1;
    for (let k = 1; k <= SIZE / 2; k += 1) {
      const n = SIZE - k;
      const lr = (re[k] + re[n]) / 2;
      const li = (im[k] - im[n]) / 2;
      const rr = (im[k] + im[n]) / 2;
      const ri = (re[n] - re[k]) / 2;
      const mid = ((lr + rr) ** 2 + (li + ri) ** 2) / 4;
      const side = ((lr - rr) ** 2 + (li - ri) ** 2) / 4;
      const keep = Math.max(0, 1 - side / (mid + 1e-12));
      const p = mid * keep * keep;
      power[k] = p;
      total += p;
      const hz = k * BIN;
      if (hz >= 150 && hz <= 4000) voiceBand += p;
      if (p > power[top]) top = k;
    }
    power[0] = 0;
    const db = 10 * Math.log10(voiceBand / (WINDOW * WINDOW * 0.0625) + 1e-12);
    const lips = this.#lips.read(power, db >= QUIET);
    if (!lips) return { db, voice: 0, voicing: 0, pitch: 0, vowels: null, sure: 0, closed: 0 };
    const { voicing, pitch } = this.#pitch();
    let tone = 0;
    for (let k = Math.max(1, top - 2); k <= Math.min(SIZE / 2, top + 2); k += 1) tone += power[k];
    const beep = top * BIN > 500 && tone / total > 0.97; // 提示音只有一个频率，人声不会
    const voice = beep ? 0 : ramp(voicing, 0.45, 0.65) * ramp(voiceBand / total, 0.4, 0.6) * ramp(lips.silent, 0.8, 0.5);
    return { db, voice, voicing, pitch, vowels: lips.vowels, sure: lips.sure, closed: lips.closed };
  }

  #pitch() {
    const re = this.#re;
    const im = this.#im;
    const power = this.#power;
    im.fill(0);
    re[0] = 0;
    for (let k = 1; k <= SIZE / 2; k += 1) {
      const p = k * BIN < 1800 && k * BIN > 60 ? power[k] : 0;
      re[k] = p;
      re[SIZE - k] = p;
    }
    fft(re, im); // 功率谱对称，正反变换只差一个系数
    const zero = re[0] / windowCorr[0] || 1e-12;
    const at = (lag) => re[lag] / windowCorr[lag] / zero;
    let best = 0;
    for (let lag = 16; lag < 230; lag += 1) best = Math.max(best, at(lag));
    // 取第一个接近最高的峰，避免把两个周期当成一个
    for (let lag = 16; lag < 230; lag += 1) {
      const v = at(lag);
      if (v >= best * 0.88 && v >= at(lag - 1) && v >= at(lag + 1)) return { voicing: Math.min(1, v), pitch: RATE / lag };
    }
    return { voicing: 0, pitch: 0 };
  }
}
