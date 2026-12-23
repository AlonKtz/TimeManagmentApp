import { ymd, parseYmd, daysInRange } from './date.js';

// Expand an inclusive leave range into workdays (Sun–Thu). Weekends are
// skipped; dates that already have a leave entry are reported as conflicts
// and never silently overwritten.
export function expandLeaveRange(fromYmd, toYmd, existingDates = []) {
  if (!fromYmd) return { days: [], skippedWeekend: [], conflicts: [], error: 'missing-from' };
  const from = parseYmd(fromYmd);
  const to = parseYmd(toYmd || fromYmd);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return { days: [], skippedWeekend: [], conflicts: [], error: 'invalid-date' };
  }
  if (to < from) return { days: [], skippedWeekend: [], conflicts: [], error: 'end-before-start' };
  const existing = new Set(existingDates);
  const days = [], skippedWeekend = [], conflicts = [];
  for (const d of daysInRange(from, to)) {
    const key = ymd(d);
    if (d.getDay() === 5 || d.getDay() === 6) { skippedWeekend.push(key); continue; }
    if (existing.has(key)) { conflicts.push(key); continue; }
    days.push(key);
  }
  return { days, skippedWeekend, conflicts, error: null };
}
