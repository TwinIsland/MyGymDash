// charts.js — ECharts option builders + inline SVG sparklines.
// All colors come from the CSS tokens in css/style.css (Radix Colors), so charts match the UI.

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

let T = null;
export function theme() {
  if (T) return T;
  T = {
    text: css('--sand-12'),
    text2: css('--sand-11'),
    axis: css('--sand-6'),
    grid: css('--sand-4'),
    faint: css('--sand-8'),
    surface: css('--sand-2'),
    bg: css('--sand-1'),
    gold: css('--gold-11'),
    goldSolid: css('--gold-9'),
    goldDim: css('--gold-7'),
    jade: css('--jade-9'),
    good: css('--jade-11'),
    bad: css('--tomato-11'),
    cats: [1, 2, 3, 4, 5, 6, 7].map((i) => css(`--c-${i}`)),
    other: css('--sand-9'),
    heat: [css('--sand-3'), css('--gold-5'), css('--gold-7'), css('--gold-9'), css('--gold-11'), css('--gold-12')],
    mono: css('--mono'),
    font: css('--font'),
  };
  return T;
}

export const hasECharts = () => typeof window.echarts !== 'undefined';

// Render settings. The PDF report switches to SVG (vector output in the PDF), no animation, no zoom UI.
const CFG = { renderer: 'canvas', animation: true, print: false };
export function configure(opts = {}) { Object.assign(CFG, opts); T = null; }

const instances = new Map();
const ro = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver((entries) => entries.forEach((e) => instances.get(e.target)?.resize()))
  : null;

/** Mount (or update) a chart in `el`; returns the instance or null when ECharts is unavailable. */
export function mount(el, option) {
  if (!el) return null;
  if (!hasECharts()) {
    el.innerHTML = '<div class="state small">图表库未能加载（可能是网络问题）</div>';
    el.style.height = 'auto';
    return null;
  }
  let inst = instances.get(el);
  if (inst && inst.getDom() !== el) inst = null;
  if (!inst) {
    el.innerHTML = '';
    inst = window.echarts.init(el, null, { renderer: CFG.renderer });
    instances.set(el, inst);
    // Wheel guard: unless Shift is held, the wheel event never reaches ECharts, so the page scrolls
    // even when the pointer rests on a chart. Capture phase on the container runs before zrender's listener.
    if (!el.dataset.wheelGuard) {
      el.addEventListener('wheel', (e) => { if (!e.shiftKey) e.stopPropagation(); }, { capture: true, passive: true });
      el.dataset.wheelGuard = '1';
    }
    ro?.observe(el);
  }
  if (CFG.print) {
    option = { ...option, dataZoom: [], tooltip: { show: false } };
  }
  inst.setOption(option, true);
  return inst;
}
/** Hide every chart tooltip (and axis pointer). Used when the page loses focus or the user navigates. */
export function hideAllTips() {
  instances.forEach((inst) => {
    if (inst.isDisposed?.()) return;
    inst.dispatchAction({ type: 'hideTip' });
    inst.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
  });
}
if (typeof window !== 'undefined') {
  // A tapped tooltip on touch screens otherwise stays put until the next tap on that chart, so it
  // floats over whatever the user scrolls or switches to.
  let tipTick = false;
  const onScroll = () => { if (!tipTick) { tipTick = true; requestAnimationFrame(() => { tipTick = false; hideAllTips(); }); } };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('blur', hideAllTips);
  addEventListener('pagehide', hideAllTips);
  document.addEventListener('visibilitychange', () => { if (document.hidden) hideAllTips(); });
}
export function dispose(el) {
  const inst = instances.get(el);
  if (inst) { inst.dispose(); instances.delete(el); ro?.unobserve(el); }
}

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ---------- shared pieces ----------

function base(t) {
  return {
    backgroundColor: 'transparent',
    animation: CFG.animation && !reduceMotion(),
    animationDuration: 450,
    animationEasing: 'cubicOut',
    animationDurationUpdate: 300,
    textStyle: { fontFamily: t.font, color: t.text2 },
  };
}

export function tooltip(t, extra = {}) {
  return {
    backgroundColor: t.bg,
    borderColor: t.axis,
    borderWidth: 1,
    borderRadius: 0,
    padding: [8, 12],
    textStyle: { color: t.text, fontSize: 12, fontFamily: t.font },
    extraCssText: 'border-radius:0;box-shadow:0 12px 32px rgba(0,0,0,.55);',
    confine: true,
    ...extra,
  };
}

const ax = (t) => ({
  axisLine: { lineStyle: { color: t.axis, width: 1 } },
  axisTick: { show: false },
  axisLabel: { color: t.text2, fontSize: 10.5, fontFamily: t.mono, hideOverlap: true },
  splitLine: { lineStyle: { color: t.grid, width: 1 } },
});
const yAx = (t, extra = {}) => ({ type: 'value', ...ax(t), axisLine: { show: false }, splitNumber: 3, ...extra });
const legend = (t, extra = {}) => ({
  top: 0, left: 0, icon: 'rect', itemWidth: 10, itemHeight: 10, itemGap: 14,
  textStyle: { color: t.text2, fontSize: 11.5 }, ...extra,
});
// Scrolling the page must always win over the charts:
//  - mouse: zoom only with Shift+wheel, pan only with Shift+drag (see also the wheel guard in mount());
//  - touch / coarse pointers: no "inside" zoom at all (it would capture vertical swipes); the slider stays.
const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const insideZoom = (xAxisIndex) => (coarse() ? [] : [{
  type: 'inside', xAxisIndex, zoomOnMouseWheel: 'shift', moveOnMouseWheel: false, moveOnMouseMove: 'shift', preventDefaultMouseMove: false,
}]);
const zoom = (t, xAxisIndex = 0, slider = true) => [
  ...insideZoom(xAxisIndex),
  ...(slider ? [{
    type: 'slider', xAxisIndex, height: 14, bottom: 4, borderColor: t.axis, backgroundColor: 'transparent',
    fillerColor: 'rgba(203,185,159,0.10)', handleSize: 14, handleStyle: { color: t.surface, borderColor: t.faint, borderRadius: 0 },
    moveHandleSize: 0, showDetail: false, brushSelect: false, dataBackground: { lineStyle: { color: t.faint }, areaStyle: { color: t.grid } },
    selectedDataBackground: { lineStyle: { color: t.goldSolid }, areaStyle: { color: t.goldDim, opacity: 0.4 } },
  }] : []),
];

const fmtK = (v) => (v === null || v === undefined ? '—' : Math.abs(v) >= 10000 ? `${(v / 1000).toFixed(0)}k` : Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
export const tipHead = (t, s) => `<div style="font-family:${t.mono};color:${t.text2};font-size:11px;margin-bottom:6px;letter-spacing:.02em">${s}</div>`;
export const tipRow = (color, label, value, kind = 'box') => {
  const mark = kind === 'dash' ? `border-top:2px dashed ${color};width:12px;height:0`
    : kind === 'line' ? `background:${color};width:12px;height:2px` : `background:${color};width:9px;height:9px`;
  return `<div style="display:flex;align-items:center;gap:16px;justify-content:space-between;min-width:170px;line-height:1.9">`
    + `<span style="display:inline-flex;align-items:center;gap:8px"><i style="display:inline-block;${mark}"></i>${label}</span>`
    + `<b style="font-weight:500;font-family:var(--mono);font-variant-numeric:tabular-nums">${value}</b></div>`;
};
const wkLabel = (w) => `${Number(w.slice(5, 7))}/${Number(w.slice(8, 10))}`;

// ---------- sparkline (inline SVG, no library) ----------

/** values: numbers|null; returns an SVG string. The last point is marked. */
export function sparkline(values, { color, width = 120, height = 28, area = true } = {}) {
  const t = theme();
  const c = color || t.gold;
  const xs = values.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
  const real = xs.filter((v) => v !== null);
  if (real.length < 2) return `<svg class="spark" viewBox="0 0 ${width} ${height}" aria-hidden="true"><line x1="0" y1="${height - 1}" x2="${width}" y2="${height - 1}" stroke="${t.axis}" stroke-width="1"/></svg>`;
  const min = Math.min(...real);
  const max = Math.max(...real);
  const span = max - min || 1;
  const step = width / (xs.length - 1);
  const pts = xs.map((v, i) => (v === null ? null : [i * step, height - 3 - ((v - min) / span) * (height - 6)]));
  const segs = [];
  let cur = [];
  pts.forEach((p) => { if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } });
  if (cur.length) segs.push(cur);
  const path = segs.map((sg) => `M${sg.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')}`).join('');
  const last = [...pts].reverse().find(Boolean);
  const first = pts.find(Boolean);
  const areaPath = area ? `<path d="${path}L${last[0].toFixed(1)},${height}L${first[0].toFixed(1)},${height}Z" fill="${c}" opacity=".08"/>` : '';
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${areaPath}<path d="${path}" fill="none" stroke="${c}" stroke-width="1.25" vector-effect="non-scaling-stroke"/><rect x="${(last[0] - 2).toFixed(1)}" y="${(last[1] - 2).toFixed(1)}" width="4" height="4" fill="${c}"/></svg>`;
}

// ---------- calendar heatmap ----------

export function calendarOption({ range, days, unit, label, max, cellSize }) {
  const t = theme();
  return {
    ...base(t),
    tooltip: tooltip(t, {
      formatter: (p) => {
        const d = p.data;
        if (!d) return '';
        return tipHead(t, d[0]) + (d[2] ? `<div style="margin-bottom:4px">${d[2]}</div>` : '') + tipRow(t.gold, label, `${Math.round(d[1]).toLocaleString('zh-CN')} ${unit}`);
      },
    }),
    visualMap: { show: false, min: 0, max: Math.max(1, max), type: 'continuous', dimension: 1, inRange: { color: t.heat.slice(1, 5) } },
    calendar: {
      range, orient: 'horizontal', top: 22, left: 30, right: 2, bottom: 2, cellSize,
      splitLine: { show: false },
      itemStyle: { color: t.heat[0], borderColor: t.bg, borderWidth: 2, borderRadius: 0 },
      dayLabel: { firstDay: 1, nameMap: ['日', '一', '二', '三', '四', '五', '六'], color: t.text2, fontSize: 10, margin: 6 },
      monthLabel: { nameMap: 'ZH', color: t.text2, fontSize: 10.5, margin: 6, align: 'left' },
      yearLabel: { show: false },
    },
    series: [{ type: 'heatmap', coordinateSystem: 'calendar', data: days, itemStyle: { borderRadius: 0 }, emphasis: { itemStyle: { borderColor: t.text, borderWidth: 1 } } }],
  };
}

// ---------- weekly volume trend ----------

export function volumeTrendOption(w, { colors, hasVolume, compact }) {
  const t = theme();
  const a = ax(t);
  const labels = w.weeks.map(wkLabel);
  const many = w.weeks.length > 14;
  const names = w.groups.filter((g) => w.groupData[g].some((v) => v > 0));
  const series = names.map((n) => ({
    name: n, type: 'bar', stack: 'vol', xAxisIndex: 0, yAxisIndex: 0, data: w.groupData[n].map((v) => Math.round(v)),
    barMaxWidth: 26, itemStyle: { color: colors[n], borderRadius: 0, borderColor: t.surface, borderWidth: 1 }, emphasis: { focus: 'series' },
  }));
  if (hasVolume) {
    series.push({ name: '4 周均值', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: w.volumeMA.map((v) => (v === null ? null : Math.round(v))), symbol: 'none', smooth: 0.25, connectNulls: false, lineStyle: { color: t.text, width: 1.5, type: [4, 3] }, itemStyle: { color: t.text }, z: 5 });
  }
  series.push({
    name: '训练时长', type: 'bar', xAxisIndex: 1, yAxisIndex: 1, data: w.hours.map((v) => +v.toFixed(2)), barMaxWidth: 26,
    itemStyle: { color: t.faint, borderRadius: 0 },
    label: { show: !compact || w.weeks.length <= 8, position: 'top', formatter: (p) => (w.sessions[p.dataIndex] ? `${w.sessions[p.dataIndex]}次` : ''), color: t.text2, fontSize: 10, fontFamily: t.mono },
  });
  const bottomH = compact ? 56 : 64;
  if (!hasVolume) {
    const hs = series.at(-1);
    return {
      ...base(t),
      grid: { top: 24, left: 4, right: 8, bottom: many ? 30 : 8, containLabel: true },
      xAxis: { type: 'category', data: labels, ...a, splitLine: { show: false } },
      yAxis: yAx(t, { axisLabel: { ...a.axisLabel, formatter: (v) => `${v}h` } }),
      dataZoom: many ? zoom(t, 0, true) : undefined,
      tooltip: tooltip(t, {
        trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.025)' } },
        formatter: (ps) => { const i = ps[0].dataIndex; return tipHead(t, `${w.weeks[i]} 起的一周`) + tipRow(t.faint, '训练', `${w.sessions[i]} 次 · ${w.hours[i].toFixed(1)} h`); },
      }),
      series: [{ ...hs, xAxisIndex: 0, yAxisIndex: 0, label: { ...hs.label, show: true } }],
    };
  }
  return {
    ...base(t),
    legend: legend(t, { data: [...names, ...(hasVolume ? [{ name: '4 周均值', icon: 'path://M0,4L12,4L12,6L0,6Z' }] : [])], type: 'scroll', pageIconColor: t.text2, pageTextStyle: { color: t.text2 } }),
    grid: [
      { top: 40, left: 4, right: 8, bottom: bottomH + (many ? 52 : 36), containLabel: true },
      { left: 4, right: 8, height: bottomH - 24, bottom: many ? 30 : 12, containLabel: true },
    ],
    xAxis: [
      { type: 'category', data: labels, gridIndex: 0, ...a, axisLabel: { show: false }, splitLine: { show: false } },
      { type: 'category', data: labels, gridIndex: 1, ...a, splitLine: { show: false } },
    ],
    yAxis: [
      yAx(t, { gridIndex: 0, axisLabel: { ...a.axisLabel, formatter: fmtK } }),
      yAx(t, { gridIndex: 1, splitNumber: 1, axisLabel: { ...a.axisLabel, formatter: (v) => (v ? `${v}h` : '') }, splitLine: { show: false } }),
    ],
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    dataZoom: many ? zoom(t, [0, 1], true) : insideZoom([0, 1]),
    tooltip: tooltip(t, {
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.025)' } },
      formatter: (ps) => {
        const i = ps[0].dataIndex;
        const rows = names.filter((n) => w.groupData[n][i] > 0).reverse().map((n) => tipRow(colors[n], n, `${Math.round(w.groupData[n][i]).toLocaleString('zh-CN')} kg`)).join('');
        return tipHead(t, `${w.weeks[i]} 起的一周`) + rows
          + (hasVolume ? `<div style="border-top:1px solid ${t.axis};margin-top:4px;padding-top:4px">${tipRow(t.text, '训练量', `${Math.round(w.volume[i]).toLocaleString('zh-CN')} kg`)}${w.volumeMA[i] !== null ? tipRow(t.text, '4 周均值', `${Math.round(w.volumeMA[i]).toLocaleString('zh-CN')} kg`, 'dash') : ''}</div>` : '')
          + `<div style="border-top:1px solid ${t.axis};margin-top:4px;padding-top:4px">${tipRow(t.faint, '训练', `${w.sessions[i]} 次 · ${w.hours[i].toFixed(1)} h`)}</div>`;
      },
    }),
    series,
  };
}

// ---------- adherence ----------

export function adherenceOption(w, plan) {
  const t = theme();
  const a = ax(t);
  return {
    ...base(t),
    grid: { top: 24, left: 4, right: 8, bottom: 4, containLabel: true },
    xAxis: { type: 'category', data: w.weeks.map(wkLabel), ...a, splitLine: { show: false } },
    yAxis: yAx(t, { max: Math.max(plan, ...w.strength), minInterval: 1, splitNumber: plan }),
    tooltip: tooltip(t, {
      trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.025)' } },
      formatter: (ps) => {
        const i = ps[0].dataIndex;
        return tipHead(t, `${w.weeks[i]} 起的一周`) + tipRow(t.gold, '力量训练', `${w.strength[i]} 次`) + tipRow(t.faint, '计划（截至今日）', `${w.planned[i]} 次`)
          + (w.adherence[i] !== null ? tipRow('transparent', '完成率', `${Math.round(w.adherence[i] * 100)}%`) : '');
      },
    }),
    series: [
      { name: '计划', type: 'bar', data: w.planned, barMaxWidth: 22, barGap: '-100%', itemStyle: { color: 'transparent', borderColor: t.faint, borderWidth: 1, borderType: [2, 2], borderRadius: 0 }, silent: true, z: 1 },
      { name: '实际', type: 'bar', data: w.strength.map((n, i) => ({ value: n, itemStyle: { color: n >= w.planned[i] && w.planned[i] ? t.gold : t.goldDim } })), barMaxWidth: 22, itemStyle: { borderRadius: 0 }, z: 2, markLine: { silent: true, symbol: 'none', label: { show: true, formatter: `计划 ${plan}/周`, color: t.text2, fontSize: 10, position: 'insideEndTop' }, lineStyle: { color: t.faint, type: [4, 3], width: 1 }, data: [{ yAxis: plan }] } },
    ],
  };
}

// ---------- lift progression ----------

/** Small-multiple (mini) or large lift chart: e1RM scatter, least-squares trend, PR markers. */
export function liftOption(stats, { big = false, allPoints = [] } = {}) {
  const t = theme();
  const a = ax(t);
  const pts = stats.pts;
  const trend = stats.trend;
  const trendLine = trend && pts.length >= 2 ? [[pts[0].datestr, +trend.at(pts[0].datestr).toFixed(1)], [pts.at(-1).datestr, +trend.at(pts.at(-1).datestr).toFixed(1)]] : [];
  const pr = stats.prs || [];
  const series = [
    {
      name: '估算 1RM', type: 'scatter', data: pts.map((p, i) => ({ value: [p.datestr, +p.e1rm.toFixed(1)], symbol: pr[i] ? 'diamond' : 'rect', symbolSize: pr[i] ? (big ? 12 : 9) : (big ? 7 : 5), itemStyle: { color: pr[i] ? t.gold : t.text2, opacity: pr[i] ? 1 : 0.8 } })),
      itemStyle: { color: t.gold },
      z: 3,
    },
    { name: '趋势', type: 'line', data: trendLine, symbol: 'none', lineStyle: { color: t.jade, width: big ? 2 : 1.5 }, z: 2, silent: true },
  ];
  if (big) {
    series.push({ name: '最佳组重量', type: 'line', data: pts.map((p) => [p.datestr, +p.top.kg.toFixed(1)]), symbol: 'rect', symbolSize: 5, lineStyle: { color: t.faint, width: 1 }, itemStyle: { color: t.faint }, z: 1 });
  }
  return {
    ...base(t),
    grid: big ? { top: 36, left: 4, right: 12, bottom: 44, containLabel: true } : { top: 8, left: 2, right: 8, bottom: 8, containLabel: true },
    legend: big ? legend(t, { data: [{ name: '估算 1RM', icon: 'rect' }, { name: '趋势', icon: 'path://M0,4L12,4L12,6L0,6Z' }, { name: '最佳组重量', icon: 'path://M0,4L12,4L12,5L0,5Z' }] }) : undefined,
    xAxis: { type: 'time', ...a, splitLine: { show: false }, axisLabel: { ...a.axisLabel, show: big, formatter: { day: '{M}/{d}', month: '{M}月', year: '{yyyy}' } }, axisLine: { lineStyle: { color: t.axis } } },
    yAxis: yAx(t, { scale: true, splitNumber: big ? 4 : 2, axisLabel: { ...a.axisLabel, fontSize: big ? 10.5 : 9.5 } }),
    dataZoom: big ? zoom(t, 0, true) : undefined,
    tooltip: tooltip(t, {
      trigger: 'item',
      formatter: (p) => {
        if (p.seriesName === '趋势') return '';
        const pt = pts.find((x) => x.datestr === p.value[0]) || allPoints.find((x) => x.datestr === p.value[0]);
        if (!pt) return '';
        const top = pt.top;
        const isPr = pr[pts.indexOf(pt)];
        return tipHead(t, `${pt.datestr} · ${pt.name}`)
          + tipRow(t.gold, isPr ? '估算 1RM · PR' : '估算 1RM', `${pt.e1rm.toFixed(1)} kg`)
          + tipRow(t.faint, '最佳组', `${top.bodyweight ? `自重${top.weight ? ` +${top.weight}` : ''}（合计 ${top.kg.toFixed(1)} kg）` : `${top.kg.toFixed(1)} kg`} × ${top.reps}${top.unit === 'lb' ? ` (${top.weight} lb)` : ''}`);
      },
    }),
    series,
  };
}

// ---------- cardio small multiples ----------

export function cardioMiniOption({ x, values, kind = 'bar', unit, color, label, trend = null, fmt = (v) => v, time = false }) {
  const t = theme();
  const a = ax(t);
  const c = color || t.gold;
  const series = [kind === 'bar'
    ? { type: 'bar', data: values, barMaxWidth: 14, itemStyle: { color: c, borderRadius: 0 } }
    : { type: 'scatter', data: values, symbol: 'rect', symbolSize: 5, itemStyle: { color: c } }];
  if (trend) series.push({ type: 'line', data: trend, symbol: 'none', lineStyle: { color: t.jade, width: 1.5 }, silent: true });
  return {
    ...base(t),
    grid: { top: 8, left: 2, right: 8, bottom: 8, containLabel: true },
    xAxis: time ? { type: 'time', ...a, axisLabel: { show: false }, splitLine: { show: false } } : { type: 'category', data: x, ...a, axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: yAx(t, { splitNumber: 2, scale: kind !== 'bar', axisLabel: { ...a.axisLabel, fontSize: 9.5, formatter: (v) => fmt(v) } }),
    tooltip: tooltip(t, {
      trigger: kind === 'bar' ? 'axis' : 'item',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.025)' } },
      formatter: (ps) => {
        const p = Array.isArray(ps) ? ps[0] : ps;
        if (p.seriesType === 'line') return '';
        const head = time ? p.value[0] : `${x[p.dataIndex]} 起的一周`;
        const v = time ? p.value[1] : p.value;
        return tipHead(t, head) + tipRow(c, label, `${fmt(v)} ${unit}`);
      },
    }),
    series,
  };
}

// ---------- heart-rate curve (session detail) ----------

export function hrCurveOption(curve, { avg = null } = {}) {
  const t = theme();
  const a = ax(t);
  const data = curve.values.map((v, i) => [i * curve.step / 60, v > 0 ? v : null]);
  const mmss = (min) => { const s = Math.round(min * 60); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const series = [{
    type: 'line', data, symbol: 'none', connectNulls: true, smooth: 0.25,
    lineStyle: { color: t.bad, width: 1.5 },
    areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(229,77,46,.22)' }, { offset: 1, color: 'rgba(229,77,46,0)' }] } },
    markLine: avg ? { silent: true, symbol: 'none', label: { position: 'insideEndTop', color: t.text2, fontSize: 10, fontFamily: t.mono, formatter: `均 ${Math.round(avg)}` }, lineStyle: { color: t.faint, type: [3, 3], width: 1 }, data: [{ yAxis: avg }] } : undefined,
  }];
  if (curve.peak) {
    series.push({ type: 'scatter', data: [[curve.peak.t / 60, curve.peak.bpm]], symbol: 'rect', symbolSize: 6, itemStyle: { color: t.bad }, z: 5,
      label: { show: true, position: 'top', color: t.text, fontSize: 10, fontFamily: t.mono, formatter: `峰 ${Math.round(curve.peak.bpm)}` } });
  }
  return {
    ...base(t),
    grid: { top: 18, left: 2, right: 10, bottom: 2, containLabel: true },
    xAxis: { type: 'value', ...a, min: 0, max: (v) => v.max, splitLine: { show: false }, axisLabel: { ...a.axisLabel, formatter: (v) => `${Math.round(v)}′` } },
    yAxis: yAx(t, { scale: true, splitNumber: 3 }),
    tooltip: tooltip(t, {
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: t.faint, width: 1 } },
      formatter: (ps) => { const p = ps.find((x) => x.seriesType === 'line') || ps[0]; return p?.value?.[1] ? tipHead(t, mmss(p.value[0])) + tipRow(t.bad, '心率', `${Math.round(p.value[1])} bpm`) : ''; },
    }),
    series,
  };
}

// ---------- body ----------

export function bodyOption(b, { compact }) {
  const t = theme();
  const a = ax(t);
  const hasW = b.weights.length > 0;
  const hasF = b.fats.length > 0;
  const series = [];
  if (hasW) {
    series.push({ name: '每日体重', type: 'scatter', yAxisIndex: 0, data: b.weights.map((r) => [r.datestr, +r.value.toFixed(2)]), symbol: 'rect', symbolSize: 4, itemStyle: { color: t.text2, opacity: 0.45 }, z: 2 });
    series.push({ name: '7 日均值', type: 'line', yAxisIndex: 0, data: b.ma.map((r) => [r.datestr, r.value === null ? null : +r.value.toFixed(2)]), symbol: 'none', smooth: 0.3, lineStyle: { color: t.gold, width: 2 }, itemStyle: { color: t.gold }, z: 3 });
  }
  if (hasF) {
    series.push({ name: '体脂率', type: 'line', yAxisIndex: hasW ? 1 : 0, data: b.fats.map((r) => [r.datestr, +r.value.toFixed(2)]), symbol: 'rect', symbolSize: 4, lineStyle: { color: t.jade, width: 1.5 }, itemStyle: { color: t.jade }, z: 3 });
  }
  const yW = yAx(t, { scale: true, name: 'kg', nameTextStyle: { color: t.gold, fontSize: 10, align: 'right' }, axisLabel: { ...a.axisLabel, color: t.gold } });
  const yF = yAx(t, { scale: true, name: '%', nameTextStyle: { color: t.jade, fontSize: 10, align: 'left' }, axisLabel: { ...a.axisLabel, color: t.jade }, splitLine: { show: false } });
  return {
    ...base(t),
    legend: legend(t, { data: [...(hasW ? [{ name: '每日体重', icon: 'rect' }, { name: '7 日均值', icon: 'path://M0,4L12,4L12,6L0,6Z' }] : []), ...(hasF ? [{ name: '体脂率', icon: 'path://M0,4L12,4L12,6L0,6Z' }] : [])] }),
    grid: { top: 40, left: 4, right: 4, bottom: compact ? 30 : 36, containLabel: true },
    xAxis: { type: 'time', ...a, splitLine: { show: false }, axisLabel: { ...a.axisLabel, formatter: { day: '{M}/{d}', month: '{M}月', year: '{yyyy}' } } },
    yAxis: hasW && hasF ? [yW, yF] : [hasW ? yW : yF],
    dataZoom: zoom(t, 0, true),
    tooltip: tooltip(t, {
      trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: t.axis } },
      formatter: (ps) => {
        const d = ps[0].value[0];
        const w = b.weights.find((r) => r.datestr === d);
        const m = b.ma.find((r) => r.datestr === d);
        const f = b.fats.find((r) => r.datestr === d);
        const c = b.comp.find((r) => r.datestr === d);
        return tipHead(t, d)
          + (w ? tipRow(t.text2, '体重', `${w.value.toFixed(1)} kg${w.rawUnit && !/kg/i.test(w.rawUnit) ? ` (${w.rawValue} ${w.rawUnit})` : ''}`) : '')
          + (m && m.value ? tipRow(t.gold, '7 日均值', `${m.value.toFixed(2)} kg`, 'line') : '')
          + (f ? tipRow(t.jade, '体脂率', `${f.value.toFixed(1)} %`, 'line') : '')
          + (c ? tipRow('transparent', '去脂 / 脂肪', `${c.leanKg.toFixed(1)} / ${c.fatKg.toFixed(1)} kg`) : '');
      },
    }),
    series,
  };
}

/** Lean vs fat mass (two small stacked panels would be overkill: one chart, two lines, same unit). */
export function compositionOption(comp) {
  const t = theme();
  const a = ax(t);
  return {
    ...base(t),
    legend: legend(t, { data: [{ name: '去脂体重', icon: 'path://M0,4L12,4L12,6L0,6Z' }, { name: '脂肪量', icon: 'path://M0,4L12,4L12,6L0,6Z' }] }),
    grid: [
      { top: 34, left: 4, right: 8, height: '34%', containLabel: true },
      { bottom: 8, left: 4, right: 8, height: '34%', containLabel: true },
    ],
    xAxis: [
      { type: 'time', gridIndex: 0, ...a, axisLabel: { show: false }, splitLine: { show: false } },
      { type: 'time', gridIndex: 1, ...a, splitLine: { show: false }, axisLabel: { ...a.axisLabel, formatter: { day: '{M}/{d}', month: '{M}月' } } },
    ],
    yAxis: [yAx(t, { gridIndex: 0, scale: true, splitNumber: 2 }), yAx(t, { gridIndex: 1, scale: true, splitNumber: 2 })],
    axisPointer: { link: [{ xAxisIndex: 'all' }], lineStyle: { color: t.axis } },
    tooltip: tooltip(t, {
      trigger: 'axis',
      formatter: (ps) => {
        const c = comp[ps[0].dataIndex];
        return c ? tipHead(t, c.datestr) + tipRow(t.gold, '去脂体重', `${c.leanKg.toFixed(1)} kg`, 'line') + tipRow(t.jade, '脂肪量', `${c.fatKg.toFixed(1)} kg`, 'line') : '';
      },
    }),
    series: [
      { name: '去脂体重', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: comp.map((c) => [c.datestr, +c.leanKg.toFixed(2)]), symbol: 'rect', symbolSize: 4, lineStyle: { color: t.gold, width: 1.5 }, itemStyle: { color: t.gold } },
      { name: '脂肪量', type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: comp.map((c) => [c.datestr, +c.fatKg.toFixed(2)]), symbol: 'rect', symbolSize: 4, lineStyle: { color: t.jade, width: 1.5 }, itemStyle: { color: t.jade } },
    ],
  };
}
