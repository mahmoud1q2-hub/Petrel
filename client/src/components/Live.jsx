import { useEffect, useRef, useState } from 'react';

const ICONS = {
  pulse: 'M3 12h4l2-6 4 12 2-6h6',
  clipboard: 'M9 4h6v3H9z M7 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-1 M8 12h8 M8 16h5',
  sparkles: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  alert: 'M12 3l10 18H2z M12 10v5 M12 18v.01',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  refresh: 'M20 11a8 8 0 0 0-14.5-4.5L4 8 M4 4v4h4 M4 13a8 8 0 0 0 14.5 4.5L20 16 M20 20v-4h-4',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M12 8v5 M12 16v.01',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M9 13h6 M9 17h6',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M3 10h18 M8 3v4 M16 3v4',
  play: 'M7 4l13 8-13 8z',
  check: 'M5 12l5 5 9-10',
};

export function Icon({ name, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Animates a number from its previous value to the new one. */
export function useCountUp(target, duration = 900) {
  const [val, setVal] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced()) { setVal(target); from.current = target; return undefined; }
    const start = performance.now();
    const a = from.current;
    let raf;
    const tick = (t) => {
      const p = Math.min(1, (t - start) / duration);
      const v = a + (target - a) * (1 - Math.pow(1 - p, 3));
      from.current = v;
      setVal(v);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return val;
}

export function CountUp({ value, suffix = '', pad = 0 }) {
  const n = useCountUp(Number(value) || 0);
  return <>{String(Math.round(n)).padStart(pad, '0')}{suffix}</>;
}

/** Pulsing "Live" pill. Shows how long ago the data was refreshed. */
export function LiveBadge({ updatedAt, connected }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(t); }, []);
  const secs = updatedAt ? Math.max(0, Math.round((Date.now() - updatedAt.getTime()) / 1000)) : null;
  const text = secs == null ? 'Connecting…' : secs < 10 ? 'Live · just updated' : `Live · updated ${secs < 60 ? `${secs} s` : `${Math.round(secs / 60)} min`} ago`;
  if (connected === false) return <span className="live off"><i className="dot" />Reconnecting…</span>;
  return <span className="live"><i className="dot" />{text}</span>;
}

export function Meter({ value, max = 100, color = 'var(--teal)' }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const r = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(r); }, []);
  const pct = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  return <div className="meter"><i style={{ width: on ? `${pct}%` : 0, background: color }} /></div>;
}
