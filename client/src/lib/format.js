const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// 'YYYY-MM-DD' -> '5 Dec' (no timezone conversion)
export function fmtDay(s) {
  if (!s) return '—';
  const [, m, d] = String(s).slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

const parseLocal = (s) => new Date(String(s).replace(' ', 'T'));

export function ago(s) {
  const mins = Math.floor((Date.now() - parseLocal(s).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

// days from today to a 'YYYY-MM-DD' date
export function daysUntil(s) {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  const target = new Date(y, m - 1, d).getTime();
  const t = new Date();
  return Math.round((target - new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()) / 86400000);
}

export function dueLabel(s) {
  const n = daysUntil(s);
  if (n < 0) return `${-n} d overdue`;
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  return `in ${n} d`;
}

export const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

export const initials = (name = '') => name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
export const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1);
export const firstNameOf = (full = '') => full.split(' ')[0];

// Timestamps that the server stores in UTC ('YYYY-MM-DD HH:MM:SS')
export function agoUtc(s) {
  const t = new Date(`${String(s).replace(' ', 'T')}Z`).getTime();
  const mins = Math.floor((Date.now() - t) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

// "Vibration 12.3 mm/s, above the critical limit (11)"
export function describeAlert(a) {
  const dir = a.breach_direction === 'below_low' ? 'below' : 'above';
  const num = (v) => Math.round(Number(v) * 100) / 100;
  return `${cap(a.sensor_type)} ${num(a.reading)}${a.unit ? ` ${a.unit}` : ''}, ${dir} the ${a.alert_level} limit (${num(a.threshold_value)})`;
}
