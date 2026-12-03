// report.js — printable training report (A4). Same data pipeline as the dashboard
// (adapter → analytics → metrics), rendered once into a fixed-width sheet with SVG charts,
// so "Save as PDF" gives vector charts. No network calls beyond the static data files.
import { SETTINGS, applyChrome } from './settings.js'; // first: applies the configured time zone
import { normalizeTrains, normalizeBody } from './adapter.js';
import { loadExerciseMap, MUSCLES } from './exercise-map.js';
import { TZ, dateInTZ, periodWindow, addDays, mean } from './metrics.js';
import {
  enrich, weekly, periodTotals, liftSeries, liftStats, cardioRecords, bodySeries, muscleSetsPerWeek,
  MAIN_LIFTS, PLAN_PER_WEEK, PLAN_TEXT,
} from './analytics.js';
import {
  configure, mount, theme, sparkline, volumeTrendOption, adherenceOption, liftOption, cardioMiniOption, bodyOption,
} from './charts.js';
import { sanitizeSvg } from './icons.js';

configure({ renderer: 'svg', animation: false, print: true });

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pad = (n) => String(n).padStart(2, '0');
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const dayOf = (ds) => { const [y, m, d] = ds.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmtD = (ds, wd = false) => { const d = dayOf(ds); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}${wd ? ` 周${WD[d.getUTCDay()]}` : ''}`; };
const fmtMD = (ds) => `${Number(ds.slice(5, 7))}/${Number(ds.slice(8, 10))}`;
const TIME_FMT = new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const fmtDur = (s) => { if (!s) return '—'; const m = Math.round(s / 60); return m < 60 ? `${m} 分` : `${Math.floor(m / 60)} 时 ${pad(m % 60)} 分`; };
const fmtPace = (s) => (s ? `${Math.floor(s / 60)}′${pad(Math.round(s % 60))}″` : '—');
const isCycling = (c) => /cycl|骑|单车/i.test(`${c.preset || ''} ${c.name}`);
const trim = (v) => (v === null || v === undefined ? '' : String(Math.round(v * 100) / 100));
const PERIOD_LABEL = { '4W': '近 4 周', '12W': '近 12 周', '6M': '近 6 个月', ALL: '全部' };
const pctChange = (a, b) => (a && b !== null && b !== undefined ? ((b - a) / Math.abs(a)) * 100 : null);

function delta(cur, prev, { goodWhenUp = true, unit = '%', abs = false } = {}) {
  const v = abs ? (cur !== null && prev !== null && prev !== undefined ? cur - prev : null) : pctChange(prev, cur);
  if (v === null || !Number.isFinite(v)) return '<span class="delta-flat">— 无对比</span>';
  if (Math.abs(v) < 0.5) return '<span class="delta-flat">持平</span>';
  const up = v > 0;
  return `<span class="${up === goodWhenUp ? 'delta-good' : 'delta-bad'}">${up ? '▲' : '▼'} ${Math.abs(v).toFixed(0)}${unit}</span>`;
}
const strip = (items) => `<div class="strip">${items.filter(Boolean).map(([l, v, x]) => `<div class="s"><div class="l">${l}</div><div class="v">${v}</div>${x ? `<div class="x">${x}</div>` : ''}</div>`).join('')}</div>`;
const sec = (eyebrow, title, body, { note = '', flow = false } = {}) => `<section class="sec${flow ? ' flow' : ''}"><div class="sec-h"><span class="eyebrow">${eyebrow}</span><h2>${title}</h2>${note ? `<span class="note">${note}</span>` : ''}</div>${body}</section>`;
const empty = (t) => `<div class="empty">${t}</div>`;

async function fetchJson(url) {
  try { const r = await fetch(url, { cache: 'no-cache' }); return r.ok ? await r.json() : null; } catch { return null; }
}

const params = new URLSearchParams(location.search);
const DEMO = params.get('demo') === '1';
const DATA = DEMO ? 'data/demo/' : 'data/';
let period = ['4W', '12W', '6M', 'ALL'].includes(params.get('period')) ? params.get('period') : SETTINGS.period;

const S = { sessions: [], body: [], lifts: {}, cardio: [], today: dateInTZ(new Date()), gen: null, placeholder: false };

async function main() {
  applyChrome();
  $('#backLink').href = DEMO ? './?demo=1' : './';
  const [tr, bd] = await Promise.all([fetchJson(`${DATA}trains.json`), fetchJson(`${DATA}body.json`), loadExerciseMap()]);
  if (!tr) { $('#rRange').textContent = '无法读取训练数据，暂时不能生成报表。'; return; }
  let trains;
  try { trains = normalizeTrains(tr); } catch (e) { $('#rRange').textContent = `数据格式无法识别：${e.message}`; return; }
  let body = { records: [] };
  if (bd) { try { body = normalizeBody(bd); } catch { /* body optional */ } }
  S.body = body.records;
  S.sessions = enrich(trains.sessions, S.body);
  S.lifts = liftSeries(S.sessions, S.body);
  S.cardio = cardioRecords(S.sessions);
  S.gen = trains.generatedAt || body.generatedAt;
  S.placeholder = DEMO || trains.placeholder || body.placeholder;

  document.querySelectorAll('#periodSeg button').forEach((b) => {
    b.onclick = () => {
      period = b.dataset.p;
      const u = new URL(location.href); u.searchParams.set('period', period); history.replaceState(null, '', u);
      render();
    };
  });
  $('#printBtn').onclick = () => window.print();
  addEventListener('resize', fit);
  if (document.fonts?.ready) await document.fonts.ready.catch(() => {});
  await render();
  if (params.get('print') === '1') setTimeout(() => window.print(), 300);
}

async function render() {
  const sheet = $('#sheet');
  sheet.setAttribute('aria-busy', 'true');
  $('#printBtn').disabled = true;
  document.querySelectorAll('#periodSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === period)));
  const first = [S.sessions[0]?.datestr, S.body[0]?.datestr].filter(Boolean).sort()[0] || S.today;
  const firstTrain = S.sessions[0]?.datestr || first;
  const win = periodWindow(period, S.today, first);
  const ctx = { win, firstTrain };
  document.title = `MyGymDash 训练报表 ${win.start} – ${win.end}`;

  $('#rPeriod').textContent = PERIOD_LABEL[period];
  $('#rRange').textContent = `${fmtD(win.start, true)} 至 ${fmtD(win.end, true)} · ${win.weeks.length} 周 · 对比上一个同长区间 ${fmtD(win.prevStart)} 至 ${fmtD(win.prevEnd)}`;
  $('#rMeta').innerHTML = `生成于 ${esc(fmtD(dateInTZ(new Date())))} ${TIME_FMT.format(new Date())}${S.placeholder ? '<span class="sample">示例数据</span>' : ''}`;
  $('#rSource').textContent = `数据来源：训记 App（经 GitHub Actions 同步）${S.gen ? ` · 数据更新于 ${dateInTZ(S.gen)} ${TIME_FMT.format(S.gen)}（${TZ}）` : ''} · 时间按 ${TZ} 计算`;

  const body = $('#rBody');
  body.innerHTML = [kpis(ctx), volume(ctx), lifts(ctx), plan(ctx), cardio(ctx), bodySec(ctx), log(ctx)].join('');
  for (const job of mounts.splice(0)) job();
  await muscleFigs(ctx);
  sheet.setAttribute('aria-busy', 'false');
  $('#printBtn').disabled = false;
  fit();
}

const mounts = [];
const chart = (id, opt, h) => { mounts.push(() => mount($(`#${id}`), opt)); return `<div class="chart" id="${id}" style="height:${h}px"></div>`; };

// ---------- sections ----------
function kpis({ win, firstTrain }) {
  const cur = periodTotals(S.sessions, S.body, win.start, win.end, S.today, firstTrain) || {};
  const prev = periodTotals(S.sessions, S.body, win.prevStart, win.prevEnd, S.today, firstTrain) || {};
  const wk = weekly(S.sessions, win.weeks, S.today, firstTrain);
  const bw = S.body.filter((r) => r.type === 'weight');
  const wW = win.weeks.map((m) => mean(bw.filter((r) => r.datestr >= m && r.datestr <= addDays(m, 6)).map((r) => r.value)));
  const t = theme();
  const hasStr = S.sessions.some((s) => s.volumeKg > 0);
  const tiles = [
    ['训练次数', `${cur.sessions ?? 0}<small>次</small>`, `${delta(cur.sessions, prev.sessions)} · 力量 ${cur.strength ?? 0} / 有氧 ${(cur.sessions ?? 0) - (cur.strength ?? 0)}`, wk.sessions],
    ['训练量', hasStr ? `${nf(cur.volume)}<small>kg</small>` : '—', hasStr ? delta(cur.volume, prev.volume) : '暂无力量训练', wk.volume],
    ['训练时长', `${nf(cur.hours, 1)}<small>h</small>`, delta(cur.hours, prev.hours), wk.hours],
    ['计划完成率', cur.adherence == null ? '—' : `${Math.round(cur.adherence * 100)}<small>%</small>`, `计划 ${PLAN_PER_WEEK} 次/周${cur.adherence != null && prev.adherence != null ? ` · ${delta(cur.adherence * 100, prev.adherence * 100, { abs: true, unit: ' pt' })}` : ''}`, wk.adherence.map((v) => (v === null ? null : v * 100))],
    ['有氧距离', `${nf(cur.cardioKm, 1)}<small>km</small>`, delta(cur.cardioKm, prev.cardioKm), wk.cardioKm],
    ['体重', cur.weightLast ? `${cur.weightLast.value.toFixed(1)}<small>kg</small>` : '—', cur.weightRate != null ? `<span class="${cur.weightRate <= 0 ? 'delta-good' : 'delta-bad'}">${cur.weightRate <= 0 ? '▼' : '▲'} ${Math.abs(cur.weightRate).toFixed(2)} kg/周</span>` : '区间内数据不足', wW],
  ];
  return sec('Summary', '概要', `<div class="kpis">${tiles.map(([l, v, d, sp]) => `<div class="kpi"><div class="l">${l}</div>
    <div class="row"><div class="v">${v}</div>${sparkline(sp, { color: t.goldSolid, width: 64, height: 22 })}</div><div class="d">${d}</div></div>`).join('')}</div>`,
  { note: '迷你走势为区间内逐周数值 · 涨跌对比上一个同长区间' });
}

function volume({ win, firstTrain }) {
  const ss = S.sessions.filter((s) => s.datestr >= win.start && s.datestr <= win.end);
  if (!ss.length) return sec('Volume', '每周训练量', empty('区间内没有训练记录。'));
  const w = weekly(S.sessions, win.weeks, S.today, firstTrain);
  const hasVolume = w.volume.some((v) => v > 0);
  const t = theme();
  const colors = Object.fromEntries(w.groups.map((g) => [g, t.cats[MUSCLES.indexOf(g)] || t.other]));
  const n = w.weeks.length;
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  return sec('Volume', '每周训练量', strip([
    hasVolume && ['周均训练量', `${nf(sum(w.volume) / n)}<small>kg</small>`],
    ['周均次数', `${nf(sum(w.sessions) / n, 1)}<small>次</small>`],
    ['周均时长', `${nf(sum(w.hours) / n, 1)}<small>h</small>`],
    ['训练周', `${w.sessions.filter((x) => x > 0).length}<small>/ ${n}</small>`],
  ]) + chart('cVol', volumeTrendOption(w, { colors, hasVolume, compact: false }), hasVolume ? 280 : 200),
  { note: hasVolume ? '按肌群堆叠（kg）· 虚线为 4 周滚动均值 · 下方为每周时长与次数' : '每周训练时长（柱上为次数）' });
}

function lifts({ win }) {
  const rows = MAIN_LIFTS.map((l) => ({ l, st: liftStats(S.lifts[l.key], win.start, win.end), all: S.lifts[l.key] })).filter((x) => x.st.pts.length);
  if (!rows.length) return sec('Strength', '主项力量（估算 1RM）', empty('区间内没有主项（卧推、深蹲、硬拉、推肩、划船、引体）的记录。'));
  const load = (top) => (top.bodyweight ? `自重${top.weight ? `+${trim(top.weight)}` : ''}` : `${trim(top.weight ?? top.kg)}${top.unit || 'kg'}`);
  const table = `<table class="t"><thead><tr><th>动作</th><th class="r">次数</th><th class="r">首次 e1RM</th><th class="r">最新 e1RM</th><th class="r">最新顶组</th><th class="r">区间变化</th><th class="r">趋势</th><th class="r">区间最佳</th></tr></thead><tbody>${rows.map(({ l, st }) => {
    const a = st.pts[0];
    const z = st.pts.at(-1);
    const best = st.pts[st.pr];
    const ch = st.change;
    return `<tr><td>${l.label}</td><td class="r n">${st.pts.length}</td><td class="r n">${a.e1rm.toFixed(1)}</td><td class="r n">${z.e1rm.toFixed(1)}</td><td class="r n">${load(z.top)}×${z.top.reps}</td>
      <td class="r n ${ch === null ? '' : ch >= 0 ? 'delta-good' : 'delta-bad'}">${ch === null ? '—' : `${ch >= 0 ? '+' : ''}${ch.toFixed(1)}%`}</td>
      <td class="r n">${st.trend ? `${st.trend.perWeek >= 0 ? '+' : ''}${st.trend.perWeek.toFixed(2)} kg/周` : '—'}</td>
      <td class="r n">${best.e1rm.toFixed(1)} <span class="mv">${fmtMD(best.datestr)}</span>${st.prs.some(Boolean) ? ' ◆' : ''}</td></tr>`;
  }).join('')}</tbody></table>`;
  const cells = `<div class="grid3" style="margin-top:10px">${rows.map(({ l, st, all }) => `<div class="cell"><div class="h"><span>${l.label}</span><span class="num">${st.pts.at(-1).e1rm.toFixed(1)} kg</span></div>
    ${chart(`cL${l.key}`, liftOption(st, { allPoints: all }), 76)}</div>`).join('')}</div>`;
  return sec('Strength', '主项力量（估算 1RM）', table + cells, { flow: true, note: 'Epley 公式，取每次训练最重工作组 · ◆ 区间内创历史纪录' });
}

function plan({ win, firstTrain }) {
  const w = weekly(S.sessions, win.weeks, S.today, firstTrain);
  const planned = w.planned.reduce((a, b) => a + b, 0);
  const done = w.strength.reduce((a, n, i) => a + Math.min(n, w.planned[i]), 0);
  const full = w.strength.filter((n, i) => w.planned[i] && n >= w.planned[i]).length;
  if (!S.sessions.some((s) => s.kind !== 'cardio' && s.datestr >= win.start && s.datestr <= win.end)) {
    return sec('Consistency', '计划执行', empty(`区间内没有力量训练记录。计划为每周 ${PLAN_PER_WEEK} 次（${PLAN_TEXT}）。`));
  }
  return sec('Consistency', '计划执行与肌群分布', `${strip([
    ['完成率', planned ? `${Math.round((done / planned) * 100)}<small>%</small>` : '—', `${done} / ${planned} 次`],
    ['达标周', `${full}<small>/ ${w.planned.filter((x) => x > 0).length}</small>`],
  ])}<div class="grid2"><div>${chart('cAdh', adherenceOption(w, PLAN_PER_WEEK), 200)}</div><div id="muscBox"></div></div>`,
  { note: `计划每周 ${PLAN_PER_WEEK} 次力量训练` });
}

const MUSCLE_LABEL = {
  chest: '胸', 'front-deltoids': '三角肌前束', 'back-deltoids': '三角肌后束', biceps: '肱二头肌', triceps: '肱三头肌',
  forearm: '前臂', abs: '腹直肌', obliques: '腹斜肌', quadriceps: '股四头肌', hamstring: '腘绳肌', gluteal: '臀肌',
  calves: '小腿', adductor: '内收肌', abductors: '外展肌', trapezius: '斜方肌', 'upper-back': '上背', 'lower-back': '下背', neck: '颈部',
};
async function muscleFigs({ win }) {
  const box = $('#muscBox');
  if (!box) return;
  const sets = muscleSetsPerWeek(S.sessions, win.start, win.end, win.weeks.length);
  const entries = Object.entries(sets).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!entries.length) { box.innerHTML = empty('区间内没有肌群数据。'); return; }
  const t = theme();
  const max = Math.max(10, entries[0][1]);
  const ramp = t.heat.slice(1, 5);
  const col = (v) => (v > 0 ? ramp[Math.min(ramp.length - 1, Math.floor(Math.min(1, v / max) * ramp.length))] : null);
  const get = (u) => fetch(u).then((r) => (r.ok ? r.text() : null)).then((x) => (x ? sanitizeSvg(x) : null)).catch(() => null);
  const [front, back] = await Promise.all([get('assets/body/front.svg'), get('assets/body/back.svg')]);
  const figs = front && back ? `<div class="figs"><figure>${front}<figcaption>FRONT</figcaption></figure><figure>${back}<figcaption>BACK</figcaption></figure></div>` : '';
  box.innerHTML = `<div class="musc">${figs}<table class="t"><thead><tr><th>肌群</th><th class="r">组/周</th><th style="width:38%"></th></tr></thead><tbody>${entries.slice(0, 8).map(([m, v]) => `<tr><td style="white-space:nowrap">${esc(MUSCLE_LABEL[m] || m)}</td><td class="r n">${v.toFixed(1)}</td><td><span class="hbar"><i style="width:${Math.min(100, (v / max) * 100)}%;background:${col(v)}"></i></span></td></tr>`).join('')}</tbody></table></div>`;
  box.querySelectorAll('[data-muscle]').forEach((p) => { const c = col(sets[p.getAttribute('data-muscle')] || 0); if (c) p.style.fill = c; });
}

function cardio({ win, firstTrain }) {
  const rows = S.cardio.filter((r) => r.datestr >= win.start && r.datestr <= win.end);
  if (!rows.length) return sec('Cardio', '有氧', empty('区间内没有有氧记录。'));
  const prev = S.cardio.filter((r) => r.datestr >= win.prevStart && r.datestr <= win.prevEnd);
  const tot = (rs, k) => rs.reduce((a, r) => a + (r[k] || 0), 0);
  const hr = (rs) => mean(rs.map((r) => r.hrAvg));
  const w = weekly(S.sessions, win.weeks, S.today, firstTrain);
  const t = theme();
  const table = `<table class="t"><thead><tr><th>日期</th><th>项目</th><th class="r">距离 km</th><th class="r">时长</th><th class="r">配速/速度</th><th class="r">心率 均/峰</th><th class="r">千卡</th></tr></thead><tbody>${rows.map((r) => {
    const sp = isCycling(r) ? (r.distanceKm && r.durationS ? `${(r.distanceKm / (r.durationS / 3600)).toFixed(1)} km/h` : '—') : fmtPace(r.paceS);
    return `<tr><td class="n">${fmtMD(r.datestr)}</td><td>${esc(r.name)}</td><td class="r n">${r.distanceKm ? r.distanceKm.toFixed(2) : '—'}</td><td class="r n">${fmtDur(r.durationS)}</td><td class="r n">${sp}</td><td class="r n">${r.hrAvg ? `${Math.round(r.hrAvg)}/${r.hrMax ? Math.round(r.hrMax) : '—'}` : '—'}</td><td class="r n">${r.kcal ? nf(r.kcal) : '—'}</td></tr>`;
  }).join('')}</tbody></table>`;
  return sec('Cardio', '有氧', `${strip([
    ['总距离', `${nf(tot(rows, 'distanceKm'), 1)}<small>km</small>`, delta(tot(rows, 'distanceKm'), tot(prev, 'distanceKm'))],
    ['总时长', `${nf(tot(rows, 'durationS') / 3600, 1)}<small>h</small>`, delta(tot(rows, 'durationS'), tot(prev, 'durationS'))],
    ['总消耗', `${nf(tot(rows, 'kcal'))}<small>千卡</small>`, delta(tot(rows, 'kcal'), tot(prev, 'kcal'))],
    ['平均心率', hr(rows) ? `${Math.round(hr(rows))}<small>bpm</small>` : '—'],
    ['次数', `${rows.length}<small>次</small>`],
  ])}<div class="grid2" style="margin-bottom:8px"><div><div class="mv" style="font-size:8pt;color:var(--ink-2)">每周距离 km</div>${chart('cCd', cardioMiniOption({ x: win.weeks, values: w.cardioKm.map((v) => +v.toFixed(2)), unit: 'km', label: '距离', fmt: (v) => (+v).toFixed(1) }), 90)}</div>
    <div><div class="mv" style="font-size:8pt;color:var(--ink-2)">每周时长 分钟</div>${chart('cCt', cardioMiniOption({ x: win.weeks, values: w.cardioMin.map((v) => Math.round(v)), unit: '分钟', label: '时长', color: t.text2 }), 90)}</div></div>${table}`, { flow: true });
}

function bodySec({ win }) {
  const b = bodySeries(S.body, win.start, win.end);
  if (!b.hasAny || (!b.weights.length && !b.fats.length)) return '';
  const lw = b.ma.at(-1);
  const lf = b.fats.at(-1);
  const c0 = b.comp[0];
  const c1 = b.comp.at(-1);
  const sg = (v, d = 1) => `${v > 0 ? '+' : ''}${v.toFixed(d)}`;
  return sec('Body', '体重与体成分', strip([
    lw && ['体重 · 7 日均值', `${lw.value.toFixed(1)}<small>kg</small>`],
    b.rate !== null && ['变化速率', `<span class="${b.rate <= 0 ? 'delta-good' : 'delta-bad'}">${sg(b.rate, 2)}</span><small>kg/周</small>`, '区间线性趋势'],
    lf && ['体脂率', `${lf.value.toFixed(1)}<small>%</small>`, b.fats.length > 1 ? `区间 ${sg(lf.value - b.fats[0].value)} pt` : ''],
    c1 && c0 !== c1 && ['去脂体重', `${c1.leanKg.toFixed(1)}<small>kg</small>`, `${sg(c1.leanKg - c0.leanKg)} kg`],
    c1 && c0 !== c1 && ['脂肪量', `${c1.fatKg.toFixed(1)}<small>kg</small>`, `${sg(c1.fatKg - c0.fatKg)} kg`],
  ]) + chart('cBody', bodyOption(b, { compact: false }), 230), { note: '点为每日体重，实线为 7 日均值，右轴为体脂率' });
}

function log({ win }) {
  const ss = S.sessions.filter((s) => s.datestr >= win.start && s.datestr <= win.end).reverse();
  if (!ss.length) return sec('Log', '训练明细', empty('区间内没有训练记录。'));
  const t = theme();
  const color = (m) => t.cats[MUSCLES.indexOf(m)] || (m === '有氧' ? t.gold : t.other);
  const mvText = (m) => {
    if (m.isCardio) {
      const c = m.cardio || {};
      return `<b>${esc(m.name)}</b> ${[c.distanceKm ? `${c.distanceKm.toFixed(2)} km` : '', c.durationS ? fmtDur(c.durationS) : '', c.hrAvg ? `${Math.round(c.hrAvg)} bpm` : ''].filter(Boolean).join(' · ')}`;
    }
    const work = m.sets.filter((x) => x.done && x.kind !== 'warmup');
    const top = work.filter((x) => x.reps > 0).sort((a, b) => (b.weightKg ?? -1) - (a.weightKg ?? -1) || b.reps - a.reps)[0];
    const topTxt = top ? (top.bodyweight ? `自重${top.weight ? `+${trim(top.weight)}` : ''}×${top.reps}` : top.weight !== null ? `${trim(top.weight)}${top.unit || 'kg'}×${top.reps}` : `×${top.reps}`) : '';
    return `<b>${esc(m.name)}</b> ${work.length}组${topTxt ? ` · ${topTxt}` : ''}`;
  };
  return sec('Log', '训练明细', `<table class="t"><thead><tr><th>日期</th><th>训练</th><th class="r">时长</th><th class="r">量</th><th>动作</th></tr></thead><tbody>${ss.map((s) => {
    const c = s.cardio[0];
    const amt = s.volumeKg > 0 ? `${nf(s.volumeKg)} kg` : c?.distanceKm ? `${c.distanceKm.toFixed(2)} km` : '—';
    const muscles = [...new Set(s.movements.map((m) => m.muscle))];
    return `<tr><td class="n">${fmtMD(s.datestr)} 周${WD[dayOf(s.datestr).getUTCDay()]}${s.start ? `<div class="mv">${TIME_FMT.format(s.start)}</div>` : ''}</td>
      <td>${muscles.map((m) => `<i class="bar" style="background:${color(m)}"></i>`).join('')}${esc(s.title)}</td>
      <td class="r n">${fmtDur(s.durationS)}</td><td class="r n">${amt}</td>
      <td class="mv">${s.movements.map(mvText).join('；') || '—'}</td></tr>`;
  }).join('')}</tbody></table>`, { flow: true, note: `${ss.length} 次 · 工作组不含热身组，顶组为最重一组` });
}

// ---------- screen preview scaling (print ignores it) ----------
function fit() {
  const stage = $('#stage');
  const inner = $('#stageInner');
  const sheet = $('#sheet');
  inner.style.transform = '';
  inner.style.height = '';
  stage.classList.remove('scaled');
  const avail = stage.clientWidth - 32;
  const w = sheet.offsetWidth;
  if (w > avail) {
    const k = avail / w;
    stage.classList.add('scaled');
    inner.style.transform = `scale(${k})`;
    inner.style.height = `${sheet.offsetHeight * k}px`;
  }
}

main();
