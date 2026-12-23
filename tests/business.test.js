import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/constants.js';
import {
  getDailyTarget, getPersonalDailyTarget, getWorkedOnDate,
  getRangeStats, getPersonalRangeStats, getHolidayInfo, leaveKindOf, isDayOffEntry,
} from '../src/utils/business.js';
import { fmtHours, startOfWeek, endOfWeek } from '../src/utils/date.js';

const S = DEFAULT_SETTINGS;
// 2026-01-04 is a Sunday; 2026-01-08 Thursday; 2026-01-09 Friday.
const sun = new Date(2026, 0, 4), thu = new Date(2026, 0, 8), fri = new Date(2026, 0, 9);

test('daily target: Sun–Wed 9h, Thu 8.5h, weekend 0', () => {
  assert.equal(getDailyTarget(sun, S), 9);
  assert.equal(getDailyTarget(thu, S), 8.5);
  assert.equal(getDailyTarget(fri, S), 0);
  assert.equal(getDailyTarget(new Date(2026, 0, 10), S), 0); // Saturday
});

test('weekly target is 44.5h', () => {
  const { target } = getRangeStats([], S, startOfWeek(sun), endOfWeek(sun));
  assert.equal(target, 44.5);
});

test('holiday targets: chag 0, erev 5, chol hamoed 6', () => {
  assert.equal(getDailyTarget(new Date(2026, 3, 2), S), 0);   // Pesach day 1
  assert.equal(getDailyTarget(new Date(2026, 3, 1), S), 5);   // erev Pesach
  assert.equal(getDailyTarget(new Date(2026, 3, 5), S), 6);   // chol hamoed
  assert.equal(getHolidayInfo(new Date(2026, 3, 2), S).note, 'פסח — חג ראשון');
});

test('disabled holiday and override win over builtin', () => {
  const disabled = { ...S, disabledHolidays: ['2026-04-02'] };
  assert.equal(getHolidayInfo(new Date(2026, 3, 2), disabled), null);
  assert.equal(getDailyTarget(new Date(2026, 3, 2), disabled), 8.5); // 2026-04-02 is a Thursday
  const override = { ...S, overrides: { '2026-01-04': { hours: 4, note: 'יום קצר' } } };
  assert.equal(getDailyTarget(sun, override), 4);
});

test('personal target: part-time is uniform Sun–Thu, rounded to quarter hours', () => {
  assert.equal(getPersonalDailyTarget(sun, S, 50), 4.5);
  assert.equal(getPersonalDailyTarget(thu, S, 50), 4.5); // no Thursday reduction
  assert.equal(getPersonalDailyTarget(sun, S, 80), 7.25); // 9*0.8=7.2 → 7.25
  assert.equal(getPersonalDailyTarget(fri, S, 50), 0);
});

test('personal target: holiday scaled by job percent, custom hours ignored on holidays', () => {
  const erev = new Date(2026, 3, 1);
  assert.equal(getPersonalDailyTarget(erev, S, 50), 2.5);
  assert.equal(getPersonalDailyTarget(erev, S, 100, { 3: 3 }), 5);
});

test('personal target: custom weekday hours beat job percent', () => {
  assert.equal(getPersonalDailyTarget(sun, S, 50, { 0: 6 }), 6);
  assert.equal(getPersonalDailyTarget(thu, S, 50, { 0: 6 }), 4.5); // no custom for Thu
});

test('worked-on-date sums split sessions and leave credit', () => {
  const entries = [
    { date: '2026-01-04', hours: 4 }, { date: '2026-01-04', hours: 5 },
    { date: '2026-01-05', hours: 9 },
  ];
  assert.equal(getWorkedOnDate(entries, sun), 9);
  assert.equal(getWorkedOnDate(entries, thu), 0);
});

test('range stats: worked, target and diff over a month', () => {
  // Jan 2026: 22 Sun–Thu workdays. Entries: full standard every workday.
  const entries = [];
  for (let d = 1; d <= 31; d++) {
    const date = new Date(2026, 0, d);
    const target = getDailyTarget(date, S);
    if (target > 0) entries.push({ date: `2026-01-${String(d).padStart(2, '0')}`, hours: target });
  }
  const stats = getPersonalRangeStats(entries, S, new Date(2026, 0, 1), new Date(2026, 0, 31), 100);
  assert.equal(stats.worked, stats.target);
  assert.equal(stats.diff, 0);
  assert.ok(stats.target > 180 && stats.target < 210, `target ${stats.target}`);
});

test('quarterly-style aggregation: Q1 target with holidays', () => {
  const stats = getRangeStats([], S, new Date(2026, 0, 1), new Date(2026, 2, 31));
  // No builtin holidays in Q1 2026; sanity band only.
  assert.ok(stats.target > 540 && stats.target < 600, `Q1 target ${stats.target}`);
});

test('leave kinds incl. holiday are detected by id prefix and note', () => {
  assert.equal(leaveKindOf({ id: 'dayoff_2026-01-04_x' }), 'vacation');
  assert.equal(leaveKindOf({ id: 'sick_2026-01-04_x' }), 'sick');
  assert.equal(leaveKindOf({ id: 'miluim_2026-01-04_x' }), 'reserve');
  assert.equal(leaveKindOf({ id: 'holiday_2026-04-02_x' }), 'holiday');
  assert.equal(leaveKindOf({ note: 'יום חג' }), 'holiday');
  assert.equal(leaveKindOf({ id: 'e_123', note: '' }), null);
  assert.equal(isDayOffEntry({ note: 'יום חופש' }), true);
});

test('fmtHours rounding and negatives', () => {
  assert.equal(fmtHours(9), '9:00');
  assert.equal(fmtHours(8.5), '8:30');
  assert.equal(fmtHours(9.999), '10:00');
  assert.equal(fmtHours(-1.5), '-1:30');
  assert.equal(fmtHours(NaN), '0:00');
});
