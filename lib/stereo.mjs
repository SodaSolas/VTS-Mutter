// 整段左右声道相差 6～12 dB 时逐步用强侧补弱侧。按整段判断，
// 避免把正常立体声里只在某一侧出现的乐器也移到中间。
// 正数补右侧，负数补左侧。
export function channelFill(samples) {
  let left = 0;
  let right = 0;
  for (let i = 0; i < samples.length; i += 2) {
    left += samples[i] ** 2;
    right += samples[i + 1] ** 2;
  }
  const strong = Math.max(left, right);
  if (strong === 0) return 0;
  const ratio = Math.sqrt(Math.min(left, right) / strong);
  return Math.sign(left - right) * Math.max(0, Math.min(1, (0.5 - ratio) * 4));
}
