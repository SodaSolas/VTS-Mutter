// 抓声音：首次使用时编译 native/capture.cs，之后以子进程方式运行它，读标准输出里的声音。
import { EventEmitter } from 'node:events';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'native', 'capture.cs');
const RETRY_MS = 2000;
const TARGET_GONE = 3;
const MAX_EXE_PATH = 240; // .NET 程序的完整路径接近 260 个字符时无法启动

export const SAMPLE_RATE = 16000;
const FRAME_BYTES = 8; // 双声道 32 位浮点

/** 返回可执行文件路径；源码没变就直接用上次编译的结果。 */
export async function buildHelper(dataDir) {
  const source = await fs.readFile(SOURCE);
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
  const file = `capture-${hash}.exe`;
  const dir = path.join(dataDir, file).length <= MAX_EXE_PATH ? dataDir : path.join(os.tmpdir(), 'vts-mutter');
  const exe = path.join(dir, file);
  if (await fs.access(exe).then(() => true, () => false)) return exe;

  const csc = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  // csc 不支持超过 260 个字符的路径，所以在临时目录里编译，再拷过来
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lipsync-'));
  try {
    await fs.writeFile(path.join(tmp, 'capture.cs'), source);
    await run(csc, ['/nologo', '/utf8output', '/optimize', '/platform:x64', '/out:capture.exe', 'capture.cs'], { cwd: tmp, windowsHide: true });
    await fs.mkdir(dir, { recursive: true });
    for (const old of await fs.readdir(dir)) {
      if (/^capture-[0-9a-f]{12}\.exe$/.test(old)) await fs.rm(path.join(dir, old), { force: true }).catch(() => {});
    }
    await fs.copyFile(path.join(tmp, 'capture.exe'), exe);
  } catch (err) {
    throw new Error(`抓声音的小程序没有编译成功：${(err.stdout || err.message).trim()}`);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
  return exe;
}

/** 在列表里找回上次选的应用：先认窗口标题，再认正在出声的，最后认同名进程。 */
export function matchApp(apps, { exe, title }) {
  const same = apps.filter((a) => a.exe.toLowerCase() === exe.toLowerCase());
  return same.find((a) => title && a.title === title)
    ?? same.find((a) => a.audio && a.title) ?? same.find((a) => a.audio) ?? same[0] ?? null;
}

/**
 * 按来源抓声音，应用关掉后等它再次出现，设备断开后自动重试。
 * 事件：audio(Float32Array 双声道交错)、gap(毫秒) 系统说声音中间断了，0 表示不知道缺多少、state({state, detail})、exit({code, message}) 抓声音的程序意外结束时的原话，只进日志
 * state: idle | starting | capturing | waiting（应用没开）| error
 */
export class Capture extends EventEmitter {
  state = { state: 'idle', detail: '' };
  #exe;
  #source = null;
  #child = null;
  #timer = null;
  #turn = 0; // 换来源后，旧流程的回调都作废

  constructor(exe) {
    super();
    this.#exe = exe;
  }

  async list() {
    const { stdout } = await run(this.#exe, ['list'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 10000 });
    return JSON.parse(stdout);
  }

  /** source: null | {kind:'app', exe, title} | {kind:'mic', id} | {kind:'system'} */
  use(source) {
    this.#stopChild();
    this.#source = source;
    if (!source) { this.#set('idle'); return; }
    this.#set('starting');
    this.#start(this.#turn);
  }

  stop() { this.use(null); }

  #set(state, detail = '') {
    if (this.state.state === state && this.state.detail === detail) return;
    this.state = { state, detail };
    this.emit('state', this.state);
  }

  #stopChild() {
    this.#turn += 1;
    clearTimeout(this.#timer);
    this.#child?.kill();
    this.#child = null;
  }

  #retry(turn) {
    this.#timer = setTimeout(() => this.#start(turn), RETRY_MS);
  }

  async #start(turn) {
    const source = this.#source;
    let args;
    if (source.kind === 'app') {
      let app;
      try {
        app = matchApp((await this.list()).apps, source);
      } catch (err) {
        if (turn !== this.#turn) return;
        this.#set('error', err.message);
        this.#retry(turn);
        return;
      }
      if (turn !== this.#turn) return;
      if (!app) { this.#set('waiting'); this.#retry(turn); return; }
      args = ['app', String(app.pid)];
    } else {
      args = source.kind === 'mic' ? ['mic', ...(source.id ? [source.id] : [])] : ['system'];
    }

    const child = spawn(this.#exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.#child = child;
    child.stdin.on('error', () => {});
    let rest = Buffer.alloc(0);
    child.stdout.on('data', (chunk) => {
      if (turn !== this.#turn) return;
      const all = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      const usable = all.length - (all.length % FRAME_BYTES);
      rest = all.subarray(usable);
      // 复制一份，保证按 4 字节对齐
      if (usable) this.emit('audio', new Float32Array(new Uint8Array(all.subarray(0, usable)).buffer));
    });
    let message = '';
    child.stderr.setEncoding('utf8');
    let line = '';
    child.stderr.on('data', (text) => {
      const lines = (line + text).split(/\r?\n/);
      line = lines.pop(); // 最后一行可能还没收全
      for (const l of lines) {
        const gap = l.match(/^gap (\d+)$/);
        if (!gap) message += `${l}\n`;
        if (turn !== this.#turn) continue;
        if (l === 'ready') this.#set('capturing');
        if (gap) this.emit('gap', Number(gap[1]));
      }
    });
    let ended = false;
    const end = (code, detail) => {
      if (ended || turn !== this.#turn) return;
      ended = true;
      this.#child = null;
      this.emit('exit', { code, message: message.trim() });
      if (code === TARGET_GONE) this.#set('waiting');
      else this.#set('error', detail);
      this.#retry(turn);
    };
    child.on('error', (err) => end(null, err.message));
    child.on('close', (code) => { message += line; end(code, explain(message)); });
  }
}

function explain(message) {
  if (/0x80070005/i.test(message)) return '系统不允许访问。麦克风请到 Windows 的“隐私和安全性”里允许桌面应用使用';
  if (/0x80070490/i.test(message)) return '找不到这个设备';
  if (/0x88890004/i.test(message)) return '设备已断开';
  return message.match(/error (.*)/)?.[1] ?? '抓取意外中断';
}
