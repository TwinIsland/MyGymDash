// metrics.js — pure trend math. No DOM, no imports, no I/O: safe to unit-test with `node --test`.
//
// Dates are "YYYY-MM-DD" strings that are already local to the user's time zone (Asia/Singapore).
// All calendar math is done on UTC midnights of those strings, so the browser's own time zone
// never shifts a day.

export let TZ = 'Asia/Singapore';
/** Configured from settings.js at page load. */
export function setTZ(tz) { TZ = tz; }
const DAY = 86400000;

// ---------- dates ----------

const toUTC = (datestr) => {
  const [y, m, d] = datestr.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUTC = (t) => new Date(t).toISOString().slice(0, 10);

/** "YYYY-MM-DD" of an instant (Date | ms) in `tz` (default Asia/Singapore). */
export function dateInTZ(instant, tz = TZ) {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) return null;
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export const addDays = (datestr, n) => fromUTC(toUTC(datestr) + n * DAY);
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / DAY);
/** 0 = Monday … 6 = Sunday */
export const weekdayMon0 = (datestr) => (new Date(toUTC(datestr)).getUTCDay() + 6) % 7;
/** Monday of the ISO week containing `datestr`. */
export const weekStart = (datestr) => addDays(datestr, -weekdayMon0(datestr));

/** ISO-8601 week: { year, week, key: "2026-W49", monday } */
export function isoWeek(datestr) {
  const t = toUTC(datestr);
  const wd = weekdayMon0(datestr);
  const thursday = t + (3 - wd) * DAY; // the ISO year is the year of that week's Thursday
  const year = new Date(thursday).getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const week = 1 + Math.floor((thursday - jan1) / DAY / 7);
  return { year, week, key: `${year}-W${String(week).padStart(2, '0')}`, monday: fromUTC(t - wd * DAY) };
}

/** Mondays of the `n` ISO weeks ending with the week of `endDatestr` (oldest first). */
export function lastWeeks(endDatestr, n) {
  const end = weekStart(endDatestr);
  return Array.from({ length: n }, (_, i) => addDays(end, -7 * (n - 1 - i)));
}

/** Mondays from the week of `start` through the week of `end` (inclusive). */
export function weeksInRange(start, end) {
  const out = [];
  for (let w = weekStart(start); w <= end; w = addDays(w, 7)) out.push(w);
  return out;
}

// ---------- periods ----------

export const PERIODS = { '4W': 4, '12W': 12, '6M': 26, ALL: null };

/**
 * Window for a period key ending at `today`: { start, end, weeks: [mondays], prevStart, prevEnd }.
 * Week-aligned (Monday start). ALL starts at the week of `firstDate`.
 */
export function periodWindow(period, today, firstDate) {
  const n = PERIODS[period] ?? null;
  let weeks;
  if (n) weeks = lastWeeks(today, n);
  else weeks = weeksInRange(firstDate && firstDate < today ? firstDate : today, today);
  const start = weeks[0];
  const len = weeks.length * 7;
  return { start, end: today, weeks, prevStart: addDays(start, -len), prevEnd: addDays(start, -1) };
}

// ---------- series math ----------

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** Trailing rolling mean over `window` items; nulls are skipped, all-null windows give null. */
export function rollingMean(values, window) {
  return values.map((_, i) => {
    const xs = values.slice(Math.max(0, i - window + 1), i + 1).filter(finite);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  });
}

/**
 * Trailing moving average over calendar days. points: [{datestr, value}] sorted by date.
 * Returns [{datestr, value}] with the mean of all points in (datestr - days, datestr].
 */
export function movingAverageDays(points, days = 7) {
  return points.map((p, i) => {
    const from = addDays(p.datestr, -(days - 1));
    let sum = 0;
    let n = 0;
    for (let j = i; j >= 0 && points[j].datestr >= from; j -= 1) {
      if (finite(points[j].value)) { sum += points[j].value; n += 1; }
    }
    return { datestr: p.datestr, value: n ? sum / n : null };
  });
}

/** Ordinary least squares. Returns { slope, intercept, r2, n } or null with < 2 distinct x. */
export function linearRegression(xs, ys) {
  const pts = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => finite(x) && finite(y));
  const n = pts.length;
  if (n < 2) return null;
  const mx = pts.reduce((a, p) => a + p[0], 0) / n;
  const my = pts.reduce((a, p) => a + p[1], 0) / n;
  let sxx = 0; let sxy = 0; let syy = 0;
  for (const [x, y] of pts) { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); syy += (y - my) ** 2; }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy), n };
}

/** Regression of value over calendar days. points: [{datestr, value}] -> { perDay, perWeek, at(datestr), r2 } | null */
export function trendOverDays(points) {
  if (!points.length) return null;
  const d0 = points[0].datestr;
  const reg = linearRegression(points.map((p) => daysBetween(d0, p.datestr)), points.map((p) => p.value));
  if (!reg) return null;
  return {
    perDay: reg.slope,
    perWeek: reg.slope * 7,
    r2: reg.r2,
    at: (datestr) => reg.intercept + reg.slope * daysBetween(d0, datestr),
  };
}

/** Percent change from a to b; null when a is 0/missing. */
export function pctChange(a, b) {
  if (!finite(a) || !finite(b) || a === 0) return null;
  return ((b - a) / Math.abs(a)) * 100;
}

export const sum = (xs) => xs.reduce((a, b) => a + (finite(b) ? b : 0), 0);
export const mean = (xs) => { const f = xs.filter(finite); return f.length ? sum(f) / f.length : null; };

/** Sum `valueFn(item)` into weekly buckets keyed by Monday (`weeks` = list of Mondays). */
export function bucketWeekly(items, dateFn, valueFn, weeks) {
  const idx = new Map(weeks.map((w, i) => [w, i]));
  const out = weeks.map(() => 0);
  for (const it of items) {
    const i = idx.get(weekStart(dateFn(it)));
    if (i !== undefined) out[i] += valueFn(it) || 0;
  }
  return out;
}

// ---------- strength ----------

/** Epley estimated 1RM (reps 1..12 only; 1 rep = the weight itself). */
export function epley(weight, reps) {
  if (!(weight > 0) || !(reps > 0) || reps > 12) return null;
  return reps === 1 ? weight : weight * (1 + reps / 30);
}

/** Running personal records: indices whose value exceeds every earlier value (the first counts). */
export function prIndices(values) {
  const out = [];
  let best = -Infinity;
  values.forEach((v, i) => { if (finite(v) && v > best) { out.push(i); best = v; } });
  return out;
}

/** Index of the all-time best value (last one on ties), or -1. */
export function bestIndex(values) {
  let bi = -1;
  values.forEach((v, i) => { if (finite(v) && (bi < 0 || v >= values[bi])) bi = i; });
  return bi;
}

// ---------- body ----------

/** Lean / fat mass from weight (kg) and body fat (%). */
export function bodyComposition(weightKg, bodyfatPct) {
  if (!finite(weightKg) || !finite(bodyfatPct)) return null;
  const fat = weightKg * (bodyfatPct / 100);
  return { fatKg: fat, leanKg: weightKg - fat };
}

/** Pair each bodyfat record with the nearest weight record within `maxDays`. */
export function pairComposition(weights, fats, maxDays = 3) {
  const out = [];
  for (const f of fats) {
    let best = null;
    for (const w of weights) {
      const d = Math.abs(daysBetween(w.datestr, f.datestr));
      if (d <= maxDays && (!best || d < best.d)) best = { d, w };
    }
    if (best) out.push({ datestr: f.datestr, ...bodyComposition(best.w.value, f.value) });
  }
  return out;
}
