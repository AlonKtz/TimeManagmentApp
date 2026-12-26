import { buildSelectQuery, validateBody, validateConflictColumns, validateDeleteList, validateMatch, validateTable } from './restQuery';

const SUPABASE_URL = 'https://yxmbammlzweasjvpouqn.supabase.co';
const SUPABASE_ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inl4bWJhbW1sendlYXNqdnBvdXFuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcwOTg0MjgsImV4cCI6MjA5MjY3NDQyOH0.JZfWJcSyGWVQhj2OScCzTpLvEpVly6IQSXfcKQI-YI0';

// Minimal Supabase REST client (no npm SDK — raw fetch)
const sb = {
  _url: SUPABASE_URL,
  _key: SUPABASE_ANON,
  _token: null, // set after login

  headers(extra = {}) {
    const h = {
      apikey: this._key,
      'Content-Type': 'application/json',
      ...extra,
    };
    if (this._token) h['Authorization'] = `Bearer ${this._token}`;
    return h;
  },

  // ── Perf logging ──────────────────────────────────────────────────────────
  // Times a request and, if it exceeds the threshold, records a perf_log row
  // (fire-and-forget) so the QA bot can report slow queries in the last 24h.
  _slowMs: 2500,
  async _req(label, url, opts) {
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const t0 = now();
    const r = await fetch(url, opts);
    const ms = Math.round(now() - t0);
    if (ms > this._slowMs) this._logSlow(label, ms);
    return r;
  },
  _logSlow(label, ms) {
    try {
      // Raw fetch (not _req) → never recurses; never awaited → never blocks.
      fetch(`${this._url}/rest/v1/perf_log`, {
        method: 'POST',
        headers: this.headers({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ label, duration_ms: ms }),
      }).catch(() => {});
    } catch { /* logging must never throw */ }
  },

  // ── Auth ────────────────────────────────────────────────────────────────
  async signUp(email, password, name) {
    const r = await fetch(`${this._url}/auth/v1/signup`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ email, password, data: { name } }),
    });
    return r.json();
  },
  async signIn(email, password) {
    const r = await fetch(`${this._url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ email, password }),
    });
    return r.json();
  },
  async signOut() {
    await fetch(`${this._url}/auth/v1/logout`, {
      method: 'POST',
      headers: this.headers(),
    });
    this._token = null;
  },
  async refreshSession(refreshToken) {
    const r = await fetch(`${this._url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    return r.json();
  },
  async getUser() {
    if (!this._token) return null;
    const r = await fetch(`${this._url}/auth/v1/user`, { headers: this.headers() });
    if (!r.ok) return null;
    return r.json();
  },
  async updateJobTitle(title) {
    if (typeof title !== 'string' || !/^[a-z]{1,10}$/.test(title)) {
      throw new TypeError('Invalid job title');
    }
    const currentUser = await this.getUser();
    if (!currentUser?.id) throw new Error('Could not load authenticated user');
    const data = { ...(currentUser.user_metadata || {}), job_title: title };
    const r = await fetch(`${this._url}/auth/v1/user`, {
      method: 'PUT',
      headers: this.headers(),
      body: JSON.stringify({ data }),
    });
    if (!r.ok) {
      const error = await r.json().catch(() => ({}));
      throw new Error(error.message || 'Could not save job title');
    }
    return r.json();
  },

  // ── Generic REST helpers ─────────────────────────────────────────────────
  async select(table, query = {}) {
    validateTable(table);
    const params = buildSelectQuery(table, query);
    const suffix = params ? `?${params}` : '';
    const r = await this._req(`select ${table}`, `${this._url}/rest/v1/${table}${suffix}`, {
      headers: this.headers({ Prefer: 'return=representation' }),
    });
    if (!r.ok) {
      const e = await r.json();
      throw new Error(e.message || r.status);
    }
    return r.json();
  },
  // Call a Postgres function (RPC). Used for anon-safe checks that RLS would
  // otherwise block (e.g. email_exists against auth.users).
  async rpc(fn, args = {}) {
    if (fn === 'email_exists') {
      if (!args || Object.keys(args).some((key) => key !== 'p_email') || typeof args.p_email !== 'string') {
        throw new TypeError('Invalid RPC arguments');
      }
    } else if (fn === 'admin_set_user_role') {
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!args || Object.keys(args).length !== 2 || !UUID.test(args.p_user_id || '') || !['admin', 'employee'].includes(args.p_role)) {
        throw new TypeError('Invalid RPC arguments');
      }
    } else if (fn === 'touch_last_active') {
      if (!args || Object.keys(args).length !== 0) throw new TypeError('Invalid RPC arguments');
    } else {
      throw new TypeError(`Unsupported RPC: ${fn}`);
    }
    const r = await this._req(`rpc ${fn}`, `${this._url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(args),
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      throw new Error(e.message || r.status);
    }
    return r.json();
  },
  async upsert(table, body, onConflict) {
    validateTable(table);
    validateBody(table, body);
    const conflict = onConflict ? validateConflictColumns(table, onConflict) : '';
    const qs = conflict ? `?on_conflict=${encodeURIComponent(conflict)}` : '';
    const r = await this._req(`upsert ${table}`, `${this._url}/rest/v1/${table}${qs}`, {
      method: 'POST',
      headers: this.headers({ Prefer: 'resolution=merge-duplicates,return=representation' }),
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      const e = await r.json();
      throw new Error(e.message || r.status);
    }
    return r.json();
  },
  async update(table, body, matchCol, matchVal) {
    validateTable(table);
    validateBody(table, body);
    const match = validateMatch(table, matchCol, matchVal);
    const r = await this._req(`update ${table}`,
      `${this._url}/rest/v1/${table}?${match.column}=eq.${encodeURIComponent(match.value)}`,
      {
        method: 'PATCH',
        headers: this.headers({ Prefer: 'return=representation' }),
        body: JSON.stringify(body),
      }
    );
    if (!r.ok) {
      const e = await r.json();
      throw new Error(e.message || r.status);
    }
    return r.json();
  },
  async delete(table, matchCol, matchVal) {
    validateTable(table);
    const match = validateMatch(table, matchCol, matchVal);
    const r = await this._req(`delete ${table}`,
      `${this._url}/rest/v1/${table}?${match.column}=eq.${encodeURIComponent(match.value)}`,
      { method: 'DELETE', headers: this.headers() }
    );
    if (!r.ok) {
      const e = await r.json();
      throw new Error(e.message || r.status);
    }
  },
  async deleteMulti(table, col, vals) {
    if (!vals.length) return;
    validateTable(table);
    const filter = validateDeleteList(table, col, vals);
    const params = new URLSearchParams({ [col]: filter });
    const r = await this._req(`deleteMulti ${table}`, `${this._url}/rest/v1/${table}?${params}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!r.ok) {
      const e = await r.json();
      throw new Error(e.message || r.status);
    }
  },
  async updateProfile(userId, data) {
    return this.update('profiles', data, 'id', userId);
  },

  // Returns server UTC time via response Date header (immune to client clock drift)
  async serverTime() {
    try {
      const r = await fetch(`${this._url}/rest/v1/`, {
        method: 'HEAD',
        headers: { apikey: this._key },
      });
      const d = r.headers.get('Date');
      return d ? new Date(d) : new Date();
    } catch {
      return new Date();
    }
  },

  // Lightweight Supabase Realtime v2 subscription (Phoenix channels over WebSocket).
  // Filters to time_entries rows for userId. Returns an unsubscribe function.
  subscribe(userId, onEvent) {
    const host = new URL(this._url).hostname;
    const wsUrl = `wss://${host}/realtime/v1/websocket?apikey=${this._key}&vsn=1.0.0`;
    const topic = `realtime:sync-${userId.slice(0, 8)}`;
    let ws, hbId, ref = 0, dead = false;

    const connect = () => {
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        return;
      }
      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            topic,
            event: 'phx_join',
            ref: String(++ref),
            payload: {
              access_token: this._token,
              config: {
                broadcast: { ack: false, self: false },
                presence: { key: '' },
                postgres_changes: [
                  {
                    event: '*',
                    schema: 'public',
                    table: 'time_entries',
                    filter: `user_id=eq.${userId}`,
                  },
                ],
              },
            },
          })
        );
        hbId = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                topic: 'phoenix',
                event: 'heartbeat',
                payload: {},
                ref: String(++ref),
              })
            );
          }
        }, 25000);
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.event === 'postgres_changes' && msg.payload?.data) onEvent(msg.payload.data);
        } catch {}
      };
      ws.onclose = () => {
        clearInterval(hbId);
        if (!dead) setTimeout(connect, 5000);
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      dead = true;
      clearInterval(hbId);
      try {
        ws?.close();
      } catch {}
    };
  },
};

export default sb;
