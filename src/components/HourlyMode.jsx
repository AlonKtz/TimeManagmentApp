import { useEffect, useMemo, useState } from 'react';
import sb from '../lib/supabase';
import { ymd } from '../utils/date';
import {
  DEFAULT_HOURLY_CONFIG,
  buildHourlyShift,
  getHourlyMonthSummary,
  minutesBetween,
  normalizeHourlyConfig,
} from '../utils/hourlyMode';
import './hourly-mode.css';

const pad = (n) => String(n).padStart(2, '0');
const monthStartYmd = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-01`;
const monthEndYmd = (date) => ymd(new Date(date.getFullYear(), date.getMonth() + 1, 0));
const monthLabel = (date) => new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' }).format(date);
const money = (value) => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(value);
const timeText = (value) => String(value || '').slice(0, 5);

export default function HourlyMode({ user }) {
  const [monthOffset, setMonthOffset] = useState(0);
  const [config, setConfig] = useState(DEFAULT_HOURLY_CONFIG);
  const [shifts, setShifts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingShift, setSavingShift] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shiftDate, setShiftDate] = useState(ymd(new Date()));
  const [shiftType, setShiftType] = useState('morning');
  const [location, setLocation] = useState('office');
  const [note, setNote] = useState('');
  const [bonusHours, setBonusHours] = useState('');
  const [bonusReward, setBonusReward] = useState('');

  const viewDate = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  }, [monthOffset]);

  const load = async (isActive = () => true) => {
    if (isActive()) { setLoading(true); setError(''); }
    try {
      const [configRows, shiftRows] = await Promise.all([
        sb.select('hourly_configs', { user_id: { eq: user.id } }),
        sb.selectAll('hourly_shifts', {
          user_id: { eq: user.id },
          shift_date: [{ gte: monthStartYmd(viewDate) }, { lte: monthEndYmd(viewDate) }],
          order: 'shift_date.desc,created_at.desc',
        }, 100),
      ]);
      const nextConfig = configRows.length ? normalizeHourlyConfig(configRows[0]) : DEFAULT_HOURLY_CONFIG;
      if (!isActive()) return;
      setConfig(nextConfig);
      setShiftType((current) => nextConfig.shiftDefinitions.some((shift) => shift.id === current && shift.enabled)
        ? current : nextConfig.shiftDefinitions.find((shift) => shift.enabled)?.id || '');
      setShifts(shiftRows);
    } catch (err) {
      console.error('[hourly mode] load failed:', err);
      if (isActive()) setError(String(err?.message).includes('(404)')
          ? 'מצב שעתי מוכן בקוד, אבל עדכון מסד הנתונים עדיין לא הוחל.'
          : 'לא הצלחנו לטעון את הנתונים. נסה שוב.');
    } finally {
      if (isActive()) setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    load(() => active);
    return () => { active = false; };
  }, [user.id, monthOffset]);

  useEffect(() => {
    setShiftDate(monthOffset === 0 ? ymd(new Date()) : monthStartYmd(viewDate));
  }, [monthOffset, viewDate]);

  const activeShifts = config.shiftDefinitions.filter((shift) => shift.enabled);
  const expectedShiftHours = activeShifts.length
    ? activeShifts.reduce((sum, shift) => sum + minutesBetween(shift.start, shift.end) / 60, 0) / activeShifts.length
    : 8;
  const summary = useMemo(() => getHourlyMonthSummary(shifts, config.bonusTiers, expectedShiftHours),
    [shifts, config.bonusTiers, expectedShiftHours]);
  const currentBonus = summary.nextBonus;
  const progress = currentBonus ? Math.min(100, (summary.hours / currentBonus.hours) * 100) : summary.earnedBonus ? 100 : 0;

  const updateDefinition = (id, field, value) => {
    setConfig((current) => ({
      ...current,
      shiftDefinitions: current.shiftDefinitions.map((shift) => shift.id === id ? { ...shift, [field]: value } : shift),
    }));
  };

  const addBonusTier = () => {
    const hours = Number(bonusHours);
    const reward = Number(bonusReward);
    if (!(hours > 0 && hours <= 744) || !(reward >= 0 && reward <= 1000000)) {
      setError('הזן יעד שעות חודשי ותגמול תקינים.');
      return;
    }
    setError('');
    setConfig((current) => ({
      ...current,
      bonusTiers: [...current.bonusTiers.filter((tier) => tier.hours !== hours), { id: crypto.randomUUID(), hours, reward }]
        .sort((a, b) => a.hours - b.hours),
    }));
    setBonusHours('');
    setBonusReward('');
  };

  const saveConfig = async (event) => {
    event.preventDefault();
    if (config.shiftDefinitions.filter((shift) => shift.enabled).length === 0) {
      setError('צריך להשאיר לפחות סוג משמרת אחד פעיל.');
      return;
    }
    if (config.shiftDefinitions.some((shift) => shift.enabled && !minutesBetween(shift.start, shift.end))) {
      setError('בדוק את שעות המשמרות: שעת התחלה וסיום חייבות להיות שונות ותקינות.');
      return;
    }
    setSavingConfig(true);
    setError('');
    try {
      const normalized = normalizeHourlyConfig({ shift_definitions: config.shiftDefinitions, bonus_tiers: config.bonusTiers });
      await sb.upsert('hourly_configs', {
        user_id: user.id,
        shift_definitions: normalized.shiftDefinitions,
        bonus_tiers: normalized.bonusTiers,
        updated_at: new Date().toISOString(),
      }, 'user_id');
      setConfig(normalized);
      setShiftType((current) => normalized.shiftDefinitions.some((shift) => shift.id === current && shift.enabled)
        ? current : normalized.shiftDefinitions.find((shift) => shift.enabled)?.id || '');
      setNotice('ההגדרות נשמרו');
      setSettingsOpen(false);
    } catch (err) {
      console.error('[hourly mode] settings save failed:', err);
      setError('שמירת ההגדרות נכשלה. נסה שוב.');
    } finally { setSavingConfig(false); }
  };

  const addShift = async (event) => {
    event.preventDefault();
    if (savingShift) return;
    const definition = config.shiftDefinitions.find((shift) => shift.id === shiftType && shift.enabled);
    if (!definition) return;
    setSavingShift(true);
    setError('');
    setNotice('');
    try {
      const row = buildHourlyShift({
        id: crypto.randomUUID(), userId: user.id, date: shiftDate,
        shift: definition, location, note,
      });
      await sb.upsert('hourly_shifts', row, 'user_id,shift_date,shift_type');
      setNote('');
      setNotice('המשמרת נשמרה');
      await load();
    } catch (err) {
      console.error('[hourly mode] shift save failed:', err);
      setError(err?.message?.includes('duplicate') || err?.message?.includes('23505') || err?.message?.includes('(409)')
        ? 'כבר קיימת משמרת מאותו סוג בתאריך הזה.'
        : 'שמירת המשמרת נכשלה. בדוק חיבור ונסה שוב.');
    } finally { setSavingShift(false); }
  };

  const removeShift = async (shift) => {
    if (!confirm(`למחוק את משמרת ${shift.shift_type} מ־${shift.shift_date}?`)) return;
    setError('');
    try {
      await sb.delete('hourly_shifts', 'id', shift.id);
      setShifts((current) => current.filter((item) => item.id !== shift.id));
      setNotice('המשמרת נמחקה');
    } catch (err) {
      console.error('[hourly mode] shift delete failed:', err);
      setError('מחיקת המשמרת נכשלה. נסה שוב.');
    }
  };

  const shiftNames = Object.fromEntries(config.shiftDefinitions.map((shift) => [shift.id, shift.label]));
  const estimateText = currentBonus
    ? `כ־${summary.estimatedShifts} משמרות נוספות · עוד ${summary.remainingHours.toFixed(1)} שעות`
    : summary.earnedBonus ? `הגעת לתגמול האחרון שהוגדר: ${money(summary.earnedBonus.reward)}` : 'הוסף יעד שעות חודשי כדי לעקוב אחרי התגמול';

  return (
    <div className="hourly-mode" dir="rtl">
      <header className="hourly-header">
        <div>
          <div className="hourly-eyebrow">TIMEY · SHIFT TRACKER</div>
          <h1>מצב שעתי</h1>
          <p>סופרים משמרות. רואים שעות. יודעים כמה נשאר לבונוס.</p>
        </div>
        <button type="button" className="hourly-quiet-button" onClick={() => { setSettingsOpen((open) => !open); setError(''); }}>
          {settingsOpen ? 'סגור הגדרות' : 'הגדר משמרות ותגמולים'}
        </button>
      </header>

      <section className="hourly-monthbar">
        <button type="button" onClick={() => setMonthOffset((offset) => offset + 1)} aria-label="החודש הבא">‹</button>
        <strong>{monthLabel(viewDate)}</strong>
        <button type="button" onClick={() => setMonthOffset((offset) => offset - 1)} aria-label="החודש הקודם">›</button>
        {monthOffset !== 0 && <button className="hourly-current-month" type="button" onClick={() => setMonthOffset(0)}>החודש הנוכחי</button>}
      </section>

      {error && <div className="hourly-alert" role="alert">{error}<button type="button" onClick={() => load()}>נסה שוב</button></div>}
      {notice && !error && <div className="hourly-notice" role="status">{notice}</div>}

      {loading ? (
        <div className="hourly-loading" role="status">טוען את סיכום המשמרות…</div>
      ) : (
        <>
          <section className="hourly-stats">
            <article className="hourly-stat hourly-stat-primary">
              <span>משמרות החודש</span>
              <strong>{summary.count}</strong>
              <small>משמרות שהושלמו</small>
            </article>
            <article className="hourly-stat">
              <span>סה״כ שעות</span>
              <strong>{summary.hours.toFixed(1)}</strong>
              <small>סיכום משני לחודש</small>
            </article>
            <article className="hourly-stat hourly-stat-bonus">
              <span>{currentBonus ? 'הבונוס הבא' : summary.earnedBonus ? 'הבונוס האחרון' : 'יעד תגמול'}</span>
              <strong>{currentBonus ? money(currentBonus.reward) : summary.earnedBonus ? money(summary.earnedBonus.reward) : '—'}</strong>
              <small>{estimateText}</small>
            </article>
          </section>

          {currentBonus && <section className="hourly-progress" aria-label="התקדמות ליעד הבונוס">
            <div className="hourly-progress-copy"><span>{summary.hours.toFixed(1)} / {currentBonus.hours} שעות</span><b>{Math.round(progress)}%</b></div>
            <div className="hourly-progress-track"><div style={{ width: `${progress}%` }} /></div>
          </section>}

          <section className="hourly-card">
            <div className="hourly-section-heading">
              <div><span className="hourly-eyebrow">LOG A SHIFT</span><h2>רישום משמרת</h2></div>
            </div>
            {activeShifts.length ? <form className="hourly-shift-form" onSubmit={addShift}>
              <label>תאריך<input type="date" required max={ymd(new Date())} value={shiftDate} onChange={(event) => setShiftDate(event.target.value)} /></label>
              <label>משמרת<select value={shiftType} onChange={(event) => setShiftType(event.target.value)}>
                {activeShifts.map((shift) => <option key={shift.id} value={shift.id}>{shift.label} · {shift.start}–{shift.end}</option>)}
              </select></label>
              <label>מיקום<select value={location} onChange={(event) => setLocation(event.target.value)}><option value="office">משרד</option><option value="home">בית</option></select></label>
              <label className="hourly-note-field">הערה<input maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} placeholder="אופציונלי" /></label>
              <button className="hourly-primary-button" disabled={savingShift} type="submit">{savingShift ? 'שומר…' : 'הוסף משמרת'}</button>
            </form> : <div className="hourly-empty">הפעל לפחות סוג משמרת אחד בהגדרות כדי להתחיל.</div>}
          </section>

          {settingsOpen && <section className="hourly-card hourly-settings-card">
            <div className="hourly-section-heading"><div><span className="hourly-eyebrow">YOUR RULES</span><h2>הגדרות אישיות</h2></div></div>
            <form onSubmit={saveConfig}>
              <h3>סוגי משמרות</h3>
              <div className="hourly-definition-list">
                {config.shiftDefinitions.map((shift) => <div className="hourly-definition" key={shift.id}>
                  <label className="hourly-enable"><input type="checkbox" checked={shift.enabled} onChange={(event) => updateDefinition(shift.id, 'enabled', event.target.checked)} /><span>{shift.label}</span></label>
                  <input aria-label={`שם משמרת ${shift.label}`} maxLength={20} value={shift.label} onChange={(event) => updateDefinition(shift.id, 'label', event.target.value)} />
                  <label>מתחילה<input type="time" value={shift.start} onChange={(event) => updateDefinition(shift.id, 'start', event.target.value)} /></label>
                  <label>מסתיימת<input type="time" value={shift.end} onChange={(event) => updateDefinition(shift.id, 'end', event.target.value)} /></label>
                  <small>{shift.end <= shift.start ? 'מסתיימת ביום הבא' : `${(minutesBetween(shift.start, shift.end) / 60).toFixed(1)} שעות`}</small>
                </div>)}
              </div>
              <h3 className="hourly-bonus-heading">תגמולים לפי שעות חודשיות</h3>
              {config.bonusTiers.length ? <ul className="hourly-bonus-list">{config.bonusTiers.map((tier) => <li key={tier.id}>
                <span>{tier.hours} שעות בחודש</span><strong>{money(tier.reward)}</strong>
                <button type="button" onClick={() => setConfig((current) => ({ ...current, bonusTiers: current.bonusTiers.filter((item) => item.id !== tier.id) }))} aria-label={`הסר תגמול ${tier.hours} שעות`}>×</button>
              </li>)}</ul> : <p className="hourly-empty">עוד לא הוגדרו תגמולים.</p>}
              <div className="hourly-add-tier">
                <label>יעד שעות לחודש<input type="number" min="1" max="744" step="1" value={bonusHours} onChange={(event) => setBonusHours(event.target.value)} placeholder="למשל 160" /></label>
                <label>תגמול בש״ח<input type="number" min="0" max="1000000" step="1" value={bonusReward} onChange={(event) => setBonusReward(event.target.value)} placeholder="למשל 500" /></label>
                <button type="button" className="hourly-quiet-button" onClick={addBonusTier}>הוסף מדרגת תגמול</button>
              </div>
              <div className="hourly-settings-footer"><span>ההגדרות האלה שייכות לחשבון שלך בלבד.</span><button className="hourly-primary-button" disabled={savingConfig} type="submit">{savingConfig ? 'שומר…' : 'שמור הגדרות'}</button></div>
            </form>
          </section>}

          <section className="hourly-card">
            <div className="hourly-section-heading"><div><span className="hourly-eyebrow">THIS MONTH</span><h2>המשמרות שלי</h2></div><span className="hourly-count-pill">{summary.count} משמרות</span></div>
            {shifts.length ? <div className="hourly-shift-list">{shifts.map((shift) => <article className="hourly-shift-row" key={shift.id}>
              <div className="hourly-shift-date"><strong>{shift.shift_date.slice(8, 10)}</strong><span>{shift.shift_date.slice(5, 7)}</span></div>
              <div className="hourly-shift-main"><strong>{shiftNames[shift.shift_type] || 'משמרת'}</strong><span>{timeText(shift.start_time)}–{timeText(shift.end_time)}{shift.ends_next_day ? ' · יום הבא' : ''}{shift.note ? ` · ${shift.note}` : ''}</span></div>
              <span className="hourly-location">{shift.location === 'home' ? 'בית' : 'משרד'}</span>
              <strong className="hourly-shift-hours">{(shift.duration_minutes / 60).toFixed(1)} ש׳</strong>
              <button className="hourly-delete" type="button" onClick={() => removeShift(shift)} aria-label="מחק משמרת">×</button>
            </article>)}</div> : <div className="hourly-empty"><strong>עוד אין משמרות בחודש הזה.</strong><span>הוסף משמרת למעלה וההתקדמות תופיע כאן.</span></div>}
          </section>
        </>
      )}
    </div>
  );
}
