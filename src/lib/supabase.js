import { buildSelectQuery, validateBody, validateConflictColumns, validateDeleteList, validateMatch, validateTable } from './restQuery.js';
import { validateRpcArgs } from './rpcValidation.js';

const SUPABASE_URL = 'https://yxmbammlzweasjvpouqn.supabase.co';
const SUPABASE_ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inl4bWJhbW1sendlYXNqdnBvdXFuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcwOTg0MjgsImV4cCI6MjA5MjY3NDQyOH0.JZfWJcSyGWVQhj2OScCzTpLvEpVly6IQSXfcKQI-YI0';

// Minimal Supabase REST client (no npm SDK — raw fetch)
const sb = {
  _url: SUPABASE_URL,
  _key: SUPABASE_ANON,
  _token: null, // set after login
  _requestTimeoutMs: 12000,
  _readCacheTtlMs: 500,
  _readCache: new Map(),
  _readInflight: new Map(),
  _lastClientErrorAt: 0,

  headers(extra = {}) {
    const h = {
      apikey: this._key,
      'Content-Type': 'application/json',
      ...extra,
    };
    if (this._token) h['Authorization'] = `Bearer ${this._token}`;
    return h;
  },

  // ── Request guardrails ────────────────────────────────────────────────────
  _slowMs: 2500,
  async _req(label, url, opts) {
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const t0 = now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this._requestTimeoutMs);
    try {
      const r = await fetch(url, { ...opts, signal: controller.signal });
      const ms = Math.round(now() - t0);
      if (ms > this._slowMs) console.warn('[timey] slow request', { operation: label, durationMs: ms, status: r.status });
      if (!r.ok && (r.status === 429 || r.status >= 500)) this._reportClientError(label, 'http', r.status);
      return r;
    } catch (error) {
      const kind = error?.name === 'AbortError' ? 'timeout' : 'network';
      this._reportClientError(label, kind, null);
      throw new Error(kind === 'timeout' ? 'Request timed out. Please try again.' : 'Network request failed. Check your connection and try again.');
    } finally {
      clearTimeout(timer);
    }
  },
  _reportClientError(operation, kind, status) {
    // Avoid recursive logging and never send raw error text, URLs, or user data.
    if (!this._token || Date.now() - this._lastClientErrorAt < 60000) return;
    this._lastClientErrorAt = Date.now();
    const safeOperation = String(operation).replace(/[^a-z0-9_. -]/gi, '').slice(0, 48) || 'request';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    fetch(`${this._url}/rest/v1/rpc/log_client_error`, {
      method: 'POST',
      headers: this.headers({ Prefer: 'return=minimal' }),
      body: JSON.stringify({ p_operation: safeOperation, p_kind: kind, p_status: status }),
      signal: controller.signal,
    }).catch(() => {}).finally(() => clearTimeout(timer));
  },

  // ── Auth ────────────────────────────────────────────────────────────────
  async signUp(email, password, name) {
    const r = await this._req('auth signup', `${this._url}/auth/v1/signup`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ email, password, data: { name } }),
    });
    return r.json();
  },
  async signIn(email, password) {
    const r = await this._req('auth sign in', `${this._url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ email, password }),
    });
    return r.json();
  },
  async signOut() {
    try {
      await this._req('auth sign out', `${this._url}/auth/v1/logout`, {
        method: 'POST',
        headers: this.headers(),
      });
    } finally {
      this._token = null;
      this._clearReadCache();
    }
  },
  async refreshSession(refreshToken) {
    const r = await this._req('auth refresh session', `${this._url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    return r.json();
  },
  async getUser() {
    if (!this._token) return null;
    const r = await this._req('auth get user', `${this._url}/auth/v1/user`, { headers: this.headers() });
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
    const r = await this._req('auth update job title', `${this._url}/auth/v1/user`, {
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
  async select(table, query = {}, options = {}) {
    validateTable(table);
    const params = buildSelectQuery(table, query);
    const suffix = params ? `?${params}` : '';
    const url = `${this._url}/rest/v1/${table}${suffix}`;
    const range = options.range;
    const headers = this.headers({
      Prefer: 'return=representation',
      ...(range ? { Range: `${range.from}-${range.to}`, 'Range-Unit': 'items' } : {}),
    });
    const cacheKey = `${url}|${range ? `${range.from}-${range.to}` : ''}|${this._token || 'anon'}`;
    const clone = (value) => (typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)));
    if (!options.noCache) {
      const cached = this._readCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) return clone(cached.value);
      const pending = this._readInflight.get(cacheKey);
      if (pending) return clone(await pending);
    }
    const request = (async () => {
      const r = await this._req(`select ${table}`, url, { headers });
      if (!r.ok) throw new Error(`Request failed (${r.status}). Please try again.`);
      const rows = await r.json();
      if (!Array.isArray(rows)) throw new Error('Unexpected response from server. Please try again.');
      if (!options.noCache) this._readCache.set(cacheKey, { value: rows, expiresAt: Date.now() + this._readCacheTtlMs });
      return rows;
    })();
    if (!options.noCache) this._readInflight.set(cacheKey, request);
    try {
      return clone(await request);
    } finally {
      if (this._readInflight.get(cacheKey) === request) this._readInflight.delete(cacheKey);
    }
  },
  async selectAll(table, query = {}, pageSize = 500) {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) throw new TypeError('Invalid page size');
    const rows = [];
    for (let from = 0; from < 50000; from += pageSize) {
      const page = await this.select(table, query, { range: { from, to: from + pageSize - 1 }, noCache: true });
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
    throw new Error('This result is too large to load at once. Narrow the date range and try again.');
  },
  _clearReadCache() {
    this._readCache.clear();
  },
  // Call the small, explicitly validated set of database functions used by
  // authenticated profile maintenance.
  async rpc(fn, args = {}) {
    validateRpcArgs(fn, args);
    const r = await this._req(`rpc ${fn}`, `${this._url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(args),
    });
    if (!r.ok) {
      throw new Error(`Request failed (${r.status}). Please try again.`);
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
      throw new Error(`Save failed (${r.status}). Please try again.`);
    }
    this._clearReadCache();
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
      throw new Error(`Update failed (${r.status}). Please try again.`);
    }
    this._clearReadCache();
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
      throw new Error(`Delete failed (${r.status}). Please try again.`);
    }
    this._clearReadCache();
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
      throw new Error(`Delete failed (${r.status}). Please try again.`);
    }
    this._clearReadCache();
  },
  async updateProfile(userId, data) {
    return this.update('profiles', data, 'id', userId);
  },

  // Returns server UTC time via response Date header (immune to client clock drift)
  async serverTime() {
    try {
      const r = await this._req('server time', `${this._url}/rest/v1/`, {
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
