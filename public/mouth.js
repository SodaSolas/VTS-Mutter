// 界面上的那张嘴：按识别出的韵母画嘴唇。只负责画，不影响发给 VTube Studio 的数值。
// 坐标以双唇闭合时的中点为原点，y 向下。张嘴主要靠下唇跟着下巴走，上唇只动一点，和真人一样。
const EASE_MS = 22; // 数据每秒约 40 次，屏幕刷新更快，补一点过渡
const CREASES = [-0.74, -0.58, -0.43, -0.29, -0.15, 0.02, 0.17, 0.31, 0.46, 0.6, 0.75];

// gap: 张开幅度再乘几倍；width: 嘴宽是平时的几倍；thick: 嘴唇厚度几倍（撅起来显厚，咧开显薄）；lift: 嘴角上提多少；round: 开口有多圆
const REST = { gap: 1, width: 1, thick: 1, lift: 0, round: 0 };
const POSE = {
  a: { gap: 1, width: 0.94, thick: 0.92, lift: -3, round: 0.35 },
  e: { gap: 0.9, width: 1.03, thick: 0.95, lift: 0, round: 0.1 },
  ie: { gap: 0.8, width: 1.14, thick: 0.88, lift: 3, round: 0 },
  i: { gap: 0.62, width: 1.26, thick: 0.8, lift: 5, round: 0 },
  o: { gap: 1, width: 0.64, thick: 1.08, lift: 0, round: 0.95 },
  u: { gap: 0.95, width: 0.46, thick: 1.24, lift: 0, round: 1 },
  v: { gap: 0.9, width: 0.52, thick: 1.18, lift: 0, round: 0.9 },
};
const HALF_WIDTH = 54;

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const mix = (a, b, t) => a + (b - a) * t;
const r = (x) => Math.round(x * 100) / 100;
const pt = (x, y) => `${r(x)} ${r(y)}`;
let count = 0;

const stops = (list) => list.map(([at, name, opacity = 1]) => `<stop offset="${at}" class="${name}" stop-opacity="${opacity}"/>`).join('');
const markup = (id) => `<defs>
    <linearGradient id="${id}u" x2="0" y2="1">${stops([[0, 'lip-mid'], [0.45, 'lip-deep'], [1, 'lip-low']])}</linearGradient>
    <linearGradient id="${id}l" x2="0" y2="1">${stops([[0, 'lip-deep'], [0.6, 'lip-mid'], [0.86, 'lip-mid'], [1, 'lip-deep']])}</linearGradient>
    <radialGradient id="${id}g">${stops([[0, 'lip-shine', 0.75], [0.5, 'lip-shine', 0.3], [1, 'lip-shine', 0]])}</radialGradient>
    <clipPath id="${id}k"><path data-p="lowerClip"/></clipPath>
  </defs>
  <path data-p="hole" class="hole"/>
  <path data-p="lower" fill="url(#${id}l)"/>
  <path data-p="upper" fill="url(#${id}u)"/>
  <g clip-path="url(#${id}k)"><ellipse data-p="shine" fill="url(#${id}g)"/></g>
  <path data-p="creases" class="creases"/>`;

/** 由张开幅度和口型算出各条轮廓 */
function outline({ open: wanted, gap, width, thick, lift, round }) {
  const open = wanted * gap;
  const w = HALF_WIDTH * width;
  const i = w - 2.5 - 5 * round * clamp(open * 4);        // 开口的半宽
  const c = open * mix(11, 17, round) - lift * clamp(open * 6); // 嘴角的高度
  const it = -open * 9;
  const ib = open * 46;
  const top = it - 12.5 * thick;
  const bottom = ib + 17 * thick;
  const shut = 1 - clamp(open * 6);
  const bead = 1.8 * (1 - clamp(open * 2.5));             // 上唇正中的唇珠，张大时被拉平
  const bow = 3.4 * (1 - 0.45 * round) * (1 - 0.35 * open);
  const peak = w * (0.18 + 0.05 * round);

  // 每条边左右对称：从 dir 一侧的嘴角画到另一侧
  const edge = (dir, half, bx, by, y, mx, my, mid) => `C${pt(dir * half * bx, mix(c, y, by))} ${pt(dir * half * mx, my)} ${pt(0, mid)}C${pt(-dir * half * mx, my)} ${pt(-dir * half * bx, mix(c, y, by))} ${pt(-dir * half, c)}`;
  const bend = 0.8 + 0.2 * round;
  const rise = 0.72 - 0.14 * round;
  const upIn = (dir) => edge(dir, i, bend, rise, it, 0.36 + 0.18 * round, it - bead * 0.6, it + bead);
  const lowIn = (dir) => edge(dir, i, bend, rise, ib, 0.42 + 0.12 * round, ib - bead * 0.6 * shut, ib + bead * shut);
  const lowOut = edge(1, w, 0.84 + 0.12 * round, 0.62, bottom, 0.46 + 0.06 * round, bottom, bottom);
  const side = pt(w * (0.78 + 0.16 * round), mix(c, top, 0.45 + 0.2 * round));
  const upOut = `C-${side} ${pt(-w * 0.44, top)} ${pt(-peak, top)}C${pt(-peak * 0.5, top)} ${pt(-peak * 0.4, top + bow)} ${pt(0, top + bow)}C${pt(peak * 0.4, top + bow)} ${pt(peak * 0.5, top)} ${pt(peak, top)}C${pt(w * 0.44, top)} ${side} ${pt(w, c)}`;

  let creases = '';
  for (const k of CREASES) {
    const fall = 1 - k * k; // 越靠嘴角唇越薄
    const low = (bottom - ib) * fall * (0.42 + 0.14 * Math.sin(k * 23));
    const up = (it - top) * fall * (0.36 + 0.12 * Math.cos(k * 19));
    creases += `M${pt(k * i, mix(c, ib, fall ** 0.6) + 1.6)}q${pt(k * 1.6, low * 0.5)} ${pt(k * 4, low)}`
      + `M${pt(k * i, mix(c, it, fall ** 0.6) - 1.4)}q${pt(k, -up * 0.5)} ${pt(k * 2.6, -up)}`;
  }
  return {
    hole: `M${pt(-i, c)}${upIn(-1)}${lowIn(1)}Z`,
    lower: `M${pt(w, c)}${lowOut}L${pt(-i, c)}${lowIn(-1)}Z`,
    upper: `M${pt(-w, c)}${upOut}L${pt(i, c)}${upIn(1)}Z`,
    creases,
    shine: { cx: -w * 0.1, cy: mix(ib, bottom, 0.46), rx: w * 0.44, ry: (bottom - ib) * 0.3 },
  };
}

/** 把 svg 变成一张嘴，返回每帧调用的函数。round 是“嘴角变化”那一项设置 */
export function createMouth(svg) {
  const id = `mouth${count += 1}-`;
  svg.innerHTML = markup(id);
  const part = Object.fromEntries([...svg.querySelectorAll('[data-p]')].map((el) => [el.dataset.p, el]));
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
    if (o.hole + o.lower === drawn) return; // 没变就不重画
    drawn = o.hole + o.lower;
    for (const name of ['hole', 'lower', 'upper', 'creases']) part[name].setAttribute('d', o[name]);
    part.lowerClip.setAttribute('d', o.lower);
    for (const [k, v] of Object.entries(o.shine)) part.shine.setAttribute(k, r(v));
  };
}
