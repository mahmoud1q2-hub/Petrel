import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, isManager } from '../lib/auth.jsx';
import { PRIORITY_LABEL, STATUS_LABEL } from '../lib/labels.js';
import { DataTable, Field, Modal } from '../components/ui.jsx';
import { workOrderColumns } from '../components/WorkOrderTable.jsx';
import { useLoad } from './useLoad.js';

const TECH_STATUSES = ['in_progress', 'on_hold', 'completed'];

function NewWorkOrder({ onClose, onSaved }) {
  const assets = useLoad(() => api.get('/assets?pageSize=100'));
  const team = useLoad(() => api.get('/team'));
  const [form, setForm] = useState({ asset_id: '', title: '', description: '', priority: 'medium', due_date: '', technician_id: '' });
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    try {
      await api.post('/work-orders', { ...form, technician_id: form.technician_id || null, due_date: form.due_date || null });
      onSaved();
    } catch (err) { setError(err.message); }
  };

  return (
    <Modal title="New work order" onClose={onClose}>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Title" full><input className="input" value={form.title} onChange={set('title')} required /></Field>
          <Field label="Asset">
            <select className="select" style={{ width: '100%' }} value={form.asset_id} onChange={set('asset_id')} required>
              <option value="">Choose an asset</option>
              {(assets.data?.items || []).map((a) => <option key={a.asset_id} value={a.asset_id}>{a.name}</option>)}
            </select>
          </Field>
          <Field label="Assign to">
            <select className="select" style={{ width: '100%' }} value={form.technician_id} onChange={set('technician_id')}>
              <option value="">Unassigned</option>
              {(team.data || []).filter((t) => t.role === 'technician' && t.status === 'active').map((t) => <option key={t.user_id} value={t.user_id}>{t.full_name}</option>)}
            </select>
          </Field>
          <Field label="Priority">
            <select className="select" style={{ width: '100%' }} value={form.priority} onChange={set('priority')}>
              {Object.entries(PRIORITY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field label="Due date"><input className="input" type="date" value={form.due_date} onChange={set('due_date')} /></Field>
          <Field label="Description" full><textarea className="input" rows={3} value={form.description} onChange={set('description')} /></Field>
        </div>
        {error && <p className="msg-err" role="alert" style={{ marginTop: 16 }}>{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn">Create work order</button>
        </div>
      </form>
    </Modal>
  );
}

export default function WorkOrders() {
  const { user } = useAuth();
  const manager = isManager(user);
  const [group, setGroup] = useState('open');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const list = useLoad(() => api.get(`/work-orders?group=${group}`), [group]);

  const changeStatus = async (row, status) => {
    setError('');
    try { await api.patch(`/work-orders/${row.work_order_id}/status`, { status }); list.reload(); }
    catch (e) { setError(e.message); }
  };

  const options = manager ? Object.keys(STATUS_LABEL) : TECH_STATUSES;
  const columns = workOrderColumns([
    ...(manager ? [{ key: 'technicians', label: 'Assigned to', width: 'minmax(0, .9fr)' }] : []),
    {
      key: 'actions', label: 'Update', width: 'minmax(0, .9fr)',
      render: (r) => (
        <select className="select" aria-label={`Update status of ${r.title}`} style={{ minWidth: 0, width: '100%', padding: '4px 8px' }}
          value={options.includes(r.status) ? r.status : ''} onChange={(e) => changeStatus(r, e.target.value)}>
          {!options.includes(r.status) && <option value="" disabled>{STATUS_LABEL[r.status]}</option>}
          {options.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      ),
    },
  ]);

  return (
    <>
      <h1>Work orders</h1>
      <p className="lede">{manager ? 'Plan, assign, and follow every job.' : 'The jobs assigned to you.'}</p>
      <div className="toolbar">
        <div className="tabs" style={{ margin: 0 }}>
          {[['open', 'Open'], ['done', 'Completed'], ['all', 'All']].map(([v, l]) => (
            <button key={v} className={`tab${group === v ? ' on' : ''}`} onClick={() => setGroup(v)}>{l}</button>
          ))}
        </div>
        {manager && <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => setCreating(true)}>New work order</button>}
      </div>
      {(error || list.error) && <p className="msg-err" role="alert">{error || list.error}</p>}
      <section className="card">
        <DataTable columns={columns} rows={list.data || []} rowKey="work_order_id" empty={list.loading ? 'Loading…' : 'No work orders in this view.'} />
      </section>
      {creating && <NewWorkOrder onClose={() => setCreating(false)} onSaved={() => { setCreating(false); list.reload(); }} />}
    </>
  );
}
