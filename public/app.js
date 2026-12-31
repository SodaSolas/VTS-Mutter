import { createMouth } from './mouth.js';
import { createGuide } from './guide.js';
import { getLang, setLang, t, tr } from './i18n.js';

const $ = (id) => document.getElementById(id);
const SPAN_MS = 8000;
const SOURCES_EVERY_MS = 3000;
const HEARD_FOR_MS = 10000; // “有声音”至少留这么久，免得在字句之间一闪一闪
const REST = { open: 0, smile: 0.5, weight: 0, speaking: false };

let config = null;
let state = { conn: 'connecting', model: '', problem: '', capture: { state: 'idle', detail: '' } };
let sources = null;
const heardAt = new Map();   // pid → 上次有声音的时间
let live = REST;
let liveAt = 0;
let serverGone = false;
let update = null;           // 更新的状态；演示界面没有这项功能
let checked = false;         // 这次打开后成功查过更新
let reopenBy = 0;            // 正在换新版本，这个时间之前断线都算正常
const trace = []; // {t, open, on}

function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter(Boolean)); // 文本走 append，不拼 HTML：窗口标题是别的程序写的
  return el;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}

async function call(method, url, body) {
  const res = await fetch(url, { method, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(tr(data.error));
  return data;
}
const save = (patch) => call('PUT', '/api/config', patch).catch((err) => toast(t`没有保存成功：${err.message}`));

// ---------- 左栏：声音来源 ----------
const sameApp = (a, s) => s?.kind === 'app' && a.exe.toLowerCase() === s.exe.toLowerCase();

/** 与服务端找应用的顺序一致：标题相同的优先，其次有声音的，再次同名的 */
function chosenApp() {
  const s = config?.source;
  const same = (sources?.apps ?? []).filter((a) => sameApp(a, s));
  return same.find((a) => s.title && a.title === s.title)
    ?? same.find((a) => a.audio && a.title) ?? same.find((a) => a.audio) ?? same[0] ?? null;
}

function sourceRow({ key, name, detail, note, checked, value }) {
  return h('label', {},
    h('input', { type: 'radio', name: 'source', checked, onchange: () => save({ source: value }), id: `src-${key}` }),
    h('b', { textContent: name, title: name }), h('i', { textContent: note ?? '' }),
    detail && h('small', { textContent: detail, title: detail }));
}

let drawnSources = '';
function renderSources() {
  if (!sources || !config) return;
  const s = config.source;
  const chosen = chosenApp();
  const appRow = (a) => ({
    key: a.pid, name: a.name, detail: a.title && a.title !== a.name ? a.title : '', note: performance.now() - (heardAt.get(a.pid) ?? -Infinity) < HEARD_FOR_MS ? t('有声音') : '',
    checked: a === chosen, value: { kind: 'app', exe: a.exe, name: a.name, title: a.title },
  });
  const order = (a, b) => a.name.localeCompare(b.name, 'zh') || a.pid - b.pid; // 不按音量排，免得列表跳来跳去
  const groups = [
    [t('正在使用声卡的应用'), sources.apps.filter((a) => a.audio).sort(order).map(appRow)],
    [t('麦克风'), sources.mics.map((m) => ({
      key: m.id, name: m.name, note: m.preferred ? t('默认') : '',
      checked: s?.kind === 'mic' && s.id === m.id, value: { kind: 'mic', id: m.id, name: m.name },
    }))],
    [t('其他窗口'), sources.apps.filter((a) => !a.audio).sort(order).map(appRow)],
    [t('全部'), [{ key: 'system', name: t('整台电脑的声音'), checked: s?.kind === 'system', value: { kind: 'system' } }]],
  ];
  if (s?.kind === 'app' && !chosen) groups[0][1].unshift({ key: 'gone', name: s.name || s.exe, note: t('没有打开'), checked: true, value: s });
  if (s?.kind === 'mic' && !sources.mics.some((m) => m.id === s.id)) groups[1][1].unshift({ key: 'gone', name: s.name || t('麦克风'), note: t('没有连接'), checked: true, value: s });

  const next = JSON.stringify(groups);
  if (next === drawnSources) return; // 没变就不重画，保住滚动位置和焦点
  drawnSources = next;
  const focused = document.activeElement?.id;
  $('sources').replaceChildren(...groups.flatMap(([title, rows]) => [
    h('h3', { textContent: title }),
    ...(rows.length ? rows.map(sourceRow) : [h('p', { className: 'none', textContent: rows === groups[1][1] ? t('没有找到麦克风') : t('没有') })]),
  ]));
  if (focused?.startsWith('src-')) document.getElementById(focused)?.focus();
}

async function refreshSources() {
  if (!document.hidden && !serverGone) {
    try {
      sources = await call('GET', '/api/sources');
      for (const a of sources.apps) if (a.peak > 0.001) heardAt.set(a.pid, performance.now());
      renderSources();
    } catch (err) {
      if (!sources) toast(t`没能列出应用：${err.message}`);
    }
  }
  setTimeout(refreshSources, SOURCES_EVERY_MS);
}

// ---------- 右侧 ----------
const connText = () => ({
  offline: t('没有连上 VTube Studio，请打开它并启用插件 API'),
  connecting: t('正在连接 VTube Studio'),
  approval: t('请在 VTube Studio 的弹窗里点“允许”'),
  denied: t('授权被拒绝了'),
}[state.conn]);
const sourceName = (s) => (s.kind === 'system' ? t('整台电脑') : s.name || s.exe || t('麦克风'));

function render() {
  if (!config) return;
  const c = state.capture;
  const s = config.source;
  const updating = serverGone && Date.now() < reopenBy;
  $('conn').textContent = updating ? t('正在换成新版本') : serverGone ? t('插件已退出') : connText() ?? (state.model ? t`已连接，模型是 ${state.model}` : t('已连接，还没有加载模型'));
  $('reconnect').hidden = serverGone || !['offline', 'denied'].includes(state.conn);

  $('lead').textContent = s ? t`听“${sourceName(s)}”里的人声对口型` : t('先在左边选一个声音来源');
  let hint = '';
  let bad = true;
  if (updating) { hint = t('正在换成新版本，几秒后自动回来'); bad = false; }
  else if (serverGone) hint = t('重新打开 VTS-Mutter');
  else if (!s) { hint = t('选应用时只听那一个应用，不会混进别的声音'); bad = false; }
  else if (c.state === 'error') hint = t`抓不到声音：${tr(c.detail)}`;
  else if (c.state === 'waiting') hint = t('这个应用没有打开，打开后会自动接上');
  else if (state.problem) hint = tr(state.problem);
  else if (!config.enabled) { hint = t('已暂停，不控制嘴'); bad = false; }
  else { hint = live.speaking ? t('正在说话') : t('没有人声，不控制嘴'); bad = false; }
  $('hint').textContent = hint;
  $('hint').className = bad ? 'bad' : '';
  $('enabled').textContent = config.enabled ? t('暂停') : t('继续');
}

const SLIDERS = {
  strength: (v) => `${Math.round(v * 100)}%`,
  round: (v) => `${Math.round(v * 100)}%`,
  calibration: (v) => v ? `${Math.round(v * 100)}%` : t('关闭'),
  gate: (v) => t`${v} 分贝以下`,
};
function renderControls() {
  for (const [id, format] of Object.entries(SLIDERS)) {
    if (document.activeElement !== $(id)) $(id).value = config[id];
    $(id).nextElementSibling.textContent = format($(id).valueAsNumber);
  }
  $('pace').value = config.pace;
  if (document.activeElement !== $('port')) $('port').value = config.port;
  $('check-updates').checked = config.checkUpdates;
}
for (const [id, format] of Object.entries(SLIDERS)) {
  $(id).addEventListener('input', () => { $(id).nextElementSibling.textContent = format($(id).valueAsNumber); });
  $(id).addEventListener('change', () => save({ [id]: $(id).valueAsNumber }));
}
$('pace').addEventListener('change', () => save({ pace: $('pace').value }));
$('port').addEventListener('change', () => save({ port: $('port').valueAsNumber }));
$('enabled').addEventListener('click', () => save({ enabled: !config.enabled }));
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('export-log').addEventListener('click', async () => {
  try {
    const res = await fetch('/api/log');
    if (!res.ok) throw new Error(tr((await res.json()).error));
    download(await res.blob(), `VTS-Mutter-log-${new Date().toLocaleString('sv').replace(/\D/g, '').slice(0, 12)}.txt`);
  } catch (err) { toast(t`没有导出：${err.message}`); }
});
$('lang').addEventListener('click', () => save({ lang: getLang() === 'en' ? 'zh' : 'en' }));
$('reconnect').addEventListener('click', () => call('POST', '/api/reconnect').catch((err) => toast(err.message)));

// ---------- 更新 ----------
const callUpdate = (what) => call('POST', `/api/update/${what}`).catch((err) => toast(err.message));
$('check-now').addEventListener('click', () => callUpdate('check'));
$('check-updates').addEventListener('change', () => save({ checkUpdates: $('check-updates').checked }));

function renderUpdate() {
  const { version, phase, latest, page, progress, canInstall } = update;
  const error = tr(update.error);
  const busy = { downloading: t`正在下载 ${latest}，${progress}%`, installing: t`正在安装 ${latest}，马上回来` }[phase];
  $('version').hidden = false;
  $('check-now').disabled = phase !== 'idle';
  $('version-text').textContent = t`当前版本 ${version}。${busy
    ?? (phase === 'checking' ? t('正在检查…') : error ? t`没有成功：${error}。` : latest ? t`有新版本 ${latest}。` : checked ? t('已经是最新。') : '')}`;

  $('update').hidden = !latest;
  if (!latest) return;
  const link = h('a', { href: page, target: '_blank', rel: 'noreferrer', textContent: canInstall ? t('看看改了什么') : t('去下载') });
  $('update').replaceChildren(...(busy ? [h('p', { textContent: busy })] : [
    h('p', { textContent: error ? t`没有更新成功：${error}` : t`有新版本 ${latest}` }),
    h('div', {}, canInstall && h('button', { textContent: error ? t('再试一次') : t('更新'), title: t('更新时嘴会停大约十秒'), onclick: () => callUpdate('apply') }), link),
  ]));
}

// ---------- 嘴和曲线 ----------
const drawMouth = createMouth($('mouth'));

function drawTrace(now) {
  const canvas = $('trace');
  const { clientWidth: w, clientHeight: hgt } = canvas;
  const dpr = devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
  }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hgt);
  const style = getComputedStyle(canvas); // 颜色写在 CSS 里，画布读解析好的结果
  const x = (at) => w - ((now - at) / SPAN_MS) * w;
  // 上下对称，像张开的嘴
  g.fillStyle = style.borderTopColor;
  g.fillRect(0, hgt / 2 - 0.5, w, 1);
  g.fillStyle = style.color;
  for (let i = 1; i < trace.length; i += 1) {
    if (!trace[i].open || trace[i].t - trace[i - 1].t > 200) continue;
    const half = trace[i].open * (hgt / 2 - 6);
    const from = x(trace[i - 1].t);
    g.fillRect(from, hgt / 2 - half, x(trace[i].t) - from + 0.5, half * 2);
  }
}

function frame(now) {
  while (trace.length && now - trace[0].t > SPAN_MS + 500) trace.shift();
  const shown = config?.enabled && now - liveAt < 500 ? live : REST;
  document.body.classList.toggle('on', shown.weight > 0);
  drawMouth(shown, config?.round ?? 0, now);
  drawTrace(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- 服务端推送 ----------
const guide = createGuide(call);
setLang(localStorage.getItem('lang') ?? (navigator.language.startsWith('zh') ? 'zh' : 'en')); // 等配置到了再以配置为准
const stream = new EventSource('/api/stream');
const on = (event, fn) => stream.addEventListener(event, (e) => fn(JSON.parse(e.data)));
/** 按配置里的语言重画不归 render 管的部分 */
function showLang() {
  setLang(config.lang);
  localStorage.setItem('lang', config.lang);
  if (update) renderUpdate();
}
on('config', (c) => { config = c; if (c.lang !== getLang()) showLang(); guide.configure(c); renderSources(); renderControls(); render(); });
on('state', (s) => { state = s; guide.state(s); render(); });
on('update', (d) => {
  if (update && update.version !== d.version) { location.reload(); return; } // 换过版本，页面也要用新的
  if (update?.phase === 'checking' && d.phase === 'idle' && !d.error) checked = true;
  reopenBy = d.phase === 'installing' ? Date.now() + 120_000 : 0;
  update = d;
  renderUpdate();
});
on('live', (l) => {
  guide.live(l);
  const changed = l.speaking !== live.speaking;
  live = l;
  liveAt = performance.now();
  trace.push({ t: liveAt, open: config?.enabled ? l.open * l.weight : 0 });
  if (changed) render();
});
stream.onopen = () => { serverGone = false; render(); };
stream.onerror = () => { serverGone = true; live = REST; render(); };
refreshSources();
