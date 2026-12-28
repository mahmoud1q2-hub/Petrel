import { useEffect, useId, useMemo, useState } from 'react';
import { fmtDay } from '../lib/format.js';

const useMounted = () => {
  const [on, setOn] = useState(false);
  useEffect(() => { const r = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(r); }, []);
  return on;
};

const W = 640, H = 230, PAD = { l: 34, r: 14, t: 14, b: 28 };

/** Smooth area chart. points: [{ day: 'YYYY-MM-DD', value }] */
export function AreaChart({ points }) {
  const gid = useId().replace(/:/g, '');
  const [hover, setHover] = useState(null);

  const geo = useMemo(() => {
    if (points.length < 2) return null;
    const vals = points.map((p) => p.value);
    const lo = Math.max(0, Math.floor((Math.min(...vals) - 5) / 5) * 5);
    let hi = Math.min(100, Math.ceil((Math.max(...vals) + 5) / 5) * 5);
    if (hi - lo < 10) hi = Math.min(100, lo + 10);
    const x = (i) => PAD.l + (i * (W - PAD.l - PAD.r)) / (points.length - 1);
    const y = (v) => PAD.t + ((hi - v) / (hi - lo)) * (H - PAD.t - PAD.b);
    let line = `M ${x(0)} ${y(vals[0])}`;
    for (let i = 1; i < vals.length; i++) {
      const mx = (x(i - 1) + x(i)) / 2;
      line += ` C ${mx} ${y(vals[i - 1])}, ${mx} ${y(vals[i])}, ${x(i)} ${y(vals[i])}`;
    }
    const bottom = H - PAD.b;
    const area = `${line} L ${x(vals.length - 1)} ${bottom} L ${x(0)} ${bottom} Z`;
    const ticks = [0, 1, 2, 3].map((k) => Math.round(lo + ((hi - lo) * k) / 3));
    return { x, y, line, area, ticks };
  }, [points]);

  if (!geo) return <p className="empty">Not enough history yet. Health scores appear here as they are recorded.</p>;

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    points.forEach((_, i) => { if (Math.abs(geo.x(i) - px) < Math.abs(geo.x(best) - px)) best = i; });
    setHover(best);
  };
  const h = hover == null ? null : points[hover];
  const tipX = h ? Math.min(Math.max(geo.x(hover), 70), W - 70) : 0;

  return (
    <svg className="area" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Fleet health over the last ${points.length} days, from ${points[0].value} to ${points[points.length - 1].value}`}
      onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <defs>
        <linearGradient id={`g${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--teal)" stopOpacity=".38" />
          <stop offset="100%" stopColor="var(--teal)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {geo.ticks.map((t) => (
        <g key={t}>
          <line x1={PAD.l} x2={W - PAD.r} y1={geo.y(t)} y2={geo.y(t)} className="grid-line" />
          <text x={PAD.l - 8} y={geo.y(t) + 4} textAnchor="end" className="axis">{t}</text>
        </g>
      ))}
      <path d={geo.area} fill={`url(#g${gid})`} className="area-fill" />
      <path d={geo.line} className="area-line" pathLength="1" />
      {[0, Math.floor((points.length - 1) / 2), points.length - 1].map((i) => (
        <text key={i} x={geo.x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'} className="axis">
          {fmtDay(points[i].day)}
        </text>
      ))}
      {h && (
        <g pointerEvents="none">
          <line x1={geo.x(hover)} x2={geo.x(hover)} y1={PAD.t} y2={H - PAD.b} className="hover-line" />
          <circle cx={geo.x(hover)} cy={geo.y(h.value)} r="5" className="hover-dot" />
          <g transform={`translate(${tipX - 46} ${Math.max(geo.y(h.value) - 46, 2)})`}>
            <rect width="92" height="36" rx="8" className="tip" />
            <text x="46" y="15" textAnchor="middle" className="tip-day">{fmtDay(h.day)}</text>
            <text x="46" y="30" textAnchor="middle" className="tip-val">{h.value}%</text>
          </g>
        </g>
      )}
    </svg>
  );
}

/** Donut with legend. segments: [{ label, value, color }] */
export function Donut({ segments, total }) {
  const on = useMounted();
  const R = 62, C = 2 * Math.PI * R;
  const sum = segments.reduce((a, s) => a + s.value, 0) || 1;
  const visible = segments.filter((s) => s.value > 0).length;
  let offset = 0;
  return (
    <div className="donut-wrap">
      <svg className="donut" viewBox="0 0 180 180" role="img"
        aria-label={segments.map((s) => `${s.value} ${s.label}`).join(', ')}>
        <circle cx="90" cy="90" r={R} className="donut-track" />
        {segments.map((s) => {
          const len = (s.value / sum) * C;
          const dash = on ? Math.max(len - (visible > 1 ? 3 : 0), 0) : 0;
          const el = (
            <circle key={s.label} cx="90" cy="90" r={R} className="donut-seg" stroke={s.color}
              strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-offset} transform="rotate(-90 90 90)" />
          );
          offset += len;
          return el;
        })}
        <text x="90" y="92" textAnchor="middle" className="donut-num">{total}</text>
        <text x="90" y="110" textAnchor="middle" className="donut-cap">ASSETS</text>
      </svg>
      <ul className="legend">
        {segments.map((s) => (
          <li key={s.label}><i style={{ background: s.color }} />{s.label}<b>{s.value}</b></li>
        ))}
      </ul>
    </div>
  );
}

/** Vertical bars. items: [{ label, value, color }] */
export function BarChart({ items }) {
  const on = useMounted();
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="bars" role="img" aria-label={items.map((i) => `${i.label} ${i.value}`).join(', ')}>
      {items.map((i) => (
        <div className="bar-col" key={i.label}>
          <span className="bar-val">{i.value}</span>
          <div className="bar-track">
            <i style={{ height: on ? `${(i.value / max) * 100}%` : '0%', background: i.color }} />
          </div>
          <span className="bar-label">{i.label}</span>
        </div>
      ))}
    </div>
  );
}
