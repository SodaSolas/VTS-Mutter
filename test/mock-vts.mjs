// 模拟 VTube Studio：实现本插件用到的那部分 API，供测试和演示模式使用。
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const LOST_AFTER_MS = 1000;

const DEFAULTS = {
  MouthOpen: [0, 1, 0], MouthSmile: [0, 1, 0.5],
  ...Object.fromEntries(['Volume', 'VolumePlusMouthOpen', 'Frequency', 'FrequencyPlusMouthSmile', 'A', 'I', 'U', 'E', 'O', 'Silence']
    .map((n) => [`Voice${n}`, [0, 1, 0]])),
};

// 真实的 VTS 在客户端支持压缩时，会把每条消息压成一个独立收尾的 deflate 流。
// Node 自带的 WebSocket 从第二条起会解出空内容，这里照样模拟，防止以后换回去。
function encodeFrame(text, compress) {
  const body = compress ? Buffer.concat([deflateRawSync(text), Buffer.from([0])]) : Buffer.from(text);
  let head;
  if (body.length < 126) head = Buffer.from([0x81, body.length]);
  else if (body.length < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x81; head[1] = 126; head.writeUInt16BE(body.length, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(body.length), 2);
  }
  if (compress) head[0] = 0xc1;
  return Buffer.concat([head, body]);
}

/** 从缓冲区取出一个完整的客户端帧；数据不够时返回 null。 */
function decodeFrame(buf) {
  if (buf.length < 2) return null;
  let len = buf[1] & 0x7f;
  let at = 2;
  if (len === 126) { if (buf.length < 4) return null; len = buf.readUInt16BE(2); at = 4; }
  else if (len === 127) { if (buf.length < 10) return null; len = Number(buf.readBigUInt64BE(2)); at = 10; }
  if (buf.length < at + 4 + len) return null;
  const mask = buf.subarray(at, at + 4);
  const body = Buffer.from(buf.subarray(at + 4, at + 4 + len));
  for (let i = 0; i < len; i += 1) body[i] ^= mask[i % 4];
  return { opcode: buf[0] & 0x0f, text: body.toString('utf8'), size: at + 4 + len };
}

class ApiError extends Error {
  constructor(errorID, message) { super(message); this.errorID = errorID; }
}

export class MockVts {
  tokens = new Set();
  deny = false;
  face = true;
  /** 这些参数假装正被另一个插件控制 */
  taken = new Set();
  model = { modelLoaded: true, modelID: 'a'.repeat(32), modelName: '测试模型' };
  tracking = Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, v[2]]));
  injected = new Map();
  /** 收到的动作类请求，按时间顺序：{at, type, data} */
  calls = [];
  #sockets = new Set();

  constructor() {
    this.server = http.createServer((_, res) => res.writeHead(426).end());
    this.server.on('upgrade', (req, socket) => this.#accept(req, socket));
  }

  async listen(port) {
    await new Promise((r) => { this.server.listen(port, '127.0.0.1', r); });
    this.port = this.server.address().port;
    return this;
  }

  dropConnections() { for (const s of this.#sockets) s.destroy(); }

  close() {
    this.dropConnections();
    this.server.close();
  }

  of(type) { return this.calls.filter((c) => c.type === type).map((c) => c.data); }

  value(name) {
    const base = this.tracking[name];
    const inj = this.injected.get(name);
    if (!inj || performance.now() - inj.at > LOST_AFTER_MS) return base;
    return inj.mode === 'add' ? base + inj.value : base * (1 - inj.weight) + inj.value * inj.weight;
  }

  #accept(req, socket) {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + WS_GUID).digest('base64');
    const compress = /permessage-deflate/.test(req.headers['sec-websocket-extensions'] ?? '');
    const extension = compress ? 'Sec-WebSocket-Extensions: permessage-deflate; client_no_context_takeover; server_no_context_takeover\r\n' : '';
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${extension}\r\n`);
    this.#sockets.add(socket);
    socket.on('close', () => this.#sockets.delete(socket));
    socket.on('error', () => {});
    const session = { authed: false };
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (let f = decodeFrame(buf); f; f = decodeFrame(buf)) {
        buf = buf.subarray(f.size);
        if (f.opcode === 8) { socket.end(Buffer.from([0x88, 0])); return; }
        if (f.opcode === 1) socket.write(encodeFrame(this.#reply(JSON.parse(f.text), session), compress));
      }
    });
  }

  #reply(req, session) {
    const base = { apiName: 'VTubeStudioPublicAPI', apiVersion: '1.0', timestamp: Date.now(), requestID: req.requestID };
    try {
      const data = this.#handle(req.messageType, req.data ?? {}, session);
      return JSON.stringify({ ...base, messageType: req.messageType.replace(/Request$/, 'Response'), data });
    } catch (err) {
      return JSON.stringify({ ...base, messageType: 'APIError', data: { errorID: err.errorID ?? 0, message: err.message } });
    }
  }

  #handle(type, d, session) {
    if (type === 'AuthenticationTokenRequest') {
      for (const k of ['pluginName', 'pluginDeveloper']) {
        if (!(d[k]?.length >= 3 && d[k].length <= 32)) throw new ApiError(52, `${k} invalid`);
      }
      if (this.deny) throw new ApiError(50, 'User has denied API access for your plugin.');
      const token = randomUUID();
      this.tokens.add(token);
      return { authenticationToken: token };
    }
    if (type === 'AuthenticationRequest') {
      session.authed = this.tokens.has(d.authenticationToken);
      return { authenticated: session.authed, reason: '' };
    }
    if (!session.authed) throw new ApiError(8, 'Requires authentication');
    if (type === 'InjectParameterDataRequest') {
      this.calls.push({ at: performance.now(), type, data: d });
      if (this.calls.length > 5000) this.calls.splice(0, 2500);
    }

    switch (type) {
      case 'CurrentModelRequest': return this.model;
      case 'FaceFoundRequest': return { found: this.face };
      case 'InjectParameterDataRequest':
        for (const p of d.parameterValues) {
          if (!(p.id in DEFAULTS)) throw new ApiError(453, `Parameter ${p.id} not found`);
          if (this.taken.has(p.id)) throw new ApiError(454, `Parameter ${p.id} is controlled by another plugin`);
          if (p.weight !== undefined && !(p.weight >= 0 && p.weight <= 1)) throw new ApiError(452, 'Weight invalid');
          this.injected.set(p.id, { mode: d.mode, value: p.value, weight: p.weight ?? 1, at: performance.now() });
        }
        return {};
      default: throw new ApiError(4, `Unknown request ${type}`);
    }
  }
}
