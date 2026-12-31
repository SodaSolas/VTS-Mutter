import { t, tr } from './i18n.js';
import { fitProfile, prompts, sourceKey } from './profile.js';

const $ = (id) => document.getElementById(id);
const count = prompts.length;

export function createGuide(call) {
  const dialog = $('guide');
  let config, first = true, options = [], source, sets, index, rows, readyAt, result, busy = false;
  let capture = {};
  const persist = (patch) => call('PUT', '/api/config', patch);
  const status = (text) => { $('guideStatus').textContent = text; };
  const show = (step, title, detail, action) => {
    dialog.dataset.step = step;
    $('guideTitle').textContent = title;
    $('guideDetail').textContent = detail;
    $('advance').textContent = action;
    $('advance').disabled = false;
    $('skip').textContent = step === 'intro' ? t('暂时跳过') : t('取消');
    $('inputSource').hidden = step !== 'intro';
    $('reading').hidden = step !== 'read';
    $('repeat').hidden = step === 'intro';
    $('repeat').textContent = step === 'read' ? t('重读本组') : t('重新开始');
    status('');
  };
  async function begin() {
    source = null;
    sets = [{}, {}];
    result = null;
    show('intro', t('让口型跟上你的发音'), t('选平时使用的麦克风。分两轮读 14 组短句，约一分钟。第二轮会换字验证。只在本机保存校准参数，不保存录音。'), t('使用此音源并开始'));
    if (!dialog.open) dialog.showModal();
    $('advance').disabled = true;
    $('inputSource').replaceChildren();
    options = [];
    try {
      const { mics } = await call('GET', '/api/sources');
      options = mics.sort((a, b) => Number(Boolean(b.preferred)) - Number(Boolean(a.preferred))).map(({ id, name }) => ({ kind: 'mic', id, name }));
      if (config.source && !options.some((s) => sourceKey(s) === sourceKey(config.source))) options.unshift(config.source);
      for (const s of options) {
        const o = new Option(s.name || s.exe || t('整台电脑的声音'), sourceKey(s));
        o.selected = sourceKey(s) === sourceKey(config.source);
        $('inputSource').add(o);
      }
      $('advance').disabled = !options.length;
      status(options.length ? t('开始后该音源会保留为当前输入。用应用音频时，请让应用朗读提示词。') : t('没有可用麦克风。连接后重新打开，或先在主界面选择应用。'));
    } catch (err) { status(err.message); }
  }
  function read() {
    rows = [];
    readyAt = performance.now() + 400;
    const round = Math.floor(index / count);
    show('read', round ? t('换一组词验证') : t('按平时的语速朗读'), t('读完这一组再点下一组。请按提示朗读，程序只判断人声和口型，不核对文字。'), index === count * 2 - 1 ? t('查看结果') : t('下一组'));
    $('advance').disabled = true;
    $('progress').textContent = (round ? t('验证') : t('采样')) + '  ·  ' + (index % count + 1) + ' / ' + count;
    $('phrase').textContent = prompts[index % count][round + 1];
    $('signal').value = 0;
    status(t('等待人声…'));
  }
  function review() {
    result = fitProfile(...sets);
    const ok = result?.bias;
    show('review', ok ? t('可以试试个人口型') : t('建议保留原设置'),
      ok ? t('应用后只对当前音源生效，会替换之前的个人校准。随时可以停用。') : t('这次没有测出稳定改善。可以换到安静环境重读，或继续使用原设置。'),
      ok ? t('应用个人校准') : t('保留原设置'));
    if (result) status(t`验证组目标韵母命中率（各组等权）  原模型 ${(100 * result.before).toFixed(1)}% → 校准后 ${(100 * result.after).toFixed(1)}%`);
  }
  async function finish(patch = {}) {
    await persist({ guided: true, ...patch });
    dialog.close();
    sets = rows = result = source = null;
  }
  async function action(fn) {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (err) { status(err.message); } finally { busy = false; }
  }
  $('advance').onclick = () => action(async () => {
    if (dialog.dataset.step === 'intro') {
      const selected = options[$('inputSource').selectedIndex];
      const saved = await persist({ source: selected });
      source = sourceKey(saved.source);
      index = 0;
      read();
    } else if (dialog.dataset.step === 'read') {
      if (rows.length < 8 || source !== sourceKey(config.source)) return;
      sets[Math.floor(index / count)][prompts[index % count][0]] = rows;
      index++;
      if (index === 2 * count) review();
      else read();
    } else {
      await finish(result?.bias ? { profile: { key: source, bias: result.bias, enabled: true } } : {});
    }
  });
  $('repeat').onclick = () => { if (!busy) dialog.dataset.step === 'read' ? read() : begin(); };
  $('skip').onclick = () => action(() => finish());
  dialog.oncancel = (e) => { e.preventDefault(); $('skip').click(); };
  $('calibrate').onclick = begin;
  $('useProfile').onchange = async () => {
    try { await persist({ profile: { ...config.profile, enabled: $('useProfile').checked } }); }
    catch (err) { $('useProfile').checked = config.profile.enabled; window.alert(err.message); }
  };
  $('forget').onclick = async () => {
    if (window.confirm(t('删除已保存的个人校准参数？'))) {
      try { await persist({ profile: null }); } catch (err) { window.alert(err.message); }
    }
  };
  return {
    configure(c) {
      config = c;
      const matches = c.profile && c.profile.key === sourceKey(c.source);
      $('profileSwitch').hidden = !matches;
      $('useProfile').checked = Boolean(matches && c.profile.enabled);
      $('forget').hidden = !c.profile;
      $('profileNote').textContent = c.profile && !matches ? t('个人校准属于其他音源') : '';
      $('calibration').disabled = $('useProfile').checked;
      $('calibration').closest('label').hidden = $('useProfile').checked;
      if (first && !c.guided) begin();
      first = false;
      if (dialog.open && source && source !== sourceKey(c.source)) {
        begin();
        status(t('音源已切换，请重新开始。'));
      }
    },
    state(s) {
      capture = s.capture;
      if (dialog.open && dialog.dataset.step === 'read' && capture.state !== 'capturing') {
        status(tr(capture.detail) || t('等待音源连接，请检查设备。'));
      }
    },
    live(l) {
      if (!dialog.open || dialog.dataset.step !== 'read' || performance.now() < readyAt) return;
      if (capture.state !== 'capturing' || source !== sourceKey(config.source)) return;
      if (l.sample && rows.length < 150) rows.push(l.sample);
      $('signal').value = Math.min(8, rows.length);
      $('advance').disabled = rows.length < 8;
      status(rows.length >= 8 ? t('已收到人声，读完即可继续。') : l.db < -90 ? t('等待人声…') : l.db <= config.gate ? t('声音较轻，请靠近麦克风。') : t('请继续朗读…'));
    },
  };
}
