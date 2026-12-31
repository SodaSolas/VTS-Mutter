// 设置和授权令牌，存在 data/ 里。
import fs from 'node:fs';
import path from 'node:path';
import { validBias } from '../public/profile.js';

const number = (x, lo, hi, fallback) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fallback);
const text = (x) => (typeof x === 'string' ? x.slice(0, 1000) : '');

function sanitizeSource(s) {
  if (s?.kind === 'app' && text(s.exe)) return { kind: 'app', exe: text(s.exe), name: text(s.name), title: text(s.title) };
  if (s?.kind === 'mic') return { kind: 'mic', id: text(s.id), name: text(s.name) };
  if (s?.kind === 'system') return { kind: 'system' };
  return null;
}

export function sanitizeConfig(c = {}) {
  const bias = validBias(c.profile?.bias);
  const key = text(c.profile?.key);
  return {
    lang: c.lang === 'en' ? 'en' : 'zh',
    guided: c.guided === true,
    checkUpdates: c.checkUpdates !== false,
    profile: key && bias ? { key, bias, enabled: c.profile.enabled !== false } : null,
    port: Math.round(number(c.port, 1, 65535, 8001)),
    enabled: c.enabled !== false,
    source: sanitizeSource(c.source),
    strength: number(c.strength, 0.3, 2, 1),
    round: number(c.round, 0, 1, 0.6),
    calibration: number(c.calibration, 0, 1, 0),
    pace: c.pace === 'quick' ? 'quick' : 'steady',
    gate: number(c.gate, -80, -20, -55),
  };
}

/** 第一次打开时跟着系统走，之后以用户选的为准。以前的版本只有中文，升级上来的保持中文。 */
const firstConfig = () => sanitizeConfig({ lang: Intl.DateTimeFormat().resolvedOptions().locale.startsWith('zh') ? 'zh' : 'en' });

export class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }

  #read(file) {
    try {
      return fs.readFileSync(path.join(this.dir, file), 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  // 先写临时文件再改名，中途断电也不会留下半个文件
  #write(file, content) {
    const target = path.join(this.dir, file);
    fs.writeFileSync(`${target}.tmp`, content);
    fs.renameSync(`${target}.tmp`, target);
  }

  loadConfig() {
    const raw = this.#read('config.json');
    if (raw === null) return firstConfig();
    try {
      return sanitizeConfig(JSON.parse(raw));
    } catch {
      this.#write('config.broken.json', raw); // 留一份，方便用户自己找回
      return firstConfig();
    }
  }

  saveConfig(config) { this.#write('config.json', JSON.stringify(config, null, 2)); }
  loadToken() { return this.#read('token.txt')?.trim() || null; }
  saveToken(token) { this.#write('token.txt', token ?? ''); }
}
