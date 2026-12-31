// 排查问题用的日志：平时写进 data/log.txt，用户导出后发给作者看。两个项目用同一份，改动时一起改。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_BYTES = 512 * 1024; // 超过就改名成 log.old.txt，最多留两份
const MAX_LINE = 4000;
const FLUSH_MS = 1000;

const two = (n) => String(n).padStart(2, '0');
export const stamp = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;

/** 去掉 Windows 用户名（报错里的路径会带上它）和另外指定的内容，例如授权令牌 */
export function scrub(text, secrets = []) {
  let out = String(text).replace(/([\\/]Users[\\/]+)[^\\/"'<>|:*?\r\n]+/gi, '$1***');
  for (const secret of secrets) if (secret) out = out.replaceAll(secret, '***');
  return out;
}

export class Log {
  #waiting = [];
  #last = '';
  #repeats = 0;
  #seen = new Map();
  #timer = null;

  constructor(dir, { maxBytes = MAX_BYTES } = {}) {
    this.file = path.join(dir, 'log.txt');
    this.old = path.join(dir, 'log.old.txt');
    this.maxBytes = maxBytes;
  }

  /** 连着重复的只记一条和次数，免得每隔几秒重试一次就把有用的挤掉 */
  write(kind, text = '') {
    const line = scrub(`${kind} ${text}`.trim().replace(/\s*\r?\n\s*/g, ' | ')).slice(0, MAX_LINE);
    if (line === this.#last) { this.#repeats += 1; return; }
    this.#endRepeats();
    this.#last = line;
    this.#waiting.push(`${stamp()} ${line}`);
    this.#timer ??= setTimeout(() => this.flush(), FLUSH_MS).unref();
  }

  /** 状态类的：和这一类上次记的一样就不记 */
  change(kind, text) {
    if (this.#seen.get(kind) === text) return;
    this.#seen.set(kind, text);
    this.write(kind, text);
  }

  #endRepeats() {
    if (this.#repeats) this.#waiting.push(`${stamp()} (x${this.#repeats} more) ${this.#last}`);
    this.#repeats = 0;
  }

  /** 写不进去（磁盘满、被占用）就算了，不能影响插件本身 */
  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.#waiting.length) return;
    const text = `${this.#waiting.join('\n')}\n`;
    this.#waiting = [];
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      if ((fs.statSync(this.file, { throwIfNoEntry: false })?.size ?? 0) > this.maxBytes) fs.renameSync(this.file, this.old);
      fs.appendFileSync(this.file, text);
    } catch { /* 同上 */ }
  }

  /** 程序崩溃或退出前把没写的写完 */
  watch() {
    process.on('uncaughtExceptionMonitor', (err) => this.write('crash', err?.stack ?? err));
    process.on('exit', () => { this.#endRepeats(); this.flush(); });
  }

  read() {
    this.#endRepeats();
    this.#last = '';
    this.flush();
    return [this.old, this.file].map((f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } }).join('');
  }
}

/** sections：[标题, 内容]，内容可以是文字，也可以是任何能转成 JSON 的东西 */
export function report({ name, version, log, secrets, sections }) {
  const system = {
    exported: `${stamp()} UTC${-new Date().getTimezoneOffset() / 60 >= 0 ? '+' : ''}${-new Date().getTimezoneOffset() / 60}`,
    windows: `${os.version()} ${os.release()} ${os.arch()}`,
    node: process.version,
    cpu: `${os.cpus()[0]?.model.trim()} x${os.cpus().length}`,
    memoryGB: Math.round(os.totalmem() / 2 ** 30),
    language: Intl.DateTimeFormat().resolvedOptions().locale,
    upMinutes: Math.round(process.uptime() / 60),
  };
  const body = [['system', system], ...sections, ['log', log.read()]]
    .map(([title, content]) => `==== ${title} ====\n${typeof content === 'string' ? content : JSON.stringify(content, null, 1)}`);
  return scrub([`${name} ${version}`, ...body].join('\n\n'), secrets);
}
