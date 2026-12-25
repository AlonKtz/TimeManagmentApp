import { ymd } from './date.js';

// A punch is "stale" when it started on a previous calendar day or has been
// open implausibly long (>16h) — the classic forgotten clock-out.
export function stalePunchInfo(activePunch, now = new Date()) {
  if (!activePunch?.start) return null;
  const start = new Date(activePunch.start);
  if (Number.isNaN(start.getTime())) return null;
  const openHours = (now - start) / 3600000;
  const previousDay = ymd(start) !== ymd(now);
  if (!previousDay && openHours <= 16) return null;
  return { start, openHours, previousDay };
}

// Suggested clock-out: start + that day's target (fallback 9h), capped so the
// entry stays on the start date.
export function suggestedPunchEnd(activePunch, targetHours = 9) {
  const start = new Date(activePunch.start);
  const hours = targetHours > 0 ? targetHours : 9;
  const end = new Date(start.getTime() + hours * 3600000);
  const endOfDay = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 23, 59);
  return end > endOfDay ? endOfDay : end;
}
