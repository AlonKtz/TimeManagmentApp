// Bulk import of historical entries from CSV / Excel rows.
//
// Accepted columns (Hebrew or English, any order, header row required):
//   תאריך/date · כניסה/start · יציאה/end · שעות/hours · מיקום/location · הערה/note
// A row needs a date and either start+end or hours. Rows that duplicate an
// existing entry (same date+start+end, or same date+hours when no times)
// or another imported row are reported and skipped, never double-written.

const HEADER_ALIASES = {
  date: ['תאריך', 'date'],
  start: ['כניסה', 'התחלה', 'שעת התחלה', 'start', 'from'],
  end: ['יציאה', 'סיום', 'שעת סיום', 'end', 'to'],
  hours: ['שעות', 'סה״כ', 'סה"כ', 'hours', 'total'],
  location: ['מיקום', 'location'],
  note: ['הערה', 'הערות', 'note', 'notes'],
};

export const IMPORT_TEMPLATE_CSV =
  'תאריך,כניסה,יציאה,שעות,מיקום,הערה\n2026-01-04,09:00,18:00,,מהמשרד,\n2026-01-05,,,8.5,מהבית,יום קצר\n';

function normalizeHeader(h) {
  const key = String(h ?? '').trim().toLowerCase();
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some((a) => a.toLowerCase() === key)) return field;
  }
  return null;
}

export function parseImportDate(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return toYmd(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  if (typeof value === 'number') {
    // Excel serial date (days since 1899-12-30)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
    return toYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(value).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return toYmd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (m) return toYmd(+m[3], +m[2], +m[1]);
  return null;
}

function toYmd(y, m, d) {
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseImportTime(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
  }
  if (typeof value === 'number' && value > 0 && value < 1) {
    const mins = Math.round(value * 24 * 60);
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  }
  const m = String(value).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = +m[1], min = +m[2];
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function parseLocation(value) {
  const s = String(value ?? '').trim().toLowerCase();
  if (['מהבית', 'בית', 'home', 'wfh'].includes(s)) return 'home';
  return 'office'; // מהמשרד / office / empty / unknown → office (app default)
}

const dedupeKey = (e) =>
  e.start && e.end ? `${e.date}|${e.start}|${e.end}` : `${e.date}|h:${e.hours}`;

// rows: array of arrays (first row = headers). existing: current entries.
export function rowsToEntries(rows, existing = []) {
  const entries = [], errors = [], duplicates = [];
  if (!rows?.length) return { entries, errors: ['הקובץ ריק'], duplicates };
  const fields = rows[0].map(normalizeHeader);
  if (!fields.includes('date')) {
    return { entries, errors: ['חסרה עמודת תאריך. השתמש בתבנית הייבוא.'], duplicates };
  }
  const seen = new Set(existing.map(dedupeKey));
  rows.slice(1).forEach((row, i) => {
    const line = i + 2;
    if (!row || row.every((c) => c == null || String(c).trim() === '')) return;
    const get = (f) => { const idx = fields.indexOf(f); return idx >= 0 ? row[idx] : null; };
    const date = parseImportDate(get('date'));
    if (!date) { errors.push(`שורה ${line}: תאריך לא תקין`); return; }
    const start = parseImportTime(get('start'));
    const end = parseImportTime(get('end'));
    let hours = null, mode = 'hours';
    if (start && end) {
      const [sh, sm] = start.split(':').map(Number);
      const [eh, em] = end.split(':').map(Number);
      hours = (eh + em / 60) - (sh + sm / 60);
      mode = 'range';
      if (hours <= 0) { errors.push(`שורה ${line}: שעת סיום לפני שעת התחלה`); return; }
    } else {
      hours = parseFloat(String(get('hours') ?? '').replace(',', '.'));
      if (Number.isNaN(hours) || hours <= 0 || hours > 24) {
        errors.push(`שורה ${line}: חסרות שעות תקינות (כניסה/יציאה או מספר שעות)`);
        return;
      }
    }
    const entry = {
      id: 'imp_' + date + '_' + Math.random().toString(36).slice(2, 9),
      date,
      hours: Math.round(hours * 100) / 100,
      start: mode === 'range' ? start : null,
      end: mode === 'range' ? end : null,
      note: String(get('note') ?? '').trim(),
      mode,
      location: parseLocation(get('location')),
      viaPunch: false,
      createdAt: new Date().toISOString(),
    };
    const key = dedupeKey(entry);
    if (seen.has(key)) { duplicates.push(`שורה ${line}: כפילות (${date}) — דולגה`); return; }
    seen.add(key);
    entries.push(entry);
  });
  return { entries, errors, duplicates };
}

// Minimal CSV parser (quoted fields, commas, CRLF). Returns array of arrays.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
