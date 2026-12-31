// 判断是不是人在说话：用 Silero VAD 小模型，在本机运行，每 32 毫秒给出一个可能性。
import fs from 'node:fs/promises';
import { channelFill } from './stereo.mjs';

const VENDOR = new URL('../vendor/', import.meta.url);
const CHUNK = 512;          // 模型要求每次 32 毫秒
const CONTEXT = 64;         // 还要带上前一块的最后 4 毫秒
const SPEECH = 0.4;
const MAX_WAITING = 4;      // 电脑忙不过来时丢掉旧的，不越拖越久
const IDLE_CHUNKS = 30;     // 完全没声音约 1 秒后停止计算
const SOFT_PEAK = 0.06;     // 检测器输入的目标峰值，约 -24 dBFS
const MAX_GAIN = 8;

export async function loadVoiceDetector() {
  const ort = await import(new URL('ort.mjs', VENDOR));
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await fs.readFile(new URL('ort.wasm', VENDOR));
  ort.env.wasm.wasmPaths = { mjs: new URL('ort-wasm.mjs', VENDOR).href };
  const session = await ort.InferenceSession.create(new Uint8Array(await fs.readFile(new URL('vad.onnx', VENDOR))), { executionProviders: ['wasm'] });
  return new VoiceDetector(ort, session);
}

class VoiceDetector {
  /** 最近一次的结果：现在有没有人在说话 */
  speech = false;
  #stereo = new Float32Array(CHUNK * 2);
  #chunk = new Float32Array(CHUNK);
  #filled = 0;
  #waiting = [];
  #running = null;
  #silent = 0;
  #turn = 0;

  constructor(ort, session) {
    this.ort = ort;
    this.session = session;
    this.rate = new ort.Tensor('int64', BigInt64Array.of(16000n), []);
    this.#clear();
  }

  #clear() {
    this.speech = false;
    this.state = new this.ort.Tensor('float32', new Float32Array(256), [2, 1, 128]);
    this.context = new Float32Array(CONTEXT);
  }

  /** 换了声音来源，之前听到的不算数。 */
  reset() {
    this.#turn += 1;
    this.#filled = 0;
    this.#silent = 0;
    this.#waiting = [];
    this.#clear();
  }

  /** 喂入双声道交错数据，计算在后台进行。 */
  push(samples) {
    for (let i = 0; i < samples.length; i += 2) {
      this.#stereo[this.#filled * 2] = samples[i];
      this.#stereo[this.#filled * 2 + 1] = samples[i + 1];
      this.#filled += 1;
      if (this.#filled < CHUNK) continue;
      this.#filled = 0;
      const fill = channelFill(this.#stereo);
      let peak = 0;
      for (let j = 0; j < CHUNK; j++) {
        const l = this.#stereo[j * 2];
        const r = this.#stereo[j * 2 + 1];
        this.#chunk[j] = (l + r + fill * (l - r)) / 2;
        peak = Math.max(peak, Math.abs(this.#chunk[j]));
      }
      this.#silent = peak < 1e-5 ? this.#silent + 1 : 0;
      if (this.#silent > IDLE_CHUNKS) {
        // 休眠时只清一次模型记忆，避免把上句话的判断带到下一句。
        if (this.#silent === IDLE_CHUNKS + 1) {
          this.reset();
          this.#silent = IDLE_CHUNKS + 1;
          // 给下一次起音留一块静音上下文。
          this.#waiting.push(new Float32Array(CHUNK));
        }
        continue;
      }
      // 只提升检测器的输入，实际响度和用户设置的门限仍按原始音频计算。
      if (peak > 0 && peak < SOFT_PEAK) {
        const gain = Math.min(MAX_GAIN, SOFT_PEAK / peak);
        for (let j = 0; j < CHUNK; j++) this.#chunk[j] *= gain;
      }
      this.#waiting.push(this.#chunk.slice());
      if (this.#waiting.length > MAX_WAITING) this.#waiting.shift();
    }
    this.#running ??= this.#drain().finally(() => { this.#running = null; });
  }

  /** 等已经喂进去的都算完，测试用。 */
  async settled() { await this.#running; }

  async #drain() {
    while (this.#waiting.length) {
      const turn = this.#turn;
      const chunk = this.#waiting.shift();
      const input = new Float32Array(CONTEXT + CHUNK);
      input.set(this.context);
      input.set(chunk, CONTEXT);
      const out = await this.session.run({ input: new this.ort.Tensor('float32', input, [1, input.length]), state: this.state, sr: this.rate });
      if (turn !== this.#turn) continue;
      this.context = chunk.slice(CHUNK - CONTEXT);
      this.state = out.stateN;
      this.speech = out.output.data[0] > SPEECH;
    }
  }
}
