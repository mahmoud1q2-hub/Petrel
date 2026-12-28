import { useEffect } from 'react';

export function StatCard({ title, value, caption }) {
  return (
    <section className="card stat">
      <h2>{title}</h2>
      <div className="num">{value}</div>
      <p>{caption}</p>
    </section>
  );
}

/** Grid table in the Petrel style. columns: [{ key, label, width, render }] */
export function DataTable({ columns, rows, rowKey, onRowClick, empty = 'Nothing here yet.' }) {
  const cols = columns.map((c) => c.width || 'minmax(0, 1fr)').join(' ');
  return (
    <div className="scroll-x">
      <div className="tbl" role="table" style={{ '--cols': cols }}>
        <div className="tr th" role="row">
          {columns.map((c) => <div key={c.key} role="columnheader">{c.label}</div>)}
        </div>
        {rows.length === 0 && <div className="empty">{empty}</div>}
        {rows.map((row) => (
          <div
            key={row[rowKey]} role="row"
            className={`tr td-row${onRowClick ? ' click' : ''}`}
            onClick={onRowClick ? () => onRowClick(row) : undefined}
          >
            {columns.map((c, i) => (
              <div key={c.key} role="cell" className={`cell${i === 0 ? ' td-strong' : ''}`}>
                {c.render ? c.render(row) : row[c.key] ?? '—'}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export const Pill = ({ tone = 'mute', children }) => <span className={`pill ${tone}`}>{children}</span>;

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} style={wide ? { width: 'min(980px, 100%)' } : undefined}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export const Field = ({ label, full, children }) => (
  <div className={`field${full ? ' full' : ''}`}><label><span>{label}</span>{children}</label></div>
);
