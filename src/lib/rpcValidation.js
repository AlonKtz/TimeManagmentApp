const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateRpcArgs(fn, args) {
  if (fn === 'email_exists') {
    if (!args || Object.keys(args).some((key) => key !== 'p_email') || typeof args.p_email !== 'string') {
      throw new TypeError('Invalid RPC arguments');
    }
  } else if (fn === 'admin_set_user_role') {
    // The founder is the only administrator. This RPC may demote another
    // account to user, but must never grant a second admin role.
    if (!args || Object.keys(args).length !== 2 || !UUID.test(args.p_user_id || '') || args.p_role !== 'user') {
      throw new TypeError('Invalid RPC arguments');
    }
  } else if (fn === 'touch_last_active') {
    if (!args || Object.keys(args).length !== 0) throw new TypeError('Invalid RPC arguments');
  } else {
    throw new TypeError(`Unsupported RPC: ${fn}`);
  }
}
