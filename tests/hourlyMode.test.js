import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHourlyShift, calculatePatientReward, getHourlyMonthSummary, getHourlyQuarterSummaries, minutesBetween, normalizeHourlyConfig } from '../src/utils/hourlyMode.js';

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

test('calculates MRI evening and night pay, and mammography threshold by shift hours', () => {
  const mri = { shiftTypes: ['evening', 'night'], ratePerPatient: 20, minimumPatientsPerHour: 0 };
  const mammography = { shiftTypes: ['morning', 'evening', 'night'], ratePerPatient: 15, minimumPatientsPerHour: 5 };
  assert.equal(calculatePatientReward({ rule: mri, shiftType: 'evening', patientCount: 12, durationMinutes: 720 }), 240);
  assert.equal(calculatePatientReward({ rule: mri, shiftType: 'morning', patientCount: 12, durationMinutes: 720 }), 0);
  assert.equal(calculatePatientReward({ rule: mammography, shiftType: 'morning', patientCount: 39, durationMinutes: 480 }), 0);
  assert.equal(calculatePatientReward({ rule: mammography, shiftType: 'morning', patientCount: 40, durationMinutes: 480 }), 600);
  assert.equal(calculatePatientReward({ rule: mammography, shiftType: 'night', patientCount: 60, durationMinutes: 720 }), 900);
});

test('tracks 12-hour shifts as 1.5 workdays and awards monthly bonus at 22 units', () => {
  const summary = getHourlyMonthSummary([
    { duration_minutes: 720, workday_units: 1.5, patient_count: 30, patient_reward: 600 },
    ...Array.from({ length: 13 }, () => ({ duration_minutes: 480, workday_units: 1, patient_count: 0, patient_reward: 0 })),
    ...Array.from({ length: 7 }, () => ({ duration_minutes: 720, workday_units: 1.5, patient_count: 0, patient_reward: 0 })),
  ], [], 8, 22, 4000);
  assert.equal(summary.workdayUnits, 25);
  assert.equal(summary.monthlyBonusEarned, true);
  assert.equal(summary.monthlyBonusReward, 4000);
  assert.equal(summary.patientCount, 30);
  assert.equal(summary.patientReward, 600);
});

test('normalizes custom service labels and monthly goal settings', () => {
  const config = normalizeHourlyConfig({
    service_types: [{ id: 'type1', label: 'MRI' }, { id: 'type2', label: 'ממוגרפיה' }],
    monthly_goal_workdays: 22,
    monthly_bonus_reward: 4000,
  });
  assert.deepEqual(config.serviceTypes.map((service) => service.label), ['MRI', 'ממוגרפיה']);
  assert.equal(config.monthlyGoalWorkdays, 22);
  assert.equal(config.monthlyBonusReward, 4000);
});

test('quarterly hourly summary separates worked units, patient pay, monthly bonuses, and leave', () => {
  const quarters = getHourlyQuarterSummaries([
    { shift_date: '2026-01-08', duration_minutes: 720, workday_units: 1.5, patient_count: 12, patient_reward: 240 },
    ...Array.from({ length: 21 }, (_, index) => ({
      shift_date: `2026-01-${String(index + 1).padStart(2, '0')}`,
      duration_minutes: 480, workday_units: 1, patient_count: 0, patient_reward: 0,
    })),
  ], 2026, 22, 4000, [{ date: '2026-01-12', kind: 'vacation' }]);
  assert.equal(quarters[0].count, 22);
  assert.equal(quarters[0].workdayUnits, 22.5);
  assert.equal(quarters[0].patientCount, 12);
  assert.equal(quarters[0].monthlyBonusCount, 1);
  assert.equal(quarters[0].monthlyBonusReward, 4000);
  assert.equal(quarters[0].daysOff, 1);
  assert.equal(quarters[1].count, 0);
});
