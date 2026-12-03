// settings.js — user-editable front-end settings, stored only in this browser (localStorage).
// Defaults equal the original hard-coded values. Import this module BEFORE anything that computes
// dates, so the configured time zone is in effect (it calls setTZ on load).
import { setTZ, PERIODS } from './metrics.js';

export const SETTINGS_KEY = 'mygymdash.settings';
export const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export const DEFAULTS = Object.freeze({
  period: '12W',
  tz: 'Asia/Singapore',
  // Monday-first; empty string = rest day
  plan: ['胸+三头', '背+二头', '腿', '', '肩+手臂', '全身', ''],
  // `match`: comma-separated movement-name prefixes (训记 names)
  lifts: [
    { key: 'bench', label: '卧推', match: '杠铃卧推' },
    { key: 'squat', label: '深蹲', match: '杠铃深蹲, 深蹲' },
    { key: 'deadlift', label: '硬拉', match: '硬拉, 传统硬拉, 相扑硬拉' },
    { key: 'ohp', label: '推肩', match: '哑铃推肩, 站姿杠铃推举, 坐姿杠铃推举, 杠铃推举' },
    { key: 'row', label: '划船', match: '杠铃划船' },
    { key: 'pullup', label: '引体', match: '引体向上' },
  ],
  show: { achievements: true, signature: true },
});

const clone = (o) => JSON.parse(JSON.stringify(o));
export function validTZ(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** Merge a stored object onto the defaults, dropping anything malformed. */
export function normalize(raw) {
  const d = clone(DEFAULTS);
  if (!raw || typeof raw !== 'object') return d;
  if (Object.hasOwn(PERIODS, raw.period)) d.period = raw.period;
  if (typeof raw.tz === 'string' && raw.tz.trim() && validTZ(raw.tz.trim())) d.tz = raw.tz.trim();
  if (Array.isArray(raw.plan) && raw.plan.length === 7) d.plan = raw.plan.map((x) => String(x ?? '').trim().slice(0, 24));
  if (Array.isArray(raw.lifts)) {
    d.lifts = d.lifts.map((def) => {
      const r = raw.lifts.find((x) => x && x.key === def.key) || {};
      return {
        key: def.key,
        label: typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, 12) : def.label,
        match: typeof r.match === 'string' ? r.match.slice(0, 200) : def.match,
      };
    });
  }
  if (raw.show && typeof raw.show === 'object') for (const k of Object.keys(d.show)) if (typeof raw.show[k] === 'boolean') d.show[k] = raw.show[k];
  return d;
}

export function loadSettings() {
  try { return normalize(JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) || 'null')); } catch { return clone(DEFAULTS); }
}
export function saveSettings(s) {
  globalThis.localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalize(s)));
  try { globalThis.localStorage.removeItem('mygymdash.period'); } catch { /* ignore */ } // let the new default apply
}
export function resetSettings() {
  globalThis.localStorage.removeItem(SETTINGS_KEY);
  try { globalThis.localStorage.removeItem('mygymdash.period'); } catch { /* ignore */ }
}

export const SETTINGS = loadSettings();
setTZ(SETTINGS.tz);

/** Weekday indices (Monday = 0) that have a planned session. */
export const planDays = (s = SETTINGS) => s.plan.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
/** "周一 胸+三头 · 周二 背+二头 …" */
export const planText = (s = SETTINGS) => s.plan.map((x, i) => (x ? `${WEEKDAYS[i]} ${x}` : null)).filter(Boolean).join(' · ') || '未设置训练日';

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Prefix list → RegExp; an empty list never matches. */
export function prefixRegex(list) {
  const parts = String(list || '').split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean);
  return parts.length ? new RegExp(parts.map((p) => `^${escRe(p)}`).join('|')) : /(?!)/;
}

/** Page chrome toggles shared by every page (signature next to the brand). */
export function applyChrome(s = SETTINGS) {
  if (typeof document === 'undefined') return;
  if (!s.show.signature) document.querySelectorAll('.brand-sig').forEach((el) => { el.hidden = true; });
}
