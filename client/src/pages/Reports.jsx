import { useState } from 'react';
import { api, download } from '../lib/api.js';
import { ASSET_STATUS_LABEL, STATUS_LABEL } from '../lib/labels.js';
import { StatCard } from '../components/ui.jsx';
import { useLoad } from './useLoad.js';

const total = (rows = [], pick) => rows.filter(pick).reduce((n, r) => n + r.count, 0);

export default function Reports() {
  const { data, error } = useLoad(() => api.get('/reports/summary'));
  const [dlError, setDlError] = useState('');
  const get = (path, name) => download(path, name).catch((e) => setDlError(e.message));

  return (
    <>
      <h1>Reports</h1>
      <p className="lede">A summary of your assets and work, ready to export.</p>
      {(error || dlError) && <p className="msg-err" role="alert">{error || dlError}</p>}
      {data && (
        <>
          <div className="stats">
            <StatCard title="Assets" value={total(data.assetsByStatus, () => true)}
              caption={`${total(data.assetsByStatus, (r) => r.status === 'operational')} ${ASSET_STATUS_LABEL.operational.toLowerCase()}`} />
            <StatCard title="Work orders" value={total(data.ordersByStatus, () => true)}
              caption={`${total(data.ordersByStatus, (r) => ['completed', 'closed'].includes(r.status))} ${STATUS_LABEL.completed.toLowerCase()} or closed`} />
            <StatCard title="Low stock items" value={data.lowStockItems} caption="At or below reorder point" />
          </div>
          <section className="card">
            <h2 className="title">Export</h2>
            <div className="toolbar" style={{ margin: 0 }}>
              <button className="btn ghost" onClick={() => get('/reports/export/assets', 'assets.csv')}>Download assets (CSV)</button>
              <button className="btn ghost" onClick={() => get('/reports/export/work-orders', 'work-orders.csv')}>Download work orders (CSV)</button>
            </div>
          </section>
        </>
      )}
    </>
  );
}
