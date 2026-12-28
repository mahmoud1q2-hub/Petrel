import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, isManager } from '../lib/auth.jsx';
import { cap, describeAlert } from '../lib/format.js';
import { AI_TYPE_LABEL } from '../lib/labels.js';
import { useDebounced, useLiveStream } from '../lib/live.js';
import { DataTable, Pill } from '../components/ui.jsx';
import { CountUp, Icon, LiveBadge } from '../components/Live.jsx';
import { useLoad } from './useLoad.js';

const COND = {
  critical: ['bad', 'Critical'], warning: ['warn', 'Warning'], normal: ['ok', 'Normal'],
  no_data: ['mute', 'No data'], no_sensors: ['mute', 'No sensors'],
};
const levelColor = { critical: 'var(--danger)', warning: 'var(--warn)', normal: 'inherit' };

function age(sec) {
  if (sec === null || sec === undefined) return '—';
  if (sec < 5) return 'just now';
  if (sec < 60) return `${sec} s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} h ago`;
  return `${Math.floor(sec / 86400)} d ago`;
}
const sinceIso = (iso) => (iso ? age(Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))) : 'not yet');

function ConnectDevices() {
  const keys = useLoad(() => api.get('/keys'));
  const [name, setName] = useState('');
  const [fresh, setFresh] = useState(null); // the key, shown once
  const [error, setError] = useState('');

  const create = async (e) => {
    e.preventDefault();
    setError('');
    try { const r = await api.post('/keys', { name }); setFresh(r.key); setName(''); keys.reload(); }
    catch (err) { setError(err.message); }
  };
  const revoke = async (id) => {
    if (!window.confirm('Revoke this key? Devices using it will stop being accepted.')) return;
    try { await api.del(`/keys/${id}`); keys.reload(); } catch (err) { setError(err.message); }
  };

  const columns = [
    { key: 'name', label: 'Name', width: 'minmax(0, 1fr)' },
    { key: 'key_prefix', label: 'Key', width: 'minmax(0, .8fr)', render: (r) => <span className="mono">{r.key_prefix}…</span> },
    { key: 'last_used_at', label: 'Last used', width: 'minmax(0, .9fr)', render: (r) => r.last_used_at || 'Never' },
    { key: 'active', label: 'Status', width: '100px', render: (r) => <Pill tone={r.active ? 'ok' : 'mute'}>{r.active ? 'Active' : 'Revoked'}</Pill> },
    { key: 'x', label: '', width: '90px', render: (r) => r.active && <button className="btn ghost small" onClick={() => revoke(r.key_id)}>Revoke</button> },
  ];

  const example = `Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/ingest/readings \`
  -Headers @{ 'X-Api-Key' = '${fresh || 'pk_your_key'}' } -ContentType 'application/json' \`
  -Body '{"readings":[{"asset_qr":"QR-P012","sensor_type":"vibration","value":3.2}]}'`;

  return (
    <section className="card" style={{ marginTop: 24 }}>
      <div className="card-head">
        <div>
          <h2 className="title">Connect devices</h2>
          <p className="sub">A gateway or sensor sends readings with an API key. Each key belongs to this plant only.</p>
        </div>
      </div>
      <form className="toolbar" onSubmit={create}>
        <input className="input grow" placeholder="Name, for example Boiler house gateway" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} aria-label="Key name" />
        <button className="btn">Create key</button>
      </form>
      {error && <p className="msg-err" role="alert">{error}</p>}
      {fresh && (
        <div className="keybox" role="status">
          <strong>Copy this key now. It is shown only once.</strong>
          <code className="mono">{fresh}</code>
          <button className="btn ghost small" onClick={() => navigator.clipboard?.writeText(fresh)}>Copy</button>
        </div>
      )}
      <DataTable columns={columns} rows={keys.data || []} rowKey="key_id" empty={keys.loading ? 'Loading…' : 'No keys yet.'} />
      <p className="sub" style={{ margin: '20px 0 8px' }}>
        Send readings by device code, or by the asset’s QR code and a sensor type (the sensor is created the first time).
        Use the same sensor names as the AI model inputs, such as Vibration_X, so the AI can score the machine.
        No hardware yet? Run <span className="mono">npm run simulate</span> in the server folder.
      </p>
      <pre className="code">{example}</pre>
    </section>
  );
}

export default function Monitoring() {
  const { user } = useAuth();
  const manager = isManager(user);
  const overview = useLoad(() => api.get('/live/overview'), [], { every: 30000 });
  const feed = useLoad(() => api.get('/live/readings?limit=12'), [], { every: 30000 });
  const monitor = useLoad(() => api.get('/live/status'), [], { every: 30000 });
  const [alertView, setAlertView] = useState('all');
  const alerts = useLoad(() => api.get(`/live/alerts?limit=30${alertView === 'open' ? '&status=open' : ''}`), [alertView], { every: 30000 });

  const refreshAll = () => { overview.refresh(); feed.refresh(); monitor.refresh(); alerts.refresh(); };
  const refreshSoon = useDebounced(refreshAll, 1500);
  const connected = useLiveStream((ev) => { if (['readings', 'alert', 'inference'].includes(ev.type)) refreshSoon(); });

  const assets = overview.data?.assets || [];
  const noData = overview.data?.noDataMinutes || 10;
  const withSensors = assets.filter((a) => a.sensors > 0);
  const reporting = withSensors.filter((a) => a.age_sec !== null && a.age_sec <= noData * 60).length;
  const critical = assets.reduce((n, a) => n + a.critical_alerts, 0);
  const warning = assets.reduce((n, a) => n + a.warning_alerts, 0);
  const m = monitor.data?.monitor;

  const columns = [
    { key: 'name', label: 'Machine', width: 'minmax(0, 1.3fr)', render: (r) => (<>{r.name}<small style={{ display: 'block', fontWeight: 400, color: 'var(--muted)' }}>{r.location || '—'}</small></>) },
    { key: 'condition', label: 'Condition', width: '110px', render: (r) => <Pill tone={COND[r.condition][0]}>{COND[r.condition][1]}</Pill> },
    { key: 'age_sec', label: 'Last reading', width: 'minmax(0, .8fr)', render: (r) => (r.sensors ? age(r.age_sec) : '—') },
    { key: 'sensors', label: 'Sensors', width: '80px' },
    { key: 'alerts', label: 'Open alerts', width: 'minmax(0, .9fr)', render: (r) => (r.critical_alerts + r.warning_alerts === 0 ? '—' : [r.critical_alerts && `${r.critical_alerts} critical`, r.warning_alerts && `${r.warning_alerts} warning`].filter(Boolean).join(' · ')) },
    {
      key: 'ai', label: 'AI', width: 'minmax(0, 1.4fr)',
      render: (r) => (r.ai ? r.ai.summary : r.ai_equipment_type ? <span style={{ color: 'var(--muted)' }}>{AI_TYPE_LABEL[r.ai_equipment_type]}: waiting for readings</span> : '—'),
    },
  ];

  return (
    <>
      <div className="page-head rise">
        <div>
          <p className="eyebrow">Condition monitoring</p>
          <h1>Live monitoring</h1>
          <p className="lede">Every reading is checked as it arrives. The AI scores a machine again when its readings change.</p>
        </div>
        <div className="head-actions"><LiveBadge updatedAt={overview.updatedAt} connected={connected} /></div>
      </div>

      {(overview.error || feed.error) && <p className="msg-err" role="alert">{overview.error || feed.error}</p>}

      <div className="stats">
        <section className="card stat rise">
          <div className="stat-head"><h2>Machines reporting</h2><span className="chip teal"><Icon name="pulse" /></span></div>
          <div className="num"><CountUp value={reporting} /><span className="of"> / {withSensors.length}</span></div>
          <p>Sent a reading in the last {noData} minutes</p>
        </section>
        <section className="card stat rise" style={{ animationDelay: '70ms' }}>
          <div className="stat-head"><h2>Open alerts</h2><span className="chip rose"><Icon name="alert" /></span></div>
          <div className="num"><CountUp value={critical + warning} /></div>
          <p>{critical} critical · {warning} warning</p>
        </section>
        <section className="card stat rise" style={{ animationDelay: '140ms' }}>
          <div className="stat-head"><h2>AI monitor</h2><span className="chip violet"><Icon name="sparkles" /></span></div>
          <div className="num" style={{ fontSize: 22 }}>{m ? (m.enabled ? (m.lastError ? 'Waiting' : 'Running') : 'Off') : '—'}</div>
          <p>{m?.enabled ? (m.lastError ? m.lastError : `Last check ${sinceIso(m.lastRunAt)} · every ${m.intervalSec} s`) : 'Turned off on this server'}</p>
        </section>
      </div>

      <div className="grid g-monitor">
        <section className="card rise">
          <div className="card-head">
            <div><h2 className="title">Machine condition</h2><p className="sub">Worst first. A machine with no recent readings shows “No data”.</p></div>
          </div>
          <DataTable columns={columns} rows={assets} rowKey="asset_id"
            empty={overview.loading ? 'Loading…' : 'No machine has sensors or an AI model yet.'} />
        </section>

        <section className="card rise" style={{ animationDelay: '70ms' }}>
          <div className="card-head">
            <div><h2 className="title">Live readings</h2><p className="sub">Newest first</p></div>
          </div>
          {(feed.data || []).length === 0 && <p className="empty">{feed.loading ? 'Loading…' : 'No readings yet.'}</p>}
          <ul className="rows">
            {(feed.data || []).map((r) => (
              <li key={r.reading_id} className="row-item">
                <div className="grow"><strong>{r.asset}</strong><small>{cap(r.sensor_type)}</small></div>
                <div className="right">
                  <strong style={{ color: levelColor[r.level] }}>{r.value} {r.unit || ''}</strong>
                  <small>{age(r.age_sec)}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card rise" style={{ marginTop: 24 }}>
        <div className="card-head">
          <div>
            <h2 className="title">Alert history</h2>
            <p className="sub">
              A <strong>Warning</strong> means a reading crossed its warning limit, a <strong>Critical</strong> alert means it crossed the critical limit.
              An alert clears by itself when the reading is back inside the limits, and stays here.
            </p>
          </div>
          <div className="tabs" style={{ margin: 0 }}>
            {[['all', 'All'], ['open', 'Open only']].map(([v, l]) => (
              <button key={v} type="button" className={`tab${alertView === v ? ' on' : ''}`} onClick={() => setAlertView(v)}>{l}</button>
            ))}
          </div>
        </div>
        {(alerts.data || []).length === 0 && <p className="empty">{alerts.loading ? 'Loading…' : alertView === 'open' ? 'No open alerts. All sensors are within limits.' : 'No alerts yet.'}</p>}
        <ul className="rows">
          {(alerts.data || []).map((a) => (
            <li key={a.alert_id} className="row-item" style={a.status === 'resolved' ? { opacity: 0.65 } : undefined}>
              <span className={`chip ${a.alert_level === 'critical' ? 'rose' : 'amber'}`}><Icon name="alert" size={16} /></span>
              <div className="grow"><strong>{a.asset}</strong><small>{describeAlert(a)}</small></div>
              <div className="right">
                <span className="line-flex" style={{ justifyContent: 'flex-end' }}>
                  <Pill tone={a.alert_level === 'critical' ? 'bad' : 'warn'}>{cap(a.alert_level)}</Pill>
                  <Pill tone={a.status === 'resolved' ? 'mute' : 'bad'}>{a.status === 'resolved' ? 'Cleared' : 'Open'}</Pill>
                </span>
                <small>{age(a.age_sec)}</small>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {manager && <ConnectDevices />}
    </>
  );
}
