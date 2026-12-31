export const DEFAULT_SHIFT_DEFINITIONS = [
  { id: 'morning', label: 'בוקר', start: '07:00', end: '15:00', enabled: true },
  { id: 'evening', label: 'ערב', start: '15:00', end: '23:00', enabled: true },
  { id: 'night', label: 'לילה', start: '23:00', end: '07:00', enabled: true },
];

export const DEFAULT_HOURLY_CONFIG = {
  shiftDefinitions: DEFAULT_SHIFT_DEFINITIONS,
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
  return { shiftDefinitions, bonusTiers };
}

export function getHourlyMonthSummary(shifts, bonusTiers, fallbackShiftHours = 8) {
  const count = shifts.length;
  const minutes = shifts.reduce((total, shift) => total + (Number(shift.duration_minutes) || 0), 0);
  const hours = minutes / 60;
  const nextBonus = bonusTiers.find((tier) => tier.hours > hours);
  const earnedBonus = [...bonusTiers].reverse().find((tier) => tier.hours <= hours) || null;
  const averageShiftHours = count ? hours / count : 0;
  const expectedShiftHours = shifts.length ? averageShiftHours : fallbackShiftHours;
  const remainingHours = nextBonus ? Math.max(0, nextBonus.hours - hours) : 0;
  const estimatedShifts = nextBonus ? Math.ceil(remainingHours / Math.max(0.25, expectedShiftHours)) : 0;
  return { count, minutes, hours, nextBonus, earnedBonus, remainingHours, estimatedShifts };
}

export function buildHourlyShift({ id, userId, date, shift, location, note, createdAt = new Date().toISOString() }) {
  const durationMinutes = minutesBetween(shift.start, shift.end);
  if (!durationMinutes) throw new TypeError('שעות המשמרת לא תקינות');
  if (!['office', 'home'].includes(location)) throw new TypeError('מיקום המשמרת לא תקין');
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
    start_time: shift.start,
    end_time: shift.end,
    ends_next_day: shift.end <= shift.start,
    duration_minutes: durationMinutes,
    location,
    note: String(note || '').trim().slice(0, 300),
    created_at: createdAt,
  };
}
