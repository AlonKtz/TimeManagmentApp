import { useEffect, useMemo, useState } from 'react';
import sb from '../lib/supabase';
import {
  DEFAULT_HOURLY_CONFIG,
  getHourlyQuarterSummaries,
  normalizeHourlyConfig,
} from '../utils/hourlyMode';
import './hourly-report.css';

const money = (value) => new Intl.NumberFormat('he-IL', {
  style: 'currency', currency: 'ILS', maximumFractionDigits: 0,
}).format(value);
const MONTHS = ['ינואר–מרץ', 'אפריל–יוני', 'יולי–ספטמבר', 'אוקטובר–דצמבר'];

export default function HourlyQuarterlyView({ user, daysOff = [] }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [shifts, setShifts] = useState([]);
  const [config, setConfig] = useState(DEFAULT_HOURLY_CONFIG);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const [configRows, shiftRows] = await Promise.all([
          sb.select('hourly_configs', { user_id: { eq: user.id } }),
          sb.selectAll('hourly_shifts', {
            user_id: { eq: user.id },
            shift_date: [{ gte: `${year}-01-01` }, { lte: `${year}-12-31` }],
            order: 'shift_date.asc,created_at.asc',
          }, 500),
        ]);
        if (!active) return;
        setConfig(configRows.length ? normalizeHourlyConfig(configRows[0]) : DEFAULT_HOURLY_CONFIG);
        setShifts(shiftRows);
      } catch (err) {
        console.error('[hourly summary] load failed:', err);
        if (active) setError('לא הצלחנו לטעון את הסיכומים השעתיים. נסה שוב.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => { active = false; };
  }, [user.id, year, reloadKey]);

  const quarters = useMemo(() => getHourlyQuarterSummaries(
    shifts, year, config.monthlyGoalWorkdays, config.monthlyBonusReward, daysOff,
  ), [shifts, year, config.monthlyGoalWorkdays, config.monthlyBonusReward, daysOff]);
  const totals = quarters.reduce((sum, quarter) => ({
    shifts: sum.shifts + quarter.count,
    hours: sum.hours + quarter.hours,
    workdays: sum.workdays + quarter.workdayUnits,
    patients: sum.patients + quarter.patientCount,
    patientReward: sum.patientReward + quarter.patientReward,
    monthlyBonus: sum.monthlyBonus + quarter.monthlyBonusReward,
    daysOff: sum.daysOff + quarter.daysOff,
  }), { shifts: 0, hours: 0, workdays: 0, patients: 0, patientReward: 0, monthlyBonus: 0, daysOff: 0 });

  return (
    <div dir="rtl">
      <div className="topbar2">
        <div className="topbar2-left">
          <div className="topbar2-eyebrow">משמרות · מטופלים / לקוחות · תגמולים</div>
          <div className="topbar2-title">סיכום שעתי</div>
        </div>
        <div className="period-nav2" aria-label="בחירת שנה">
          <button type="button" aria-label="השנה הבאה" onClick={() => setYear((value) => value + 1)}>‹</button>
          <div className="label">{year}</div>
          <button type="button" aria-label="השנה הקודמת" onClick={() => setYear((value) => value - 1)}>›</button>
        </div>
      </div>

      {error && <div role="alert" className="card2" style={{ color: 'var(--danger)' }}>{error}<button className="btn2 ghost" onClick={() => setReloadKey((value) => value + 1)}>נסה שוב</button></div>}
      {loading ? <div className="card2" role="status">טוען סיכום משמרות…</div> : (
        <>
          <div className="card2" style={{ marginBottom: 16 }}>
            <div className="card2-title"><h3>סיכום שנתי</h3></div>
            <div className="hourly-report-stats">
              <ReportStat label="משמרות" value={totals.shifts} />
              <ReportStat label="ימי עבודה משוקללים" value={totals.workdays.toFixed(1)} />
              <ReportStat label="שעות" value={totals.hours.toFixed(1)} />
              <ReportStat label="מטופלים / לקוחות" value={totals.patients} />
              <ReportStat label="תגמול על מטופלים / לקוחות" value={money(totals.patientReward)} />
              <ReportStat label="בונוס חודשי שהושג" value={money(totals.monthlyBonus)} />
            </div>
            <p className="hourly-report-note">ימי חופש והיעדרות: {totals.daysOff}. הם מוצגים בנפרד ולא נספרים כמשמרות או כתגמול.</p>
          </div>

          <div className="hourly-report-grid">
            {quarters.map((quarter) => (
              <article className={`card2 hourly-report-quarter ${quarter.state}`} key={quarter.id}>
                <div className="card2-title"><h3>{quarter.id}</h3><span className="pill2 muted">{MONTHS[quarter.index]}</span></div>
                <div className="hourly-report-progress">
                  <span><bdi dir="ltr">{quarter.workdayUnits.toFixed(1)} / {quarter.targetWorkdays}</bdi> ימי עבודה משוקללים</span>
                  <strong>{Math.round(quarter.progress)}%</strong>
                </div>
                <div className="stat2-bar"><div className={`stat2-bar-fill ${quarter.progress >= 100 ? 'over' : ''}`} style={{ width: `${quarter.progress}%` }} /></div>
                <dl className="hourly-report-details">
                  <div><dt>משמרות</dt><dd>{quarter.count}</dd></div>
                  <div><dt>שעות</dt><dd>{quarter.hours.toFixed(1)}</dd></div>
                  <div><dt>מטופלים / לקוחות</dt><dd>{quarter.patientCount}</dd></div>
                  <div><dt>תגמול על מטופלים / לקוחות</dt><dd>{money(quarter.patientReward)}</dd></div>
                  <div><dt>בונוס חודשי</dt><dd>{quarter.monthlyBonusCount} × {money(config.monthlyBonusReward)}</dd></div>
                  <div><dt>ימי היעדרות</dt><dd>{quarter.daysOff}</dd></div>
                </dl>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function ReportStat({ label, value }) {
  return <div className="hourly-report-stat"><span>{label}</span><strong>{value}</strong></div>;
}
