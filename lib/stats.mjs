// 导出日志用：最近两分钟每一秒的音量和嘴形概况。只有这些数字，不含声音本身。
const KEEP_SECONDS = 120;

export class SoundStats {
  #rows = [];

  #row(now) {
    const second = Math.floor(now / 1000);
    let row = this.#rows.at(-1);
    if (row?.second !== second) {
      row = { second, packets: 0, frames: 0, db: -120, speaking: 0, open: 0, vowels: {}, gaps: 0 };
      this.#rows.push(row);
      if (this.#rows.length > KEEP_SECONDS) this.#rows.shift();
    }
    return row;
  }

  audio(now = Date.now()) { this.#row(now).packets += 1; }

  gap(now = Date.now()) { this.#row(now).gaps += 1; }

  live(mouth, now = Date.now()) {
    const row = this.#row(now);
    row.frames += 1;
    row.db = Math.max(row.db, mouth.db);
    row.open = Math.max(row.open, mouth.open);
    if (!mouth.speaking) return;
    row.speaking += 1;
    for (const [v, p] of Object.entries(mouth.vowels ?? {})) row.vowels[v] = (row.vowels[v] ?? 0) + p;
  }

  /** 每行一秒：时间、收到几包、最大音量、说话占比、嘴张到多大、最像哪个韵母、系统报告声音断了几次 */
  table() {
    const lines = this.#rows.map((r) => [
      new Date(r.second * 1000).toTimeString().slice(0, 8), r.packets, r.db.toFixed(0),
      `${Math.round((100 * r.speaking) / Math.max(1, r.frames))}%`, r.open.toFixed(2),
      Object.entries(r.vowels).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '-',
      r.gaps,
    ].join('\t'));
    return ['time\tpackets\tmax dB\tspeaking\topen\tvowel\tgaps', ...lines].join('\n');
  }
}
