// 找出源码里含中文的字符串，给 i18n.test.mjs 核对有没有漏翻。只认这个项目用到的写法，不是完整的 JS 解析。
const HAN = /\p{Script=Han}/u;

/** 返回 [{key, from, to}]：模板里的表达式记成 {0}、{1}，里面嵌着的字符串另外列出。 */
export function literals(code) {
  const out = [];
  const scan = (i, stop) => {
    while (i < code.length) {
      const c = code[i];
      if (stop && c === '}') return i;
      if (c === '{') { i = scan(i + 1, true) + 1; continue; }
      if (c === '/' && code[i + 1] === '/') { i = code.indexOf('\n', i); if (i < 0) return code.length; continue; }
      if (c === '/' && code[i + 1] === '*') { i = code.indexOf('*/', i) + 2; continue; }
      if (c === '/' && /[(,=:[!&|?{};\n]\s*$/.test(code.slice(Math.max(0, i - 20), i))) { // 正则
        let inClass = false;
        for (i += 1; code[i] !== '/' || inClass; i += 1) {
          if (code[i] === '\\') i += 1;
          else if (code[i] === '[') inClass = true;
          else if (code[i] === ']') inClass = false;
        }
        i += 1;
        continue;
      }
      if (c === '\'' || c === '"') {
        const from = i;
        for (i += 1; code[i] !== c; i += 1) if (code[i] === '\\') i += 1;
        i += 1;
        add(code.slice(from + 1, i - 1), from, i);
        continue;
      }
      if (c === '`') {
        const from = i;
        let key = '';
        let n = 0;
        for (i += 1; code[i] !== '`';) {
          if (code[i] === '\\') { key += code[i + 1]; i += 2; }
          else if (code[i] === '$' && code[i + 1] === '{') { key += `{${n}}`; n += 1; i = scan(i + 2, true) + 1; }
          else { key += code[i]; i += 1; }
        }
        i += 1;
        add(key, from, i);
        continue;
      }
      i += 1;
    }
    return i;
  };
  const add = (key, from, to) => { if (HAN.test(key)) out.push({ key, from, to }); };
  scan(0, false);
  return out;
}
