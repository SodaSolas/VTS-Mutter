// 自动更新：查 GitHub 的最新发布，下载并核对 SHA-256。怎么安装由调用方的 install 决定。
// 不依赖项目里的其他文件。VTS-Mutter 用的是同一份，改动时两边一起改。
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

const FIRST_CHECK_MS = 5000;
const CHECK_EVERY_MS = 12 * 3600_000;
const STALL_MS = 20_000; // 这么久没有收到任何数据就算断了
const MAX_JSON = 2 * 1024 * 1024;

const numbers = (v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v ?? '')?.slice(1).map(Number);
export function isNewer(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

/** 注册表里的 ProxyServer 有两种写法：host:port，或 http=host:port;https=host:port */
export function parseProxy(text) {
  const entries = (text ?? '').split(';').map((s) => s.trim()).filter(Boolean);
  const pick = entries.find((s) => /^https=/i.test(s)) ?? entries.find((s) => !s.includes('='));
  const host = pick?.replace(/^https=/i, '').replace(/^http:\/\//i, '');
  return host && !host.includes('://') ? `http://${host}` : null;
}

/** Node 不会自己用 Windows 的系统代理，而不少人要靠它才连得上 GitHub。 */
async function systemProxy() {
  if (process.platform !== 'win32') return null;
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  const read = (name) => new Promise((resolve) => {
    execFile('reg.exe', ['query', key, '/v', name], { windowsHide: true }, (err, out) => {
      resolve(err ? null : /REG_\w+\s+(.*?)\s*$/m.exec(out)?.[1] ?? null);
    });
  });
  const [enabled, server] = await Promise.all([read('ProxyEnable'), read('ProxyServer')]);
  return Number(enabled) ? parseProxy(server) : null;
}

/** GET，跟随跳转，把内容一块块交给 onChunk。 */
async function get(url, { proxy, headers, onChunk }) {
  for (let hop = 0; hop < 6; hop++) {
    const secure = url.startsWith('https:');
    const lib = secure ? https : http;
    const agent = new lib.Agent(proxy ? { proxyEnv: { HTTP_PROXY: proxy, HTTPS_PROXY: proxy } } : {});
    const stall = new AbortController();
    let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stall.abort(), STALL_MS); };
    alive();
    try {
      const res = await new Promise((resolve, reject) => {
        lib.get(url, { agent, headers, signal: stall.signal }, resolve).on('error', reject);
      });
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        res.resume();
        const next = new URL(res.headers.location, url).href;
        if (secure && !next.startsWith('https:')) throw new Error('下载地址跳到了不加密的网址，已停止');
        url = next;
        continue;
      }
      if (res.statusCode !== 200) {
        res.resume();
        throw Object.assign(new Error(`GitHub 返回了 ${res.statusCode}`), { status: res.statusCode });
      }
      for await (const chunk of res) { alive(); await onChunk(chunk); }
      return;
    } catch (err) {
      if (stall.signal.aborted) throw new Error('连接 GitHub 超时，检查一下网络或代理', { cause: err });
      throw err;
    } finally {
      clearTimeout(timer);
      agent.destroy();
    }
  }
  throw new Error('下载地址跳转次数太多，已停止');
}

/** 给人看的原因。系统错误的原文是英文代号，没有帮助。 */
function explain(err) {
  if (err.status === 403 || err.status === 429) return '查得太频繁，GitHub 要求过一会儿再试';
  if (err.status === 404) return '没有找到发布的版本';
  if (err.code === 'ENOSPC') return '磁盘空间不够';
  if (['EACCES', 'EPERM', 'EBUSY'].includes(err.code)) return '文件写不进去，可能被杀毒软件占用了';
  if (err.code) return '连不上 GitHub，检查一下网络或代理';
  return err instanceof SyntaxError ? 'GitHub 返回的内容不对' : err.message;
}

/**
 * 状态放在 state 里，每次变化发出 change：
 * { version, phase: idle | checking | downloading | installing, latest, page, progress, error, canInstall }
 * latest 为 null 表示没有查到更新的版本。
 */
export class Updater extends EventEmitter {
  #release = null;
  #timers = [];

  /**
   * @param {object} o
   * @param {string} o.repo 例如 SodaSolas/VTS-Fidget
   * @param {string} o.version 当前版本
   * @param {string} o.dir 下载到哪个目录。归更新专用，会被整个清空
   * @param {(version: string) => string} o.assetName 要下载的文件名
   * @param {((file: string) => Promise<void>) | null} [o.install] 装好后进程通常已经被关掉；没装成就抛错。null 表示只提醒
   * @param {() => boolean} [o.enabled] 是否允许自动检查
   * @param {string | null} [o.error] 上一次更新没装成、又被重新打开时，说明原因
   */
  constructor({ repo, version, dir, assetName, install = null, enabled = () => true, error = null,
    api = 'https://api.github.com', site = 'https://github.com', proxy = systemProxy }) {
    super();
    Object.assign(this, { repo, dir, assetName, install, enabled, api, site, proxy });
    this.state = {
      version, phase: 'idle', latest: null, page: `${site}/${repo}/releases/latest`,
      progress: 0, error, canInstall: Boolean(install),
    };
  }

  #set(patch) {
    Object.assign(this.state, patch);
    this.emit('change', this.state);
  }

  #clean() {
    fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 });
  }

  start() {
    const auto = () => {
      // 清掉上次更新留下的安装包。刚装完时它可能还没退出，删不掉就等下一次
      if (this.state.phase === 'idle') try { this.#clean(); } catch { /* 同上 */ }
      if (this.enabled()) this.check({ quiet: true });
    };
    this.#timers = [setTimeout(auto, FIRST_CHECK_MS), setInterval(auto, CHECK_EVERY_MS)];
    for (const t of this.#timers) t.unref();
  }

  stop() {
    for (const t of this.#timers) clearTimeout(t);
  }

  /** quiet：自动检查用，连不上就算了，不打扰人。 */
  async check({ quiet = false } = {}) {
    if (this.state.phase !== 'idle') return;
    this.#set({ phase: 'checking', error: quiet ? this.state.error : null });
    try {
      const chunks = [];
      let size = 0;
      await get(`${this.api}/repos/${this.repo}/releases/latest`, {
        proxy: await this.proxy(),
        headers: { 'user-agent': this.repo.split('/')[1], accept: 'application/vnd.github+json' },
        onChunk: (chunk) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size > MAX_JSON) throw new Error('GitHub 返回的内容不对');
        },
      });
      const { tag_name: tag, assets = [] } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const latest = isNewer(tag, this.state.version) ? tag.replace(/^v/, '') : null;
      const asset = latest && assets.find((a) => a.name === this.assetName(latest));
      if (!asset) { // 没有新版，或者新版刚建好、文件还没传上去
        this.#release = null;
        this.#set({ phase: 'idle', latest: null, error: null });
        return;
      }
      this.#release = {
        name: asset.name, size: asset.size, url: asset.browser_download_url,
        sha256: /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? '')?.[1],
      };
      this.#set({ phase: 'idle', latest, page: `${this.site}/${this.repo}/releases/tag/${tag}`, error: quiet ? this.state.error : null });
    } catch (err) {
      this.#set({ phase: 'idle', error: quiet ? this.state.error : explain(err) });
    }
  }

  /** 下载、核对、安装。装成功时这个进程一般活不到返回。 */
  async apply() {
    const release = this.#release;
    if (this.state.phase !== 'idle' || !release || !this.install) return;
    this.#set({ phase: 'downloading', progress: 0, error: null });
    let error = null;
    try {
      const file = await this.#download(release);
      this.#set({ phase: 'installing' });
      await this.install(file);
    } catch (err) {
      error = explain(err);
      try { this.#clean(); } catch { /* 下次启动再清 */ }
    }
    this.#set({ phase: 'idle', error });
  }

  async #download({ name, size, url, sha256 }) {
    if (!url?.startsWith(`${this.site}/${this.repo}/releases/download/`)) throw new Error('下载地址不对，已停止');
    if (!sha256) throw new Error('这个版本没有校验值，请到下载页手动更新');
    this.#clean();
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, name);
    const out = await fs.promises.open(file, 'wx');
    const hash = createHash('sha256');
    const mismatch = () => new Error('下载的文件和发布的不一致，已经删掉，请再试一次');
    let got = 0;
    try {
      await get(url, {
        proxy: await this.proxy(),
        headers: { 'user-agent': this.repo.split('/')[1] },
        onChunk: async (chunk) => {
          got += chunk.length;
          if (got > size) throw mismatch();
          hash.update(chunk);
          await out.writeFile(chunk);
          const progress = Math.floor(got / size * 100);
          if (progress !== this.state.progress) this.#set({ progress });
        },
      });
    } finally {
      await out.close();
    }
    if (got !== size || hash.digest('hex') !== sha256) throw mismatch();
    return file;
  }
}
