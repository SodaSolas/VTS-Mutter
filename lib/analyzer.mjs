// 声音分析：每 10 毫秒给出音量、像不像人声、更像哪个韵母。只做计算，不依赖别的模块。
//
// 双声道的歌里人声通常在正中间，先压掉两侧的成分，伴奏会弱一些；单声道不受影响。
// 韵母靠共振峰认：线性预测求出前三个共振峰，再和各韵母的典型值比，看离谁近。每个韵母都备了
// 几种声道长短，对应男女老少，所以不需要逐人校准。

export const HOP = 160;        // 10 毫秒
const WINDOW = 640;            // 40 毫秒，够放下低沉男声的两三个周期
const SIZE = 1024;
const RATE = 16000;
const BIN = RATE / SIZE;
const TOP_BIN = Math.round(5000 / BIN); // 只在 5 kHz 以下找共振峰
const ORDER = 10;

// 每个韵母的共振峰（Hz，按成年男声）。ü 和 ê 是中文需要、五元音口型里没有的。
export const VOWELS = ['a', 'i', 'u', 'e', 'o', 'v', 'ie'];
const FORMANTS = {
  a: [900, 1290, 2700], i: [315, 2300, 3020], u: [365, 710, 2600], e: [510, 1130, 2650],
  o: [530, 850, 2650], v: [320, 2040, 2390], ie: [460, 2070, 2740],
};
const TRACTS = [0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3]; // 声道越短（女声、童声）共振峰越高
const MAX_WIDTH = 600; // 带宽超过这个的不算共振峰
const TARGETS = VOWELS.flatMap((vowel) => TRACTS.map((tract) => ({
  vowel, logs: FORMANTS[vowel].map((hz) => Math.log(hz * tract)),
})));
const SPREAD = [0.13, 0.09, 0.07]; // F1、F2、F3 各自允许的偏差（对数）。ü 和 i 只差在 F3 离 F2 有多近
const LIMIT = [9, 4, 2.5];           // F1 决定嘴张多大，偏得远就不能算同一个韵母
const SHARPNESS = 0.8;             // 越大越容易在几个韵母之间摇摆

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
export const withSpeech = (frame, speech) => ({ ...frame, voice: speech ? ramp(frame.voicing, 0.25, 0.45) : 0 });

export class Analyzer {
  #ring = new Float32Array(WINDOW * 2); // 双声道交错
  #fresh = 0;
  #re = new Float64Array(SIZE);
  #im = new Float64Array(SIZE);
  #power = new Float64Array(SIZE / 2 + 1);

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
    for (let i = 0; i < WINDOW; i += 1) {
      re[i] = this.#ring[i * 2] * window[i];
      im[i] = this.#ring[i * 2 + 1] * window[i];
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
    if (db < -90) return { db, voice: 0, voicing: 0, pitch: 0, vowels: null };
    const { voicing, pitch } = this.#pitch();
    const { vowels, miss } = this.#vowels();
    let tone = 0;
    for (let k = Math.max(1, top - 2); k <= Math.min(SIZE / 2, top + 2); k += 1) tone += power[k];
    const beep = top * BIN > 500 && tone / total > 0.97; // 提示音只有一个频率，人声不会
    const voice = beep ? 0 : ramp(voicing, 0.45, 0.65) * ramp(voiceBand / total, 0.4, 0.6) * ramp(-miss, -5, -3.4);
    return { db, voice, voicing, pitch, vowels };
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

  /** 各韵母的可能性，合计为 1 */
  #vowels() {
    const power = this.#power;
    const r = new Float64Array(ORDER + 1);
    for (let k = 1; k < TOP_BIN; k += 1) {
      // 预加重，补偿人声往高频的自然衰减
      const p = power[k] * (1.94 - 1.94 * cosTable[k]);
      for (let n = 0; n <= ORDER; n += 1) r[n] += p * Math.cos((Math.PI * n * k) / TOP_BIN);
    }
    r[0] *= 1.0005;
    const a = new Float64Array(ORDER + 1);
    a[0] = 1;
    let error = r[0];
    for (let i = 1; i <= ORDER; i += 1) {
      let sum = r[i];
      for (let j = 1; j < i; j += 1) sum += a[j] * r[i - j];
      const k = -sum / error;
      for (let j = 1; j <= i / 2; j += 1) {
        const x = a[j] + k * a[i - j];
        a[i - j] += k * a[j];
        a[j] = x;
      }
      a[i] = k;
      error *= 1 - k * k;
    }
    const formants = resonances(a);
    const nearest = Object.fromEntries(VOWELS.map((v) => [v, Infinity]));
    for (const t of TARGETS) {
      let sum = 0;
      for (let i = 0; i < 3; i += 1) {
        const miss = formants[i] ? Math.abs(Math.log(formants[i]) - t.logs[i]) / SPREAD[i] : 3;
        sum += Math.min(miss, LIMIT[i]) ** 2;
      }
      nearest[t.vowel] = Math.min(nearest[t.vowel], Math.sqrt(sum));
    }
    const best = Math.min(...Object.values(nearest));
    let sum = 0;
    const vowels = {};
    for (const v of VOWELS) sum += vowels[v] = Math.exp(-(nearest[v] - best) / SHARPNESS);
    for (const v of VOWELS) vowels[v] /= sum;
    return { vowels, miss: best };
  }
}

/** 求预测多项式的根，得到各共振峰的频率。直接找包络的峰会漏掉挨得很近的两个。 */
function resonances(a) {
  const re = new Float64Array(ORDER);
  const im = new Float64Array(ORDER);
  for (let i = 0; i < ORDER; i += 1) {
    re[i] = 0.9 * Math.cos((2 * Math.PI * (i + 0.35)) / ORDER);
    im[i] = 0.9 * Math.sin((2 * Math.PI * (i + 0.35)) / ORDER);
  }
  for (let round = 0; round < 60; round += 1) {
    let moved = 0;
    for (let i = 0; i < ORDER; i += 1) {
      let x = 1;
      let y = 0;
      for (let n = 1; n <= ORDER; n += 1) {
        const t = x * re[i] - y * im[i] + a[n];
        y = x * im[i] + y * re[i];
        x = t;
      }
      let u = 1;
      let v = 0;
      for (let j = 0; j < ORDER; j += 1) {
        if (j === i) continue;
        const dx = re[i] - re[j];
        const dy = im[i] - im[j];
        const t = u * dx - v * dy;
        v = u * dy + v * dx;
        u = t;
      }
      const size = u * u + v * v + 1e-30;
      const dx = (x * u + y * v) / size;
      const dy = (y * u - x * v) / size;
      re[i] -= dx;
      im[i] -= dy;
      moved = Math.max(moved, Math.abs(dx) + Math.abs(dy));
    }
    if (moved < 1e-5) break;
  }
  const found = [];
  for (let i = 0; i < ORDER; i += 1) {
    const hz = (Math.atan2(im[i], re[i]) * 5000) / Math.PI;
    const width = (-Math.log(Math.hypot(re[i], im[i])) * 10000) / Math.PI;
    if (hz > 200 && hz < 4500 && width < MAX_WIDTH) found.push(hz);
  }
  return found.sort((p, q) => p - q);
}
