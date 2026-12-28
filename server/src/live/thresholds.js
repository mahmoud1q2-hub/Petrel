// Pure rules for turning one sensor reading into an alert decision. No database access, so they are easy to test.

/** Which limit (if any) does this value break? Limits may be null. */
export function breach(th, value) {
  if (!th) return null;
  const n = (x) => (x === null || x === undefined ? null : Number(x));
  const ch = n(th.critical_high), cl = n(th.critical_low), wh = n(th.warning_high), wl = n(th.warning_low);
  if (ch !== null && value >= ch) return { level: 'critical', direction: 'above_high', limit: ch };
  if (cl !== null && value <= cl) return { level: 'critical', direction: 'below_low', limit: cl };
  if (wh !== null && value >= wh) return { level: 'warning', direction: 'above_high', limit: wh };
  if (wl !== null && value <= wl) return { level: 'warning', direction: 'below_low', limit: wl };
  return null;
}

/**
 * state = { critical: boolean, warning: boolean } for alerts already open on this sensor.
 * Returns what to do with a reading: open a new alert, resolve open ones, or nothing.
 * - one open alert per sensor and level: a sensor stuck above its limit does not create an alert per reading
 * - a warning that turns critical opens a new (critical) alert
 * - when the value is back inside all limits, open alerts are resolved
 */
export function decide(state, found) {
  if (!found) return { open: null, resolve: state.critical || state.warning };
  if (found.level === 'critical') return { open: state.critical ? null : found, resolve: false };
  return { open: state.critical || state.warning ? null : found, resolve: false };
}
