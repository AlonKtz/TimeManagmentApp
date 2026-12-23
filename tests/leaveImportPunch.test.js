import test from 'node:test';
import assert from 'node:assert/strict';
import { expandLeaveRange } from '../src/utils/leaveRange.js';
import { duplicateWarning, sameDayEntries } from '../src/utils/entryGuards.js';
import { rowsToEntries, parseCsv, parseImportDate, parseImportTime } from '../src/utils/importEntries.js';
import { stalePunchInfo, suggestedPunchEnd } from '../src/utils/punchGuard.js';

// 2026-01-04 Sun … 2026-01-10 Sat
test('leave range skips weekends and reports conflicts', () => {
  const r = expandLeaveRange('2026-01-04', '2026-01-10', ['2026-01-06']);
  assert.deepEqual(r.days, ['2026-01-04', '2026-01-05', '2026-01-07', '2026-01-08']);
  assert.deepEqual(r.skippedWeekend, ['2026-01-09', '2026-01-10']);
  assert.deepEqual(r.conflicts, ['2026-01-06']);
});

test('leave range across month boundary and invalid ranges', () => {
  const r = expandLeaveRange('2026-01-29', '2026-02-02', []);
  assert.deepEqual(r.days, ['2026-01-29', '2026-02-01', '2026-02-02']); // Fri/Sat skipped
  assert.equal(expandLeaveRange('2026-02-02', '2026-01-29').error, 'end-before-start');
  assert.deepEqual(expandLeaveRange('2026-01-04', '').days, ['2026-01-04']);
});

test('duplicate warning only for new entries on occupied days', () => {
  const entries = [{ id: 'a', date: '2026-01-04', hours: 9, start: '09:00', end: '18:00' }];
  assert.match(duplicateWarning(entries, '2026-01-04'), /09:00–18:00/);
  assert.equal(duplicateWarning(entries, '2026-01-05'), null);
  assert.equal(duplicateWarning(entries, '2026-01-04', 'a'), null); // editing itself
  assert.equal(sameDayEntries(entries, '2026-01-04').length, 1);
});

test('import: Hebrew headers, range and hours rows, dedupe, errors', () => {
  const rows = parseCsv(
    'תאריך,כניסה,יציאה,שעות,מיקום,הערה\n' +
    '2026-01-04,09:00,18:00,,מהמשרד,\n' +
    '05/01/2026,,,8.5,מהבית,קצר\n' +
    '2026-01-04,09:00,18:00,,מהמשרד,כפילות\n' +
    'לא-תאריך,09:00,18:00,,,\n' +
    '2026-01-06,18:00,09:00,,,\n');
  const { entries, errors, duplicates } = rowsToEntries(rows, []);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].hours, 9);
  assert.equal(entries[0].mode, 'range');
  assert.equal(entries[1].date, '2026-01-05');
  assert.equal(entries[1].location, 'home');
  assert.equal(duplicates.length, 1);
  assert.equal(errors.length, 2);
});

test('import: duplicates against existing entries are skipped', () => {
  const existing = [{ date: '2026-01-04', start: '09:00', end: '18:00', hours: 9 }];
  const { entries, duplicates } = rowsToEntries(
    [['date', 'start', 'end'], ['2026-01-04', '09:00', '18:00']], existing);
  assert.equal(entries.length, 0);
  assert.equal(duplicates.length, 1);
});

test('import date/time parsing incl. Excel serial and fraction', () => {
  assert.equal(parseImportDate('2026-02-30'), null);
  assert.equal(parseImportDate(46027), '2026-01-05'); // Excel serial
  assert.equal(parseImportTime(0.375), '09:00');
  assert.equal(parseImportTime('9:05'), '09:05');
  assert.equal(parseImportTime('25:00'), null);
});

test('stale punch: previous day or >16h; suggested end capped to start day', () => {
  const now = new Date(2026, 0, 5, 8, 0);
  assert.ok(stalePunchInfo({ start: new Date(2026, 0, 4, 9, 0).toISOString() }, now));
  assert.equal(stalePunchInfo({ start: new Date(2026, 0, 5, 7, 0).toISOString() }, now), null);
  const end = suggestedPunchEnd({ start: new Date(2026, 0, 4, 9, 0).toISOString() }, 9);
  assert.equal(end.getHours(), 18);
  const capped = suggestedPunchEnd({ start: new Date(2026, 0, 4, 20, 0).toISOString() }, 9);
  assert.equal(capped.getDate(), 4);
  assert.equal(capped.getHours(), 23);
});
