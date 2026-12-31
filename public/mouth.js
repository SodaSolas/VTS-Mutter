// 界面上的那张嘴：用线条画出口型，按识别出的韵母变。只负责画，不影响发给 VTube Studio 的数值。
// 坐标以双唇闭合时的中点为原点，y 向下。张嘴主要靠下唇跟着下巴走，上唇只动一点，和真人一样。
const EASE_MS = 22; // 数据每秒约 40 次，屏幕刷新更快，补一点过渡
const HALF_WIDTH = 50;

// gap: 张开幅度再乘几倍；width: 嘴宽是平时的几倍；lift: 嘴角上提多少；round: 开口有多圆
const REST = { gap: 1, width: 1, lift: 0, round: 0 };
const POSE = {
  a: { gap: 1, width: 0.94, lift: -3, round: 0.35 },
  e: { gap: 0.9, width: 1.03, lift: 0, round: 0.1 },
  ie: { gap: 0.8, width: 1.14, lift: 3, round: 0 },
  i: { gap: 0.62, width: 1.26, lift: 5, round: 0 },
  o: { gap: 1, width: 0.56, lift: 0, round: 0.95 },
  u: { gap: 0.95, width: 0.32, lift: 0, round: 1 },
  v: { gap: 0.9, width: 0.38, lift: 0, round: 0.9 },
};

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const mix = (a, b, t) => a + (b - a) * t;
const pt = (x, y) => `${x.toFixed(2)} ${y.toFixed(2)}`;

/** 由张开幅度和口型算出线条：lips 是开口的轮廓，闭上时合成一条线；chin 是下唇下面那一小笔 */
function outline({ open: wanted, gap, width, lift, round }) {
  const open = wanted * gap;
  const w = HALF_WIDTH * width;
  const shut = 1 - clamp(open * 6);
  const corner = open * mix(11, 17, round) - mix(lift, 4, shut); // 闭着时嘴角微微上扬，不板着脸
  const top = -open * 9;
  const bottom = open * 46;
  const bend = 0.8 + 0.2 * round;
  const rise = 0.72 - 0.14 * round;
  // 左右对称，从 dir 一侧的嘴角画到另一侧
  const edge = (dir, y, mx) => `C${pt(dir * w * bend, mix(corner, y, rise))} ${pt(dir * w * mx, y)} ${pt(0, y)}C${pt(-dir * w * mx, y)} ${pt(-dir * w * bend, mix(corner, y, rise))} ${pt(-dir * w, corner)}`;
  const under = bottom + 13;
  const half = 13 * mix(1, width, 0.6);
  return {
    lips: `M${pt(-w, corner)}${edge(-1, top, 0.4 + 0.14 * round)}${edge(1, bottom, 0.4 + 0.14 * round)}Z`,
    chin: `M${pt(-half, under)}Q${pt(0, under + 4)} ${pt(half, under)}`,
  };
}

/** 把 svg 变成一张嘴，返回每帧调用的函数。round 是“嘴角变化”那一项设置 */
export function createMouth(svg) {
  svg.innerHTML = '<path class="lips"/><path class="chin"/>';
  const [lips, chin] = svg.children;
  const now = { open: 0, ...REST };
  let last = 0;
  let drawn = '';

  return function draw({ open, level = 0, weight, vowels }, round, time) {
    const ease = 1 - Math.exp(-(time - last) / EASE_MS);
    last = time;
    const amount = clamp(level * 3) * weight * clamp(round / 0.55); // 停顿时回到自然的嘴形
    now.open = mix(now.open, open * weight, ease);
    for (const key of Object.keys(REST)) {
      let pose = 0;
      let sum = 0;
      for (const [v, shape] of Object.entries(POSE)) { pose += (vowels?.[v] ?? 0) * shape[key]; sum += vowels?.[v] ?? 0; }
      const want = sum > 0.01 ? mix(REST[key], pose / sum, amount) : REST[key];
      now[key] = mix(now[key], want, ease);
    }
    const o = outline(now);
    if (o.lips === drawn) return; // 没变就不重画
    drawn = o.lips;
    lips.setAttribute('d', o.lips);
    chin.setAttribute('d', o.chin);
  };
}
