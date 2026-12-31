// 中英文切换。源码里写中文，英文在 en.js 里按原文查。两个项目用同一份，改动时一起改。
import { server, ui } from './en.js';

let lang = 'zh';
export const getLang = () => lang;

const fill = (text, args) => text.replace(/\{(\d)\}/g, (_, i) => args[i]);

/** 界面上的字：t`已连接，模型 ${name}` 或 t('设置')。模板在 en.js 里写成“已连接，模型 {0}”。 */
export function t(strings, ...args) {
  const key = typeof strings === 'string' ? strings : strings.reduce((all, s, i) => `${all}{${i - 1}}${s}`);
  return fill(lang === 'en' ? ui[key] ?? key : key, args);
}

// 带 {0} 的按固定文字从长到短试，免得笼统的先匹配上
const patterns = Object.entries(server).filter(([key]) => key.includes('{0}'))
  .sort(([a], [b]) => b.replace(/\{\d\}/g, '').length - a.replace(/\{\d\}/g, '').length)
  .map(([key, en]) => [new RegExp(`^${key.split(/\{\d\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.*)')}$`, 's'), en]);

/** 后台发来的消息总是中文，显示前再翻，这样切换语言时旧记录也跟着变。认不出的原样显示。 */
export function tr(text) {
  if (lang !== 'en' || !text) return text;
  if (Object.hasOwn(server, text)) return server[text];
  for (const [pattern, en] of patterns) {
    const found = pattern.exec(text);
    if (found) return fill(en, found.slice(1).map(tr));
  }
  return text;
}

const HAN = /\p{Script=Han}/u;
let page = null; // index.html 里写死的字：[改回去的函数, 原文]
function collect() {
  page = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode;
    const text = node.data.trim();
    if (!HAN.test(text) || node.parentElement.closest('[data-lang], script')) continue;
    const [before, after] = node.data.split(text);
    page.push([(s) => { node.data = before + s + after; }, text]);
  }
  for (const name of ['placeholder', 'aria-label', 'title']) {
    for (const el of document.querySelectorAll(`[${name}]`)) {
      const text = el.getAttribute(name);
      if (HAN.test(text)) page.push([(s) => el.setAttribute(name, s), text]);
    }
  }
}

/** 换语言，并把 index.html 里的字一起换掉。其余内容由调用的人重画。 */
export function setLang(next) {
  lang = next === 'en' ? 'en' : 'zh';
  if (!globalThis.document) return;
  if (!page) collect();
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  for (const [set, text] of page) set(t(text));
  // 切换按钮用对方的语言写，看不懂现在这种也能找到
  for (const el of document.querySelectorAll('[data-lang]')) {
    el.textContent = lang === 'en' ? '中文' : 'English';
    el.lang = lang === 'en' ? 'zh-CN' : 'en';
  }
}
