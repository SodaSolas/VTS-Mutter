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
  if (!res.ok) throw new Error(data.error);
  return data;
}
const save = (patch) => call('PUT', '/api/config', patch).catch((err) => toast(`没有保存成功：${err.message}`));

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
    key: a.pid, name: a.name, detail: a.title && a.title !== a.name ? a.title : '', note: performance.now() - (heardAt.get(a.pid) ?? -Infinity) < HEARD_FOR_MS ? '有声音' : '',
    checked: a === chosen, value: { kind: 'app', exe: a.exe, name: a.name, title: a.title },
  });
  const order = (a, b) => a.name.localeCompare(b.name, 'zh') || a.pid - b.pid; // 不按音量排，免得列表跳来跳去
  const groups = [
    ['正在使用声卡的应用', sources.apps.filter((a) => a.audio).sort(order).map(appRow)],
    ['麦克风', sources.mics.map((m) => ({
      key: m.id, name: m.name, note: m.preferred ? '默认' : '',
      checked: s?.kind === 'mic' && s.id === m.id, value: { kind: 'mic', id: m.id, name: m.name },
    }))],
    ['其他窗口', sources.apps.filter((a) => !a.audio).sort(order).map(appRow)],
    ['全部', [{ key: 'system', name: '整台电脑的声音', checked: s?.kind === 'system', value: { kind: 'system' } }]],
  ];
  if (s?.kind === 'app' && !chosen) groups[0][1].unshift({ key: 'gone', name: s.name || s.exe, note: '没有打开', checked: true, value: s });
  if (s?.kind === 'mic' && !sources.mics.some((m) => m.id === s.id)) groups[1][1].unshift({ key: 'gone', name: s.name || '麦克风', note: '没有连接', checked: true, value: s });

  const next = JSON.stringify(groups);
  if (next === drawnSources) return; // 没变就不重画，保住滚动位置和焦点
  drawnSources = next;
  const focused = document.activeElement?.id;
  $('sources').replaceChildren(...groups.flatMap(([title, rows]) => [
    h('h3', { textContent: title }),
    ...(rows.length ? rows.map(sourceRow) : [h('p', { className: 'none', textContent: title === '麦克风' ? '没有找到麦克风' : '没有' })]),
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
      if (!sources) toast(`没能列出应用：${err.message}`);
    }
  }
  setTimeout(refreshSources, SOURCES_EVERY_MS);
}

// ---------- 右侧 ----------
const CONN = {
  offline: '没有连上 VTube Studio，请打开它并启用插件 API',
  connecting: '正在连接 VTube Studio',
  approval: '请在 VTube Studio 的弹窗里点“允许”',
  denied: '授权被拒绝了',
};
const sourceName = (s) => (s.kind === 'system' ? '整台电脑' : s.name || s.exe || '麦克风');

function render() {
  if (!config) return;
  const c = state.capture;
  const s = config.source;
  $('conn').textContent = serverGone ? '插件已退出' : CONN[state.conn] ?? (state.model ? `已连接，模型是 ${state.model}` : '已连接，还没有加载模型');
  $('reconnect').hidden = serverGone || !['offline', 'denied'].includes(state.conn);

  $('lead').textContent = s ? `听“${sourceName(s)}”里的人声对口型` : '先在左边选一个声音来源';
  let hint = '';
  let bad = true;
  if (serverGone) hint = '重新双击 start.bat 打开插件';
  else if (!s) { hint = '选应用时只听那一个应用，不会混进别的声音'; bad = false; }
  else if (c.state === 'error') hint = `抓不到声音：${c.detail}`;
  else if (c.state === 'waiting') hint = '这个应用没有打开，打开后会自动接上';
  else if (state.problem) hint = state.problem;
  else if (!config.enabled) { hint = '已暂停，不控制嘴'; bad = false; }
  else { hint = live.speaking ? '正在说话' : '没有人声，不控制嘴'; bad = false; }
  $('hint').textContent = hint;
  $('hint').className = bad ? 'bad' : '';
  $('enabled').textContent = config.enabled ? '暂停' : '继续';
}

const SLIDERS = {
  strength: (v) => `${Math.round(v * 100)}%`,
  round: (v) => `${Math.round(v * 100)}%`,
  gate: (v) => `${v} 分贝以下`,
};
function renderControls() {
  for (const [id, format] of Object.entries(SLIDERS)) {
    if (document.activeElement !== $(id)) $(id).value = config[id];
    $(id).nextElementSibling.textContent = format($(id).valueAsNumber);
  }
  if (document.activeElement !== $('port')) $('port').value = config.port;
}
for (const [id, format] of Object.entries(SLIDERS)) {
  $(id).addEventListener('input', () => { $(id).nextElementSibling.textContent = format($(id).valueAsNumber); });
  $(id).addEventListener('change', () => save({ [id]: $(id).valueAsNumber }));
}
$('port').addEventListener('change', () => save({ port: $('port').valueAsNumber }));
$('enabled').addEventListener('click', () => save({ enabled: !config.enabled }));
$('reconnect').addEventListener('click', () => call('POST', '/api/reconnect').catch((err) => toast(err.message)));

// ---------- 嘴和曲线 ----------
function drawMouth({ open, smile, weight }) {
  const wide = (smile - 0.5) * 2;
  const x = 58 + wide * 34;
  const top = -open * weight * 34;
  const bottom = open * weight * 52;
  const corner = -wide * 10; // 咧嘴时嘴角上扬
  $('lips').setAttribute('d', `M${-x} ${corner}C${-x * 0.5} ${top - 6} ${-x * 0.25} ${top - 4} 0 ${top}C${x * 0.25} ${top - 4} ${x * 0.5} ${top - 6} ${x} ${corner}C${x * 0.55} ${bottom + 4} ${x * 0.3} ${bottom + 6} 0 ${bottom + 6}C${-x * 0.3} ${bottom + 6} ${-x * 0.55} ${bottom + 4} ${-x} ${corner}Z`);
}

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
  const x = (t) => w - ((now - t) / SPAN_MS) * w;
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
  drawMouth(shown);
  drawTrace(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- 服务端推送 ----------
const stream = new EventSource('/api/stream');
const on = (event, fn) => stream.addEventListener(event, (e) => fn(JSON.parse(e.data)));
on('config', (c) => { config = c; renderSources(); renderControls(); render(); });
on('state', (s) => { state = s; render(); });
on('live', (l) => {
  const changed = l.speaking !== live.speaking;
  live = l;
  liveAt = performance.now();
  trace.push({ t: liveAt, open: config?.enabled ? l.open * l.weight : 0 });
  if (changed) render();
});
stream.onopen = () => { serverGone = false; render(); };
stream.onerror = () => { serverGone = true; live = REST; render(); };
refreshSources();
