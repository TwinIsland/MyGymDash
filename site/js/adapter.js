// adapter.js — the ONLY file that knows the raw 训记 (Xunji) API shape.
//
// Everything else in the site works on the normalized model produced here.
// When the real API responses are confirmed, adapt THIS file only.
//
// CONFIRMED from real data (probe-output samples + synced site/data on main; Apple Health walks only):
//  - train: localid (number), datestr, title, start/end (ms epoch), movements[]; optional trainColor,
//    heartRate {avg,max,min,duration}
//  - movement: index, name (English for Apple Health imports, e.g. "Walking"), type "",
//    exetype "cardio" (confirmed in site/data/trains.json on main), sets[]
//  - set: index, done (bool); weight/unit/reps/rpe/setType are STRINGS and "" when empty;
//    time = duration in SECONDS (number); timeLabel ""; selfWeight (bool);
//    metrics {distance (km), calories, workoutTime (s, float string), avg/max/minHeartRate} — all strings;
//    heartRate {avg,max,min,duration} (the sync job drops the sample values)
//  - setType "" = normal set. Body records were empty in the sample.
//
// UNVERIFIED ASSUMPTIONS (no strength sample yet; search for "ASSUMPTION"):
//  A1  start/end: epoch numbers; < 1e11 is treated as seconds, otherwise ms.
//  A2  set.setType: strings are matched by keyword (warm/热身, drop/递减, super/超级, fail/力竭);
//      numeric codes use NUMERIC_SET_TYPES below, which is a pure guess.
//  A3  set.items[] on a superset holds partner entries {name, set:{weight, reps, unit, done}}
//      (a flat {name, weight, reps} is accepted too).
//      A shared movement.group / supersetId / groupId is also accepted.
//  A4  set.dropSets[] entries are {weight, reps, unit?}.
//  A5  unit missing => kg. "lb"/"lbs"/"磅" => pounds (converted with 0.45359237).
//  A6  set.selfWeight: true (body-weight movement, weight = added load) or a number (body weight in kg).
//  A7  set.time: seconds. Cardio: duration. Strength: rest actually taken after the set (0 = none),
//      stored as restS. movement.restTime is the preset rest. A number > 1e9 would be a timestamp.
//  A8  Cardio: movement.cardio === true, a recordPreset, exetype/type matching CARDIO_TYPE_RE, an
//      English Apple Health activity name (APPLE_ACTIVITIES), or metrics with distance/duration/kcal
//      and no weight×reps. Metric keys are matched by the alias lists below.
//      Strength exetype values are unknown; they are not used for anything.
//  A9  A plain "duration" number without unit: > 600 => seconds, otherwise minutes.
//  A10 Heart rate: number (avg), {avg,max,min} (aliases ok), or an array of numbers/{bpm|value}.
//  A11 Body record types: /weight|体重/ => weight, /fat|体脂/ => bodyfat. Body fat < 1 without
//      a "%" unit is treated as a fraction.

import { dateInTZ } from './metrics.js';

export const SUPPORTED_SCHEMA = 'mygymdash/1';
const LB = 0.45359237;

// ASSUMPTION A2 — numeric setType codes are not documented. Unknown codes fall back to "working".
const NUMERIC_SET_TYPES = { 0: 'working', 1: 'warmup', 2: 'drop', 3: 'superset', 4: 'failure' };

/** Error thrown when a data file is structurally unusable. `.userMessage` is shown in the UI. */
export class DataError extends Error {
  constructor(message, userMessage) {
    super(message);
    this.name = 'DataError';
    this.userMessage = userMessage || message;
  }
}

// ---------- small parsers ----------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);

/** "72.5", 72.5, "72.5kg", {value: 72.5} -> 72.5 ; anything else -> null */
export function num(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  if (isObj(v)) return num(v.value ?? v.val ?? v.v);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const m = String(v).replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** ASSUMPTION A1: seconds vs milliseconds epoch. Also accepts ISO strings. */
export function toDate(v) {
  if (v === null || v === undefined || v === '') return null;
  let n = typeof v === 'number' ? v : /^\s*\d+(\.\d+)?\s*$/.test(String(v)) ? Number(v) : NaN;
  if (Number.isFinite(n)) {
    if (n <= 0) return null;
    if (n < 1e11) n *= 1000;
    const d = new Date(n);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const t = Date.parse(String(v));
  return Number.isNaN(t) ? null : new Date(t);
}


const DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})/;
function normDatestr(v) {
  const m = String(v ?? '').match(DATE_RE);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

/** ASSUMPTION A5 */
export function normUnit(u) {
  const s = String(u ?? '').trim().toLowerCase();
  if (/^(lb|lbs|pound|pounds|磅)$/.test(s)) return 'lb';
  if (/^(kg|kgs|公斤|千克)$/.test(s)) return 'kg';
  return s ? s : null;
}

export function toKg(weight, unit) {
  const w = num(weight);
  if (w === null) return null;
  return normUnit(unit) === 'lb' ? w * LB : w;
}

/**
 * Duration in seconds from "31:18", "1:02:03", "31分18秒", "45min", "2700s", or a number.
 * `hint` = 's' | 'min' | null (from the key name). ASSUMPTION A9 for bare numbers.
 */
export function parseDurationS(v, hint = null) {
  if (v === null || v === undefined || v === '') return null;
  if (isObj(v)) return parseDurationS(v.value ?? v.seconds, v.unit === 'min' ? 'min' : hint);
  if (typeof v === 'number' || /^\s*\d+(\.\d+)?\s*$/.test(String(v))) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return null;
    if (hint === 's') return n;
    if (hint === 'min') return n * 60;
    if (hint === 'ms') return n / 1000;
    return n > 600 ? n : n * 60;
  }
  const s = String(v).trim();
  const colon = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (colon) {
    const [a, b, c] = colon.slice(1).map((x) => (x === undefined ? null : Number(x)));
    return c === null ? a * 60 + b : a * 3600 + b * 60 + c;
  }
  let total = 0;
  let found = false;
  const units = [[/(\d+(?:\.\d+)?)\s*(h|hr|小时|时)/i, 3600], [/(\d+(?:\.\d+)?)\s*(m(?!s)|min|分钟|分)/i, 60], [/(\d+(?:\.\d+)?)\s*(s|sec|秒)/i, 1]];
  for (const [re, mul] of units) {
    const m = s.match(re);
    if (m) { total += Number(m[1]) * mul; found = true; }
  }
  return found ? total : null;
}

/** Pace "6:01" (min/km) -> seconds per km. */
function parsePace(v) {
  if (v === null || v === undefined) return null;
  const m = String(v).match(/(\d+)[:'′](\d{1,2})/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = num(v);
  return n === null ? null : n < 30 ? n * 60 : n;
}

/** ASSUMPTION A10: number | {avg,max,min[,step,values,peak,duration]} | array of samples -> {avg,max,min[,curve]} | null */
export function parseHeartRate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' || typeof v === 'string') {
    const n = num(v);
    return n ? { avg: n, max: null, min: null } : null;
  }
  if (Array.isArray(v)) {
    const xs = v.map((x) => (isObj(x) ? num(x.bpm ?? x.value ?? x.hr ?? x.heartRate) : num(x))).filter((x) => x > 0);
    if (!xs.length) return null;
    return { avg: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length), max: Math.max(...xs), min: Math.min(...xs) };
  }
  if (isObj(v)) {
    const pick = (...ks) => { for (const k of ks) { const n = num(v[k]); if (n) return n; } return null; };
    const out = {
      avg: pick('avg', 'average', 'mean', 'avgHeartRate', 'avg_hr', 'value'),
      max: pick('max', 'maximum', 'maxHeartRate', 'max_hr'),
      min: pick('min', 'minimum', 'minHeartRate', 'min_hr'),
    };
    if (!out.avg && Array.isArray(v.samples)) return parseHeartRate(v.samples);
    // Curve from sync: values[] = bucket-average BPM, point N at ~N*step seconds; peak = [offsetS, bpm].
    const step = num(v.step);
    const values = Array.isArray(v.values) ? v.values.map(num) : [];
    if (step > 0 && values.some((x) => x > 0)) {
      out.curve = {
        step,
        values,
        peak: Array.isArray(v.peak) && num(v.peak[1]) ? { t: num(v.peak[0]) ?? 0, bpm: num(v.peak[1]) } : null,
        durationS: num(v.duration),
      };
      out.avg ??= Math.round(values.filter((x) => x > 0).reduce((a, b) => a + b, 0) / values.filter((x) => x > 0).length);
    }
    return out.avg || out.max ? out : null;
  }
  return null;
}

// ---------- cardio metrics (ASSUMPTION A8) ----------

const K = {
  distKm: ['distance', 'dist', 'km', 'distance_km', 'distanceKm', '距离'],
  distM: ['distance_m', 'distanceM', 'meters', 'metres', 'm'],
  durS: ['workoutTime', 'duration_s', 'durationS', 'seconds', 'sec', 'duration_sec', 'elapsed_s'],
  durMin: ['duration_min', 'durationMin', 'minutes', 'mins', 'min'],
  durAny: ['duration', 'time', 'elapsed', '时长', '用时'],
  kcal: ['kcal', 'calories', 'calorie', 'cal', 'energy', 'activeEnergy', '千卡', '热量', '卡路里'],
  pace: ['pace', '配速'],
  hr: ['heartRate', 'heart_rate', 'hr', '心率'],
  hrAvg: ['avgHeartRate', 'avg_heart_rate', 'avgHr', 'avg_hr', 'heartRateAvg', '平均心率'],
  hrMax: ['maxHeartRate', 'max_heart_rate', 'maxHr', 'max_hr', 'heartRateMax', '最大心率'],
  hrMin: ['minHeartRate', 'min_heart_rate', 'minHr', 'min_hr', 'heartRateMin', '最小心率'],
  source: ['source', 'from', '来源'],
};
const first = (o, keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };

function readMetrics(m) {
  if (!isObj(m)) return null;
  let distanceKm = num(first(m, K.distKm));
  if (distanceKm === null) { const dm = num(first(m, K.distM)); if (dm !== null) distanceKm = dm / 1000; }
  // a distance string with an explicit "m" unit, e.g. "800m"
  const rawDist = first(m, K.distKm);
  if (typeof rawDist === 'string' && /\d\s*m$/i.test(rawDist.trim()) && !/km$/i.test(rawDist.trim())) distanceKm = num(rawDist) / 1000;
  let durationS = parseDurationS(first(m, K.durS), 's');
  if (durationS === null) durationS = parseDurationS(first(m, K.durMin), 'min');
  if (durationS === null) durationS = parseDurationS(first(m, K.durAny));
  const hr = parseHeartRate(first(m, K.hr)) || {};
  const out = {
    distanceKm,
    durationS,
    kcal: num(first(m, K.kcal)),
    paceS: parsePace(first(m, K.pace)),
    hrAvg: hr.avg ?? num(first(m, K.hrAvg)),
    hrMax: hr.max ?? num(first(m, K.hrMax)),
    hrMin: hr.min ?? num(first(m, K.hrMin)),
    source: first(m, K.source) ?? null,
  };
  return Object.values(out).some((v) => v !== null && v !== undefined) ? out : null;
}

function mergeCardio(parts) {
  const ps = parts.filter(Boolean);
  if (!ps.length) return null;
  const sum = (k) => { const xs = ps.map((p) => p[k]).filter((x) => x !== null && x !== undefined); return xs.length ? xs.reduce((a, b) => a + b, 0) : null; };
  const max = (k) => { const xs = ps.map((p) => p[k]).filter((x) => x); return xs.length ? Math.max(...xs) : null; };
  const min = (k) => { const xs = ps.map((p) => p[k]).filter((x) => x); return xs.length ? Math.min(...xs) : null; };
  const withHr = ps.filter((p) => p.hrAvg);
  let hrAvg = null;
  if (withHr.length) {
    const wsum = withHr.reduce((a, p) => a + (p.durationS || 1), 0);
    hrAvg = Math.round(withHr.reduce((a, p) => a + p.hrAvg * (p.durationS || 1), 0) / wsum);
  }
  const c = {
    distanceKm: sum('distanceKm'), durationS: sum('durationS'), kcal: sum('kcal'),
    paceS: ps.length === 1 ? ps[0].paceS : null, hrAvg, hrMax: max('hrMax'), hrMin: min('hrMin'),
    source: ps.map((p) => p.source).find(Boolean) || null,
  };
  if (!c.paceS && c.distanceKm > 0.2 && c.durationS) c.paceS = c.durationS / c.distanceKm;
  return c;
}

// ---------- set / movement / train ----------

/** ASSUMPTION A2 */
function classifySetType(raw, s) {
  if (arr(s.dropSets).length) return 'drop';
  if (arr(s.items).length) return 'superset';
  if (raw === null || raw === undefined || raw === '') return 'working';
  if (typeof raw === 'number' || /^\d+$/.test(String(raw))) return NUMERIC_SET_TYPES[Number(raw)] || 'unknown';
  const t = String(raw).toLowerCase();
  if (/warm|热身|^热$|^w$/.test(t)) return 'warmup';
  if (/drop|递减|降重/.test(t)) return 'drop';
  if (/super|超级|组合|^ss$/.test(t)) return 'superset';
  if (/fail|力竭/.test(t)) return 'failure';
  if (/work|normal|正式|^n$|^$/.test(t)) return 'working';
  return 'unknown';
}

function normLoad(o, fallbackUnit) {
  const unit = normUnit(o.unit) || fallbackUnit || 'kg';
  const weight = num(o.weight);
  return { weight, unit, weightKg: weight === null ? null : toKg(weight, unit), reps: num(o.reps ?? o.count) };
}

function normSet(s, i, warnings, where) {
  if (!isObj(s)) { warnings.push(`${where}: set #${i + 1} is not an object`); return null; }
  const kind = classifySetType(s.setType, s);
  if (kind === 'unknown') warnings.push(`${where}: unknown setType ${JSON.stringify(s.setType)}`);
  const load = normLoad(s);
  // ASSUMPTION A7
  const tnum = num(s.time);
  const time = tnum !== null && tnum > 1e9 ? toDate(tnum) : null;
  let durationS = parseDurationS(s.duration_s ?? s.durationS, 's');
  if (durationS === null && tnum !== null && tnum <= 1e9) durationS = tnum;
  // ASSUMPTION A6
  const sw = s.selfWeight;
  const selfWeightKg = typeof sw === 'number' || (typeof sw === 'string' && num(sw) > 1) ? num(sw) : null;
  const hr = parseHeartRate(s.heartRate ?? s.heart_rate ?? s.hr);
  const metrics = readMetrics(s.metrics);
  return {
    index: i,
    done: s.done !== false && s.done !== 0 && s.done !== 'false', // missing => treated as done
    kind,
    rawType: s.setType ?? null,
    ...load,
    rpe: num(s.rpe),
    durationS,
    time,
    bodyweight: sw === true || sw === 1 || sw === 'true' || selfWeightKg !== null,
    selfWeightKg,
    hr,
    metrics: metrics || hr ? {
      distanceKm: metrics?.distanceKm ?? null,
      durationS: metrics?.durationS ?? durationS,
      kcal: metrics?.kcal ?? null,
      paceS: metrics?.paceS ?? null,
      hrAvg: metrics?.hrAvg ?? hr?.avg ?? null,
      hrMax: metrics?.hrMax ?? hr?.max ?? null,
      hrMin: metrics?.hrMin ?? hr?.min ?? null,
      source: metrics?.source ?? null,
    } : null,
    // ASSUMPTION A4
    drops: arr(s.dropSets).filter(isObj).map((d) => ({ ...normLoad(d, load.unit), done: d.done !== false })),
    // ASSUMPTION A3
    partners: arr(s.items).filter(isObj).map((p) => {
      const ps = isObj(p.set) ? p.set : p;
      return { name: p.name ? String(p.name) : null, ...normLoad(ps, load.unit), done: ps.done !== false };
    }),
  };
}

const CARDIO_TYPE_RE = /cardio|aerobic|run|cycl|walk|swim|有氧/i;

// Apple Health activity names (as imported into 训记) -> Chinese label. All are cardio.
// ASSUMPTION A8: only "Walking" is confirmed; the rest follow HealthKit's activity type names.
export const APPLE_ACTIVITIES = {
  walking: '步行', running: '跑步', cycling: '骑行', 'outdoor walk': '户外步行', 'outdoor run': '户外跑步',
  'outdoor cycle': '户外骑行', 'indoor walk': '室内步行', 'indoor run': '室内跑步', 'indoor cycle': '室内骑行',
  hiking: '徒步', elliptical: '椭圆机', swimming: '游泳', 'pool swim': '泳池游泳', 'open water swim': '公开水域游泳',
  rowing: '划船', 'indoor rowing': '室内划船', hiit: 'HIIT', 'high intensity interval training': 'HIIT',
  'stair climbing': '爬楼梯', stairs: '爬楼梯', 'stair stepper': '爬楼机', 'jump rope': '跳绳', dance: '舞蹈',
  'mixed cardio': '混合有氧', 'cross training': '交叉训练', 'functional strength training': '功能性力量训练',
  'traditional strength training': '传统力量训练', 'core training': '核心训练', yoga: '瑜伽', pilates: '普拉提',
  badminton: '羽毛球', basketball: '篮球', soccer: '足球', tennis: '网球', 'table tennis': '乒乓球',
  'cooldown': '放松', 'other': '其他运动',
};

function normMovement(m, i, warnings, where, trainHr) {
  if (!isObj(m)) { warnings.push(`${where}: movement #${i + 1} is not an object`); return null; }
  const rawName = String(m.name ?? m.title ?? '').trim();
  const apple = APPLE_ACTIVITIES[rawName.toLowerCase()];
  const name = apple || rawName || '未命名动作';
  const w = `${where} › ${name}`;
  const sets = arr(m.sets).map((s, j) => normSet(s, j, warnings, w)).filter(Boolean);
  if (m.sets !== undefined && !Array.isArray(m.sets)) warnings.push(`${w}: sets is not an array`);
  const preset = m.recordPreset ? String(m.recordPreset) : null;
  const topMetrics = readMetrics(m.metrics);
  const hasLoad = sets.some((s) => (s.weight ?? 0) > 0 || (s.reps ?? 0) > 0);
  const setsHaveCardio = sets.some((s) => s.metrics && (s.metrics.distanceKm || s.metrics.kcal || s.metrics.hrAvg));
  const isCardio = m.cardio === true || m.cardio === 1 || m.cardio === 'true'
    || (preset !== null && preset !== '' && !/strength|weight/i.test(preset))
    || CARDIO_TYPE_RE.test(String(m.exetype ?? '')) || CARDIO_TYPE_RE.test(String(m.type ?? ''))
    || (Boolean(apple) && !hasLoad)
    || (!hasLoad && (Boolean(topMetrics) || setsHaveCardio));
  // Strength sets: set.time is the rest actually taken after the set (seconds, 0 = none), not a duration.
  if (!isCardio) for (const x of sets) { x.restS = x.durationS > 0 ? x.durationS : null; x.durationS = null; }
  let cardio = isCardio
    ? mergeCardio([topMetrics, ...sets.filter((s) => s.done).map((s) => s.metrics)])
    : null;
  if (isCardio && trainHr) {
    cardio = cardio || {};
    cardio.hrAvg ??= trainHr.avg; cardio.hrMax ??= trainHr.max; cardio.hrMin ??= trainHr.min;
  }
  if (isCardio && cardio && !cardio.durationS) {
    const d = sets.filter((s) => s.done).reduce((a, s) => a + (s.durationS || 0), 0);
    if (d) cardio.durationS = d;
  }
  return {
    name,
    rawName,
    type: m.type ?? null,
    difficulty: num(m.difficulty),
    restPresetS: num(m.restTime),
    preset,
    isCardio,
    groupId: m.group ?? m.supersetId ?? m.superset_id ?? m.groupId ?? null,
    sets,
    cardio,
  };
}

function normTrain(t, i, warnings) {
  if (!isObj(t)) { warnings.push(`train #${i + 1} is not an object`); return null; }
  const start = toDate(t.start ?? t.startTime ?? t.start_time);
  const end = toDate(t.end ?? t.endTime ?? t.end_time);
  const datestr = normDatestr(t.datestr ?? t.date) || (start ? dateInTZ(start) : null); // Asia/Singapore day
  if (!datestr) { warnings.push(`train #${i + 1} (${t.title ?? t.localid ?? '?'}) has no datestr/start — skipped`); return null; }
  const where = `${datestr} ${t.title ?? ''}`.trim();
  const hr = parseHeartRate(t.heartRate ?? t.heart_rate);
  const movements = arr(t.movements).map((m, j) => normMovement(m, j, warnings, where, hr)).filter(Boolean);
  let durationS = start && end ? (end - start) / 1000 : null;
  if (durationS !== null && (durationS <= 0 || durationS > 12 * 3600)) durationS = null;
  if (durationS === null) {
    const c = movements.map((m) => m.cardio?.durationS).filter(Boolean);
    durationS = c.length ? c.reduce((a, b) => a + b, 0) : null;
  }
  const nStrength = movements.filter((m) => !m.isCardio).length;
  const nCardio = movements.length - nStrength;
  return {
    id: String(t.localid ?? t.id ?? `${datestr}-${i}`),
    datestr,
    start,
    end,
    durationS,
    title: String(t.title ?? '').trim() || (nCardio && !nStrength ? movements[0].name : '训练'),
    color: /^#[0-9a-f]{3,8}$/i.test(String(t.trainColor ?? '')) ? t.trainColor : null,
    kind: nStrength && nCardio ? 'mixed' : nCardio ? 'cardio' : 'strength',
    hr,
    isRest: !movements.length || /休息/.test(String(t.title ?? '')),
    movements,
  };
}

function unwrap(json, key, label) {
  if (Array.isArray(json)) return { list: json, generatedAt: null, schema: null, placeholder: false };
  if (!isObj(json)) throw new DataError(`${label}: top level is not an object`, `${label} 格式不正确（顶层不是对象）。`);
  const list = json[key] ?? json.data?.[key] ?? json.res?.[key] ?? (Array.isArray(json.data) ? json.data : Array.isArray(json.res) ? json.res : undefined);
  if (!Array.isArray(list)) throw new DataError(`${label}: missing "${key}" array`, `${label} 中缺少 “${key}” 列表。`);
  return { list, generatedAt: toDate(json.generated_at), schema: json.schema ?? null, placeholder: json.placeholder === true };
}

/**
 * trains.json -> { sessions, generatedAt, schema, placeholder, warnings }
 * sessions sorted by datestr, then start.
 */
export function normalizeTrains(json) {
  const { list, generatedAt, schema, placeholder } = unwrap(json, 'trains', 'trains.json');
  const warnings = [];
  if (schema && schema !== SUPPORTED_SCHEMA) warnings.push(`trains.json schema ${schema} (expected ${SUPPORTED_SCHEMA})`);
  const sessions = list.map((t, i) => normTrain(t, i, warnings)).filter(Boolean)
    .filter((s) => !(s.isRest && !s.movements.length));
  sessions.sort((a, b) => (a.datestr < b.datestr ? -1 : a.datestr > b.datestr ? 1 : (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0)));
  return { sessions, generatedAt, schema, placeholder, warnings };
}

/** ASSUMPTION A11 */
function bodyType(t) {
  const s = String(t ?? '').toLowerCase();
  if (/fat|体脂/.test(s)) return 'bodyfat';
  if (/weight|体重/.test(s)) return 'weight';
  return s || 'unknown';
}

/**
 * body.json -> { records: [{datestr, type, value, unit, rawValue, rawUnit}], generatedAt, placeholder, warnings }
 * weight values are in kg; bodyfat in %. Deduped by datestr+type (last wins), sorted by date.
 */
export function normalizeBody(json) {
  const { list, generatedAt, schema, placeholder } = unwrap(json, 'records', 'body.json');
  const warnings = [];
  if (schema && schema !== SUPPORTED_SCHEMA) warnings.push(`body.json schema ${schema} (expected ${SUPPORTED_SCHEMA})`);
  const map = new Map();
  list.forEach((r, i) => {
    if (!isObj(r)) { warnings.push(`body record #${i + 1} is not an object`); return; }
    const datestr = normDatestr(r.datestr ?? r.date) || (toDate(r.time ?? r.timestamp) ? dateInTZ(toDate(r.time ?? r.timestamp)) : null);
    const type = bodyType(r.type ?? r.name);
    const rawValue = num(r.value);
    if (!datestr || rawValue === null) { warnings.push(`body record #${i + 1} missing date or value`); return; }
    const rawUnit = r.unit ?? null;
    let value = rawValue;
    let unit = rawUnit;
    if (type === 'weight') {
      if (normUnit(rawUnit) === 'lb') value = rawValue * LB;
      else if (normUnit(rawUnit) !== 'kg' && rawValue > 250) value = rawValue / 2; // 斤 (jin) guess
      unit = 'kg';
    } else if (type === 'bodyfat') {
      if (rawValue <= 1 && !String(rawUnit ?? '').includes('%')) value = rawValue * 100;
      unit = '%';
    }
    map.set(`${datestr}|${type}`, { datestr, type, value, unit, rawValue, rawUnit });
  });
  const records = [...map.values()].sort((a, b) => (a.datestr < b.datestr ? -1 : a.datestr > b.datestr ? 1 : 0));
  return { records, generatedAt, placeholder, warnings };
}
