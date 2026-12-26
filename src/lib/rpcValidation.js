const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateRpcArgs(fn, args) {
  if (fn === 'email_exists') {
    if (!args || Object.keys(args).some((key) => key !== 'p_email') || typeof args.p_email !== 'string') {
      throw new TypeError('Invalid RPC arguments');
    }
  } else if (fn === 'admin_set_user_role') {
    // Keep the existing app's role names until the team-role migration is
    // introduced; current profile rows use `admin` and `user`.
    if (!args || Object.keys(args).length !== 2 || !UUID.test(args.p_user_id || '') || !['admin', 'user'].includes(args.p_role)) {
      throw new TypeError('Invalid RPC arguments');
    }
  } else if (fn === 'touch_last_active') {
    if (!args || Object.keys(args).length !== 0) throw new TypeError('Invalid RPC arguments');
  } else {
    throw new TypeError(`Unsupported RPC: ${fn}`);
  }
}
