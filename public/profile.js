// 每组只用一种主要口型。第二轮换字，避免在拟合用的同一句上打分。
export const prompts = [
  ['a', '妈妈，爸爸，哈哈哈', '大马，沙发，擦擦'],
  ['i', '弟弟，洗衣机', '七夕，一起骑'],
  ['u', '叔叔，读古书', '木屋，竹，路，湖'],
  ['e', '哥哥，喝，热，鹅', '河，车，鹅，蛇'],
  ['o', '婆婆，摸摸，拨拨', '坡，波，喔，摸'],
  ['v', '绿鱼，雨，玉，去', '女，驴，区，许'],
  ['ie', '姐姐，写写，贴贴', '爷爷，借些鞋'],
];
const keys = prompts.map(([k]) => k);
const map = (fn) => Object.fromEntries(keys.map((k) => [k, fn(k)]));

export function sourceKey(source) {
  if (!source) return '';
  if (source.kind === 'mic') return 'mic:' + source.id;
  if (source.kind === 'app') return 'app:' + source.exe.toLowerCase();
  return 'system';
}

export function applyBias(p, bias) {
  if (!bias) return p;
  const weighted = map((k) => p[k] * Math.exp(bias[k]));
  const sum = keys.reduce((s, k) => s + weighted[k], 0);
  if (!sum) return p;
  for (const k of keys) weighted[k] /= sum;
  return weighted;
}

export function validBias(bias) {
  if (!keys.every((k) => Number.isFinite(bias?.[k]) && Math.abs(bias[k]) <= 0.8)) return null;
  return map((k) => bias[k]);
}

// 每句等权，限制修正幅度。只调七种韵母之间的相对概率。
export function fitProfile(train, check) {
  const sets = [train, check];
  if (sets.some((rows) => keys.some((k) => !rows[k] || rows[k].length < 8))) return null;
  const mean = (rows, fn) => rows.reduce((s, p) => s + fn(p) / rows.length, 0);
  const bias = map(() => 0);
  for (let i = 0; i < 30; i++) {
    const mass = map(() => 0);
    for (const k of keys) {
      for (const p of train[k]) {
        const q = applyBias(p, bias);
        for (const j of keys) mass[j] += q[j] / train[k].length;
      }
    }
    for (const k of keys) bias[k] = Math.max(-0.8, Math.min(0.8, bias[k] + 0.2 * (1 - mass[k] - 0.32 * bias[k])));
  }
  const score = (b) => {
    let hit = 0, loss = 0;
    for (const k of keys) {
      const rows = check[k].map((p) => applyBias(p, b));
      hit += mean(rows, (p) => Number(keys.every((j) => p[k] >= p[j]))) / keys.length;
      loss -= mean(rows, (p) => Math.log(Math.max(1e-8, p[k]))) / keys.length;
    }
    return { hit, loss };
  };
  const before = score(null), after = score(bias);
  const improved = before.hit > 0.3 && after.hit >= before.hit && after.loss < before.loss - 0.005;
  return { bias: improved ? bias : null, before: before.hit, after: after.hit };
}
