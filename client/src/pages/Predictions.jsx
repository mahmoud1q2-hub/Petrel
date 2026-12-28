import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, isManager } from '../lib/auth.jsx';
import { agoUtc, cap } from '../lib/format.js';
import { AI_TYPE_LABEL, PRIORITY_LABEL, levelTone, pct } from '../lib/labels.js';
import { DataTable, Pill } from '../components/ui.jsx';
import { Icon } from '../components/Live.jsx';
import RunPredictionDialog from '../components/RunPredictionDialog.jsx';
import { useLoad } from './useLoad.js';

const REC_STATUS = { pending: 'Review required', approved: 'Approved', auto_approved: 'Auto-approved', rejected: 'Rejected' };
const pctText = (n) => `${Math.round(n * 1000) / 10}%`;

function ModelCard({ m }) {
  return (
    <div className="model-card">
      <div className="line-flex"><strong>{AI_TYPE_LABEL[m.key] || m.key}</strong>{m.estimator && <Pill>{m.estimator}</Pill>}</div>
      <p className="sub" style={{ margin: '6px 0 10px' }}>{m.info?.what}</p>
      <ul className="kv">
        {Object.entries(m.info?.metrics || {}).map(([k, v]) => <li key={k}><span>{k}</span><b>{pctText(v)}</b></li>)}
        {m.features?.length > 0 && <li><span>Inputs</span><b>{m.features.length}</b></li>}
        {m.version && <li><span>Version</span><b className="mono">{m.version.slice(0, 8)}</b></li>}
        {m.trained_at && <li><span>Trained</span><b>{String(m.trained_at).slice(0, 10)}</b></li>}
      </ul>
      <p className="warns" style={{ marginTop: 10 }}>{m.info?.caution}</p>
    </div>
  );
}

export default function Predictions() {
  const { user } = useAuth();
  const manager = isManager(user);
  const { data, error, loading, reload } = useLoad(() => api.get('/predictions'));
  const ai = useLoad(() => api.get('/ai/status'));
  const history = useLoad(() => api.get('/ai/inferences?limit=15'));
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [dialog, setDialog] = useState(null); // null | { assets }
  const [busy, setBusy] = useState(false);

  const refresh = () => { reload(); history.reload(); };

  const review = async (id, status) => {
    setActionError(''); setNotice('');
    try {
      const r = await api.patch(`/predictions/recommendations/${id}`, { status });
      if (r.work_order_id) setNotice(`Approved. Work order #${r.work_order_id} was created and is open in Work orders.`);
      reload();
    } catch (e) { setActionError(e.message); }
  };

  const openRun = async () => {
    setActionError('');
    try { const list = await api.get('/assets?pageSize=100'); setDialog({ assets: list.items }); }
    catch (e) { setActionError(e.message); }
  };

  const scan = async () => {
    setBusy(true); setActionError(''); setNotice('');
    try {
      const r = await api.post('/ai/scan', {});
      const skipped = r.skipped.length ? ` ${r.skipped.length} skipped (${r.skipped[0].asset}: ${r.skipped[0].reason}).` : '';
      setNotice(r.note || `AI scan finished: ${r.scanned} assets scored, ${r.alerts} alerts.${skipped}`);
      refresh();
    } catch (e) { setActionError(e.message); } finally { setBusy(false); }
  };

  const predictionCols = [
    { key: 'asset', label: 'Asset', width: 'minmax(0, 1.2fr)' },
    { key: 'failure_probability', label: 'Failure risk', width: 'minmax(0, .7fr)', render: (r) => pct(r.failure_probability) },
    { key: 'warning_level', label: 'Level', width: 'minmax(0, .7fr)', render: (r) => (r.warning_level ? <Pill tone={levelTone(r.warning_level)}>{PRIORITY_LABEL[r.warning_level]}</Pill> : '—') },
    { key: 'predicted_condition', label: 'Condition', width: 'minmax(0, 1fr)' },
    { key: 'predicted_failure_date', label: 'Expected by', width: 'minmax(0, .8fr)' },
  ];
  const recCols = [
    { key: 'recommended_action', label: 'Recommended action', width: 'minmax(0, 1.8fr)' },
    { key: 'asset', label: 'Asset', width: 'minmax(0, 1fr)' },
    { key: 'priority', label: 'Priority', width: 'minmax(0, .6fr)', render: (r) => PRIORITY_LABEL[r.priority] },
    { key: 'status', label: 'Status', width: 'minmax(0, .8fr)', render: (r) => REC_STATUS[r.status] },
    ...(manager ? [{
      key: 'act', label: '', width: '150px',
      render: (r) => r.status === 'pending' && (
        <span style={{ display: 'flex', gap: 8 }}>
          <button className="btn small" onClick={() => review(r.recommendation_id, 'approved')}>Approve</button>
          <button className="btn ghost small" onClick={() => review(r.recommendation_id, 'rejected')}>Reject</button>
        </span>
      ),
    }] : []),
  ];
  const resultCols = [
    { key: 'asset', label: 'Asset', width: 'minmax(0, 1.1fr)' },
    { key: 'equipment_type', label: 'Model', width: 'minmax(0, .8fr)', render: (r) => cap(r.equipment_type) },
    { key: 'summary', label: 'Result', width: 'minmax(0, 1.6fr)' },
    { key: 'severity', label: 'Level', width: 'minmax(0, .6fr)', render: (r) => <Pill tone={levelTone(r.severity)}>{cap(r.severity)}</Pill> },
    { key: 'received_at', label: 'When', width: 'minmax(0, .7fr)', render: (r) => agoUtc(r.received_at) },
  ];

  const status = ai.data;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>AI predictions</h1>
          <p className="lede">The latest failure risk for each asset and what the models recommend.</p>
        </div>
        {manager && (
          <div className="head-actions">
            <button className="btn ghost" onClick={openRun}><Icon name="sparkles" size={16} /> Run prediction</button>
            <button className="btn violet" disabled={busy || !status?.online} onClick={scan}><Icon name="sparkles" size={16} /> {busy ? 'Scanning…' : 'Run AI scan'}</button>
          </div>
        )}
      </div>

      {notice && <p className="msg-ok" role="status">{notice}</p>}
      {(error || actionError) && <p className="msg-err" role="alert">{error || actionError}</p>}

      <section className="card" style={{ marginBottom: 24 }}>
        <div className="card-head">
          <div>
            <h2 className="title">AI service</h2>
            <p className="sub">Predictions are advice for a person to review. Nothing here controls equipment.</p>
          </div>
          {status && <Pill tone={status.online ? 'ok' : 'bad'}>{status.online ? 'Online' : 'Offline'}</Pill>}
        </div>
        {status && !status.online && (
          <p className="msg-err" style={{ margin: '0 0 12px' }}>
            {status.reason} Start the AI service with run-petrel.bat (it needs Python 3.12 or 3.13), then reload this page.
          </p>
        )}
        {status && <div className="model-grid">{status.models.map((m) => <ModelCard key={m.key} m={m} />)}</div>}
        {ai.loading && !status && <p className="empty">Checking the AI service…</p>}
      </section>

      <section className="card" style={{ marginBottom: 24 }}>
        <h2 className="title">Latest AI results</h2>
        <DataTable columns={resultCols} rows={history.data || []} rowKey="inference_id"
          empty={history.loading ? 'Loading…' : 'No AI results yet. Choose an AI model on an asset, then run a prediction or a scan.'} />
      </section>

      <section className="card" style={{ marginBottom: 24 }}>
        <h2 className="title">Failure risk by asset</h2>
        <DataTable columns={predictionCols} rows={data?.predictions || []} rowKey="prediction_id" empty={loading ? 'Loading…' : 'No predictions yet.'} />
      </section>
      <section className="card">
        <h2 className="title">Recommendations</h2>
        <DataTable columns={recCols} rows={data?.recommendations || []} rowKey="recommendation_id" empty={loading ? 'Loading…' : 'No recommendations to review.'} />
      </section>

      {dialog && status && (
        <RunPredictionDialog assets={dialog.assets} models={status.models} onClose={() => setDialog(null)} onDone={refresh} />
      )}
    </>
  );
}
