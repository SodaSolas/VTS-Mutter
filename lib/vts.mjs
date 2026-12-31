// VTube Studio Public API 客户端：连接、认证、断线重连、请求/响应配对。
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { WsClient } from './ws-client.mjs';

const PLUGIN = { pluginName: 'VTS-Mutter', pluginDeveloper: 'Saisaki' };
const RECONNECT_MS = 3000;
const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;

export const ERR = {
  NOT_AUTHENTICATED: 8,
  TOKEN_DENIED: 50,
  PARAMETER_TAKEN: 454,
};

export class VtsError extends Error {
  constructor(message, errorID = null) {
    super(message);
    this.errorID = errorID;
  }
}

/**
 * state: offline | connecting | approval（等用户在 VTS 里点允许）| ready | denied
 */
export class VtsClient extends EventEmitter {
  state = 'offline';
  #ws = null;
  #pending = new Map();
  #timer = null;
  #stopped = true;

  /** @param {{getUrl: () => string, loadToken: () => string|null, saveToken: (t: string|null) => void}} opts */
  constructor(opts) {
    super();
    this.opts = opts;
  }

  start() {
    this.#stopped = false;
    this.#connect();
  }

  stop() {
    this.#stopped = true;
    this.#teardown();
    this.#setState('offline');
  }

  reconnect() {
    this.#teardown();
    this.start();
  }

  request(messageType, data = {}, timeoutMs = 5000) {
    const ws = this.#ws;
    if (!ws?.isOpen) return Promise.reject(new VtsError('未连接到 VTube Studio'));
    const requestID = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(requestID);
        reject(new VtsError(`${messageType} 超时`));
      }, timeoutMs);
      this.#pending.set(requestID, { resolve, reject, timer });
      ws.send(JSON.stringify({
        apiName: 'VTubeStudioPublicAPI', apiVersion: '1.0', requestID, messageType, data,
      }));
    });
  }

  #setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.emit('state', s);
  }

  #teardown() {
    clearTimeout(this.#timer);
    const ws = this.#ws;
    this.#ws = null; // 先置空，旧连接后续的回调都会被忽略
    ws?.close();
    for (const p of this.#pending.values()) {
      clearTimeout(p.timer);
      p.reject(new VtsError('连接已断开'));
    }
    this.#pending.clear();
  }

  #connect() {
    this.#setState('connecting');
    let ws;
    try {
      ws = new WsClient(this.opts.getUrl());
    } catch {
      this.#lost(null);
      return;
    }
    this.#ws = ws;
    ws.onopen = () => {
      this.#authenticate().then(
        () => { if (this.#ws === ws) this.#setState('ready'); },
        (err) => {
          if (this.#ws !== ws) return;
          if (err.errorID === ERR.TOKEN_DENIED) {
            // 用户点了拒绝：别每 3 秒弹一次窗，等用户在界面上手动重连
            this.#teardown();
            this.#setState('denied');
          } else {
            this.emit('problem', `认证失败：${err.message}`);
            this.#lost(ws);
          }
        },
      );
    };
    ws.onmessage = (text) => { if (this.#ws === ws) this.#onMessage(text); };
    ws.onclose = () => this.#lost(ws);
  }

  #lost(ws) {
    if (this.#ws !== ws) return;
    this.#teardown();
    if (this.#stopped) return;
    this.#setState('offline');
    this.#timer = setTimeout(() => this.#connect(), RECONNECT_MS);
  }

  async #authenticate() {
    const saved = this.opts.loadToken();
    if (saved && await this.#login(saved)) return;
    this.#setState('approval');
    const { authenticationToken } = await this.request('AuthenticationTokenRequest', PLUGIN, APPROVAL_TIMEOUT_MS);
    this.opts.saveToken(authenticationToken);
    if (!await this.#login(authenticationToken)) throw new VtsError('新令牌被 VTube Studio 拒绝');
  }

  async #login(authenticationToken) {
    const r = await this.request('AuthenticationRequest', { ...PLUGIN, authenticationToken });
    return r.authenticated === true;
  }

  #onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      this.emit('problem', `收到无法解析的消息（${raw.length} 字符）`);
      return;
    }
    const p = this.#pending.get(msg.requestID);
    if (!p) return;
    this.#pending.delete(msg.requestID);
    clearTimeout(p.timer);
    if (msg.messageType !== 'APIError') {
      p.resolve(msg.data ?? {});
      return;
    }
    p.reject(new VtsError(msg.data?.message ?? '未知错误', msg.data?.errorID ?? null));
    // 使用途中授权被撤销：断开后走一遍重新认证
    if (msg.data?.errorID === ERR.NOT_AUTHENTICATED && this.state === 'ready') this.#lost(this.#ws);
  }
}
