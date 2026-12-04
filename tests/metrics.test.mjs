// Run from the repo root with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../site/js/metrics.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('dateInTZ uses Asia/Singapore by default', () => {
  // 2026-12-02 17:30 UTC = 2026-12-03 01:30 in Singapore
  assert.equal(M.dateInTZ(Date.UTC(2026, 11, 2, 17, 30)), '2026-12-03');
  assert.equal(M.dateInTZ(Date.UTC(2026, 11, 2, 15, 59)), '2026-12-02');
  assert.equal(M.dateInTZ(NaN), null);
});

test('ISO weeks', () => {
  assert.deepEqual(M.isoWeek('2026-12-03'), { year: 2026, week: 49, key: '2026-W49', monday: '2026-11-30' });
  // 2027-01-01 is a Friday -> belongs to 2026-W53
  assert.equal(M.isoWeek('2027-01-01').key, '2026-W53');
  // 2024-12-30 (Monday) -> 2025-W01
  assert.equal(M.isoWeek('2024-12-30').key, '2025-W01');
  assert.equal(M.weekStart('2026-12-06'), '2026-11-30'); // Sunday -> previous Monday
  assert.equal(M.weekStart('2026-11-30'), '2026-11-30');
});

test('date arithmetic crosses months and DST-free', () => {
  assert.equal(M.addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(M.daysBetween('2026-10-01', '2026-11-01'), 31);
  assert.deepEqual(M.lastWeeks('2026-12-03', 3), ['2026-11-16', '2026-11-23', '2026-11-30']);
});

test('periodWindow', () => {
  const w = M.periodWindow('4W', '2026-12-03', '2026-01-01');
  assert.equal(w.weeks.length, 4);
  assert.equal(w.start, '2026-11-09');
  assert.equal(w.prevEnd, '2026-11-08');
  assert.equal(w.prevStart, '2026-10-12');
  const all = M.periodWindow('ALL', '2026-12-03', '2026-11-27');
  assert.deepEqual(all.weeks, ['2026-11-23', '2026-11-30']);
});

test('rollingMean skips nulls', () => {
  assert.deepEqual(M.rollingMean([1, 2, 3, 4], 2), [1, 1.5, 2.5, 3.5]);
  assert.deepEqual(M.rollingMean([null, 2, null], 2), [null, 2, 2]);
});

test('movingAverageDays uses calendar days, not samples', () => {
  const pts = [
    { datestr: '2026-11-01', value: 80 },
    { datestr: '2026-11-02', value: 78 },
    { datestr: '2026-11-10', value: 76 }, // > 7 days later: window restarts
  ];
  const ma = M.movingAverageDays(pts, 7);
  assert.equal(ma[1].value, 79);
  assert.equal(ma[2].value, 76);
});

test('linear regression and trendOverDays', () => {
  const r = M.linearRegression([0, 1, 2, 3], [1, 3, 5, 7]);
  close(r.slope, 2); close(r.intercept, 1); close(r.r2, 1);
  assert.equal(M.linearRegression([1, 1], [2, 3]), null);
  const t = M.trendOverDays([{ datestr: '2026-11-01', value: 80 }, { datestr: '2026-11-15', value: 79 }]);
  close(t.perWeek, -0.5);
  close(t.at('2026-11-08'), 79.5);
});

test('epley e1RM', () => {
  close(M.epley(100, 5), 100 * (1 + 5 / 30));
  assert.equal(M.epley(100, 1), 100);
  assert.equal(M.epley(100, 15), null);
  assert.equal(M.epley(0, 5), null);
});

test('pctChange, PRs, best index', () => {
  close(M.pctChange(100, 110), 10);
  assert.equal(M.pctChange(0, 5), null);
  assert.deepEqual(M.prIndices([100, 95, 105, 105, 110]), [0, 2, 4]);
  assert.equal(M.bestIndex([1, 3, 3, 2]), 2);
});

test('bucketWeekly sums by ISO week', () => {
  const weeks = ['2026-11-23', '2026-11-30'];
  const items = [{ d: '2026-11-24', v: 2 }, { d: '2026-11-29', v: 3 }, { d: '2026-12-01', v: 4 }, { d: '2026-11-01', v: 9 }];
  assert.deepEqual(M.bucketWeekly(items, (x) => x.d, (x) => x.v, weeks), [5, 4]);
});

test('body composition pairing', () => {
  const c = M.bodyComposition(80, 20);
  close(c.fatKg, 16); close(c.leanKg, 64);
  const pairs = M.pairComposition([{ datestr: '2026-11-01', value: 80 }], [{ datestr: '2026-11-02', value: 20 }, { datestr: '2026-11-20', value: 19 }]);
  assert.equal(pairs.length, 1);
});

test('only sets ticked done count; unticked plan sets stay undone', async () => {
  const { normalizeTrains } = await import('../site/js/adapter.js');
  const set = (done) => ({ done, weight: '12', reps: '10' });
  const { sessions } = normalizeTrains({ trains: [
    { datestr: '2026-12-04', start: 0, end: 0, movements: [{ name: '哑铃推肩', sets: [set(false), set(false)] }] },
    { datestr: '2026-12-01', movements: [{ name: '卧推', sets: [set(true), set(false)] }] },
  ] });
  const by = Object.fromEntries(sessions.map((s) => [s.datestr, s]));
  assert.deepEqual(by['2026-12-04'].movements[0].sets.map((x) => x.done), [false, false]);
  assert.deepEqual(by['2026-12-01'].movements[0].sets.map((x) => x.done), [true, false]);
});

test('heart-rate curve and strength rest time from sync', async () => {
  const { normalizeTrains } = await import('../site/js/adapter.js');
  const { sessions: [s] } = normalizeTrains({ trains: [{
    datestr: '2026-12-04', start: 1796375340000, end: 1796377274000,
    heartRate: { avg: 109, max: 142, min: 74, duration: 1934, count: 367, step: 39, values: [82, 78, 97], peak: [1290, 142] },
    movements: [{ name: '哑铃推肩', restTime: 60, sets: [{ done: true, weight: '12.5', reps: '10', time: 47 }, { done: true, weight: '12.5', reps: '10', time: 0 }] }],
  }] });
  assert.equal(s.hr.avg, 109);
  assert.deepEqual(s.hr.curve, { step: 39, values: [82, 78, 97], peak: { t: 1290, bpm: 142 }, durationS: 1934 });
  assert.equal(s.movements[0].restPresetS, 60);
  assert.deepEqual(s.movements[0].sets.map((x) => [x.restS, x.durationS]), [[47, null], [null, null]]);
  assert.equal(s.durationS, 1934);
});
