// RLS isolation tests (#28). Run against a Supabase project (staging or a
// dedicated test project — never with real user credentials) when these env
// vars are set; skipped cleanly otherwise so `npm test` stays green locally
// and in the daily QA:
//
//   RLS_TEST_SUPABASE_URL   e.g. https://<ref>.supabase.co
//   RLS_TEST_ANON_KEY       public anon key of that project
//   RLS_TEST_USER_A_EMAIL / RLS_TEST_USER_A_PASSWORD
//   RLS_TEST_USER_B_EMAIL / RLS_TEST_USER_B_PASSWORD
//
// The two users must already exist (confirmed) in that project. The test
// creates one time_entry as B, then proves A and an anonymous client cannot
// read, update or delete it, and cleans up as B.
import test from 'node:test';
import assert from 'node:assert/strict';

const {
  RLS_TEST_SUPABASE_URL: URL_, RLS_TEST_ANON_KEY: ANON,
  RLS_TEST_USER_A_EMAIL: A_EMAIL, RLS_TEST_USER_A_PASSWORD: A_PASS,
  RLS_TEST_USER_B_EMAIL: B_EMAIL, RLS_TEST_USER_B_PASSWORD: B_PASS,
} = process.env;
const configured = Boolean(URL_ && ANON && A_EMAIL && A_PASS && B_EMAIL && B_PASS);

async function signIn(email, password) {
  const res = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `sign-in failed for ${email}`);
  const body = await res.json();
  return { token: body.access_token, id: body.user.id };
}

const rest = (token, path, init = {}) => fetch(`${URL_}/rest/v1/${path}`, {
  ...init,
  headers: {
    apikey: ANON,
    Authorization: `Bearer ${token || ANON}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
    ...(init.headers || {}),
  },
});

test('RLS: users cannot read/update/delete each other\'s entries; anon cannot read', {
  skip: configured ? false : 'RLS_TEST_* env not set',
}, async () => {
  const a = await signIn(A_EMAIL, A_PASS);
  const b = await signIn(B_EMAIL, B_PASS);
  const entryId = 'rls_test_' + Date.now();
  try {
    const insert = await rest(b.token, 'time_entries', {
      method: 'POST',
      body: JSON.stringify({
        id: entryId, user_id: b.id, date: '2026-01-04', hours: 9,
        start_time: '09:00', end_time: '18:00', note: 'rls-test', mode: 'range', location: 'office',
      }),
    });
    assert.ok(insert.status < 300, `B insert failed: ${insert.status}`);

    // A cannot read B's entry
    const readAsA = await (await rest(a.token, `time_entries?id=eq.${entryId}&select=id`)).json();
    assert.deepEqual(readAsA, [], 'A could read B\'s entry');

    // Anonymous cannot read it
    const readAnon = await rest(null, `time_entries?id=eq.${entryId}&select=id`);
    const anonBody = await readAnon.json().catch(() => []);
    assert.ok(!Array.isArray(anonBody) || anonBody.length === 0, 'anon could read entry');

    // A cannot update it (0 rows affected or rejected)
    const upd = await rest(a.token, `time_entries?id=eq.${entryId}`, {
      method: 'PATCH', body: JSON.stringify({ hours: 1 }),
    });
    const updBody = await upd.json().catch(() => []);
    assert.ok(upd.status >= 400 || (Array.isArray(updBody) && updBody.length === 0),
      'A could update B\'s entry');

    // A cannot insert an entry owned by B
    const forge = await rest(a.token, 'time_entries', {
      method: 'POST',
      body: JSON.stringify({
        id: entryId + '_forge', user_id: b.id, date: '2026-01-04', hours: 9, mode: 'hours', location: 'office',
      }),
    });
    assert.ok(forge.status >= 400, 'A could insert an entry as B');

    // A cannot delete it; B still sees it afterwards
    await rest(a.token, `time_entries?id=eq.${entryId}`, { method: 'DELETE' });
    const stillThere = await (await rest(b.token, `time_entries?id=eq.${entryId}&select=id,hours`)).json();
    assert.equal(stillThere.length, 1, 'B\'s entry was deleted by A');
    assert.equal(Number(stillThere[0].hours), 9, 'B\'s entry was modified by A');
  } finally {
    await rest(b.token, `time_entries?id=eq.${entryId}`, { method: 'DELETE' }).catch(() => {});
  }
});
