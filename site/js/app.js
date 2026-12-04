// app.js — loads data and renders the dashboard. Works only on the normalized model (adapter.js);
// trend math lives in metrics.js, domain aggregates in analytics.js.
import { SETTINGS, applyChrome } from './settings.js'; // first: applies the configured time zone
import { normalizeTrains, normalizeBody, DataError } from './adapter.js';
import { loadExerciseMap } from './exercise-map.js';
import {
  TZ, dateInTZ, periodWindow, lastWeeks, addDays, weekStart, pctChange, linearRegression, daysBetween, mean, weeksInRange,
} from './metrics.js';
import {
  enrich, weekly, periodTotals, liftSeries, liftStats, cardioRecords, efficiency, bodySeries,
  muscleSetsPerWeek, MAIN_LIFTS, MUSCLES, PLAN_PER_WEEK, PLAN_TEXT,
} from './analytics.js';
import {
  mount, hasECharts, theme, sparkline, calendarOption, volumeTrendOption, adherenceOption, liftOption,
  cardioMiniOption, bodyOption, compositionOption, hideAllTips, hrCurveOption, dispose,
} from './charts.js';
import { icon, autoHydrateIcons, sanitizeSvg } from './icons.js';

// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const nf = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d }));
const trimNum = (v) => (v === null || v === undefined ? '' : String(Math.round(v * 100) / 100));
const dayOf = (datestr) => { const [y, m, d] = datestr.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
function fmtDate(datestr, { weekday = true, year = false } = {}) {
  const d = dayOf(datestr);
  return `${year ? `${d.getUTCFullYear()}年` : ''}${d.getUTCMonth() + 1}月${d.getUTCDate()}日${weekday ? ` 周${WD[d.getUTCDay()]}` : ''}`;
}
const fmtMD = (datestr) => `${Number(datestr.slice(5, 7))}/${Number(datestr.slice(8, 10))}`;
const TIME_FMT = new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const fmtTime = (d) => (d ? TIME_FMT.format(d) : '');
function fmtDur(s) {
  if (!s) return '—';
  const m = Math.round(s / 60);
  return m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时 ${pad(m % 60)} 分`;
}
const fmtDurShort = (s) => { if (!s) return '—'; const m = Math.round(s / 60); return m < 60 ? `${m}′` : `${Math.floor(m / 60)}h${pad(m % 60)}′`; };
const fmtPace = (s) => (s ? `${Math.floor(s / 60)}′${pad(Math.round(s % 60))}″` : '—');
const fmtKg = (v) => (v >= 10000 ? `${nf(v / 1000, 1)}<small>t</small>` : `${nf(v)}<small>kg</small>`);
const isCycling = (c) => /cycl|骑|单车/i.test(`${c.preset || ''} ${c.name}`);

function delta(cur, prev, { goodWhenUp = true, unit = '%', abs = false, digits = 0 } = {}) {
  let v;
  if (abs) v = cur !== null && prev !== null ? cur - prev : null;
  else v = pctChange(prev, cur);
  if (v === null || !Number.isFinite(v)) return '<span class="delta-flat">— 无对比</span>';
  if (Math.abs(v) < 0.5 * 10 ** -digits) return `<span class="delta-flat">持平</span>`;
  const up = v > 0;
  const good = up === goodWhenUp;
  return `<span class="${good ? 'delta-good' : 'delta-bad'}">${up ? '▲' : '▼'} ${Math.abs(v).toFixed(digits)}${unit}</span>`;
}

const muscleColor = (() => {
  let cache = null;
  return (m) => {
    if (!cache) {
      const t = theme();
      cache = Object.fromEntries(MUSCLES.map((g, i) => [g, t.cats[i]]));
      cache.其他 = t.other;
      cache.有氧 = t.gold;
    }
    return cache[m] || cache.其他;
  };
})();

function stateBox(title, hint, ico = 'info-circle') {
  return `<div class="state"><div>${icon(ico)}<div class="t">${esc(title)}</div><div>${hint}</div></div></div>`;
}
function stat(label, value, extra = '') {
  return `<div class="stat"><div class="l">${label}</div><div class="v">${value}</div>${extra ? `<div class="x">${extra}</div>` : ''}</div>`;
}
const isMobile = () => innerWidth < 576;

// ---------- data loading ----------
async function fetchJson(url) {
  let res;
  try { res = await fetch(url, { cache: 'no-cache' }); } catch (e) { return { error: 'network', detail: e.message }; }
  if (!res.ok) return { error: res.status === 404 ? 'missing' : 'http', detail: `HTTP ${res.status}` };
  const text = await res.text();
  try { return { json: JSON.parse(text) }; } catch (e) { return { error: 'malformed', detail: e.message }; }
}

const params = new URLSearchParams(location.search);
const DEMO = params.get('demo') === '1';
const DATA_DIR = DEMO ? 'data/demo/' : 'data/';
const PERIOD_KEY = 'mygymdash.period';

const S = {
  sessions: [], body: [], byId: new Map(), daily: new Map(), lifts: {}, cardio: [],
  today: dateInTZ(new Date()), period: SETTINGS.period, win: null, first: null, firstTrain: null,
};
try { const p = localStorage.getItem(PERIOD_KEY); if (['4W', '12W', '6M', 'ALL'].includes(p)) S.period = p; } catch { /* storage unavailable */ }

function showFatal(title, body) {
  $('#dash').hidden = true;
  const el = $('#fatal');
  el.hidden = false;
  el.innerHTML = `<div class="state-card fade-in">${icon('info-circle')}<h2>${esc(title)}</h2><p>${body}</p>
    <p class="mt-3"><a href="help.html">查看使用帮助</a>${DEMO ? '' : ' · <a href="?demo=1">先看看示例数据</a>'}</p></div>`;
}

async function main() {
  autoHydrateIcons();
  applyChrome();
  if (!SETTINGS.show.achievements) $('#achv').hidden = true;
  $('#planText').textContent = `计划：${PLAN_TEXT}`;
  $('#demoLink').href = DEMO ? './' : '?demo=1';
  $('#demoLink').textContent = DEMO ? '查看真实数据' : '查看示例数据';
  probeCredits();

  const [tr, bd] = await Promise.all([fetchJson(`${DATA_DIR}trains.json`), fetchJson(`${DATA_DIR}body.json`), loadExerciseMap()]);
  if (tr.error) {
    const msg = {
      missing: '还没有同步任何训练数据。同步任务第一次运行后，这里会自动显示。',
      malformed: `训练数据文件无法解析（${esc(tr.detail)}）。可以重新运行一次同步任务。`,
    }[tr.error] || `无法读取训练数据（${esc(tr.detail)}）。请检查网络后刷新。`;
    showFatal(tr.error === 'missing' ? '暂无数据' : '数据加载失败', msg);
    return;
  }
  let trains;
  try { trains = normalizeTrains(tr.json); } catch (e) {
    showFatal('数据格式无法识别', esc(e instanceof DataError ? e.userMessage : e.message));
    console.error(e);
    return;
  }
  let body = { records: [], warnings: [] };
  if (!bd.error) { try { body = normalizeBody(bd.json); } catch (e) { console.warn('[body]', e.message); } }
  else if (bd.error !== 'missing') console.warn('[body] not loaded:', bd.detail);
  if (trains.warnings.length || body.warnings.length) console.info('[adapter] warnings:', [...trains.warnings, ...body.warnings]);

  if (DEMO || trains.placeholder || body.placeholder) $('#sampleBadge').hidden = false;
  const gen = trains.generatedAt || body.generatedAt;
  if (gen) {
    $('#updated').textContent = `更新于 ${fmtMD(dateInTZ(gen))} ${fmtTime(gen)}`;
    $('#footUpdated').textContent = `数据生成于 ${dateInTZ(gen)} ${fmtTime(gen)}（${TZ}）`;
  }

  S.sessions = enrich(trains.sessions, body.records);
  S.body = body.records;
  S.sessions.forEach((s) => S.byId.set(s.id, s));
  for (const s of S.sessions) {
    const d = S.daily.get(s.datestr) || { datestr: s.datestr, volumeKg: 0, durationMin: 0, sessions: [] };
    d.volumeKg += s.volumeKg; d.durationMin += (s.durationS || 0) / 60; d.sessions.push(s);
    S.daily.set(s.datestr, d);
  }
  S.lifts = liftSeries(S.sessions, S.body);
  S.cardio = cardioRecords(S.sessions);

  $('#periodSeg').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      S.period = b.dataset.p;
      try { localStorage.setItem(PERIOD_KEY, S.period); } catch { /* ignore */ }
      renderTrends();
    };
  });

  renderHead();
  renderAchievements();
  renderTrends();
  renderCalendar();
  renderSessions();
  setupNavSpy();
}

/** Everything that depends on the global period. */
function renderTrends() {
  S.first = [S.sessions[0]?.datestr, S.body[0]?.datestr].filter(Boolean).sort()[0] || S.today;
  S.firstTrain = S.sessions[0]?.datestr || S.first;
  S.win = periodWindow(S.period, S.today, S.first);
  $('#periodSeg').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === S.period)));
  $('#exportPdf').href = `report.html?period=${S.period}${DEMO ? '&demo=1' : ''}`;
  renderKpis();
  renderVolume();
  renderLifts();
  renderAdherence();
  renderMuscleMap();
  renderCardio();
  renderBody();
}

// ---------- header ----------
function renderHead() {
  const d = dayOf(S.today);
  $('#todayLabel').textContent = `${d.getUTCFullYear()} · ${d.getUTCMonth() + 1}月${d.getUTCDate()}日 · 周${WD[d.getUTCDay()]}`;
  const ss = S.sessions;
  if (!ss.length) { $('#headSummary').textContent = '还没有训练记录。同步到第一条训练后，这里会显示趋势。'; return; }
  const nStr = ss.filter((s) => s.kind !== 'cardio').length;
  $('#headSummary').textContent = `${fmtDate(ss[0].datestr, { weekday: false, year: true })} 至 ${fmtDate(ss.at(-1).datestr, { weekday: false })} · ${ss.length} 次训练（力量 ${nStr} · 有氧 ${ss.length - nStr}）`;
}

// ---------- KPI strip ----------
function renderKpis() {
  const w = S.win;
  const cur = periodTotals(S.sessions, S.body, w.start, w.end, S.today, S.firstTrain);
  const prev = periodTotals(S.sessions, S.body, w.prevStart, w.prevEnd, S.today, S.firstTrain) || {};
  const sparkWeeks = lastWeeks(S.today, 12);
  const wk = weekly(S.sessions, sparkWeeks, S.today, S.firstTrain);
  const bodyW = S.body.filter((r) => r.type === 'weight');
  const wWeekly = sparkWeeks.map((m) => mean(bodyW.filter((r) => r.datestr >= m && r.datestr <= addDays(m, 6)).map((r) => r.value)));
  const t = theme();
  const prevLabel = `vs 前 ${w.weeks.length} 周`;
  const hasStrength = S.sessions.some((s) => s.volumeKg > 0);
  const tiles = [
    { ico: 'calendar-stats', label: '训练次数', value: `${cur.sessions}<small>次</small>`, d: delta(cur.sessions, prev.sessions), spark: wk.sessions },
    hasStrength
      ? { ico: 'barbell', label: '训练量', value: fmtKg(cur.volume), d: delta(cur.volume, prev.volume), spark: wk.volume }
      : { ico: 'barbell', label: '训练量', value: '—', d: '<span class="delta-flat">暂无力量训练</span>', spark: wk.volume },
    { ico: 'clock', label: '训练时长', value: `${nf(cur.hours, 1)}<small>h</small>`, d: delta(cur.hours, prev.hours), spark: wk.hours },
    { ico: 'target', label: '计划完成率', value: cur.adherence === null ? '—' : `${Math.round(cur.adherence * 100)}<small>%</small>`, d: cur.adherence !== null && prev.adherence != null ? delta(cur.adherence * 100, prev.adherence * 100, { abs: true, unit: ' pt' }) : '<span class="delta-flat">— 无对比</span>', spark: wk.adherence.map((v) => (v === null ? null : v * 100)) },
    { ico: 'route', label: '有氧距离', value: `${nf(cur.cardioKm, 1)}<small>km</small>`, d: delta(cur.cardioKm, prev.cardioKm), spark: wk.cardioKm },
    cur.weightLast || bodyW.length
      ? { ico: 'scale', label: '体重', value: cur.weightLast ? `${cur.weightLast.value.toFixed(1)}<small>kg</small>` : `${bodyW.at(-1).value.toFixed(1)}<small>kg</small>`, d: cur.weightRate !== null ? `<span class="${cur.weightRate <= 0 ? 'delta-good' : 'delta-bad'}">${cur.weightRate <= 0 ? '▼' : '▲'} ${Math.abs(cur.weightRate).toFixed(2)} kg/周</span>` : '<span class="delta-flat">数据不足</span>', spark: wWeekly, goodDown: true }
      : { ico: 'scale', label: '体重', value: '—', d: '<span class="delta-flat">暂无身体数据</span>', spark: [] },
  ];
  $('#kpis').innerHTML = tiles.map((x) => `<div class="kpi">
      <div class="kpi-label eyebrow">${icon(x.ico)}<span class="zh">${x.label}</span></div>
      <div class="kpi-row"><div class="kpi-value">${x.value}</div><div class="kpi-spark" title="近 12 周">${sparkline(x.spark, { color: t.gold })}</div></div>
      <div class="kpi-foot">${x.d}<span class="kpi-cmp">${x.label === '体重' ? '区间趋势' : prevLabel}</span></div>
      ${x.sub ? `<div class="kpi-sub">${x.sub}</div>` : ''}</div>`).join('');
}

// ---------- achievements (all-time; badge art: img/badges/, vectorized from the user's artwork) ----------
const MILESTONES = [10, 25, 50, 100, 200, 365, 500, 1000];
function renderAchievements() {
  const box = $('#achv');
  if (!SETTINGS.show.achievements) { box.hidden = true; return; }
  const ss = S.sessions;
  if (!ss.length) { box.hidden = true; return; }
  // PRs: every time a main lift's e1RM beat all previous sessions (first session excluded)
  let prCount = 0;
  let lastPr = null;
  for (const l of MAIN_LIFTS) {
    const st = liftStats(S.lifts[l.key], '0000-00-00', '9999-12-31');
    st.pts.forEach((p, i) => { if (i > 0 && st.prs[i]) { prCount += 1; if (!lastPr || p.datestr >= lastPr.datestr) lastPr = { ...p, label: l.label }; } });
  }
  // weekly streak: consecutive weeks with ≥1 session, counting back from this week (or last week if this one is still empty)
  const weeks = weeksInRange(ss[0].datestr, S.today);
  const w = weekly(ss, weeks, S.today, ss[0].datestr);
  let i = w.sessions.length - 1;
  if (i >= 0 && !w.sessions[i]) i -= 1;
  let streak = 0;
  for (; i >= 0 && w.sessions[i] > 0; i -= 1) streak += 1;
  const fullWeeks = w.strength.filter((n, k) => w.planned[k] && n >= w.planned[k]).length;
  const vol = ss.reduce((a, s) => a + s.volumeKg, 0);
  const sets = ss.reduce((a, s) => a + (s.workSets || 0), 0);
  const km = S.cardio.reduce((a, c) => a + (c.distanceKm || 0), 0);
  const bw = S.body.filter((r) => r.type === 'weight');
  const dW = bw.length >= 2 ? bw.at(-1).value - bw[0].value : null;
  const next = MILESTONES.find((m) => m > ss.length);
  const items = [
    { b: 'pr', v: `${prCount}<small>次</small>`, l: '主项新纪录', t: lastPr ? `最近：${lastPr.label} ${lastPr.e1rm.toFixed(1)}kg（${lastPr.datestr}）` : '', on: prCount > 0 },
    { b: 'streak', v: `${streak}<small>周</small>`, l: '连续训练周', on: streak > 0 },
    { b: 'week', v: `${fullWeeks}<small>周</small>`, l: `达成每周 ${PLAN_PER_WEEK} 练`, on: fullWeeks > 0 },
    { b: 'volume', v: vol >= 1000 ? `${nf(vol / 1000, 1)}<small>t</small>` : `${nf(vol)}<small>kg</small>`, l: '累计训练量', on: vol > 0 },
    { b: 'heart', v: `${nf(km, 1)}<small>km</small>`, l: '累计有氧距离', on: km > 0 },
    { b: 'weight-down', v: dW === null ? '—' : `${dW > 0 ? '+' : ''}${dW.toFixed(1)}<small>kg</small>`, l: '体重累计变化', on: dW !== null && dW < 0 },
    { b: 'muscle', v: `${nf(sets)}<small>组</small>`, l: '累计工作组', on: sets > 0 },
    { b: 'milestone', v: `${ss.length}<small>次</small>`, l: next ? `距 ${next} 次还差 ${next - ss.length}` : '训练次数', on: ss.length >= MILESTONES[0] },
  ];
  box.hidden = false;
  box.innerHTML = items.map((x) => `<div class="ach${x.on ? '' : ' locked'}" title="${esc(x.t || x.l)}">
    <img src="img/badges/badge-${x.b}.svg" alt="" width="40" height="40"><div style="min-width:0"><div class="v">${x.v}</div><div class="l">${x.l}</div></div></div>`).join('');
}

// ---------- weekly volume ----------
function renderVolume() {
  const box = $('#volChart');
  if (!S.sessions.length) { box.innerHTML = stateBox('还没有训练记录', '同步后这里会显示每周训练量趋势。', 'chart-bar'); box.style.height = 'auto'; return; }
  const w = weekly(S.sessions, S.win.weeks, S.today, S.firstTrain);
  const hasVolume = w.volume.some((v) => v > 0);
  const colors = Object.fromEntries(w.groups.map((g) => [g, muscleColor(g)]));
  box.style.height = hasVolume ? '' : '220px';
  $('#volNote').hidden = hasVolume;
  $('#volSub').textContent = hasVolume ? '按肌群堆叠（kg）· 虚线为 4 周滚动均值 · 下方为每周训练时长与次数' : '每周训练时长（柱上数字为次数）';
  mount(box, volumeTrendOption(w, { colors, hasVolume, compact: isMobile() }));
  const tot = w.volume.reduce((a, b) => a + b, 0);
  const wkAvg = tot / w.weeks.length;
  const sess = w.sessions.reduce((a, b) => a + b, 0);
  const hrs = w.hours.reduce((a, b) => a + b, 0);
  $('#volStats').innerHTML = `<div class="stat-strip">${stat('周均训练量', hasVolume ? `${nf(wkAvg)}<small>kg</small>` : '—')}${stat('周均次数', `${nf(sess / w.weeks.length, 1)}<small>次</small>`)}${stat('周均时长', `${nf(hrs / w.weeks.length, 1)}<small>h</small>`)}</div>`;
  box.setAttribute('aria-label', `每周训练量：${w.weeks.map((x, i) => `${x} ${Math.round(w.volume[i])}kg ${w.sessions[i]}次`).join('；')}`);
}

// ---------- strength small multiples ----------
const liftLoad = (top) => (top.bodyweight ? `自重${top.weight ? ` +${trimNum(top.weight)}` : ''}` : `${trimNum(top.weight ?? top.kg)} ${top.unit || 'kg'}`);
function liftCardStats(lift) {
  return liftStats(S.lifts[lift.key], S.win.start, S.win.end);
}
function renderLifts() {
  const box = $('#lifts');
  const any = MAIN_LIFTS.some((l) => S.lifts[l.key].length);
  if (!any) {
    box.className = 'lifts lifts-empty';
    box.innerHTML = stateBox('还没有力量训练记录', '在训记中记录卧推、深蹲、硬拉、推肩、划船或引体后，这里会按动作显示估算 1RM 的走势、区间变化和个人纪录。', 'chart-line');
    return;
  }
  box.className = 'lifts';
  box.innerHTML = MAIN_LIFTS.map((l) => {
    const st = liftCardStats(l);
    const last = st.pts.at(-1);
    const allTimeBest = Math.max(0, ...S.lifts[l.key].map((p) => p.e1rm || 0));
    const ch = st.change;
    return `<button type="button" class="lift" data-k="${l.key}" ${st.pts.length ? '' : 'disabled'} aria-label="${l.label} 估算 1RM，点击放大">
      <div class="lift-head">
        <span class="eyebrow">${l.label}${st.prs.some(Boolean) ? '<img class="lift-pr" src="img/badges/badge-pr.svg" alt="区间内创纪录" title="区间内创历史纪录">' : ''}</span>
        <span class="lift-chg ${ch === null ? 'delta-flat' : ch >= 0 ? 'delta-good' : 'delta-bad'}">${ch === null ? '—' : `${ch >= 0 ? '▲' : '▼'} ${Math.abs(ch).toFixed(1)}%`}</span>
      </div>
      <div class="lift-val">${last ? `${last.e1rm.toFixed(1)}<small>kg</small>` : '—'}</div>
      <div class="lift-sub">${last ? `${liftLoad(last.top)} × ${last.top.reps} · PR ${allTimeBest.toFixed(1)}` : '区间内无记录'}</div>
      <div class="lift-chart" id="lift-${l.key}"></div>
    </button>`;
  }).join('');
  for (const l of MAIN_LIFTS) {
    const st = liftCardStats(l);
    const el = $(`#lift-${l.key}`);
    if (st.pts.length) mount(el, liftOption(st, { allPoints: S.lifts[l.key] }));
    else el.innerHTML = '<div class="lift-none">—</div>';
  }
  box.querySelectorAll('.lift').forEach((b) => { b.onclick = () => openLift(b.dataset.k); });
}

let liftModal = null;
function openLift(key) {
  const l = MAIN_LIFTS.find((x) => x.key === key);
  const st = liftCardStats(l);
  if (!st.pts.length) return;
  $('#liftModalTitle').textContent = `${l.label} · 估算 1RM`;
  const best = st.pts[st.pr];
  const allBest = Math.max(...S.lifts[key].map((p) => p.e1rm || 0));
  $('#liftModalStats').innerHTML = `<div class="stat-strip">
    ${stat('最新', `${st.pts.at(-1).e1rm.toFixed(1)}<small>kg</small>`)}
    ${stat('区间最佳', `${best.e1rm.toFixed(1)}<small>kg</small>`, best.datestr)}
    ${stat('历史 PR', `${allBest.toFixed(1)}<small>kg</small>`)}
    ${stat('趋势', st.trend ? `${st.trend.perWeek >= 0 ? '+' : ''}${st.trend.perWeek.toFixed(2)}<small>kg/周</small>` : '—', st.change !== null ? `区间 ${st.change >= 0 ? '+' : ''}${st.change.toFixed(1)}%` : '')}
    ${stat('训练次数', `${st.pts.length}<small>次</small>`)}</div>`;
  const el = $('#liftModalChart');
  const modalEl = $('#liftModal');
  const draw = () => {
    const inst = mount(el, liftOption(st, { big: true, allPoints: S.lifts[key] }));
    if (inst) { inst.off('click'); inst.on('click', (p) => { const pt = st.pts.find((x) => x.datestr === p.value?.[0]); if (pt) { liftModal?.hide(); openDetail(pt.sessionId); } }); }
  };
  if (window.bootstrap) {
    liftModal = liftModal || new window.bootstrap.Modal(modalEl);
    modalEl.addEventListener('shown.bs.modal', draw, { once: true });
    liftModal.show();
  } else { modalEl.classList.add('show'); modalEl.style.display = 'block'; draw(); }
}

// ---------- calendar ----------
let calMetric = null;
function renderCalendar() {
  const el = $('#calChart');
  const seg = $('#calSeg');
  if (!calMetric) calMetric = S.sessions.some((s) => s.volumeKg > 0) ? 'volume' : 'duration';
  seg.querySelectorAll('button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.metric === calMetric));
    b.onclick = () => { calMetric = b.dataset.metric; renderCalendar(); };
  });
  if (!S.sessions.length) { el.innerHTML = stateBox('还没有训练记录', '同步到第一条训练后，这里会显示训练日历。', 'calendar'); el.style.height = 'auto'; return; }
  const width = el.clientWidth || el.parentElement.clientWidth || 360;
  const target = isMobile() ? 22 : 20;
  const weeks = Math.max(10, Math.min(53, Math.floor((width - 34) / target)));
  const cell = Math.floor((width - 34) / weeks);
  const end = S.today;
  const start = addDays(weekStart(end), -7 * (weeks - 1));
  const days = [];
  let max = 0;
  for (const d of S.daily.values()) {
    if (d.datestr < start || d.datestr > end) continue;
    const v = calMetric === 'volume' ? d.volumeKg : d.durationMin;
    max = Math.max(max, v);
    days.push([d.datestr, v, d.sessions.map((s) => esc(s.title)).join(' · ')]);
  }
  el.style.height = `${cell * 7 + 26}px`;
  const inst = mount(el, calendarOption({ range: [start, end], days, max, unit: calMetric === 'volume' ? 'kg' : '分钟', label: calMetric === 'volume' ? '训练量' : '时长', cellSize: [cell, cell] }));
  const active = days.filter((d) => d[1] > 0).length;
  $('#calNote').textContent = `近 ${weeks} 周 · ${active} 个训练日 · 点击方块查看当天训练`;
  if (inst) { inst.off('click'); inst.on('click', (p) => { const d = S.daily.get(p.data?.[0]); if (d) openDetail(d.sessions[0].id); }); }
}

// ---------- adherence ----------
function renderAdherence() {
  const box = $('#adhChart');
  const w = weekly(S.sessions, S.win.weeks, S.today, S.firstTrain);
  const planned = w.planned.reduce((a, b) => a + b, 0);
  const done = w.strength.reduce((a, n, i) => a + Math.min(n, w.planned[i]), 0);
  const full = w.strength.filter((n, i) => w.planned[i] && n >= w.planned[i]).length;
  $('#adhStats').innerHTML = `<div class="stat-strip">${stat('完成率', planned ? `${Math.round((done / planned) * 100)}<small>%</small>` : '—')}${stat('达标周', `${full}<small>/ ${w.planned.filter((x) => x > 0).length}</small>`)}</div>`;
  if (!S.sessions.some((s) => s.kind !== 'cardio')) {
    box.innerHTML = stateBox('还没有力量训练记录', `计划每周 ${PLAN_PER_WEEK} 次力量训练；记录后这里会逐周对比计划与实际。`, 'target');
    box.style.height = 'auto';
    return;
  }
  box.style.height = '';
  mount(box, adherenceOption(w, PLAN_PER_WEEK));
}

// ---------- muscle map ----------
const MUSCLE_LABEL = {
  chest: '胸', 'front-deltoids': '三角肌前束', 'back-deltoids': '三角肌后束', biceps: '肱二头肌', triceps: '肱三头肌',
  forearm: '前臂', abs: '腹直肌', obliques: '腹斜肌', quadriceps: '股四头肌', hamstring: '腘绳肌', gluteal: '臀肌',
  calves: '小腿', adductor: '内收肌', abductors: '外展肌', trapezius: '斜方肌', 'upper-back': '上背', 'lower-back': '下背', neck: '颈部',
};
const svgCache = new Map();
function loadSvg(url) {
  if (!svgCache.has(url)) {
    svgCache.set(url, fetch(url).then((r) => (r.ok ? r.text() : null)).then((x) => (x ? sanitizeSvg(x) : null)).catch(() => null));
  }
  return svgCache.get(url);
}
function rampColor(v, max) {
  const t = theme();
  if (!(v > 0)) return null;
  const steps = t.heat.slice(1, 5); // gold-5 … gold-11
  const x = Math.min(1, v / max);
  return steps[Math.min(steps.length - 1, Math.floor(x * steps.length))];
}
async function renderMuscleMap() {
  const box = $('#muscleMap');
  const sets = muscleSetsPerWeek(S.sessions, S.win.start, S.win.end, S.win.weeks.length);
  const entries = Object.entries(sets).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const [front, back] = await Promise.all([loadSvg('assets/body/front.svg'), loadSvg('assets/body/back.svg')]);
  if (!entries.length) {
    box.innerHTML = stateBox('还没有力量训练记录', '记录力量训练后，这里会在人体图上标出各肌群的每周训练组数。', 'stretching')
      + (front && back ? `<div class="body-figs dim">${front}${back}</div>` : '');
    return;
  }
  const max = Math.max(10, entries[0][1]);
  const figs = front && back ? `<div class="body-figs"><figure>${front}<figcaption class="eyebrow">正面</figcaption></figure><figure>${back}<figcaption class="eyebrow">背面</figcaption></figure></div>` : '';
  const t = theme();
  const list = `<table class="tbl tbl-compact"><thead><tr><th>肌群</th><th class="r">组/周</th><th class="d-none d-sm-table-cell" style="width:40%"></th></tr></thead><tbody>${entries.slice(0, 8).map(([m, v]) => `
    <tr><td>${esc(MUSCLE_LABEL[m] || m)}</td><td class="r num">${v.toFixed(1)}</td><td class="d-none d-sm-table-cell"><span class="hbar"><i style="width:${Math.min(100, (v / max) * 100)}%;background:${rampColor(v, max)}"></i></span></td></tr>`).join('')}</tbody></table>`;
  box.innerHTML = `<div class="musclemap-grid">${figs}<div>${list}<div class="ramp mt-2"><span>0</span>${t.heat.slice(1, 5).map((c) => `<i style="background:${c}"></i>`).join('')}<span>${max.toFixed(0)}+ 组/周</span></div></div></div>`;
  box.querySelectorAll('[data-muscle]').forEach((p) => {
    const m = p.getAttribute('data-muscle');
    const v = sets[m] || 0;
    const c = rampColor(v, max);
    if (c) p.style.fill = c;
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = `${MUSCLE_LABEL[m] || m}：${v.toFixed(1)} 组/周`;
    p.appendChild(title);
  });
}

// ---------- cardio ----------
function renderCardio() {
  const box = $('#cardioBody');
  const all = S.cardio;
  if (!all.length) { box.innerHTML = stateBox('还没有有氧记录', '跑步、骑行、椭圆机或从 Apple 健康导入的运动会显示在这里。', 'heart-rate-monitor'); return; }
  const { start, end, prevStart, prevEnd, weeks } = S.win;
  const rows = all.filter((r) => r.datestr >= start && r.datestr <= end);
  const prev = all.filter((r) => r.datestr >= prevStart && r.datestr <= prevEnd);
  const tot = (rs, k) => rs.reduce((a, r) => a + (r[k] || 0), 0);
  const hrAvg = (rs) => mean(rs.map((r) => r.hrAvg));
  const w = weekly(S.sessions, weeks, S.today, S.firstTrain);
  const eff = efficiency(rows);
  const effReg = eff.length >= 2 ? linearRegression(eff.map((e) => daysBetween(eff[0].datestr, e.datestr)), eff.map((e) => e.value)) : null;
  const effTrend = effReg ? [eff[0], eff.at(-1)].map((e) => [e.datestr, +(effReg.intercept + effReg.slope * daysBetween(eff[0].datestr, e.datestr)).toFixed(2)]) : null;
  const effChange = effTrend ? pctChange(effTrend[0][1], effTrend[1][1]) : null;
  const t = theme();
  const hrPts = rows.filter((r) => r.hrAvg).map((r) => [r.datestr, Math.round(r.hrAvg)]).reverse();
  const hrReg = hrPts.length >= 2 ? linearRegression(hrPts.map((p) => daysBetween(hrPts[0][0], p[0])), hrPts.map((p) => p[1])) : null;
  const hrTrend = hrReg ? [hrPts[0], hrPts.at(-1)].map((p) => [p[0], +(hrReg.intercept + hrReg.slope * daysBetween(hrPts[0][0], p[0])).toFixed(1)]) : null;
  const xLabels = weeks;
  const minis = [
    { id: 'cDist', label: '每周距离', value: `${nf(tot(rows, 'distanceKm'), 1)}<small>km</small>`, d: delta(tot(rows, 'distanceKm'), tot(prev, 'distanceKm')), opt: cardioMiniOption({ x: xLabels, values: w.cardioKm.map((v) => +v.toFixed(2)), unit: 'km', label: '距离', fmt: (v) => (+v).toFixed(1) }) },
    { id: 'cTime', label: '每周时长', value: `${nf(tot(rows, 'durationS') / 3600, 1)}<small>h</small>`, d: delta(tot(rows, 'durationS'), tot(prev, 'durationS')), opt: cardioMiniOption({ x: xLabels, values: w.cardioMin.map((v) => Math.round(v)), unit: '分钟', label: '时长', color: t.text2 }) },
    { id: 'cKcal', label: '每周消耗', value: `${nf(tot(rows, 'kcal'))}<small>千卡</small>`, d: delta(tot(rows, 'kcal'), tot(prev, 'kcal')), opt: cardioMiniOption({ x: xLabels, values: w.cardioKcal.map((v) => Math.round(v)), unit: '千卡', label: '消耗', color: t.goldDim }) },
    { id: 'cHr', label: '平均心率 / 次', value: hrAvg(rows) ? `${Math.round(hrAvg(rows))}<small>bpm</small>` : '—', d: hrAvg(rows) && hrAvg(prev) ? delta(hrAvg(rows), hrAvg(prev), { abs: true, unit: ' bpm', goodWhenUp: false }) : '<span class="delta-flat">— 无对比</span>', opt: hrPts.length ? cardioMiniOption({ values: hrPts, kind: 'scatter', unit: 'bpm', label: '平均心率', color: t.text2, trend: hrTrend, time: true }) : null },
    { id: 'cEff', label: '有氧效率', value: eff.length ? `${eff.at(-1).value.toFixed(1)}` : '—', d: effChange !== null ? delta(effTrend[1][1], effTrend[0][1] ? effTrend[0][1] : null) : '<span class="delta-flat">数据不足</span>', hint: '步行/跑步：每分钟米数 ÷ 平均心率 × 100，越高说明同样心率下更快', opt: eff.length ? cardioMiniOption({ values: eff.map((e) => [e.datestr, +e.value.toFixed(2)]), kind: 'scatter', unit: '', label: '效率', color: t.gold, trend: effTrend, time: true, fmt: (v) => (+v).toFixed(1) }) : null },
  ];
  const recent = all.slice(0, 8);
  box.innerHTML = `<div class="minis">${minis.map((m) => `<div class="mini" ${m.hint ? `title="${esc(m.hint)}"` : ''}>
      <div class="lift-head"><span class="eyebrow">${m.label}</span><span class="mini-d">${m.d}</span></div>
      <div class="lift-val">${m.value}</div>
      <div class="lift-chart" id="${m.id}">${m.opt ? '' : '<div class="lift-none">—</div>'}</div></div>`).join('')}</div>
    <div class="eyebrow mt-4 mb-2">最近记录</div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>日期</th><th>项目</th><th class="r">距离 km</th><th class="r">时长</th><th class="r d-none d-md-table-cell">配速/速度</th><th class="r">心率 均/峰</th><th class="r d-none d-sm-table-cell">千卡</th></tr></thead>
    <tbody>${recent.map((r) => {
      const speed = isCycling(r) ? (r.distanceKm && r.durationS ? `${(r.distanceKm / (r.durationS / 3600)).toFixed(1)} km/h` : '—') : fmtPace(r.paceS);
      return `<tr class="clickable" data-id="${esc(r.sessionId)}" tabindex="0"><td class="num">${fmtMD(r.datestr)}</td><td>${esc(r.name)}</td><td class="r num">${r.distanceKm ? r.distanceKm.toFixed(2) : '—'}</td><td class="r num">${fmtDurShort(r.durationS)}</td><td class="r num d-none d-md-table-cell">${speed}</td><td class="r num">${r.hrAvg ? `${Math.round(r.hrAvg)}<span class="text-2">/${r.hrMax ? Math.round(r.hrMax) : '—'}</span>` : '—'}</td><td class="r num d-none d-sm-table-cell">${r.kcal ? nf(r.kcal) : '—'}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  for (const m of minis) if (m.opt) mount($(`#${m.id}`), m.opt);
  box.querySelectorAll('tr.clickable').forEach((tr) => {
    tr.onclick = () => openDetail(tr.dataset.id);
    tr.onkeydown = (e) => { if (e.key === 'Enter') openDetail(tr.dataset.id); };
  });
}

// ---------- body ----------
function renderBody() {
  const sec = $('#body');
  const b = bodySeries(S.body, S.win.start, S.win.end);
  if (!b.hasAny) {
    sec.hidden = true;
    document.querySelectorAll('a[href="#body"]').forEach((a) => { a.hidden = true; });
    return;
  }
  sec.hidden = false;
  if (!b.weights.length && !b.fats.length) {
    $('#bodyStats').innerHTML = '';
    $('#bodyChart').innerHTML = stateBox('区间内没有身体数据', '切换到更长的区间（例如 ALL）查看历史记录。', 'scale');
    $('#bodyChart').style.height = 'auto';
    $('#compCol').hidden = true;
    return;
  }
  const lw = b.ma.at(-1);
  const lf = b.fats.at(-1);
  const c0 = b.comp[0];
  const c1 = b.comp.at(-1);
  const sign = (v, d = 1) => `${v > 0 ? '+' : ''}${v.toFixed(d)}`;
  $('#bodyStats').innerHTML = `<div class="stat-strip">
    ${lw ? stat('体重 · 7 日均值', `${lw.value.toFixed(1)}<small>kg</small>`) : ''}
    ${b.rate !== null ? stat('变化速率', `<span class="${b.rate <= 0 ? 'delta-good' : 'delta-bad'}">${sign(b.rate, 2)}</span><small>kg/周</small>`, '区间内线性趋势') : ''}
    ${lf ? stat('体脂率', `${lf.value.toFixed(1)}<small>%</small>`, b.fats.length > 1 ? `区间 ${sign(lf.value - b.fats[0].value)} pt` : '') : ''}
    ${c1 && c0 !== c1 ? stat('去脂体重', `${c1.leanKg.toFixed(1)}<small>kg</small>`, `<span class="${c1.leanKg >= c0.leanKg ? 'delta-good' : 'delta-bad'}">${sign(c1.leanKg - c0.leanKg)} kg</span>`) : ''}
    ${c1 && c0 !== c1 ? stat('脂肪量', `${c1.fatKg.toFixed(1)}<small>kg</small>`, `<span class="${c1.fatKg <= c0.fatKg ? 'delta-good' : 'delta-bad'}">${sign(c1.fatKg - c0.fatKg)} kg</span>`) : ''}</div>`;
  const box = $('#bodyChart');
  box.style.height = '';
  mount(box, bodyOption(b, { compact: isMobile() }));
  const hasComp = b.comp.length >= 2;
  $('#compCol').hidden = !hasComp;
  $('#bodyMainCol').className = hasComp ? 'col-lg-8' : 'col-12';
  if (hasComp) mount($('#compChart'), compositionOption(b.comp));
}

// ---------- session list ----------
let listFilter = 'all';
let listLimit = 8;
function renderSessions() {
  const seg = $('#sessSeg');
  seg.querySelectorAll('button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.f === listFilter));
    b.onclick = () => { listFilter = b.dataset.f; listLimit = 8; renderSessions(); };
  });
  const all = [...S.sessions].reverse().filter((s) => listFilter === 'all' || (listFilter === 'cardio' ? s.kind === 'cardio' : s.kind !== 'cardio'));
  const list = $('#sessList');
  const more = $('#sessMore');
  if (!all.length) {
    list.innerHTML = stateBox(listFilter === 'strength' ? '还没有力量训练记录' : '暂无记录', listFilter === 'strength' ? '在训记中完成一次力量训练并同步后会出现在这里。' : '同步后会出现在这里。', 'list-details');
    more.hidden = true;
    return;
  }
  list.innerHTML = all.slice(0, listLimit).map((s) => {
    const muscles = [...new Set(s.movements.map((m) => m.muscle))];
    const c = s.cardio[0];
    const right = s.volumeKg > 0 ? `<div class="num">${nf(s.volumeKg)}</div><div class="lbl">KG</div>`
      : c?.distanceKm ? `<div class="num">${c.distanceKm.toFixed(2)}</div><div class="lbl">KM</div>`
        : `<div class="num">${fmtDurShort(s.durationS)}</div><div class="lbl">时长</div>`;
    return `<button type="button" class="sess" data-id="${esc(s.id)}">
      <span class="sess-bar" style="background:${s.color || 'var(--gold-9)'}"></span>
      <span style="min-width:0">
        <span class="sess-title"><span>${esc(s.title)}</span></span>
        <span class="sess-meta"><span class="num">${fmtDate(s.datestr)}</span>${s.start ? `<span class="num">${fmtTime(s.start)}</span>` : ''}<span>${fmtDur(s.durationS)}</span><span>${s.movements.length} 个动作</span></span>
        <span class="chips">${muscles.map((m) => `<span class="chip"><i style="background:${muscleColor(m)}"></i>${m}</span>`).join('')}</span>
      </span>
      <span class="sess-right">${right}</span></button>`;
  }).join('');
  list.querySelectorAll('.sess').forEach((b) => { b.onclick = () => openDetail(b.dataset.id); });
  more.hidden = all.length <= listLimit;
  more.textContent = `显示更多（还有 ${all.length - listLimit} 条）`;
  more.onclick = () => { listLimit += 10; renderSessions(); };
}

// ---------- session detail ----------
let offcanvas = null;
function openDetail(id) {
  const s = S.byId.get(id);
  if (!s) return;
  hideAllTips();
  const sameDay = S.daily.get(s.datestr)?.sessions || [s];
  const el = $('#detail');
  $('#detailTitle').innerHTML = `<span class="dot" style="background:${s.color || 'var(--gold-9)'}"></span>${esc(s.title)}`;
  $('#detailSub').textContent = `${fmtDate(s.datestr, { year: true })}${s.start ? ` · ${fmtTime(s.start)}${s.end ? `–${fmtTime(s.end)}` : ''}` : ''}`;
  const sets = s.workSets;
  const hr = s.hr?.avg || s.cardio.find((c) => c.hrAvg)?.hrAvg;
  let html = '';
  if (sameDay.length > 1) {
    html += `<div class="day-tabs seg" role="group" aria-label="当天的训练">${sameDay.map((x) => `<button type="button" data-id="${esc(x.id)}" aria-pressed="${x.id === s.id}">${esc(x.title)}</button>`).join('')}</div>`;
  }
  html += `<div class="stat-row">
    ${stat('时长', `${s.durationS ? Math.round(s.durationS / 60) : '—'}<small>分钟</small>`)}
    ${stat('训练量', `${s.volumeKg ? nf(s.volumeKg) : '—'}<small>kg</small>`)}
    ${stat('正式组', `${sets || '—'}<small>组</small>`)}
    ${stat('平均心率', `${hr ? Math.round(hr) : '—'}<small>bpm</small>`)}</div>`;
  // Heart-rate curve: strength sessions carry it on the train, Apple Health workouts on the set.
  const hrInfo = s.hr?.curve ? s.hr : s.movements.flatMap((m) => m.sets).find((x) => x.hr?.curve)?.hr;
  if (hrInfo) {
    html += `<div class="hr-block"><div class="hr-head"><span class="eyebrow">心率</span><span class="num text-2">${[hrInfo.avg && `均 ${Math.round(hrInfo.avg)}`, hrInfo.max && `最高 ${Math.round(hrInfo.max)}`, hrInfo.min && `最低 ${Math.round(hrInfo.min)}`].filter(Boolean).join(' · ')} bpm</span></div><div class="chart chart-hr" id="hrChart" role="img" aria-label="心率曲线"></div></div>`;
  }
  html += `<div class="eyebrow mb-2">动作 · ${s.movements.length}</div>`;
  const ms = s.movements;
  for (let i = 0; i < ms.length; i += 1) {
    const g = ms[i].groupId;
    if (g !== null && g !== undefined && g !== '' && ms[i + 1]?.groupId === g) {
      let j = i;
      const grp = [];
      while (j < ms.length && ms[j].groupId === g) { grp.push(ms[j]); j += 1; }
      html += `<div class="ss-group"><div class="ss-label eyebrow">超级组</div>${grp.map(movementHtml).join('')}</div>`;
      i = j - 1;
    } else html += movementHtml(ms[i]);
  }
  const bodyEl = $('#detailBody');
  dispose($('#hrChart'));
  bodyEl.innerHTML = html;
  bodyEl.scrollTop = 0;
  if (hrInfo) mount($('#hrChart'), hrCurveOption(hrInfo.curve, { avg: hrInfo.avg }));
  bodyEl.querySelectorAll('.day-tabs button').forEach((b) => { b.onclick = () => openDetail(b.dataset.id); });
  bodyEl.querySelectorAll('button.thumb').forEach((b) => {
    b.onclick = () => {
      const big = b.closest('.mv').querySelector('.mv-media-big');
      const open = big.hidden;
      big.hidden = !open;
      b.setAttribute('aria-expanded', String(open));
      if (open && !big.firstElementChild) big.innerHTML = `<img src="${esc(b.dataset.full)}" alt="${esc(b.dataset.alt)}">`;
    };
  });
  if (!offcanvas && window.bootstrap) offcanvas = new window.bootstrap.Offcanvas(el);
  if (offcanvas) offcanvas.show();
  else { el.classList.add('show'); el.style.visibility = 'visible'; }
}

function thumbHtml(m) {
  const info = m.media || {};
  const alt = `${m.name} 动作示意图`;
  if (info.img || info.gif) {
    return `<button type="button" class="thumb has-media" aria-expanded="false" aria-label="展开 ${esc(m.name)} 动作演示" data-full="${esc(info.gif || info.img)}" data-alt="${esc(alt)}">
      <img src="${esc(info.img || info.gif)}" alt="${esc(alt)}" loading="lazy" onerror="this.closest('.thumb').classList.remove('has-media');this.remove()"></button>`;
  }
  return `<div class="thumb thumb-fallback" role="img" aria-label="${esc(m.muscle)}">${icon(info.icon || 'barbell')}<span class="m">${esc(m.muscle)}</span></div>`;
}

function weightCell(x, set) {
  let txt;
  if (set.bodyweight) txt = `自重${x.weight ? ` +${trimNum(x.weight)}` : ''}`;
  else if (x.weight !== null && x.weight !== undefined) txt = trimNum(x.weight);
  else return '—';
  const unit = x.weight || !set.bodyweight ? ` <span class="text-2">${esc(x.unit || 'kg')}</span>` : '';
  const orig = x.unit === 'lb' && x.weightKg ? `<span class="orig">≈${x.weightKg.toFixed(1)} kg</span>` : '';
  return `${txt}${unit}${orig}`;
}

const TYPE_TAG = { drop: ['递减组', 'tag-drop'], superset: ['超级组', 'tag-ss'], failure: ['力竭', ''] };

function movementHtml(m) {
  const apple = m.rawName && m.rawName !== m.name;
  const head = `<div class="mv-head">${thumbHtml(m)}
    <div style="min-width:0"><div class="mv-name">${esc(m.name)}${apple ? `<span class="raw">${esc(m.rawName)}</span>` : ''}</div>
      <div class="mv-tags"><span class="tag-muscle"><i style="background:${muscleColor(m.muscle)}"></i>${esc(m.muscle)}</span>${m.sets.some((x) => x.partners.length) ? '<span class="tag-type tag-ss">超级组</span>' : ''}${apple ? '<span class="tag-type">Apple 健康</span>' : ''}</div></div>
    ${m.volumeKg > 0 ? `<div class="mv-vol"><span class="num">${nf(m.volumeKg)}</span>KG</div>` : '<div></div>'}</div>
    <div class="mv-media-big" hidden></div>`;
  if (m.isCardio) {
    const c = m.cardio || {};
    const cyc = isCycling({ preset: m.preset, name: m.name });
    const cells = [
      ['距离', c.distanceKm ? c.distanceKm.toFixed(2) : '—', 'km'],
      ['时长', c.durationS ? Math.round(c.durationS / 60) : '—', '分钟'],
      cyc ? ['均速', c.distanceKm && c.durationS ? (c.distanceKm / (c.durationS / 3600)).toFixed(1) : '—', 'km/h'] : ['配速', fmtPace(c.paceS), '/km'],
      ['消耗', c.kcal ? nf(c.kcal) : '—', '千卡'],
      ['平均心率', c.hrAvg ? Math.round(c.hrAvg) : '—', 'bpm'],
      ['最大心率', c.hrMax ? Math.round(c.hrMax) : '—', 'bpm'],
    ];
    return `<div class="mv">${head}<div class="metric-grid">${cells.map(([l, v, u]) => stat(l, `${v}<small>${u}</small>`)).join('')}</div></div>`;
  }
  let n = 0;
  const rows = m.sets.map((x) => {
    const warm = x.kind === 'warmup';
    if (!warm) n += 1;
    const tag = TYPE_TAG[x.kind] || (x.kind === 'unknown' ? [String(x.rawType), ''] : null);
    const subs = [
      ...x.drops.map((d) => `<tr class="sub${d.done ? '' : ' undone'}"><td class="idx">↳</td><td class="wt num">${weightCell(d, x)}</td><td class="r num">× ${d.reps ?? '—'}</td><td class="r"></td><td><span class="tag-type tag-drop">递减</span></td></tr>`),
      ...x.partners.map((p) => `<tr class="sub${p.done ? '' : ' undone'}"><td class="idx">+</td><td class="wt"><span class="num">${weightCell(p, { bodyweight: false })}</span> <span class="text-2">${esc(p.name || '组合动作')}</span></td><td class="r num">× ${p.reps ?? '—'}</td><td class="r"></td><td></td></tr>`),
    ];
    return `<tr class="${x.done ? '' : 'undone'}${subs.length ? ' has-sub' : ''}" ${x.done ? '' : 'title="未完成"'}>
      <td class="idx">${warm ? '<span class="tag-warm" title="热身组">热</span>' : n}</td>
      <td class="wt num">${weightCell(x, x)}</td>
      <td class="r num">${x.reps !== null ? `× ${x.reps}` : x.durationS ? `${Math.round(x.durationS)} 秒` : '—'}</td>
      <td class="r num">${x.rpe ?? ''}</td>
      <td>${tag ? `<span class="tag-type ${tag[1]}">${esc(tag[0])}</span>` : ''}${x.done ? '' : '<span class="tag-type">未完成</span>'}</td></tr>${subs.join('')}`;
  }).join('');
  return `<div class="mv${m.sets.some((x) => x.partners.length) ? ' is-ss' : ''}">${head}
    <table class="sets"><thead><tr><th>组</th><th>重量</th><th class="r">次数</th><th class="r">RPE</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="text-2">无组数据</td></tr>'}</tbody></table></div>`;
}

// ---------- misc ----------
function probeCredits() {
  const a = $('#creditsLink');
  fetch(a.getAttribute('href'), { method: 'HEAD' }).then((r) => { if (r.ok) a.hidden = false; }).catch(() => {});
}

function closeOverlays() {
  hideAllTips();
  liftModal?.hide();
  offcanvas?.hide();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) hideAllTips(); });
// Opening the drawer or a modal: drop any chart tooltip and freeze the page underneath (iOS included).
let lockY = 0;
document.addEventListener('show.bs.offcanvas', hideAllTips);
document.addEventListener('show.bs.modal', hideAllTips);
for (const ev of ['show.bs.offcanvas', 'show.bs.modal']) document.addEventListener(ev, () => {
  if (document.documentElement.classList.contains('scroll-lock')) return;
  lockY = scrollY;
  document.documentElement.style.setProperty('--lock-top', `${-lockY}px`);
  document.documentElement.classList.add('scroll-lock');
});
for (const ev of ['hidden.bs.offcanvas', 'hidden.bs.modal']) document.addEventListener(ev, () => {
  if (document.querySelector('.offcanvas.show, .offcanvas.showing, .modal.show')) return; // another overlay is still open
  document.documentElement.classList.remove('scroll-lock');
  document.documentElement.style.removeProperty('--lock-top');
  scrollTo({ top: lockY, behavior: 'instant' });
});

function setupNavSpy() {
  // Scroll-position spy: the active link is the last visible section whose top has passed
  // a line just below the sticky nav. Pinned to the first section at the very top and to
  // the last one at the very bottom, so short sections (e.g. the overview header) still win.
  const links = [...document.querySelectorAll('.nav-links a[href^="#"]')];
  const pairs = links.map((a) => [a, document.getElementById(a.getAttribute('href').slice(1))]).filter(([, el]) => el);
  let ticking = false;
  const update = () => {
    ticking = false;
    const vis = pairs.filter(([a, el]) => !a.hidden && el.offsetParent !== null && !el.hidden);
    if (!vis.length) return;
    const line = 96;
    let cur = vis[0];
    if (scrollY <= 4) cur = vis[0];
    else if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) cur = vis[vis.length - 1];
    else for (const p of vis) { if (p[1].getBoundingClientRect().top - line <= 0) cur = p; }
    links.forEach((a) => a.classList.toggle('active', a === cur[0]));
  };
  const req = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
  // Jumping to another section closes whatever was opened from a chart (tooltip, lift modal, session drawer).
  links.forEach((a) => a.addEventListener('click', closeOverlays));
  addEventListener('scroll', req, { passive: true });
  addEventListener('resize', req);
  update();
}

let resizeTimer = null;
let lastW = innerWidth;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (Math.abs(innerWidth - lastW) < 40 || !S.sessions.length) return;
    lastW = innerWidth;
    renderCalendar(); renderTrends();
  }, 200);
});

if (!hasECharts()) console.warn('ECharts failed to load; charts are replaced by text.');
main().catch((e) => { console.error(e); showFatal('页面出错了', `渲染时发生错误：${esc(e.message)}`); });
