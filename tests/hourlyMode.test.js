import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHourlyShift, getHourlyMonthSummary, minutesBetween, normalizeHourlyConfig } from '../src/utils/hourlyMode.js';

test('calculates day and overnight shift lengths', () => {
  assert.equal(minutesBetween('07:00', '15:00'), 480);
  assert.equal(minutesBetween('23:00', '07:00'), 480);
  assert.equal(minutesBetween('08:00', '08:00'), 0);
  assert.equal(minutesBetween('24:00', '08:00'), 0);
});

test('builds a stable shift record snapshot including overnight marker', () => {
  const row = buildHourlyShift({
    id: '11111111-1111-4111-8111-111111111111',
    userId: '22222222-2222-4222-8222-222222222222',
    date: '2026-12-30',
    shift: { id: 'night', start: '23:00', end: '07:00' },
    location: 'office', note: 'overnight', createdAt: '2026-12-30T20:00:00.000Z',
  });
  assert.equal(row.duration_minutes, 480);
  assert.equal(row.ends_next_day, true);
  assert.equal(row.shift_type, 'night');
  assert.throws(() => buildHourlyShift({ date: 'bad', shift: { start: '07:00', end: '15:00' }, location: 'office' }), /תאריך/);
  assert.throws(() => buildHourlyShift({ date: '2026-99-99', shift: { start: '07:00', end: '15:00' }, location: 'office' }), /תאריך/);
  assert.throws(() => buildHourlyShift({ date: '2999-01-01', shift: { start: '07:00', end: '15:00' }, location: 'office' }), /משמרת שכבר/);
});

test('normalizes personal shift definitions and bonus milestones', () => {
  const config = normalizeHourlyConfig({
    shift_definitions: [{ id: 'morning', label: 'בוקר ארוך', start: '08:00', end: '17:00', enabled: true }],
    bonus_tiers: [{ id: 'first', hours: 160, reward: 500 }, { id: 'invalid', hours: 900, reward: 1 }],
  });
  assert.equal(config.shiftDefinitions[0].label, 'בוקר ארוך');
  assert.equal(config.shiftDefinitions[0].start, '08:00');
  assert.equal(config.shiftDefinitions[1].label, 'ערב');
  assert.deepEqual(config.bonusTiers.map((tier) => tier.hours), [160]);
});

test('shows shift count first and calculates progress plus estimated shifts to bonus', () => {
  const summary = getHourlyMonthSummary([
    { duration_minutes: 480 }, { duration_minutes: 480 }, { duration_minutes: 480 },
  ], [{ hours: 32, reward: 500 }, { hours: 160, reward: 1000 }]);
  assert.equal(summary.count, 3);
  assert.equal(summary.hours, 24);
  assert.equal(summary.remainingHours, 8);
  assert.equal(summary.estimatedShifts, 1);
  assert.equal(summary.nextBonus.reward, 500);
});

test('marks the highest reached bonus and has a safe no-history estimate', () => {
  const summary = getHourlyMonthSummary(
    Array.from({ length: 20 }, () => ({ duration_minutes: 480 })),
    [{ hours: 80, reward: 300 }, { hours: 160, reward: 800 }],
  );
  assert.equal(summary.earnedBonus.reward, 800);
  const empty = getHourlyMonthSummary([], [{ hours: 16, reward: 100 }]);
  assert.equal(empty.estimatedShifts, 2);
  assert.equal(getHourlyMonthSummary([], [{ hours: 18, reward: 100 }], 9).estimatedShifts, 2);
});
