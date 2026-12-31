import { useState } from 'react';
import { HEB_MONTHS } from '../constants';
import { ymd, parseYmd } from '../utils/date';
import { LEAVE_TYPES, getHolidayInfo } from '../utils/business';
import { expandLeaveRange } from '../utils/leaveRange';
import ConfirmDialog, { UndoToast } from './ConfirmDialog';
import {
  IPlus, ITrash, IChevronL, IChevronR, IPalmtree,
} from './icons';

const HEB_WEEKDAYS = ['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'];
const SHORT_MONTHS = ['ינו׳','פבר׳','מרץ','אפר׳','מאי','יוני','יולי','אוג׳','ספט׳','אוק׳','נוב׳','דצמ׳'];

const KIND_ORDER = ['vacation', 'sick', 'reserve', 'holiday'];

export default function DaysOff({ userId, daysOff, setDaysOff, jobPercent, settings, workMode = 'monthly' }) {
  const [monthOffset, setMonthOffset] = useState(0);
  const [date, setDate]               = useState(ymd(new Date()));
  const [endDate, setEndDate]         = useState('');
  const [pendingDelete, setPendingDelete] = useState(null);
  const [undoLeave, setUndoLeave]     = useState(null);
  const [kind, setKind]               = useState('vacation');
  const [flash, setFlash]             = useState('');

  const now       = new Date();
  const viewDate  = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const viewYear  = viewDate.getFullYear();
  const viewMonth = viewDate.getMonth();

  // userLeave: [{ date, kind }]
  const userLeave = daysOff[userId] || [];

  // Upcoming leave (today + future) — for the hero counter
  const todayKey = ymd(new Date());
  const upcoming = userLeave.filter((l) => l.date >= todayKey);
  const upcomingThisYear = upcoming.filter((l) => parseYmd(l.date).getFullYear() === now.getFullYear());
  // Per-type counts across the whole year (for the sub-line breakdown)
  const yearLeave = userLeave.filter((l) => parseYmd(l.date).getFullYear() === now.getFullYear());
  const countByKind = (k) => yearLeave.filter((l) => l.kind === k).length;

  const monthHolidays = settings
    ? Array.from({ length: new Date(viewYear, viewMonth + 1, 0).getDate() }, (_, i) => new Date(viewYear, viewMonth, i + 1))
        .map((d) => ({ date: ymd(d), day: d, info: getHolidayInfo(d, settings) }))
        .filter((h) => h.info)
    : [];

  const monthLeave = userLeave
    .filter((l) => {
      const dt = parseYmd(l.date);
      return dt.getFullYear() === viewYear && dt.getMonth() === viewMonth;
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const rangePreview = expandLeaveRange(date, endDate || date, userLeave.map((l) => l.date));

  const addLeave = (e) => {
    e.preventDefault();
    if (!date) { alert('בחר תאריך'); return; }
    const { days, conflicts, error } = rangePreview;
    if (error === 'end-before-start') { alert('תאריך הסיום לפני תאריך ההתחלה'); return; }
    if (!days.length) {
      alert(conflicts.length
        ? 'כל הימים בטווח כבר רשומים כהיעדרות.'
        : 'אין ימי עבודה בטווח שנבחר (סופי שבוע מדולגים).');
      return;
    }
    setDaysOff({ ...daysOff, [userId]: [...userLeave, ...days.map((d) => ({ date: d, kind }))] });
    const dt = parseYmd(date);
    setMonthOffset((dt.getFullYear() - now.getFullYear()) * 12 + (dt.getMonth() - now.getMonth()));
    setFlash(days.length === 1
      ? `${LEAVE_TYPES[kind].label} נוסף/ה`
      : `${days.length} ימי ${LEAVE_TYPES[kind].label} נוספו` +
        (conflicts.length ? ` (${conflicts.length} קיימים דולגו)` : ''));
    setTimeout(() => setFlash(''), 3000);
  };

  const removeLeave = (d) => setPendingDelete(d);

  const confirmRemoveLeave = () => {
    const removed = userLeave.find((l) => l.date === pendingDelete);
    setDaysOff({ ...daysOff, [userId]: userLeave.filter((l) => l.date !== pendingDelete) });
    setPendingDelete(null);
    if (removed) {
      setUndoLeave(removed);
      setTimeout(() => setUndoLeave(null), 6000);
    }
  };

  return (
    <div>
      <div className="topbar2">
        <div className="topbar2-left">
          <div className="topbar2-eyebrow">חופש · מחלה · מילואים</div>
          <div className="topbar2-title">היעדרויות</div>
        </div>
      </div>

      {/* ===== Hero stat + add form ===== */}
      <div className="leave-grid" style={{ marginBottom: 16 }}>
        <div className="leave-stat">
          <div className="leave-stat-label">היעדרויות מתוכננות</div>
          <div className="leave-stat-value num">{upcomingThisYear.length}</div>
          <div className="leave-stat-sub">
            השנה · {userLeave.length} סה״כ ברישום
            {jobPercent && jobPercent < 100 && (
              <> · {jobPercent}% משרה</>
            )}
          </div>
          <div className="row" style={{ gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
            {KIND_ORDER.map((k) => (
              <span key={k} className={`pill2 ${LEAVE_TYPES[k].pill}`}>
                {LEAVE_TYPES[k].label}: {countByKind(k)}
              </span>
            ))}
          </div>
        </div>

        <div className="card2">
          <div className="card2-title">
            <h3>הוספת היעדרות</h3>
            <IPalmtree style={{ width: 18, height: 18, color: 'var(--primary)' }} />
          </div>
          {flash && (
            <div style={{ background: 'var(--success-soft)', color: 'var(--success)', padding: '10px 14px', borderRadius: 10, marginBottom: 12, fontSize: 13, fontWeight: 600 }}>
              ✓ {flash}
            </div>
          )}
          <div style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 12 }}>
            {workMode === 'hourly'
              ? 'היעדרויות נשמרות בנפרד מהמשמרות ואינן נספרות כמשמרות או כמזכות בתגמול.'
              : 'כל היעדרות נספרת כשעות תקן ליום ההוא — כמו משמרת מלאה. הסוג משמש לתיוג בלבד.'}
          </div>
          <form onSubmit={addLeave}>
            <div className="field" style={{ marginBottom: 12 }}>
              <label className="field-label">סוג היעדרות</label>
              <div className="location-seg2" role="group" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                {KIND_ORDER.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={kind === k ? 'active' : ''}
                    style={kind === k
                      ? { background: 'var(--surface)', color: 'var(--primary)' }
                      : { color: 'var(--text-muted)' }}
                    onClick={() => setKind(k)}
                  >
                    {LEAVE_TYPES[k].label}
                  </button>
                ))}
              </div>
            </div>
            <div className="form-row2">
              <div className="field" style={{ flex: 1 }}>
                <label className="field-label">מתאריך</label>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              </div>
              <div className="field" style={{ flex: 1 }}>
                <label className="field-label">עד תאריך (אופציונלי)</label>
                <input type="date" value={endDate} min={date}
                       onChange={(e) => setEndDate(e.target.value)} />
              </div>
              <div className="field" style={{ display: 'flex', alignItems: 'flex-end' }}>
                <button type="submit" className="btn2 primary" style={{ width: '100%' }}>
                  <IPlus />הוספה
                </button>
              </div>
            </div>
            {endDate && endDate !== date && (
              <div style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 10 }}>
                {rangePreview.error
                  ? 'טווח לא תקין'
                  : `ייווצרו ${rangePreview.days.length} ימי היעדרות` +
                    (rangePreview.skippedWeekend.length ? ` · ${rangePreview.skippedWeekend.length} ימי סופ״ש ידולגו` : '') +
                    (rangePreview.conflicts.length ? ` · ${rangePreview.conflicts.length} כבר רשומים וידולגו` : '')}
              </div>
            )}
          </form>
        </div>
      </div>

      {/* ===== Month list ===== */}
      <div className="card2">
        <div className="card2-title">
          <h3>היעדרויות בחודש {HEB_MONTHS[viewMonth]} {viewYear}</h3>
          <div className="period-nav2">
            <button onClick={() => setMonthOffset((o) => o + 1)} aria-label="חודש הבא" type="button">
              <IChevronL width="14" height="14" />
            </button>
            <div className="label">{HEB_MONTHS[viewMonth]} {viewYear}</div>
            <button onClick={() => setMonthOffset((o) => o - 1)} aria-label="חודש קודם" type="button">
              <IChevronR width="14" height="14" />
            </button>
            {monthOffset !== 0 && (
              <button onClick={() => setMonthOffset(0)} title="חזרה לחודש הנוכחי" type="button"
                      style={{ width: 'auto', padding: '0 10px', fontSize: 12 }}>
                היום
              </button>
            )}
          </div>
        </div>

        <div style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 14 }}>
          סה״כ: <b style={{ color: 'var(--text)' }}>{monthLeave.length}</b> ימי היעדרות בחודש זה
        </div>

        {monthLeave.length === 0 ? (
          <div style={{
            padding: '36px 20px', textAlign: 'center',
            color: 'var(--text-muted)', fontSize: 14,
            background: 'var(--surface-2)', borderRadius: 14,
          }}>
            <div style={{ fontSize: 36, marginBottom: 10 }}>🏖</div>
            <div style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>אין היעדרויות בחודש זה</div>
            <div>הוסף היעדרות בטופס למעלה</div>
          </div>
        ) : (
          <div className="stagger">
            {monthLeave.map((l) => {
              const dt = parseYmd(l.date);
              const type = LEAVE_TYPES[l.kind] || LEAVE_TYPES.vacation;
              return (
                <div key={l.date} className="leave-row">
                  <div className="date">
                    <div className="d num">{dt.getDate()}</div>
                    <div className="m">{SHORT_MONTHS[dt.getMonth()]}</div>
                  </div>
                  <div className="info">
                    <strong>{HEB_WEEKDAYS[dt.getDay()]}</strong>
                    <span>{dt.getDate()}.{dt.getMonth() + 1}.{dt.getFullYear()}</span>
                  </div>
                  <span className={`pill2 ${type.pill}`}>{type.label}</span>
                  <button className="icon-btn2 danger" onClick={() => removeLeave(l.date)} title="מחיקה">
                    <ITrash width="14" height="14" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {monthHolidays.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>חגים בחודש זה</div>
            {monthHolidays.map((h) => (
              <div key={h.date} className="leave-row">
                <div className="date">
                  <div className="d num">{h.day.getDate()}</div>
                  <div className="m">{SHORT_MONTHS[h.day.getMonth()]}</div>
                </div>
                <div className="info">
                  <strong>{h.info.note}</strong>
                  {workMode !== 'hourly' && <span>יעד היום: {h.info.hours} ש׳ (במקום תקן רגיל)</span>}
                </div>
                <span className="pill2 warning">חג</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {pendingDelete && (
        <ConfirmDialog
          title="מחיקת היעדרות"
          message="למחוק היעדרות זו? ניתן לבטל מיד אחרי המחיקה."
          confirmLabel="מחיקה" danger
          onConfirm={confirmRemoveLeave}
          onCancel={() => setPendingDelete(null)}
        />
      )}
      {undoLeave && (
        <UndoToast
          message="ההיעדרות נמחקה"
          onUndo={() => {
            setDaysOff({ ...daysOff, [userId]: [...userLeave, undoLeave] });
            setUndoLeave(null);
          }}
          onDismiss={() => setUndoLeave(null)}
        />
      )}
    </div>
  );
}
