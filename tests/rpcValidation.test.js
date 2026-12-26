import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRpcArgs } from '../src/lib/rpcValidation.js';

const userId = '7db980ab-74d2-4e52-8f3a-129a91e7bcd2';

test('admin role RPC can demote users but never create another admin', () => {
  assert.doesNotThrow(() => validateRpcArgs('admin_set_user_role', { p_user_id: userId, p_role: 'user' }));
  assert.throws(
    () => validateRpcArgs('admin_set_user_role', { p_user_id: userId, p_role: 'admin' }),
    /Invalid RPC arguments/,
  );
  assert.throws(
    () => validateRpcArgs('admin_set_user_role', { p_user_id: userId, p_role: 'employee' }),
    /Invalid RPC arguments/,
  );
  assert.throws(
    () => validateRpcArgs('admin_set_user_role', { p_user_id: 'not-a-uuid', p_role: 'user' }),
    /Invalid RPC arguments/,
  );
});
