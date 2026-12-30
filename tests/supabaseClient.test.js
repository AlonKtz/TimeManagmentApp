import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRpcArgs } from '../src/lib/rpcValidation.js';

const { default: sb } = await import('../src/lib/supabase.js');

test('selectAll paginates large reads with bounded range requests', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; sb._clearReadCache(); });
  const ranges = [];
  globalThis.fetch = async (_url, options) => {
    const range = options.headers.Range;
    ranges.push(range);
    const from = Number(range.split('-')[0]);
    const rows = from === 0 ? Array.from({ length: 2 }, (_, i) => ({ id: i + 1 })) : [];
    return new Response(JSON.stringify(rows), { status: 200 });
  };
  const rows = await sb.selectAll('time_entries', { order: 'date.desc' }, 2);
  assert.equal(rows.length, 2);
  assert.deepEqual(ranges, ['0-1', '2-3']);
});

test('identical simultaneous reads share one HTTP request', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; sb._clearReadCache(); });
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return new Response('[{"id":"same"}]', { status: 200 });
  };
  const [a, b] = await Promise.all([
    sb.select('time_entries', { order: 'date.desc' }, { noCache: false }),
    sb.select('time_entries', { order: 'date.desc' }, { noCache: false }),
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(a, b);
  a[0].id = 'mutated';
  assert.equal(b[0].id, 'same');
});

test('simultaneous entry batches are sent as bounded bulk upserts', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; sb._clearReadCache(); });
  const bodies = [];
  globalThis.fetch = async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return new Response('[]', { status: 200 });
  };
  const batches = Array.from({ length: 4 }, (_, index) => [{ id: `e_${100 + index}_ab12`, hours: 8 }]);
  await Promise.all(batches.map((batch) => sb.upsert('time_entries', batch, 'id')));
  assert.equal(bodies.length, 4);
  assert.ok(bodies.every((body) => Array.isArray(body) && body.length === 1));
});

test('network timeout returns a bounded, user-safe error', async (t) => {
  const originalFetch = globalThis.fetch;
  const timeout = sb._requestTimeoutMs;
  t.after(() => { globalThis.fetch = originalFetch; sb._requestTimeoutMs = timeout; });
  sb._requestTimeoutMs = 10;
  globalThis.fetch = (_url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
  });
  await assert.rejects(sb.select('time_entries'), /Request timed out/);
});

test('client error telemetry accepts only the minimal allowlisted fields', () => {
  assert.doesNotThrow(() => validateRpcArgs('log_client_error', {
    p_operation: 'select time_entries', p_kind: 'timeout', p_status: null,
  }));
  assert.throws(() => validateRpcArgs('log_client_error', {
    p_operation: 'select time_entries?email=private', p_kind: 'timeout', p_status: null,
  }), /Invalid RPC arguments/);
  assert.throws(() => validateRpcArgs('log_client_error', {
    p_operation: 'select', p_kind: 'network', p_status: 200, p_message: 'sensitive',
  }), /Invalid RPC arguments/);
});
