// analytics.js — domain aggregates over the normalized model (uses exercise-map + metrics.js math).
import { lookupExercise, MUSCLES } from './exercise-map.js';
import {
  epley, weekStart, weekdayMon0, addDays, bucketWeekly, rollingMean, trendOverDays, pctChange,
  movingAverageDays, mean, sum, prIndices, bestIndex, pairComposition,
} from './metrics.js';

export { MUSCLES };

/** The user's split: Mon 胸+三头, Tue 背+二头, Wed 腿, Fri 肩+手臂, Sat 全身 (weekday index, Monday = 0). */
export const PLAN_DAYS = [0, 1, 2, 4, 5];
export const PLAN_PER_WEEK = PLAN_DAYS.length;

export const MAIN_LIFTS = [
  { key: 'bench', label: '卧推', match: /^杠铃卧推/ },
  { key: 'squat', label: '深蹲', match: /^杠铃深蹲|^深蹲/ },
  { key: 'deadlift', label: '硬拉', match: /^硬拉|^传统硬拉|^相扑硬拉/ },
  { key: 'ohp', label: '推肩', match: /^哑铃推肩|^站姿杠铃推举|^坐姿杠铃推举|^杠铃推举/ },
  { key: 'row', label: '划船', match: /^杠铃划船/ },
  { key: 'pullup', label: '引体', match: /^引体向上/ },
];

/** Body weight (kg) on or before a date (else the first known); null when there is none. */
export function bodyweightLookup(bodyRecords) {
  const ws = bodyRecords.filter((r) => r.type === 'weight');
  return (datestr) => {
    if (!ws.length) return null;
    let best = ws[0].value;
    for (const r of ws) { if (r.datestr <= datestr) best = r.value; else break; }
    return best;
  };
}

function effKg(entry, set, bw) {
  const w = entry.weightKg ?? 0;
  if (!set.bodyweight) return w;
  const b = set.selfWeightKg ?? bw;
  return b ? b + w : w;
}

/**
 * Decorate sessions in place: muscle group + media per movement, volume (kg), working sets,
 * per-chart-group volume and per-muscle-id set counts (for the body map).
 * Volume = Σ load × reps over completed non-warm-up sets, drop-set entries and superset partners.
 */
export function enrich(sessions, bodyRecords) {
  const bwAt = bodyweightLookup(bodyRecords);
  for (const s of sessions) {
    const bw = bwAt(s.datestr);
    s.volumeKg = 0;
    s.workSets = 0;
    s.groupVolume = {};
    s.muscleSets = {};
    const credit = (info, n) => {
      for (const m of info.primary) s.muscleSets[m] = (s.muscleSets[m] || 0) + n;
      for (const m of info.secondary) s.muscleSets[m] = (s.muscleSets[m] || 0) + n * 0.5;
    };
    for (const m of s.movements) {
      const info = lookupExercise(m.rawName || m.name);
      m.media = info;
      m.muscle = m.isCardio ? '有氧' : (info.muscle === '有氧' ? '其他' : info.muscle);
      m.volumeKg = 0;
      if (m.isCardio) continue;
      for (const set of m.sets) {
        if (!set.done || set.kind === 'warmup') continue;
        const add = (entry, group) => {
          if (!(entry.reps > 0)) return 0;
          const v = effKg(entry, set, bw) * entry.reps;
          s.groupVolume[group] = (s.groupVolume[group] || 0) + v;
          return v;
        };
        s.workSets += 1;
        credit(info, 1);
        m.volumeKg += add(set, m.muscle);
        for (const d of set.drops) if (d.done) m.volumeKg += add(d, m.muscle);
        for (const p of set.partners) {
          if (!p.done) continue;
          const pi = p.name ? lookupExercise(p.name) : info;
          const g = pi.muscle === '有氧' ? m.muscle : pi.muscle;
          s.volumeKg += add(p, g);
          if (p.name) { s.workSets += 1; credit(pi, 1); }
        }
      }
      s.volumeKg += m.volumeKg;
    }
    s.cardio = s.movements.filter((m) => m.isCardio && m.cardio).map((m) => ({ name: m.name, preset: m.preset, ...m.cardio }));
  }
  return sessions;
}

const inRange = (d, a, b) => d >= a && d <= b;

/** Weekly aggregates for a list of Mondays. */
export function weekly(sessions, weeks, today, firstDate = null) {
  const firstWeek = firstDate ? weekStart(firstDate) : null;
  const by = (fn) => bucketWeekly(sessions, (s) => s.datestr, fn, weeks);
  const groups = [...MUSCLES];
  const groupData = Object.fromEntries(groups.map((g) => [g, by((s) => s.groupVolume[g] || 0)]));
  const other = by((s) => Object.entries(s.groupVolume).filter(([g]) => !MUSCLES.includes(g)).reduce((a, [, v]) => a + v, 0));
  if (other.some((v) => v > 0)) { groups.push('其他'); groupData.其他 = other; }
  const strength = by((s) => (s.kind !== 'cardio' ? 1 : 0));
  const planned = weeks.map((w) => {
    if (firstWeek && w < firstWeek) return 0; // before logging started: nothing was planned here
    if (addDays(w, 6) <= today) return PLAN_PER_WEEK;
    const elapsed = today < w ? -1 : weekdayMon0(today);
    return PLAN_DAYS.filter((d) => d <= elapsed).length;
  });
  const volume = by((s) => s.volumeKg);
  return {
    weeks,
    volume,
    volumeMA: rollingMean(volume.map((v, i) => (firstWeek && weeks[i] < firstWeek ? null : v)), 4).map((v, i) => (firstWeek && weeks[i] < firstWeek ? null : v)),
    groups,
    groupData,
    sessions: by(() => 1),
    strength,
    hours: by((s) => (s.durationS || 0) / 3600),
    planned,
    adherence: strength.map((n, i) => (planned[i] ? Math.min(n, planned[i]) / planned[i] : null)),
    cardioKm: by((s) => sum(s.cardio.map((c) => c.distanceKm))),
    cardioMin: by((s) => sum(s.cardio.map((c) => c.durationS)) / 60),
    cardioKcal: by((s) => sum(s.cardio.map((c) => c.kcal))),
  };
}

/** Totals for [start, end] (inclusive) used by KPI tiles. */
export function periodTotals(sessions, bodyRecords, start, end, today, firstDate = null) {
  if (firstDate && end < firstDate) return null; // window lies before any data
  const ss = sessions.filter((s) => inRange(s.datestr, start, end));
  const weeks = [];
  for (let w = weekStart(start); w <= end; w = addDays(w, 7)) weeks.push(w);
  const wk = weekly(ss, weeks, today, firstDate);
  const plannedTotal = sum(wk.planned);
  const done = sum(wk.strength.map((n, i) => Math.min(n, wk.planned[i])));
  const weights = bodyRecords.filter((r) => r.type === 'weight' && inRange(r.datestr, start, end));
  const trend = weights.length >= 3 ? trendOverDays(weights) : null;
  return {
    sessions: ss.length,
    strength: ss.filter((s) => s.kind !== 'cardio').length,
    volume: sum(ss.map((s) => s.volumeKg)),
    hours: sum(ss.map((s) => (s.durationS || 0) / 3600)),
    adherence: plannedTotal ? done / plannedTotal : null,
    cardioKm: sum(ss.flatMap((s) => s.cardio.map((c) => c.distanceKm))),
    weightAvg: mean(weights.map((r) => r.value)),
    weightLast: weights.at(-1) || null,
    weightRate: trend ? trend.perWeek : null,
  };
}

/** Per main lift, one point per session: heaviest working set and its Epley e1RM. */
export function liftSeries(sessions, bodyRecords) {
  const bwAt = bodyweightLookup(bodyRecords);
  const out = Object.fromEntries(MAIN_LIFTS.map((l) => [l.key, []]));
  for (const s of sessions) {
    for (const m of s.movements) {
      const lift = MAIN_LIFTS.find((l) => l.match.test(m.name));
      if (!lift || m.isCardio) continue;
      let top = null;
      for (const set of m.sets) {
        if (!set.done || set.kind === 'warmup' || !(set.reps > 0)) continue;
        const kg = effKg(set, set, bwAt(s.datestr));
        if (!(kg > 0)) continue;
        if (!top || kg > top.kg || (kg === top.kg && set.reps > top.reps)) {
          top = { kg, reps: set.reps, weight: set.weight, unit: set.unit, bodyweight: set.bodyweight };
        }
      }
      if (top) out[lift.key].push({ datestr: s.datestr, sessionId: s.id, name: m.name, top, e1rm: epley(top.kg, top.reps) });
    }
  }
  // A lift group can match several variations (e.g. 哑铃推肩 and 站姿杠铃推举); their e1RMs are not
  // comparable, so keep only the most frequently logged variation.
  for (const k of Object.keys(out)) {
    const counts = {};
    for (const p of out[k]) counts[p.name] = (counts[p.name] || 0) + 1;
    const main = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    out[k] = out[k].filter((p) => p.name === main);
  }
  return out;
}

/** Window statistics for one lift's points. */
export function liftStats(points, start, end) {
  const pts = points.filter((p) => inRange(p.datestr, start, end) && p.e1rm);
  if (!pts.length) return { pts, trend: null, change: null, pr: -1, prs: [] };
  const trend = pts.length >= 2 ? trendOverDays(pts.map((p) => ({ datestr: p.datestr, value: p.e1rm }))) : null;
  const change = trend ? pctChange(trend.at(pts[0].datestr), trend.at(pts.at(-1).datestr)) : null;
  // PRs are judged against all history, not just the window
  const all = points.filter((p) => p.e1rm);
  const prSet = new Set(prIndices(all.map((p) => p.e1rm)).map((i) => all[i]));
  return { pts, trend, change, pr: bestIndex(pts.map((p) => p.e1rm)), prs: pts.map((p) => prSet.has(p)) };
}

/** Flattened cardio records, newest first. */
export function cardioRecords(sessions) {
  const rows = [];
  for (const s of sessions) for (const c of s.cardio) rows.push({ ...c, datestr: s.datestr, sessionId: s.id, start: s.start });
  return rows.reverse();
}

/**
 * Aerobic efficiency for walks/runs: metres per minute per heartbeat (speed / avg HR × 1000).
 * Higher = faster at the same heart rate.
 */
export function efficiency(rows) {
  return rows
    .filter((r) => r.distanceKm > 0.5 && r.durationS > 300 && r.hrAvg > 60 && !/cycl|骑|单车|游泳|swim/i.test(`${r.preset || ''} ${r.name}`))
    .map((r) => ({ datestr: r.datestr, name: r.name, sessionId: r.sessionId, value: ((r.distanceKm * 1000) / (r.durationS / 60) / r.hrAvg) * 100, paceS: r.durationS / r.distanceKm, hr: r.hrAvg }))
    .reverse();
}

/** Body series for a window: weight points, 7-day MA, bodyfat, composition, rate. */
export function bodySeries(bodyRecords, start, end) {
  const weights = bodyRecords.filter((r) => r.type === 'weight');
  const fats = bodyRecords.filter((r) => r.type === 'bodyfat');
  const ma = movingAverageDays(weights, 7);
  const w = weights.filter((r) => inRange(r.datestr, start, end));
  const f = fats.filter((r) => inRange(r.datestr, start, end));
  const comp = pairComposition(weights, fats).filter((c) => inRange(c.datestr, start, end));
  return {
    weights: w,
    ma: ma.filter((r) => inRange(r.datestr, start, end)),
    fats: f,
    comp,
    rate: w.length >= 3 ? trendOverDays(w)?.perWeek ?? null : null,
    hasAny: weights.length > 0 || fats.length > 0,
  };
}

/** Average weekly working sets per muscle id over a window (for the body map). */
export function muscleSetsPerWeek(sessions, start, end, nWeeks) {
  const acc = {};
  for (const s of sessions) {
    if (!inRange(s.datestr, start, end)) continue;
    for (const [m, n] of Object.entries(s.muscleSets)) acc[m] = (acc[m] || 0) + n;
  }
  for (const k of Object.keys(acc)) acc[k] /= Math.max(1, nWeeks);
  return acc;
}
