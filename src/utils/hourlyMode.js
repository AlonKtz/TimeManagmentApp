export const DEFAULT_SHIFT_DEFINITIONS = [
  { id: 'morning', label: 'בוקר', start: '07:00', end: '15:00', enabled: true },
  { id: 'evening', label: 'ערב', start: '15:00', end: '23:00', enabled: true },
  { id: 'night', label: 'לילה', start: '23:00', end: '07:00', enabled: true },
];

export const DEFAULT_HOURLY_CONFIG = {
  shiftDefinitions: DEFAULT_SHIFT_DEFINITIONS,
  serviceTypes: [
    { id: 'type1', label: 'סוג 1' },
    { id: 'type2', label: 'סוג 2' },
  ],
  patientBonusRules: [
    { serviceType: 'type1', shiftTypes: ['evening', 'night'], ratePerPatient: 20, minimumPatientsPerHour: 0 },
    { serviceType: 'type2', shiftTypes: ['morning', 'evening', 'night'], ratePerPatient: 15, minimumPatientsPerHour: 5 },
  ],
  monthlyGoalWorkdays: 22,
  monthlyBonusReward: 4000,
  bonusTiers: [],
};

export function minutesBetween(start, end) {
  const parse = (value) => {
    if (!/^\d{2}:\d{2}$/.test(value || '')) return NaN;
    const [hours, minutes] = value.split(':').map(Number);
    return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : NaN;
  };
  const from = parse(start);
  const to = parse(end);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) return 0;
  return to > from ? to - from : 1440 - from + to;
}

export function normalizeHourlyConfig(row) {
  const definitions = Array.isArray(row?.shift_definitions) ? row.shift_definitions : DEFAULT_SHIFT_DEFINITIONS;
  const byId = new Map(definitions.map((shift) => [shift.id, shift]));
  const shiftDefinitions = DEFAULT_SHIFT_DEFINITIONS.map((fallback) => {
    const shift = byId.get(fallback.id) || fallback;
    return {
      id: fallback.id,
      label: typeof shift.label === 'string' ? shift.label.trim().slice(0, 20) || fallback.label : fallback.label,
      start: /^\d{2}:\d{2}$/.test(shift.start || '') ? shift.start : fallback.start,
      end: /^\d{2}:\d{2}$/.test(shift.end || '') ? shift.end : fallback.end,
      enabled: shift.enabled !== false,
    };
  });
  const bonusTiers = (Array.isArray(row?.bonus_tiers) ? row.bonus_tiers : [])
    .filter((tier) => Number.isFinite(Number(tier?.hours)) && Number(tier.hours) > 0 && Number(tier.hours) <= 744)
    .map((tier) => ({
      id: String(tier.id || `${tier.hours}-${tier.reward}`).slice(0, 48),
      hours: Number(tier.hours),
      reward: Math.max(0, Math.min(1000000, Number(tier.reward) || 0)),
    }))
    .sort((a, b) => a.hours - b.hours);
  const serviceTypesRaw = Array.isArray(row?.service_types) ? row.service_types : DEFAULT_HOURLY_CONFIG.serviceTypes;
  const serviceTypes = DEFAULT_HOURLY_CONFIG.serviceTypes.map((fallback) => {
    const serviceType = serviceTypesRaw.find((item) => item.id === fallback.id) || fallback;
    return { id: fallback.id, label: String(serviceType.label || fallback.label).trim().slice(0, 24) || fallback.label };
  });
  const rulesRaw = Array.isArray(row?.patient_bonus_rules) ? row.patient_bonus_rules : DEFAULT_HOURLY_CONFIG.patientBonusRules;
  const patientBonusRules = DEFAULT_HOURLY_CONFIG.patientBonusRules.map((fallback) => {
    const rule = rulesRaw.find((item) => item.serviceType === fallback.serviceType) || fallback;
    return {
      serviceType: fallback.serviceType,
      shiftTypes: Array.isArray(rule.shiftTypes)
        ? rule.shiftTypes.filter((type) => ['morning', 'evening', 'night'].includes(type))
        : fallback.shiftTypes,
      ratePerPatient: Math.max(0, Math.min(10000, Number(rule.ratePerPatient) || 0)),
      minimumPatientsPerHour: Math.max(0, Math.min(60, Number(rule.minimumPatientsPerHour) || 0)),
    };
  });
  const goalValue = Number(row?.monthly_goal_workdays);
  const monthlyGoalWorkdays = Math.max(1, Math.min(31, Number.isFinite(goalValue) && goalValue > 0 ? goalValue : 22));
  const rewardValue = Number(row?.monthly_bonus_reward);
  const monthlyBonusReward = Math.max(0, Math.min(1000000, Number.isFinite(rewardValue) ? rewardValue : 4000));
  return { shiftDefinitions, serviceTypes, patientBonusRules, monthlyGoalWorkdays, monthlyBonusReward, bonusTiers };
}

export function getHourlyMonthSummary(shifts, bonusTiers, fallbackShiftHours = 8, monthlyGoalWorkdays = 22, monthlyBonusReward = 4000) {
  const count = shifts.length;
  const minutes = shifts.reduce((total, shift) => total + (Number(shift.duration_minutes) || 0), 0);
  const hours = minutes / 60;
  const nextBonus = bonusTiers.find((tier) => tier.hours > hours);
  const earnedBonus = [...bonusTiers].reverse().find((tier) => tier.hours <= hours) || null;
  const averageShiftHours = count ? hours / count : 0;
  const expectedShiftHours = shifts.length ? averageShiftHours : fallbackShiftHours;
  const remainingHours = nextBonus ? Math.max(0, nextBonus.hours - hours) : 0;
  const estimatedShifts = nextBonus ? Math.ceil(remainingHours / Math.max(0.25, expectedShiftHours)) : 0;
  const workdayUnits = shifts.reduce((total, shift) => total + (Number(shift.workday_units) || (Number(shift.duration_minutes) || 0) / 480), 0);
  const patientCount = shifts.reduce((total, shift) => total + (Number(shift.patient_count) || 0), 0);
  const patientReward = shifts.reduce((total, shift) => total + (Number(shift.patient_reward) || 0), 0);
  const remainingWorkdayUnits = Math.max(0, monthlyGoalWorkdays - workdayUnits);
  const averageWorkdayUnits = count ? workdayUnits / count : fallbackShiftHours / 8;
  const estimatedGoalShifts = remainingWorkdayUnits ? Math.ceil(remainingWorkdayUnits / Math.max(0.1, averageWorkdayUnits)) : 0;
  const monthlyBonusEarned = workdayUnits >= monthlyGoalWorkdays;
  return {
    count, minutes, hours, nextBonus, earnedBonus, remainingHours, estimatedShifts,
    workdayUnits, patientCount, patientReward, remainingWorkdayUnits, estimatedGoalShifts,
    monthlyGoalWorkdays, monthlyBonusReward, monthlyBonusEarned,
  };
}

export function getHourlyQuarterSummaries(shifts, year, monthlyGoalWorkdays = 22, monthlyBonusReward = 4000, daysOff = []) {
  const now = new Date();
  const currentQuarter = Math.floor(now.getMonth() / 3);
  return Array.from({ length: 4 }, (_, quarterIndex) => {
    const firstMonth = quarterIndex * 3;
    const monthKeys = Array.from({ length: 3 }, (_, offset) => `${year}-${String(firstMonth + offset + 1).padStart(2, '0')}`);
    const quarterShifts = shifts.filter((shift) => monthKeys.includes(String(shift.shift_date || '').slice(0, 7)));
    const achievedMonths = monthKeys.filter((monthKey) => {
      const monthShifts = quarterShifts.filter((shift) => String(shift.shift_date || '').startsWith(monthKey));
      const workdayUnits = monthShifts.reduce((total, shift) => total + (Number(shift.workday_units) || (Number(shift.duration_minutes) || 0) / 480), 0);
      return workdayUnits >= monthlyGoalWorkdays;
    }).length;
    const workdayUnits = quarterShifts.reduce((total, shift) => total + (Number(shift.workday_units) || (Number(shift.duration_minutes) || 0) / 480), 0);
    const quarterDaysOff = daysOff.filter((leave) => monthKeys.includes(String(leave.date || '').slice(0, 7))).length;
    return {
      id: `Q${quarterIndex + 1}`,
      index: quarterIndex,
      count: quarterShifts.length,
      hours: quarterShifts.reduce((total, shift) => total + (Number(shift.duration_minutes) || 0) / 60, 0),
      workdayUnits,
      patientCount: quarterShifts.reduce((total, shift) => total + (Number(shift.patient_count) || 0), 0),
      patientReward: quarterShifts.reduce((total, shift) => total + (Number(shift.patient_reward) || 0), 0),
      monthlyBonusCount: achievedMonths,
      monthlyBonusReward: achievedMonths * monthlyBonusReward,
      daysOff: quarterDaysOff,
      targetWorkdays: monthlyGoalWorkdays * 3,
      progress: Math.min(100, (workdayUnits / (monthlyGoalWorkdays * 3)) * 100),
      state: year < now.getFullYear() ? 'past'
        : year > now.getFullYear() ? 'future'
          : quarterIndex === currentQuarter ? 'current' : quarterIndex > currentQuarter ? 'future' : 'past',
    };
  });
}

export function calculatePatientReward({ rule, shiftType, patientCount, durationMinutes }) {
  if (!rule || !rule.shiftTypes.includes(shiftType) || patientCount <= 0 || durationMinutes <= 0) return 0;
  const patientsPerHour = patientCount / (durationMinutes / 60);
  return patientsPerHour >= rule.minimumPatientsPerHour ? patientCount * rule.ratePerPatient : 0;
}

export function buildHourlyShift({ id, userId, date, shift, serviceType = 'type1', patientCount = 0, patientReward = 0, location, note, createdAt = new Date().toISOString() }) {
  const durationMinutes = minutesBetween(shift.start, shift.end);
  if (!durationMinutes) throw new TypeError('שעות המשמרת לא תקינות');
  if (!['office', 'home'].includes(location)) throw new TypeError('מיקום המשמרת לא תקין');
  if (!['type1', 'type2'].includes(serviceType)) throw new TypeError('סוג הבדיקה לא תקין');
  if (!Number.isInteger(patientCount) || patientCount < 0 || patientCount > 500) throw new TypeError('מספר הנבדקים לא תקין');
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new TypeError('תאריך המשמרת לא תקין');
  }
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (date > today) throw new TypeError('אפשר לרשום רק משמרת שכבר התקיימה');
  return {
    id,
    user_id: userId,
    shift_date: date,
    shift_type: shift.id,
    service_type: serviceType,
    start_time: shift.start,
    end_time: shift.end,
    ends_next_day: shift.end <= shift.start,
    duration_minutes: durationMinutes,
    workday_units: Math.round((durationMinutes / 480) * 100) / 100,
    patient_count: patientCount,
    patient_reward: Math.max(0, Math.round(Number(patientReward) * 100) / 100),
    location,
    note: String(note || '').trim().slice(0, 300),
    created_at: createdAt,
  };
}
