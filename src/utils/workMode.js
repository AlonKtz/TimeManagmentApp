export const WORK_MODES = Object.freeze({ MONTHLY: 'monthly', HOURLY: 'hourly' });

export function normalizeWorkMode(value) {
  return value === WORK_MODES.HOURLY ? WORK_MODES.HOURLY : WORK_MODES.MONTHLY;
}

export function isHourlyWorker(user) {
  return normalizeWorkMode(user?.workMode ?? user?.work_mode) === WORK_MODES.HOURLY;
}
