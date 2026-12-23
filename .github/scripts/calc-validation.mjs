// Calculation validation for the daily QA (#29).
//
// Runs the app's real calculation code (src/utils/business.js) over a fixed,
// deterministic dataset and compares against hand-computed expected values.
// No production data is read or touched. Exits non-zero on any mismatch and
// writes calc_ok / calc_detail to $GITHUB_OUTPUT when present.
//
// Dataset: January 2026, full-time user.
//   - Every Sun–Thu workday: 9h (Thu 8.5h) except:
//   - 2026-01-05 (Mon): vacation credit 9h (leave entry)
//   - 2026-01-06 (Tue): split sessions 4h + 5h
//   - 2026-01-07 (Wed): only 6h worked (short day)
// January 2026 workdays: 21 (Sun–Thu). Thursdays: 1, 8, 15, 22, 29 (5),
// other workdays 16. Target = 16×9 + 5×8.5 = 144 + 42.5 = 186.5h.
// Worked = target − 3h (short Wed) = 183.5h. Diff = −3h.
import { appendFileSync } from 'node:fs';
import { DEFAULT_SETTINGS } from '../../src/constants.js';
import { getPersonalRangeStats, getPersonalDailyTarget } from '../../src/utils/business.js';

export function buildFixture() {
  const entries = [];
  for (let d = 1; d <= 31; d++) {
    const date = new Date(2026, 0, d);
    const dow = date.getDay();
    if (dow === 5 || dow === 6) continue;
    const key = `2026-01-${String(d).padStart(2, '0')}`;
    const standard = dow === 4 ? 8.5 : 9;
    if (key === '2026-01-05') {
      entries.push({ id: 'dayoff_' + key, date: key, hours: 9, note: 'יום חופש' });
    } else if (key === '2026-01-06') {
      entries.push({ id: 'a', date: key, hours: 4 }, { id: 'b', date: key, hours: 5 });
    } else if (key === '2026-01-07') {
      entries.push({ id: 'c', date: key, hours: 6 });
    } else {
      entries.push({ id: 'e' + d, date: key, hours: standard });
    }
  }
  return entries;
}

export const EXPECTED = { target: 186.5, worked: 183.5, diff: -3 };

export function runCalcValidation() {
  const entries = buildFixture();
  const stats = getPersonalRangeStats(
    entries, DEFAULT_SETTINGS, new Date(2026, 0, 1), new Date(2026, 0, 31), 100, null);
  const checks = [
    ['jan2026.target', stats.target, EXPECTED.target],
    ['jan2026.worked', stats.worked, EXPECTED.worked],
    ['jan2026.diff', stats.diff, EXPECTED.diff],
    // Holiday spot-checks (Pesach 2026)
    ['erevPesach.target', getPersonalDailyTarget(new Date(2026, 3, 1), DEFAULT_SETTINGS, 100), 5],
    ['pesach.target', getPersonalDailyTarget(new Date(2026, 3, 2), DEFAULT_SETTINGS, 100), 0],
    ['partTime50.sunday', getPersonalDailyTarget(new Date(2026, 0, 4), DEFAULT_SETTINGS, 50), 4.5],
  ];
  const failures = checks
    .filter(([, got, want]) => Math.abs(got - want) > 1e-9)
    .map(([name, got, want]) => `${name}: got ${got}, expected ${want}`);
  return { ok: failures.length === 0, failures, stats };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { ok, failures, stats } = runCalcValidation();
  const detail = ok
    ? `Jan2026 target ${stats.target} worked ${stats.worked} diff ${stats.diff}`
    : failures.join('; ');
  console.log(`calc validation ${ok ? 'OK' : 'FAILED'} — ${detail}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `calc_ok=${ok}\ncalc_detail=${detail}\n`);
  }
  process.exit(ok ? 0 : 1);
}
