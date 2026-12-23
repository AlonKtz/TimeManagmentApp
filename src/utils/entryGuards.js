import { isDayOffEntry } from './business.js';

// Existing entries on a date, excluding the entry being edited.
export function sameDayEntries(entries, date, excludeId = null) {
  return (entries || []).filter((e) => e.date === date && e.id !== excludeId);
}

export function describeEntry(e) {
  if (isDayOffEntry(e)) return `היעדרות (${e.note || 'יום חופש'})`;
  if (e.start && e.end) return `${e.start}–${e.end} (${e.hours} ש׳)`;
  return `${e.hours} ש׳`;
}

// Hebrew warning text, or null when there is nothing to warn about.
export function duplicateWarning(entries, date, excludeId = null) {
  const existing = sameDayEntries(entries, date, excludeId);
  if (!existing.length) return null;
  const list = existing.map(describeEntry).join(', ');
  return `כבר קיים רישום בתאריך זה: ${list}. להוסיף רישום נוסף באותו יום?`;
}
