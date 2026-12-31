import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { DEFAULT_SETTINGS, DEFAULT_LOCATION } from './constants';
import { ymd, fmtTime24, diffHours } from './utils/date';
import { loadPunch, savePunch } from './utils/storage';
import { getPersonalDailyTarget, isDayOffEntry, leaveKindOf, LEAVE_TYPES } from './utils/business';
import sb from './lib/supabase';
import { touchLastActive } from './lib/activity';
import { startUpdateChecker, reloadToLatest } from './lib/updater';
import { useAuth } from './hooks/useAuth';
import LoginScreen from './components/LoginScreen';
import Dashboard from './components/Dashboard';
import Sidebar from './components/Sidebar';
import MeshBackground from './components/MeshBackground';
import GradDefs from './components/GradDefs';

// Keep secondary screens out of the initial application chunk. Vite creates
// separate chunks that are fetched only when the user opens each screen.
const EntriesTab = lazy(() => import('./components/EntriesTab'));
const AdminSettings = lazy(() => import('./components/AdminSettings'));
const AccountSettings = lazy(() => import('./components/AccountSettings'));
const DaysOff = lazy(() => import('./components/DaysOff'));
const QuarterlyView = lazy(() => import('./components/QuarterlyView'));
const HourlyMode = lazy(() => import('./components/HourlyMode'));
const HourlyQuarterlyView = lazy(() => import('./components/HourlyQuarterlyView'));

// Convert DB time_entries row → app entry format
function normalizeEntry(r) {
  return {
    id: r.id,
    date: typeof r.date === 'string' ? r.date.slice(0, 10) : r.date,
    hours: Number(r.hours),
    start: r.start_time,
    end: r.end_time,
    note: r.note || '',
    mode: r.mode || 'range',
    location: r.location || DEFAULT_LOCATION,
    viaPunch: r.via_punch,
    createdAt: r.created_at,
  };
}

export default function App() {
  const auth = useAuth();
  const [tab, setTab] = useState('dashboard');

  // flat array of entries for the current user
  const [entries, setEntriesState] = useState([]);
  const [settings, setSettingsState] = useState(DEFAULT_SETTINGS);
  const [activePunch, setActivePunchState] = useState(null);
  // leave kept as { [userId]: [{ date, kind }] } for DaysOff + Dashboard display
  const [daysOff, setDaysOffState] = useState({});
  const [dataLoaded, setDataLoaded] = useState(false);
  const [dataError, setDataError] = useState('');
  const [updateBuildId, setUpdateBuildId] = useState(null); // set when a newer deploy is live

  // Refs to avoid stale closures inside async callbacks
  const entriesRef  = useRef([]);
  const daysOffRef  = useRef({});
  const settingsRef = useRef(DEFAULT_SETTINGS);
  const punchActionRef = useRef(false);
  useEffect(() => { entriesRef.current  = entries;  }, [entries]);
  useEffect(() => { daysOffRef.current  = daysOff;  }, [daysOff]);
  useEffect(() => { settingsRef.current = settings; }, [settings]);

  const user = auth.currentUser;

  useEffect(() => {
    if (user?.workMode === 'hourly' && tab === 'entries') setTab('dashboard');
  }, [user?.workMode, tab]);

  // ── Self-updater: detect when a newer build is deployed ──────────────────
  // Runs regardless of auth so even the login screen can pick up new versions.
  useEffect(() => startUpdateChecker(setUpdateBuildId), []);

  // ── Load all data when user logs in ─────────────────────────────────────
  useEffect(() => {
    if (!user) {
      setEntriesState([]);
      setSettingsState(DEFAULT_SETTINGS);
      setDaysOffState({});
      setActivePunchState(null);
      setDataLoaded(false);
      setDataError('');
      return;
    }

    let cancelled = false;

    const load = async () => {
      try {
        // loadEntries also derives daysOff — no separate loadDaysOff needed
        await Promise.all([loadEntries(), loadSettings(), loadPunchState()]);
        if (!cancelled) setDataLoaded(true);
      } catch (e) {
        console.error('[app] initial load error:', e);
        if (!cancelled) setDataError('לא הצלחנו לטעון את הנתונים. בדוק את החיבור ונסה שוב.');
      }

      // Admin: pre-load user list
      if (user.role === 'admin') auth.loadUsers();
    };

    load();
    return () => { cancelled = true; };
  }, [user?.id]);

  // ── Real-time subscription ────────────────────────────────────────────────
  useEffect(() => {
    if (!user) return;
    const unsub = sb.subscribe(user.id, () => loadEntries().catch(() => {}));
    return unsub;
  }, [user?.id]);

  // ── Re-fetch when tab becomes visible (cross-device sync) ─────────────────
  useEffect(() => {
    if (!user) return;
    let hiddenAt = null;
    let lastFetch = 0;

    const onVisibility = async () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      const hiddenMs = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = null;
      if (Date.now() - lastFetch < 8000) return; // debounce rapid tab-switches
      lastFetch = Date.now();

      // Refresh JWT if hidden > 5 min
      if (hiddenMs > 5 * 60 * 1000) {
        const raw = localStorage.getItem('tt_session');
        const session = raw ? JSON.parse(raw) : null;
        if (session?.refresh_token) {
          try {
            const res = await sb.refreshSession(session.refresh_token);
            if (res.access_token) {
              sb._token = res.access_token;
              localStorage.setItem('tt_session', JSON.stringify({
                access_token: res.access_token,
                refresh_token: res.refresh_token,
              }));
            }
          } catch {}
        }
      }

      loadEntries().catch(() => {});
      loadSettings().catch(() => {});
      loadPunchState().catch(() => {});
      touchLastActive(user.id);
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [user?.id]);

  // ── Window focus: re-fetch ────────────────────────────────────────────────
  useEffect(() => {
    if (!user) return;
    let lastFocus = 0;
    const onFocus = () => {
      if (Date.now() - lastFocus < 8000) return;
      lastFocus = Date.now();
      loadEntries().catch(() => {});
      loadPunchState().catch(() => {});
      touchLastActive(user.id);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [user?.id]);

  // ── Data loaders ──────────────────────────────────────────────────────────

  const loadEntries = async () => {
    if (!user) return;
    try {
      const rows = await sb.selectAll(
        'time_entries',
        { user_id: { eq: user.id }, order: 'date.desc,created_at.desc' }, 500
      );
      const normalized = rows.map(normalizeEntry);
      setEntriesState(normalized);
      // Derive leave list as { date, kind } — entries marked by note/id/mode
      const leaveItems = normalized
        .filter((e) => isDayOffEntry(e))
        .map((e) => ({ date: e.date, kind: leaveKindOf(e) || 'vacation' }));
      setDaysOffState({ [user.id]: leaveItems });
    } catch (e) {
      console.error('[app] loadEntries:', e);
      throw e;
    }
  };

  const loadSettings = async () => {
    try {
      const [rows, ovRows] = await Promise.all([
        sb.select('settings'),
        sb.select('day_overrides', { order: 'date.asc' }),
      ]);
      const map = {};
      for (const r of rows) map[r.key] = r.value;

      const overrides = {};
      const disabledHolidays = [];
      for (const r of ovRows) {
        if (r.disabled) {
          disabledHolidays.push(r.date);
        } else {
          overrides[r.date] = { hours: r.hours, note: r.note, type: r.type };
        }
      }

      setSettingsState({
        standardHours: map.standardHours ?? DEFAULT_SETTINGS.standardHours,
        holidayHours:  map.holidayHours  ?? DEFAULT_SETTINGS.holidayHours,
        disabledHolidays,
        overrides,
      });
    } catch (e) {
      console.error('[app] loadSettings:', e);
      throw e;
    }
  };

  const loadPunchState = async () => {
    if (!user) return;
    try {
      const rows = await sb.select('profiles', { id: { eq: user.id }, select: 'punch_state' });
      const serverPunch = rows[0]?.punch_state;
      if (serverPunch?.start) {
        setActivePunchState(serverPunch);
        savePunch(serverPunch);
      } else if (serverPunch === null) {
        const local = loadPunch();
        if (local) { setActivePunchState(null); savePunch(null); }
      }
    } catch {
      // punch_state column might not exist yet — fallback to localStorage
      const local = loadPunch();
      if (local) setActivePunchState(local);
    }
  };

  // ── Entries CRUD (diff-based upsert/delete) ───────────────────────────────

  // entriesByUser = { [userId]: [...] }  (EntriesTab's interface)
  const setEntries = async (entriesByUser) => {
    if (!user) return { ok: false, error: 'המשתמש לא מחובר' };
    const next = entriesByUser[user.id] || [];
    return saveEntries(next);
  };

  const saveEntries = async (nextEntries) => {
    const prevEntries = entries;
    setEntriesState(nextEntries); // optimistic

    const currentIds = new Set(prevEntries.map((e) => e.id));
    const nextIds    = new Set(nextEntries.map((e) => e.id));

    // Delete removed entries
    const removedIds = [...currentIds].filter((id) => !nextIds.has(id));

    // Upsert new or changed entries
    const toUpsert = nextEntries.filter(
      (e) =>
        !currentIds.has(e.id) ||
        JSON.stringify(e) !== JSON.stringify(prevEntries.find((x) => x.id === e.id))
    );
    try {
      const rows = toUpsert.map((e) => ({
            id: e.id,
            user_id: user.id,
            date: e.date,
            hours: e.hours,
            start_time: e.start || null,
            end_time: e.end || null,
            note: e.note || '',
            mode: e.mode || 'range',
            location: e.location || DEFAULT_LOCATION,
            via_punch: e.viaPunch || false,
            created_at: e.createdAt || new Date().toISOString(),
      }));
      const tasks = [];
      for (let i = 0; i < rows.length; i += 100) {
        const batch = rows.slice(i, i + 100);
        tasks.push(() => sb.upsert('time_entries', batch, 'id'));
      }
      for (let i = 0; i < removedIds.length; i += 100) {
        const batch = removedIds.slice(i, i + 100);
        tasks.push(() => sb.deleteMulti('time_entries', 'id', batch));
      }
      const writes = [];
      for (let i = 0; i < tasks.length; i += 4) {
        writes.push(...await Promise.allSettled(tasks.slice(i, i + 4).map((task) => task())));
      }
      if (writes.some((result) => result.status === 'rejected')) {
        throw writes.find((result) => result.status === 'rejected').reason;
      }
      setDataError('');
      return { ok: true };
    } catch (err) {
      console.error('[app] save entries failed:', err);
      try { await loadEntries(); } catch {}
      setDataError('השמירה נכשלה. הנתונים עודכנו מחדש מהשרת; נסה שוב.');
      return { ok: false, error: 'השמירה נכשלה. נסה שוב.' };
    }
  };

  // ── Settings save ────────────────────────────────────────────────────────
  // Returns { ok: true } on success, { ok: false, error } on any failure.
  // Self-heals the UI by calling loadSettings() in both paths — so the local
  // state matches what's actually in Postgres, never showing optimistic
  // changes that the server rejected.
  const setSettings = async (next) => {
    setSettingsState(next); // optimistic — overridden by loadSettings() below
    try {
      await sb.upsert(
        'settings',
        { key: 'standardHours', value: next.standardHours, updated_at: new Date().toISOString() },
        'key'
      );
      await sb.upsert(
        'settings',
        { key: 'holidayHours', value: next.holidayHours, updated_at: new Date().toISOString() },
        'key'
      );

      const existing = await sb.select('day_overrides', { select: 'date' });
      const existingDates = existing.map((r) => r.date);

      // Build desired rows — overrides TAKE PRECEDENCE over disabledHolidays
      // for the same date. (Otherwise an override on a date that's also in
      // disabledHolidays would be overwritten by the disabled row on the
      // second upsert pass, and the user's edit would silently revert.)
      const overrideDates = new Set(Object.keys(next.overrides || {}));
      const desiredRows = [];
      for (const [date, ov] of Object.entries(next.overrides || {})) {
        desiredRows.push({ date, hours: ov.hours, note: ov.note || '', type: ov.type || 'custom', disabled: false });
      }
      for (const date of next.disabledHolidays || []) {
        if (overrideDates.has(date)) continue;  // override wins
        desiredRows.push({ date, hours: 0, note: '', type: 'disabled', disabled: true });
      }

      const desiredDates = new Set(desiredRows.map((r) => r.date));
      const toDelete = existingDates.filter((d) => !desiredDates.has(d));
      if (toDelete.length) await sb.deleteMulti('day_overrides', 'date', toDelete);
      for (const row of desiredRows) {
        await sb.upsert('day_overrides', row, 'date');
      }

      // Confirm DB state — picks up any race-condition merges
      await loadSettings();
      return { ok: true };
    } catch (e) {
      console.error('[app] settings save:', e);
      // Revert UI to whatever Postgres actually holds
      try { await loadSettings(); } catch {}
      return { ok: false, error: e?.message || String(e) };
    }
  };

  // ── Leave save (vacation / sick / reserve) ────────────────────────────────
  // Leave is stored as time_entries marked by note + id prefix (see LEAVE_TYPES).
  // The daysOff map is { [userId]: [{ date, kind }] }. A separate days_off table
  // is not used — avoids RLS/schema issues.
  const setDaysOff = async (nextMap) => {
    if (!user) return;

    const keyOf = (l) => `${l.date}|${l.kind}`;
    // Refs → stale-closure safe
    const prev = daysOffRef.current[user.id] || [];
    const next = nextMap[user.id] || [];
    const prevKeys = new Set(prev.map(keyOf));
    const nextKeys = new Set(next.map(keyOf));
    const toAdd    = next.filter((l) => !prevKeys.has(keyOf(l)));
    const toRemove = prev.filter((l) => !nextKeys.has(keyOf(l)));

    setDaysOffState(nextMap); // optimistic UI update

    // ── Remove first (so a kind change on the same date re-adds cleanly) ────
    for (const { date } of toRemove) {
      const currentEntries = entriesRef.current;
      const nextEntries = currentEntries.filter((e) => !(e.date === date && isDayOffEntry(e)));
      if (nextEntries.length !== currentEntries.length) {
        await saveEntries(nextEntries);
      }
    }

    // ── Add ───────────────────────────────────────────────────────────────
    for (const { date, kind } of toAdd) {
      const type = LEAVE_TYPES[kind] || LEAVE_TYPES.vacation;
      const d = new Date(date + 'T12:00:00'); // noon avoids DST edge cases
      const dayHours = getPersonalDailyTarget(d, settingsRef.current, user.jobPercent ?? 100, user.customDailyHours || null);
      const entryId = type.idPrefix + date + '_' + user.id.slice(0, 6);
      const currentEntries = entriesRef.current;
      if (!currentEntries.some((e) => e.date === date && isDayOffEntry(e))) {
        const newEntry = {
          id: entryId,
          date,
          hours: dayHours,
          start: null,
          end: null,
          note: type.note,          // marker — survives any DB constraint
          mode: 'hours',            // valid mode value (avoids CHECK constraint)
          location: DEFAULT_LOCATION,
          viaPunch: false,
          createdAt: new Date().toISOString(),
        };
        await saveEntries([...currentEntries, newEntry]);
      }
    }
  };

  // ── Punch ────────────────────────────────────────────────────────────────
  const setActivePunch = (v) => { savePunch(v); setActivePunchState(v); };

  const handlePunch = async ({ action, location }) => {
    if (punchActionRef.current) return;
    punchActionRef.current = true;
    try {
    if (action === 'start') {
      if (activePunch) return;
      const now = await sb.serverTime();
      const punch = { start: now.toISOString(), location: location || DEFAULT_LOCATION };
      setActivePunch(punch);
      try { await sb.updateProfile(user.id, { punch_state: punch }); } catch {}
    } else if (action === 'stop') {
      if (!activePunch) return;
      const now = await sb.serverTime();
      const startDate = new Date(activePunch.start);
      const hours = diffHours(activePunch.start, now.toISOString());
      if (hours < 0.01) {
        if (!confirm('פחות מדקה נרשמה. להפסיק בכל זאת?')) return;
      }
      const newEntry = {
        id: 'e_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        date: ymd(startDate),
        hours: Math.round(hours * 100) / 100,
        start: fmtTime24(startDate),
        end: fmtTime24(now),
        note: '',
        mode: 'range',
        location: location || activePunch.location || DEFAULT_LOCATION,
        viaPunch: true,
        createdAt: now.toISOString(),
      };
      setActivePunch(null);
      try { await sb.updateProfile(user.id, { punch_state: null }); } catch {}
      await saveEntries([...entries, newEntry]);
    }
    } finally { punchActionRef.current = false; }
  };

  // Close a forgotten punch with an explicit end time (same entry shape as
  // a normal clock-out, dated to the punch start day).
  const handleCloseStalePunch = async (endIso) => {
    if (!activePunch) return;
    const startDate = new Date(activePunch.start);
    const endDate = new Date(endIso);
    const hours = diffHours(activePunch.start, endIso);
    if (!(hours > 0)) return;
    const newEntry = {
      id: 'e_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      date: ymd(startDate),
      hours: Math.round(hours * 100) / 100,
      start: fmtTime24(startDate),
      end: fmtTime24(endDate),
      note: '',
      mode: 'range',
      location: activePunch.location || DEFAULT_LOCATION,
      viaPunch: true,
      createdAt: new Date().toISOString(),
    };
    setActivePunch(null);
    try { await sb.updateProfile(user.id, { punch_state: null }); } catch {}
    await saveEntries([...entries, newEntry]);
  };

  const handleDiscardPunch = async () => {
    setActivePunch(null);
    try { await sb.updateProfile(user.id, { punch_state: null }); } catch {}
  };

  const handleEditPunch = (newStartIso) => {
    if (!activePunch) return;
    const updated = { ...activePunch, start: newStartIso };
    setActivePunch(updated);
    try { sb.updateProfile(user.id, { punch_state: updated }); } catch {}
  };

  // ── Render ───────────────────────────────────────────────────────────────

  if (!auth.authLoaded) {
    return <LoadingSpinner />;
  }

  if (!user) {
    return (
      <>
        {updateBuildId && <UpdateBanner onReload={() => reloadToLatest(updateBuildId)} />}
        <LoginScreen auth={auth} />
      </>
    );
  }

  if (!dataLoaded) {
    if (dataError) return <div role="alert" style={{ margin: '12vh auto', maxWidth: 520, padding: 24, textAlign: 'center' }}>
      <h2>לא ניתן לטעון את Timey</h2><p>{dataError}</p>
      <button className="btn2 primary" onClick={() => { setDataError(''); setDataLoaded(false); Promise.all([loadEntries(), loadSettings(), loadPunchState()]).then(() => setDataLoaded(true)).catch(() => setDataError('הטעינה נכשלה שוב. נסה מאוחר יותר.')); }}>נסה שוב</button>
    </div>;
    return <LoadingSpinner />;
  }

  // EntriesTab expects entries keyed by userId
  const entriesByUser = { [user.id]: entries };
  const userDaysOff = daysOff[user.id] || [];
  const pendingCount = auth.users.filter((u) => u.status === 'pending').length;

  return (
    <>
      {/* Kept independent of the sidebar on purpose: if the sidebar ever breaks
          (as it did once), this is the escape hatch that still lets a user reach
          a fix without depending on the thing that's broken. */}
      {updateBuildId && <UpdateBanner onReload={() => reloadToLatest(updateBuildId)} />}
      <MeshBackground />
      <GradDefs />
      <div className="app-shell">
        <main className="app-main">
          {dataError && <div role="alert" style={{ margin: '10px 16px', padding: 12, borderRadius: 10, background: 'var(--danger-soft)', color: 'var(--danger)' }}>{dataError}</div>}
          <div className="page-wrap page-enter" key={tab}>
            <Suspense fallback={<div role="status" aria-live="polite" style={{ padding: 16 }}>טוען מסך…</div>}>
              {tab === 'dashboard' && user.workMode === 'hourly' && <HourlyMode user={user} />}
              {tab === 'dashboard' && user.workMode !== 'hourly' && (
                <Dashboard
                  user={user}
                  entries={entries}
                  settings={settings}
                  setSettings={setSettings}
                  activePunch={activePunch}
                  onPunch={handlePunch}
                  onEditPunch={handleEditPunch}
                  onCloseStalePunch={handleCloseStalePunch}
                  onDiscardPunch={handleDiscardPunch}
                  daysOff={userDaysOff}
                />
              )}
              {tab === 'entries' && (
                <EntriesTab
                  user={user}
                  entries={entriesByUser}
                  setEntries={setEntries}
                  settings={settings}
                />
              )}
              {tab === 'daysoff' && (
                <DaysOff
                  userId={user.id}
                  daysOff={daysOff}
                  setDaysOff={setDaysOff}
                  settings={settings}
                  jobPercent={user.jobPercent ?? 100}
                  workMode={user.workMode}
                />
              )}
              {tab === 'quarterly' && (
                user.workMode === 'hourly'
                  ? <HourlyQuarterlyView user={user} daysOff={userDaysOff} />
                  : <QuarterlyView user={user} entries={entries} settings={settings} daysOff={daysOff} />
              )}
              {tab === 'account' && (
                <AccountSettings user={user} auth={auth} settings={settings} activePunch={activePunch} />
              )}
              {tab === 'admin' && user.role === 'admin' && (
                <AdminSettings
                  settings={settings}
                  setSettings={setSettings}
                  users={auth.users}
                  setUsers={auth.setUsers}
                  currentUser={user}
                  auth={auth}
                />
              )}
            </Suspense>
          </div>
        </main>
        <Sidebar
          tab={tab}
          setTab={setTab}
          user={user}
          working={!!activePunch}
          pendingCount={pendingCount}
          onLogout={auth.logout}
          updateAvailable={!!updateBuildId}
          onReload={() => reloadToLatest(updateBuildId)}
        />
      </div>
    </>
  );
}

function UpdateBanner({ onReload }) {
  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        insetInlineStart: '50%',
        transform: 'translateX(50%)',
        bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        maxWidth: 'calc(100vw - 32px)',
        padding: '10px 12px 10px 16px',
        borderRadius: 999,
        background: 'var(--primary, #0f766e)',
        color: '#fff',
        boxShadow: '0 8px 28px rgba(0,0,0,0.28)',
        fontSize: 13,
        fontWeight: 600,
        animation: 'toastIn 0.35s ease',
      }}
    >
      <span>גרסה חדשה זמינה</span>
      <button
        type="button"
        onClick={onReload}
        style={{
          background: '#fff',
          color: 'var(--primary, #0f766e)',
          border: 'none',
          borderRadius: 999,
          padding: '6px 14px',
          cursor: 'pointer',
          fontSize: 13,
          fontWeight: 700,
          whiteSpace: 'nowrap',
        }}
      >
        רענון
      </button>
      <style>{`@keyframes toastIn { from { opacity: 0; transform: translate(50%, 12px); } to { opacity: 1; transform: translate(50%, 0); } }`}</style>
    </div>
  );
}

function LoadingSpinner() {
  return (
    <div style={{
      minHeight: '100dvh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'column',
      gap: 16,
      background: 'var(--bg)',
      color: 'var(--text-muted)',
      fontSize: 15,
    }}>
      <div style={{
        width: 40, height: 40,
        borderRadius: '50%',
        border: '3px solid var(--border)',
        borderTopColor: 'var(--primary)',
        animation: 'spin 0.8s linear infinite',
      }} />
      <span>טוען...</span>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

