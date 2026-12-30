const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateRpcArgs(fn, args) {
  if (fn === 'admin_set_user_role') {
    // The founder is the only administrator. This RPC may demote another
    // account to user, but must never grant a second admin role.
    if (!args || Object.keys(args).length !== 2 || !UUID.test(args.p_user_id || '') || args.p_role !== 'user') {
      throw new TypeError('Invalid RPC arguments');
    }
  } else if (fn === 'touch_last_active') {
    if (!args || Object.keys(args).length !== 0) throw new TypeError('Invalid RPC arguments');
  } else if (fn === 'log_client_error') {
    if (!args || Object.keys(args).length !== 3 ||
        typeof args.p_operation !== 'string' || !/^[a-z0-9_. -]{1,48}$/i.test(args.p_operation) ||
        !['http', 'network', 'timeout'].includes(args.p_kind) ||
        !(args.p_status === null || (Number.isInteger(args.p_status) && args.p_status >= 400 && args.p_status <= 599))) {
      throw new TypeError('Invalid RPC arguments');
    }
  } else {
    throw new TypeError(`Unsupported RPC: ${fn}`);
  }
}
