import { useState, useEffect } from 'react';
import sb from '../lib/supabase';
import { loadToken, saveToken, savePunch } from '../utils/storage';
import { touchLastActive } from '../lib/activity';
import { submitSignup } from '../lib/signup';
import { JOB_TITLES } from '../constants';
import { normalizeWorkMode } from '../utils/workMode';

// Map DB profile row (snake_case) → app-friendly object
function normalizeProfile(p, authUser = null) {
  return {
    ...p,
    jobPercent: p.job_percent ?? 100,
    workMode: normalizeWorkMode(p.work_mode),
    customDailyHours: p.custom_daily_hours || null,   // {0:9,1:9,...} or null
    jobTitle: p.job_title || authUser?.user_metadata?.job_title || '',
    username: p.email,        // compat alias (shown in account/admin UI)
    status: 'active',         // all Supabase accounts are active
    twoFactorSecret: null,    // TOTP not used in Supabase version
    createdAt: p.created_at,
  };
}

export function useAuth() {
  const [currentUser, setCurrentUser] = useState(null);
  const [users, setUsersState] = useState([]);   // admin-only: all profiles
  const [authLoaded, setAuthLoaded] = useState(false);

  // ── Restore session on mount ───────────────────────────────────────────────
  useEffect(() => {
    const session = loadToken();
    if (session?.access_token) {
      sb._token = session.access_token;
      sb.getUser().then(async (u) => {
        if (u?.id) {
          await refreshProfile(u.id, u);
        } else if (session.refresh_token) {
          // Access token expired — try to refresh
          const res = await sb.refreshSession(session.refresh_token);
          if (res.access_token) {
            sb._token = res.access_token;
            saveToken({ access_token: res.access_token, refresh_token: res.refresh_token });
            await refreshProfile(res.user.id, res.user);
          } else {
            saveToken(null);
            setAuthLoaded(true);
          }
        } else {
          saveToken(null);
          setAuthLoaded(true);
        }
      });
    } else {
      setAuthLoaded(true);
    }
  }, []);

  const refreshProfile = async (userId, authUser = null) => {
    try {
      const rows = await sb.select('profiles', { id: { eq: userId } });
      if (rows[0]) {
        setCurrentUser(normalizeProfile(rows[0], authUser));
      } else {
        // Profile not yet created by trigger — retry once after a short delay
        await new Promise((r) => setTimeout(r, 1500));
        const rows2 = await sb.select('profiles', { id: { eq: userId } });
        if (rows2[0]) setCurrentUser(normalizeProfile(rows2[0], authUser));
      }
      // Stamp last activity (resets daily idle metric for admin)
      touchLastActive(userId);
    } catch (e) {
      console.error('[auth] profile load:', e);
    }
    setAuthLoaded(true);
  };

  // ── register ─────────────────────────────────────────────────────────────
  const register = async ({ email, password, name }) => {
    const result = await submitSignup({ email, password, name, signUp: (...args) => sb.signUp(...args) });
    if (result.error) return result;
    const res = result.session;
    sb._token = res.access_token;
    saveToken({ access_token: res.access_token, refresh_token: res.refresh_token });
    await refreshProfile(res.user.id, res.user);
    return { ok: true };
  };

  // ── login ────────────────────────────────────────────────────────────────
  const login = async ({ email, password }) => {
    email = (email || '').trim().toLowerCase();
    const res = await sb.signIn(email, password);

    if (res.error || !res.access_token) {
      const msg = (res.error_description || res.error?.message || '').toLowerCase();
      if (msg.includes('email not confirmed')) {
        return {
          error: 'האימייל טרם אומת. בדוק את תיבת הדואר שלך ולחץ על קישור האישור.',
          pendingVerification: true,
        };
      }
      // Keep the error generic. Asking an anon-callable RPC whether an email
      // exists turns the login form into an account-enumeration endpoint.
      return { error: 'אימייל או סיסמה שגויים' };
    }

    if (res.user?.email_confirmed_at === null) {
      return {
        error: 'האימייל טרם אומת. בדוק את תיבת הדואר שלך ולחץ על קישור האישור.',
        pendingVerification: true,
      };
    }

    sb._token = res.access_token;
    saveToken({ access_token: res.access_token, refresh_token: res.refresh_token });
    await refreshProfile(res.user.id, res.user);
    return { ok: true };
  };

  // ── logout ───────────────────────────────────────────────────────────────
  const logout = async () => {
    await sb.signOut();
    saveToken(null);
    savePunch(null);
    setCurrentUser(null);
  };

  // ── Admin: load all profiles ──────────────────────────────────────────────
  const loadUsers = async () => {
    try {
      const rows = await sb.select('profiles', { order: 'created_at.asc' });
      const normalized = rows.map(normalizeProfile);
      setUsersState(normalized);
      return normalized;
    } catch (e) {
      console.error('[auth] loadUsers:', e);
      return null;
    }
  };

  // Admin: update user role(s) then reload list
  const setUsers = async (updatedList) => {
    for (const u of updatedList) {
      const orig = users.find((x) => x.id === u.id);
      if (orig && orig.role !== u.role) {
        try {
          await sb.rpc('admin_set_user_role', { p_user_id: u.id, p_role: u.role });
        } catch (e) {
          console.error('[auth] setUsers role update:', e);
        }
      }
    }
    await loadUsers();
  };

  // Admin: delete all entries + profile row for a user
  const deleteUser = async (userId) => {
    try {
      await sb.delete('time_entries', 'user_id', userId);
      await sb.delete('profiles', 'id', userId);
    } catch (e) {
      console.error('[auth] deleteUser:', e);
    }
    setUsersState((prev) => prev.filter((u) => u.id !== userId));
  };

  // ── Update job percent ───────────────────────────────────────────────────
  const updateJobPercent = async ({ userId, percent }) => {
    try {
      await sb.updateProfile(userId, { job_percent: percent });
      setCurrentUser((u) => u ? { ...u, job_percent: percent, jobPercent: percent } : u);
    } catch (e) {
      console.error('[auth] updateJobPercent:', e);
    }
  };

  // ── Update custom per-weekday hours ──────────────────────────────────────
  // value: { 0: 9, 1: 9, ..., 4: 8.5 } to override, or null to revert to company default
  const updateCustomHours = async ({ userId, customDailyHours }) => {
    try {
      await sb.updateProfile(userId, { custom_daily_hours: customDailyHours });
      setCurrentUser((u) => u ? {
        ...u,
        custom_daily_hours: customDailyHours,
        customDailyHours: customDailyHours,
      } : u);
    } catch (e) {
      console.error('[auth] updateCustomHours:', e);
    }
  };

  // Professional title is personal auth metadata, so every user can update
  // their own title without changing their admin/employee permission role.
  const updateJobTitle = async ({ userId, title }) => {
    if (!JOB_TITLES.includes(title)) return false;
    try {
      const updated = await sb.updateJobTitle(title);
      if (updated?.id !== userId) return false;
      setCurrentUser((u) => u ? { ...u, jobTitle: title } : u);
      return true;
    } catch (e) {
      console.error('[auth] updateJobTitle:', e);
      return false;
    }
  };

  const updateWorkMode = async ({ userId, workMode }) => {
    const mode = normalizeWorkMode(workMode);
    if (mode !== workMode) return false;
    try {
      await sb.updateProfile(userId, { work_mode: mode });
      setCurrentUser((u) => u ? { ...u, workMode: mode, work_mode: mode } : u);
      return true;
    } catch (e) {
      console.error('[auth] updateWorkMode:', e);
      return false;
    }
  };

  // No-ops kept for component interface compat (no pending approval in Supabase)
  const approveUser = () => {};
  const rejectUser  = () => {};

  return {
    currentUser,
    users,
    authLoaded,
    register,
    login,
    logout,
    loadUsers,
    setUsers,
    deleteUser,
    updateJobPercent,
    updateCustomHours,
    updateJobTitle,
    updateWorkMode,
    approveUser,
    rejectUser,
  };
}

