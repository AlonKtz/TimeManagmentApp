import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSelectQuery, validateBody, validateConflictColumns, validateDeleteList } from '../src/lib/restQuery.js';

const userId = '7db980ab-74d2-4e52-8f3a-129a91e7bcd2';

test('builds safe typed PostgREST filters and encodes them as URL parameters', () => {
  const query = buildSelectQuery('time_entries', {
    select: 'user_id,date,hours,note,mode',
    user_id: { in: [userId] },
    date: [{ gte: '2026-10-01' }, { lte: '2026-10-08' }],
    order: 'date.desc,created_at.desc',
  });
  const params = new URLSearchParams(query);
  assert.equal(params.get('user_id'), `in.(${userId})`);
  assert.deepEqual(params.getAll('date'), ['gte.2026-10-01', 'lte.2026-10-08']);
  assert.equal(params.get('order'), 'date.desc,created_at.desc');
});

test('rejects SQL/PostgREST injection through table, column, selection, or order', () => {
  assert.throws(() => buildSelectQuery('time_entries;drop table profiles', {}), /Unsupported table/);
  assert.throws(() => buildSelectQuery('profiles', { 'id) or (1=1': { eq: userId } }), /Unsupported column/);
  assert.throws(() => buildSelectQuery('profiles', { select: 'id,secret' }), /Unsupported column/);
  assert.throws(() => buildSelectQuery('profiles', { order: 'id.desc;drop table profiles' }), /Invalid order/);
});

test('rejects malformed identifiers and filters before sending requests', () => {
  assert.throws(() => buildSelectQuery('profiles', { id: { eq: `${userId},or(id.eq.${userId})` } }), /UUID/);
  assert.throws(() => buildSelectQuery('time_entries', { user_id: { in: [userId, 'x) or 1=1--'] } }), /UUID/);
  assert.throws(() => buildSelectQuery('time_entries', { date: { gte: '2026-01-01&or=1.eq.1' } }), /date/);
  assert.throws(() => buildSelectQuery('profiles', { role: { eq: 'admin' } }), /Filters are not allowed/);
});

test('constrains write columns and upsert conflict targets', () => {
  assert.doesNotThrow(() => validateBody('profiles', { punch_state: null }));
  assert.doesNotThrow(() => validateBody('time_entries', [{ id: 'e_123_ab12', hours: 8 }, { id: 'e_124_ab12', hours: 7 }]));
  assert.throws(() => validateBody('time_entries', [{ id: 'e_123_ab12' }, { role: 'admin' }]), /body column/);
  assert.doesNotThrow(() => validateBody('profiles', { job_percent: 80, custom_daily_hours: null }));
  assert.doesNotThrow(() => validateBody('profiles', { work_mode: 'hourly' }));
  assert.throws(() => validateBody('profiles', { role: 'admin' }), /body column/);
  assert.throws(() => validateBody('profiles', { salary_type: 'hourly' }), /body column/);
  assert.throws(() => validateBody('profiles', { role: 'admin', 'id) or (true': userId }), /body column/);
  assert.equal(validateConflictColumns('time_entries', 'id'), 'id');
  assert.throws(() => validateConflictColumns('time_entries', 'id),select=*'), /conflict column/);
});

test('delete-in protects ID and date list filters', () => {
  assert.equal(validateDeleteList('time_entries', 'id', [userId]), `in.(${userId})`);
  assert.equal(validateDeleteList('day_overrides', 'date', ['2026-10-08']), 'in.(2026-10-08)');
  assert.equal(buildSelectQuery('time_entries', { id: { eq: 'e_1791450220123_ab123' } }), 'id=eq.e_1791450220123_ab123');
  assert.equal(buildSelectQuery('time_entries', { id: { eq: 'dayoff_2026-10-08_7db980' } }), 'id=eq.dayoff_2026-10-08_7db980');
  assert.throws(() => validateDeleteList('day_overrides', 'date', ['2026-10-08),or(true,true']), /date/);
  assert.throws(() => buildSelectQuery('time_entries', { id: { eq: 'x) or id.eq.anything' } }), /entry ID/);
});

test('hourly tables allow only own supported columns and date queries', () => {
  assert.equal(buildSelectQuery('hourly_shifts', {
    user_id: { eq: userId }, shift_date: [{ gte: '2026-12-01' }, { lte: '2026-12-31' }],
    order: 'shift_date.desc',
  }).includes('shift_date=gte.2026-12-01'), true);
  assert.doesNotThrow(() => validateBody('hourly_configs', {
    user_id: userId, shift_definitions: [], service_types: [], patient_bonus_rules: [],
    monthly_goal_workdays: 22, monthly_bonus_reward: 4000, bonus_tiers: [], updated_at: '2026-12-30T00:00:00.000Z',
  }));
  assert.doesNotThrow(() => validateBody('hourly_shifts', {
    user_id: userId, shift_date: '2026-12-30', service_type: 'type1', workday_units: 1.5,
    patient_count: 12, patient_reward: 240,
  }));
  assert.throws(() => validateBody('hourly_configs', { user_id: userId, role: 'admin' }), /body column/);
});
