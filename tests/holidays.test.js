import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/constants.js';
import {
  getDailyTarget, getHolidayInfo, getPersonalDailyTarget,
  getRangeStats, getPersonalRangeStats,
} from '../src/utils/business.js';
import { parseYmd } from '../src/utils/date.js';

test('2027 weekday holidays use the existing default hours for each category', () => {
  const dates = [
    ['2027-04-21', 'erev', 5],
    ['2027-04-22', 'chag', 0],
    ['2027-04-25', 'cholhamoed', 6],
    ['2027-04-27', 'erev', 5],
    ['2027-04-28', 'chag', 0],
    ['2027-05-11', 'memorial', 5],
    ['2027-05-12', 'chag', 0],
    ['2027-06-10', 'erev', 5],
    ['2027-10-03', 'chag', 0],
    ['2027-10-10', 'erev', 5],
    ['2027-10-11', 'chag', 0],
    ['2027-10-21', 'cholhamoed', 6],
  ];
  for (const [key, type, hours] of dates) {
    const date = parseYmd(key);
    assert.equal(getHolidayInfo(date, DEFAULT_SETTINGS)?.type, type, key);
    assert.equal(getDailyTarget(date, DEFAULT_SETTINGS), hours, key);
  }
});

test('Passover reduces report targets without changing logged hours', () => {
  const from = parseYmd('2027-04-21');
  const to = parseYmd('2027-04-22');
  const entries = [{ date: '2027-04-22', hours: 2 }];
  assert.deepEqual(getRangeStats(entries, DEFAULT_SETTINGS, from, to),
    { target: 5, worked: 2, diff: -3 });
  assert.deepEqual(getPersonalRangeStats(entries, DEFAULT_SETTINGS, from, to, 50),
    { target: 2.5, worked: 2, diff: -0.5 });
});

test('administrative overrides, disabled holidays and custom holiday hours still apply', () => {
  const key = '2027-04-22';
  const date = parseYmd(key);
  const custom = { ...DEFAULT_SETTINGS, holidayHours: { ...DEFAULT_SETTINGS.holidayHours, chag: 2 } };
  assert.equal(getDailyTarget(date, custom), 2);
  const disabled = { ...custom, disabledHolidays: [key] };
  assert.equal(getDailyTarget(date, disabled), 8.5);
  const override = { ...disabled, overrides: { [key]: { hours: 4, note: 'הגדרה מקומית' } } };
  assert.equal(getHolidayInfo(date, override)?.source, 'override');
  assert.equal(getDailyTarget(date, override), 4);
  assert.equal(getPersonalDailyTarget(date, override, 50), 2);
});

test('an ordinary Thursday, Friday/Saturday and a 2026 holiday retain their targets', () => {
  const settings = { ...DEFAULT_SETTINGS, holidayHours: { ...DEFAULT_SETTINGS.holidayHours, chag: 2 } };
  assert.equal(getDailyTarget(parseYmd('2027-04-29'), settings), 8.5);
  for (const key of ['2027-06-11', '2027-10-02', '2027-10-15']) {
    assert.equal(getDailyTarget(parseYmd(key), settings), 0, key);
    assert.equal(getPersonalDailyTarget(parseYmd(key), settings), 0, key);
  }
  assert.equal(getDailyTarget(parseYmd('2026-04-02'), DEFAULT_SETTINGS), 0);
});
