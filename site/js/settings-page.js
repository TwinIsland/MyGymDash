// settings-page.js — form for settings.js (localStorage only).
import { SETTINGS, DEFAULTS, WEEKDAYS, saveSettings, resetSettings, validTZ, normalize, applyChrome } from './settings.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let period = SETTINGS.period;

function fill(s) {
  period = s.period;
  document.querySelectorAll('#periodSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === period)));
  $('#tz').value = s.tz;
  $('#plan').innerHTML = s.plan.map((v, i) => `<label class="plan-row"><span class="plan-day">${WEEKDAYS[i]}</span>
    <input class="form-control" data-day="${i}" value="${esc(v)}" placeholder="休息" maxlength="24"></label>`).join('');
  $('#lifts').innerHTML = s.lifts.map((l) => `<div class="lift-row" data-key="${l.key}">
    <label><span class="set-label">名称</span><input class="form-control" data-f="label" value="${esc(l.label)}" maxlength="12"></label>
    <label><span class="set-label">匹配动作</span><input class="form-control" data-f="match" value="${esc(l.match)}" placeholder="${esc(DEFAULTS.lifts.find((d) => d.key === l.key).match)}"></label></div>`).join('');
  $('#showAchievements').checked = s.show.achievements;
  $('#showSignature').checked = s.show.signature;
}

function read() {
  return normalize({
    period,
    tz: $('#tz').value,
    plan: [...document.querySelectorAll('#plan input')].map((x) => x.value),
    lifts: [...document.querySelectorAll('.lift-row')].map((r) => ({ key: r.dataset.key, label: r.querySelector('[data-f=label]').value, match: r.querySelector('[data-f=match]').value })),
    show: { achievements: $('#showAchievements').checked, signature: $('#showSignature').checked },
  });
}

function status(msg, ok = true) { const el = $('#status'); el.textContent = msg; el.className = `set-status ${ok ? 'delta-good' : 'delta-bad'}`; }

document.querySelectorAll('#periodSeg button').forEach((b) => {
  b.onclick = () => { period = b.dataset.p; document.querySelectorAll('#periodSeg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
});
$('#tz').addEventListener('input', () => {
  const ok = validTZ($('#tz').value.trim());
  $('#tz').classList.toggle('is-invalid', !ok);
});
$('#form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!validTZ($('#tz').value.trim())) { status('时区名称无效，例如 Asia/Singapore', false); $('#tz').focus(); return; }
  try { saveSettings(read()); status('已保存，返回看板即可生效'); } catch { status('保存失败：浏览器禁止了本地存储', false); }
});
$('#reset').onclick = () => {
  try { resetSettings(); } catch { /* ignore */ }
  fill(normalize(null));
  status('已恢复默认');
};

fill(SETTINGS);
applyChrome();
