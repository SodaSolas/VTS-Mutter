// 把三段接起来：抓到的声音 → 嘴形 → VTube Studio。
import { EventEmitter } from 'node:events';
import { Analyzer, withSpeech } from './analyzer.mjs';
import { Mouth, PACE, toParameters } from './mouth.mjs';
import { ERR, VtsClient } from './vts.mjs';
import { sourceKey } from '../public/profile.js';

const SEND_EVERY_MS = { steady: 15, quick: 8 };
const MAX_IN_FLIGHT = 4;   // VTube Studio 卡住时不堆积请求
const STALE_MS = 250;      // 这么久没收到声音，就当来源断了
const MODEL_EVERY_MS = 3000;
const FACE_EVERY_MS = 500;

/** 事件：state（连接、来源或模型有变化）、live（最新嘴形） */
export class Runtime extends EventEmitter {
  live = null;
  model = '';
  problem = '';
  #config;
  #analyzer = new Analyzer();
  #mouth = new Mouth();
  #holding = false;   // 现在是否控制着嘴
  #face = false;      // VTube Studio 现在有没有面捕
  #inFlight = 0;
  #lastSend = 0;
  #lastAudio = null;
  #timers = [];

  /** detector：lib/voice.mjs 的人声判断，可以不给 */
  constructor(config, store, capture, detector = null) {
    super();
    this.#config = config;
    this.capture = capture;
    this.detector = detector;
    this.vts = new VtsClient({
      getUrl: () => `ws://127.0.0.1:${this.#config.port}`,
      loadToken: () => store.loadToken(),
      saveToken: (t) => store.saveToken(t),
    });
    this.vts.on('state', (s) => {
      this.#holding = false;
      this.#inFlight = 0;
      this.problem = '';
      if (s === 'ready') { this.#readFace(); this.#readModel(); }
      else this.model = '';
      this.emit('state');
    });
    this.vts.on('problem', (text) => this.#setProblem(text));
    capture.on('state', () => this.emit('state'));
    capture.on('audio', (samples) => this.#onAudio(samples));
  }

  start() {
    this.#configureMouth();
    this.vts.start();
    this.capture.use(this.#config.source);
    this.#timers = [
      setInterval(() => this.#checkGap(performance.now()), 100),
      setInterval(() => this.#readModel(), MODEL_EVERY_MS),
      setInterval(() => this.#readFace(), FACE_EVERY_MS),
    ];
  }

  async stop() {
    this.#timers.forEach(clearInterval);
    this.capture.stop();
    await this.#release();
    this.vts.stop();
  }

  setConfig(next) {
    const before = this.#config;
    this.#config = next;
    this.#configureMouth();
    if (JSON.stringify(before.source) !== JSON.stringify(next.source)) {
      this.#resetAudio();
      this.capture.use(next.source);
    }
    if (!next.enabled) this.#release();
    if (before.port !== next.port) this.vts.reconnect();
  }

  #configureMouth() {
    const { profile, source } = this.#config;
    const bias = profile?.enabled && profile.key === sourceKey(source) ? profile.bias : null;
    this.#mouth.settings = { ...this.#config, bias, pace: PACE[this.#config.pace] };
  }

  #resetAudio() {
    this.#lastAudio = null;
    this.#release();
    this.#analyzer = new Analyzer();
    this.#mouth = new Mouth();
    this.#configureMouth();
    this.detector?.reset();
  }

  #checkGap(now) {
    if (this.#lastAudio !== null && now - this.#lastAudio > STALE_MS) this.#resetAudio();
  }

  #onAudio(samples) {
    const now = performance.now();
    this.#checkGap(now); // 恢复的第一包可能比定时器先到
    this.#lastAudio = now;
    let mouth = null;
    this.detector?.push(samples);
    this.#analyzer.push(samples, (frame) => {
      const judged = this.detector ? withSpeech(frame, this.detector.speech) : frame;
      mouth = { ...this.#mouth.update(judged), db: frame.db };
      // 跟读使用平滑和校准前的概率，剔除低音量、闭唇及不确定的声母。
      if (judged.voice > 0.5 && frame.db > this.#config.gate && frame.sure >= 0.5 && frame.closed < 0.2) {
        mouth.sample = frame.vowels;
      }
    });
    if (!mouth) return;
    this.live = mouth;
    this.emit('live', mouth);
    if (!this.#config.enabled) return;
    if (mouth.weight === 0) { this.#release(); return; }
    if (this.#lastAudio - this.#lastSend < SEND_EVERY_MS[this.#config.pace] || this.#inFlight >= MAX_IN_FLIGHT) return;
    this.#lastSend = this.#lastAudio;
    this.#holding = true;
    this.#inject(toParameters(mouth, this.#face));
  }

  /** 主动松手：只停止发送的话，VTube Studio 会把旧值再保留约一秒，所以最后一帧要是交还或自然的嘴形。 */
  async #release() {
    if (!this.#holding) return;
    this.#holding = false;
    const closed = { open: 0, smile: 0.5, level: 0, weight: 0, vowels: { a: 0, i: 0, u: 0, e: 0, o: 0, v: 0, ie: 0 } };
    this.live = { ...closed, speaking: false, db: -120 };
    this.emit('live', this.live);
    await this.#inject(toParameters(closed, this.#face));
  }

  async #inject(parameterValues) {
    if (this.vts.state !== 'ready') return;
    this.#inFlight += 1;
    try {
      await this.vts.request('InjectParameterDataRequest', { faceFound: false, mode: 'set', parameterValues });
      this.#setProblem('');
    } catch (err) {
      if (this.vts.state !== 'ready') return;
      this.#setProblem(err.errorID === ERR.PARAMETER_TAKEN ? '嘴部参数正被另一个插件控制，先关掉那边' : err.message);
    } finally {
      this.#inFlight = Math.max(0, this.#inFlight - 1);
    }
  }

  async #readFace() {
    if (this.vts.state !== 'ready') return;
    const data = await this.vts.request('FaceFoundRequest').catch(() => null);
    if (data) this.#face = data.found === true;
  }

  async #readModel() {
    if (this.vts.state !== 'ready') return;
    const data = await this.vts.request('CurrentModelRequest').catch(() => null);
    const name = data?.modelLoaded ? data.modelName : '';
    if (!data || name === this.model) return;
    this.model = name;
    this.emit('state');
  }

  #setProblem(text) {
    if (this.problem === text) return;
    this.problem = text;
    this.emit('state');
  }
}
