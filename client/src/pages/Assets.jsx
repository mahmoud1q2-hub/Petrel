import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, isManager } from '../lib/auth.jsx';
import { ASSET_STATUSES, ASSET_STATUS_LABEL, assetTone } from '../lib/labels.js';
import { DataTable, Pill } from '../components/ui.jsx';
import AssetForm from '../components/AssetForm.jsx';
import ImportAssetsDialog from '../components/ImportAssetsDialog.jsx';
import { useLoad } from './useLoad.js';

export default function Assets() {
  const { user } = useAuth();
  const manager = isManager(user);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null); // null | {} (new) | asset
  const [importing, setImporting] = useState(false);

  useEffect(() => { const t = setTimeout(() => { setQuery(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);

  const list = useLoad(
    () => api.get(`/assets?search=${encodeURIComponent(query)}&status=${status}&page=${page}&pageSize=20`),
    [query, status, page]
  );
  const families = useLoad(() => api.get('/assets/families'));

  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  const refresh = () => { setEditing(null); setImporting(false); list.reload(); families.reload(); };

  const columns = [
    { key: 'name', label: 'Asset', width: 'minmax(0, 1.3fr)' },
    { key: 'family_name', label: 'Family', width: 'minmax(0, 1fr)' },
    { key: 'location', label: 'Location', width: 'minmax(0, 1.3fr)' },
    { key: 'status', label: 'Status', width: 'minmax(0, .9fr)', render: (r) => <Pill tone={assetTone(r.status)}>{ASSET_STATUS_LABEL[r.status]}</Pill> },
    { key: 'health_score', label: 'Health', width: '70px', render: (r) => (r.health_score == null ? '—' : `${Math.round(r.health_score)}%`) },
  ];

  return (
    <>
      <h1>Assets</h1>
      <p className="lede">Every machine in your plant, with its current status.</p>

      <div className="toolbar">
        <input className="input grow" type="search" placeholder="Search by name, QR code, location or serial number"
          aria-label="Search assets" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="select" aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {ASSET_STATUSES.map((s) => <option key={s} value={s}>{ASSET_STATUS_LABEL[s]}</option>)}
        </select>
        {manager && <button className="btn ghost" onClick={() => setImporting(true)}>Import assets</button>}
        {manager && <button className="btn" onClick={() => setEditing({})}>Add asset</button>}
      </div>

      {list.error && <p className="msg-err" role="alert">{list.error}</p>}
      <section className="card">
        <DataTable columns={columns} rows={list.data?.items || []} rowKey="asset_id"
          onRowClick={manager ? setEditing : undefined}
          empty={list.loading ? 'Loading assets…' : 'No assets match. Add one or import a file.'} />
        {list.data && (
          <div className="pager">
            <span>{list.data.total} assets</span>
            <button className="btn ghost small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page} of {pages}</span>
            <button className="btn ghost small" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        )}
      </section>

      {editing && (
        <AssetForm asset={editing.asset_id ? editing : null} families={families.data || []} onClose={() => setEditing(null)} onSaved={refresh} />
      )}
      {importing && <ImportAssetsDialog onClose={() => setImporting(false)} onDone={() => { list.reload(); families.reload(); }} />}
    </>
  );
}
