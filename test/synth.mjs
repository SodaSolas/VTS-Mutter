// 合成测试用的声音：带共振峰的元音、噪声、鼓点、和弦。返回 16000 Hz 双声道交错数据。
const RATE = 16000;

export const FORMANTS = {
  male: { a: [880, 1270, 2650], i: [320, 2300, 3050], u: [360, 700, 2550], e: [490, 1110, 2600], o: [510, 840, 2600], v: [320, 2040, 2400] },
  female: { a: [1040, 1450, 2950], i: [330, 2880, 3600], u: [420, 810, 2950], e: [680, 1400, 3000], o: [700, 1040, 3000], v: [350, 2450, 2850] },
};

let seed = 1;
const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };

const stereo = (seconds, fn) => {
  const out = new Float32Array(Math.round(seconds * RATE) * 2);
  for (let i = 0; i < out.length / 2; i += 1) {
    const v = fn(i / RATE);
    out[i * 2] = Array.isArray(v) ? v[0] : v;
    out[i * 2 + 1] = Array.isArray(v) ? v[1] : v;
  }
  return out;
};

export function vowel(name, { voice = 'female', seconds = 0.4, level = 0.2 } = {}) {
  const bands = [...FORMANTS[voice][name], 3700, 4700];
  const base = voice === 'male' ? 125 : 215;
  const state = bands.map(() => [0, 0]);
  let phase = 0;
  let smooth = 0;
  const raw = stereo(seconds, (t) => {
    phase += (base * (1 + 0.03 * Math.sin(t * 30))) / RATE;
    const pulse = phase >= 1 ? 1 : 0;
    phase %= 1;
    smooth = 0.9 * smooth + pulse; // 声带脉冲，高频逐渐减弱
    let x = smooth;
    bands.forEach((f, i) => {
      const r = Math.exp((-Math.PI * (70 + i * 40)) / RATE);
      const c = 2 * r * Math.cos((2 * Math.PI * f) / RATE);
      const y = (1 - c + r * r) * x + c * state[i][0] - r * r * state[i][1];
      state[i][1] = state[i][0];
      state[i][0] = y;
      x = y;
    });
    return x;
  });
  const peak = raw.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9);
  const n = raw.length;
  return raw.map((v, i) => (v / peak) * level * Math.min(1, i / 640, (n - i) / 640));
}

export const silence = (seconds) => stereo(seconds, () => 0);
export const hiss = (seconds, level = 0.1) => stereo(seconds, () => noise() * level);
export const beep = (seconds) => stereo(seconds, (t) => 0.2 * Math.sin(2 * Math.PI * 880 * t));
export const typing = (seconds) => stereo(seconds, (t) => (t % 0.18 < 0.012 ? noise() * 0.4 * Math.exp(-(t % 0.18) * 400) : 0));
export const drums = (seconds) => stereo(seconds, (t) => {
  const kick = t % 0.5;
  return 0.5 * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-kick * 40)) * kick) * Math.exp(-kick * 12)
    + noise() * 0.3 * Math.exp(-((t + 0.25) % 0.5) * 25);
});

/** 左右两边各弹一半音的伴奏，像立体声混音里的吉他和键盘 */
export const sideChords = (seconds, level = 0.05) => stereo(seconds, (t) => {
  const chord = [[262, 330], [220, 330], [175, 262], [196, 294]][Math.floor(t / 0.75) % 4];
  return chord.map((f) => [1, 2, 3, 4, 5, 6].reduce((s, k) => s + Math.sin(2 * Math.PI * f * k * t) / k, 0) * level);
});

export function join(...parts) {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
export const mix = (a, b) => a.map((v, i) => v + (b[i] ?? 0));

/** 假的声音来源，接口与 lib/capture.mjs 的 Capture 相同，循环播放给定的声音。 */
export async function fakeCapture(sound, apps) {
  const { EventEmitter } = await import('node:events');
  return new class extends EventEmitter {
    state = { state: 'idle', detail: '' };
    #timer;
    async list() { return { apps, mics: [] }; }
    use(source) {
      clearInterval(this.#timer);
      this.state = { state: source ? 'capturing' : 'idle', detail: '' };
      this.emit('state', this.state);
      if (!source) return;
      const began = performance.now();
      let sent = 0;
      this.#timer = setInterval(() => {
        const due = Math.floor((performance.now() - began) * 16) * 2;
        while (sent < due) {
          const at = sent % sound.length;
          const part = sound.slice(at, Math.min(sound.length, at + due - sent));
          sent += part.length;
          this.emit('audio', part);
        }
      }, 10);
    }
    stop() { this.use(null); }
  }();
}
