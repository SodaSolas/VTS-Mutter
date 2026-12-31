// 极简 WebSocket 客户端，只支持文本消息，不协商压缩。
//
// 不用 Node 自带的 WebSocket：它总是启用 permessage-deflate 且无法关闭，而 VTube Studio
// 的每条压缩消息都是独立收尾的 deflate 流，Node 22 从第二条消息起会解出空字符串。
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const HANDSHAKE_TIMEOUT_MS = 5000;
const MAX_MESSAGE = 32 * 1024 * 1024;

function encode(opcode, payload) {
  const n = payload.length;
  const ext = n < 126 ? 0 : n < 65536 ? 2 : 8;
  const out = Buffer.alloc(2 + ext + 4 + n);
  out[0] = 0x80 | opcode;
  out[1] = 0x80 | (ext === 0 ? n : ext === 2 ? 126 : 127);
  if (ext === 2) out.writeUInt16BE(n, 2);
  if (ext === 8) out.writeBigUInt64BE(BigInt(n), 2);
  const mask = randomBytes(4);
  mask.copy(out, 2 + ext);
  for (let i = 0; i < n; i += 1) out[6 + ext + i] = payload[i] ^ mask[i & 3];
  return out;
}

export class WsClient {
  onopen = () => {};
  onmessage = () => {};
  onclose = () => {};
  isOpen = false;
  #socket = null;
  #request;
  #closed = false;
  #buffer = Buffer.alloc(0);
  #parts = [];

  constructor(url) {
    const { hostname, port } = new URL(url);
    const key = randomBytes(16).toString('base64');
    this.#request = http.request({
      hostname, port, path: '/', timeout: HANDSHAKE_TIMEOUT_MS,
      headers: {
        Connection: 'Upgrade', Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key,
      },
    });
    this.#request.on('timeout', () => this.close());
    this.#request.on('error', () => this.close());
    this.#request.on('response', () => this.close()); // 对方不是 WebSocket 服务
    this.#request.on('upgrade', (res, socket, head) => {
      const expected = createHash('sha1').update(key + GUID).digest('base64');
      this.#socket = socket;
      socket.on('error', () => this.close());
      socket.on('close', () => this.close());
      if (this.#closed || res.headers['sec-websocket-accept'] !== expected) { this.close(); return; }
      socket.setTimeout(0);
      socket.setNoDelay(true);
      this.isOpen = true;
      this.onopen();
      socket.on('data', (chunk) => this.#onData(chunk));
      if (head.length) this.#onData(head);
    });
    this.#request.end();
  }

  send(text) {
    if (this.isOpen) this.#socket.write(encode(1, Buffer.from(text)));
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    if (this.isOpen && this.#socket.writable) this.#socket.end(encode(8, Buffer.alloc(0)));
    else this.#socket?.destroy();
    this.isOpen = false;
    this.#request.destroy();
    // 异步通知，避免在构造函数或 send 的调用栈里触发回调
    queueMicrotask(() => this.onclose());
  }

  #onData(chunk) {
    this.#buffer = this.#buffer.length ? Buffer.concat([this.#buffer, chunk]) : chunk;
    while (!this.#closed && this.#buffer.length >= 2) {
      const b = this.#buffer;
      let len = b[1] & 0x7f;
      let at = 2;
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2); at = 4;
      } else if (len === 127) {
        if (b.length < 10) return;
        len = Number(b.readBigUInt64BE(2)); at = 10;
      }
      if (len > MAX_MESSAGE) { this.close(); return; }
      if (b.length < at + len) return;
      this.#buffer = b.subarray(at + len);
      this.#onFrame(b[0], b.subarray(at, at + len));
    }
  }

  #onFrame(first, payload) {
    const opcode = first & 0x0f;
    if (opcode === 8) { this.close(); return; }
    if (opcode === 9) { this.#socket.write(encode(10, payload)); return; }
    if (opcode > 2) return;
    this.#parts.push(payload);
    if (!(first & 0x80)) return; // 还有后续分片
    const text = Buffer.concat(this.#parts).toString('utf8');
    this.#parts = [];
    this.onmessage(text);
  }
}
