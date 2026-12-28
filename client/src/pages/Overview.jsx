import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { ago, cap, describeAlert, dueLabel, fmtDay, greeting, firstNameOf } from '../lib/format.js';
import { pct } from '../lib/labels.js';
import { AreaChart, BarChart, Donut } from '../components/charts.jsx';
import { CountUp, Icon, LiveBadge, Meter } from '../components/Live.jsx';
import { Pill } from '../components/ui.jsx';
import WorkOrderTable from '../components/WorkOrderTable.jsx';
import ImportAssetsDialog from '../components/ImportAssetsDialog.jsx';
import { useDebounced, useLiveStream } from '../lib/live.js';
import { useLoad } from './useLoad.js';

const sevTone = (s) => ({ low: 'ok', medium: 'warn', high: 'bad', critical: 'bad' }[s] || 'mute');
const riskColor = (s) => ({ low: 'var(--ok)', medium: 'var(--warn)', high: 'var(--danger)', critical: 'var(--danger)' }[s]);
const rise = (n) => ({ animationDelay: `${n * 70}ms` });

function Stat({ title, icon, tone, children, caption, delay }) {
  return (
    <section className="card stat rise" style={rise(delay)}>
      <div className="stat-head">
        <h2>{title}</h2>
        <span className={`chip ${tone}`}><Icon name={icon} /></span>
      </div>
      <div className="num">{children}</div>
      {caption}
    </section>
  );
}

function CardHead({ title, sub, action }) {
  return (
    <div className="card-head">
      <div><h2 className="title">{title}</h2>{sub && <p className="sub">{sub}</p>}</div>
      {action}
    </div>
  );
}

export default function Overview() {
  const { user } = useAuth();
  const { data, error, updatedAt, reload, refresh } = useLoad(() => api.get('/dashboard/manager'), [], { every: 30000 });
  // new readings, alerts and AI results arrive over the live stream: refresh shortly after, quietly
  const refreshSoon = useDebounced(refresh, 2500);
  const connected = useLiveStream((ev) => { if (['readings', 'alert', 'inference'].includes(ev.type)) refreshSoon(); });
  const [dialog, setDialog] = useState(null); // null | { file: File | null }
  const [over, setOver] = useState(false);
  const [dlError, setDlError] = useState('');
  const [scanBusy, setScanBusy] = useState(false);
  const [scanNote, setScanNote] = useState('');
  const fileInput = useRef(null);

  const openImport = (file = null) => setDialog({ file });

  const runScan = async () => {
    setScanBusy(true); setScanNote(''); setDlError('');
    try {
      const r = await api.post('/ai/scan', {});
      const skipped = r.skipped.length ? ` ${r.skipped.length} skipped for missing sensor readings.` : '';
      setScanNote(r.note || `AI scan finished: ${r.scanned} assets scored, ${r.alerts} alerts.${skipped}`);
      reload();
    } catch (e) { setDlError(e.message); } finally { setScanBusy(false); }
  };
  const d = data;

  const statusBars = d && [
    ['Review', ['open'], 'var(--blue)'],
    ['Scheduled', ['assigned'], 'var(--violet)'],
    ['In progress', ['in_progress'], 'var(--teal)'],
    ['On hold', ['on_hold'], 'var(--warn)'],
    ['Done', ['completed', 'closed'], 'var(--ok)'],
  ].map(([label, keys, color]) => ({
    label, color, value: d.workOrdersByStatus.filter((r) => keys.includes(r.status)).reduce((n, r) => n + r.count, 0),
  }));

  return (
    <>
      <div className="page-head rise">
        <div>
          <p className="eyebrow">{greeting()}, {firstNameOf(user.name)}</p>
          <h1>Operations at a glance.</h1>
          <p className="lede">Keep every asset performing. Here’s what needs your attention.</p>
        </div>
        <div className="head-actions">
          <LiveBadge updatedAt={updatedAt} connected={connected} />
          <button className="btn ghost" onClick={reload}><Icon name="refresh" size={16} /> Refresh</button>
          <button className="btn violet" disabled={scanBusy} onClick={runScan}><Icon name="sparkles" size={16} /> {scanBusy ? 'Scanning…' : 'Run AI scan'}</button>
          <button className="btn" onClick={() => openImport()}><Icon name="upload" size={16} /> Import assets</button>
        </div>
      </div>

      {error && <p className="msg-err" role="alert">{error}</p>}
      {dlError && <p className="msg-err" role="alert">{dlError}</p>}
      {scanNote && <p className="msg-ok" role="status">{scanNote} <Link className="more" to="/predictions">See results →</Link></p>}

      {d && (
        <>
          <div className="stats">
            <Stat title="Asset health" icon="pulse" tone="teal" delay={1}
              caption={<><Meter value={d.assetHealth ?? 0} color={d.assetHealth >= 80 ? 'var(--teal)' : d.assetHealth >= 60 ? 'var(--warn)' : 'var(--danger)'} /><p>Across {d.monitoredAssets} monitored assets</p></>}>
              {d.assetHealth == null ? '—' : <CountUp value={d.assetHealth} suffix="%" />}
            </Stat>
            <Stat title="Open work orders" icon="clipboard" tone="blue" delay={2}
              caption={<p>{d.scheduledToday} scheduled for today{d.overdueWorkOrders > 0 && <span className="flag"> · {d.overdueWorkOrders} overdue</span>}</p>}>
              <CountUp value={d.openWorkOrders} />
            </Stat>
            <Stat title="AI predictions" icon="sparkles" tone="violet" delay={3}
              caption={<p>{d.aiPredictions ? 'Review recommended' : 'Nothing to review'}{d.highRiskAssets > 0 && <span className="flag"> · {d.highRiskAssets} high-risk assets</span>}</p>}>
              <CountUp value={d.aiPredictions} pad={2} />
            </Stat>
          </div>

          <section className="card import-card rise" style={rise(4)}>
            <div className="import-copy">
              <span className="chip teal"><Icon name="upload" /></span>
              <div>
                <h2 className="title">Add every machine in one go</h2>
                <p className="sub">Upload one Excel or CSV file with all your assets. Each row is checked and you see a preview before anything is saved.</p>
                <button className="link-btn" onClick={() => download('/assets/import/template', 'petrel-assets-template.xlsx').catch((e) => setDlError(e.message))}>
                  Download the Excel template
                </button>
              </div>
            </div>
            <div
              className={`drop${over ? ' over' : ''}`} role="button" tabIndex={0}
              onClick={() => fileInput.current.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current.click()}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files[0]) openImport(e.dataTransfer.files[0]); }}
            >
              <Icon name="file" size={26} />
              <strong>Drop your Excel file here</strong>
              <span>or click to browse (.xlsx, .xls, .csv)</span>
              <input ref={fileInput} type="file" accept=".xlsx,.xls,.csv" hidden
                onChange={(e) => { if (e.target.files[0]) openImport(e.target.files[0]); e.target.value = ''; }} />
            </div>
          </section>

          <div className="grid g-trend">
            <section className="card rise" style={rise(5)}>
              <CardHead title="Fleet health trend" sub="Average asset health score across the last 14 days"
                action={<span className="tag"><Icon name="pulse" size={14} /> {d.healthDistribution.good} assets nominal</span>} />
              <AreaChart points={d.healthTrend} />
            </section>
            <section className="card rise" style={rise(6)}>
              <CardHead title="Health distribution" sub="Latest score per asset" />
              <Donut total={d.monitoredAssets} segments={[
                { label: 'Good', value: d.healthDistribution.good, color: 'var(--teal)' },
                { label: 'Warning', value: d.healthDistribution.warning, color: 'var(--warn)' },
                { label: 'Critical', value: d.healthDistribution.critical, color: 'var(--rose)' },
              ]} />
            </section>
          </div>

          <div className="grid g-orders">
            <section className="card rise" style={rise(7)}>
              <CardHead title="Work orders by status" sub="All open and closed orders" />
              <BarChart items={statusBars} />
            </section>
            <section className="card rise" style={rise(8)}>
              <CardHead title="Critical assets" sub="Highest AI risk scores in the fleet"
                action={<Link className="more" to="/predictions">AI console →</Link>} />
              {d.criticalAssets.length === 0 && <p className="empty">No risk scores yet.</p>}
              <ul className="rows">
                {d.criticalAssets.map((a) => (
                  <li key={a.asset_id} className="row-item">
                    <div className="grow"><strong>{a.asset}</strong><small>{a.location || '—'}</small></div>
                    <div className="risk">
                      <Pill tone={sevTone(a.severity)}>{cap(a.severity)} · {Math.round(a.score)}</Pill>
                      <Meter value={a.score} color={riskColor(a.severity)} />
                    </div>
                    <div className="right"><strong>{a.failure_probability == null ? '—' : pct(a.failure_probability)}</strong><small>{a.predicted_failure_date ? fmtDay(a.predicted_failure_date) : 'No date'}</small></div>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section className="card rise" style={rise(9)}>
            <h2 className="title" style={{ marginBottom: 28 }}>Priority work orders</h2>
            <WorkOrderTable rows={d.priorityWorkOrders} empty="No open work orders." />
          </section>

          <div className="grid g-three">
            <section className="card rise" style={rise(10)}>
              <CardHead title="Live alert stream" sub="Open alerts first, then the ones that cleared in the last 24 hours"
                action={d.openAlerts > 0 && <span className="tag bad">{d.openAlerts} open · {d.criticalAlerts} critical</span>} />
              {d.alerts.length === 0 && <p className="empty">No open alerts. All sensors are within limits.</p>}
              <ul className="rows">
                {d.alerts.map((a) => (
                  <li key={a.alert_id} className="row-item" style={a.status === 'resolved' ? { opacity: 0.6 } : undefined}>
                    <span className={`chip ${a.alert_level === 'critical' ? 'rose' : 'amber'}`}><Icon name="alert" size={16} /></span>
                    <div className="grow"><strong>{a.asset}</strong>
                      <small>{describeAlert(a)}</small></div>
                    <div className="right"><Pill tone={a.alert_level === 'critical' ? 'bad' : 'warn'}>{cap(a.alert_level)}</Pill><small>{a.status === 'resolved' ? 'Cleared · ' : ''}{ago(a.created_at)}</small></div>
                  </li>
                ))}
              </ul>
            </section>

            <section className="card rise" style={rise(11)}>
              <CardHead title="Spare parts at risk" sub="At or below the reorder point"
                action={d.lowStockItems > 0 && <span className="tag warn">{d.lowStockItems} low</span>} />
              {d.sparePartsAtRisk.length === 0 && <p className="empty">Stock levels are healthy.</p>}
              <ul className="rows">
                {d.sparePartsAtRisk.map((p) => (
                  <li key={`${p.name}-${p.location}`} className="row-item stack">
                    <div className="line"><strong className="grow">{p.name}</strong>
                      <Pill tone={p.current_stock === 0 ? 'bad' : 'warn'}>{p.current_stock === 0 ? 'Out of stock' : 'Low'}</Pill></div>
                    <div className="line"><small className="grow">{p.location}</small><small>{p.current_stock} / {p.reorder_point}</small></div>
                    <Meter value={p.current_stock} max={p.reorder_point} color={p.current_stock === 0 ? 'var(--danger)' : 'var(--warn)'} />
                  </li>
                ))}
              </ul>
            </section>

            <section className="card rise" style={rise(12)}>
              <CardHead title="Preventive work due" sub="Next 14 days" />
              {d.pmDue.length === 0 && <p className="empty">Nothing is due in the next two weeks.</p>}
              <ul className="rows">
                {d.pmDue.map((p) => (
                  <li key={p.pm_schedule_id} className="row-item">
                    <span className={`chip ${p.overdue ? 'rose' : 'blue'}`}><Icon name="calendar" size={16} /></span>
                    <div className="grow"><strong>{p.title}</strong><small>{p.asset}</small></div>
                    <div className="right"><span className={p.overdue ? 'flag' : ''}>{dueLabel(p.next_due_date)}</span><small>{fmtDay(p.next_due_date)}</small></div>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
      <p className="foot-note">Workspace access is managed by your administrator.</p>

      {dialog && (
        <ImportAssetsDialog initialFile={dialog.file} onClose={() => setDialog(null)} onDone={reload} />
      )}
    </>
  );
}
