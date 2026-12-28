import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { AVAILABILITY_LABEL, ROLE_LABEL } from '../lib/labels.js';
import { DataTable, Field, Modal, Pill } from '../components/ui.jsx';
import { useLoad } from './useLoad.js';

const EMPTY = { full_name: '', username: '', email: '', password: '', role: 'technician', specialization: '', availability_status: 'available' };

function AddMember({ isAdmin, onClose, onSaved }) {
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api.post('/team', form); onSaved(); }
    catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Add team member" onClose={onClose}>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Full name" full><input className="input" value={form.full_name} onChange={set('full_name')} required /></Field>
          <Field label="Username"><input className="input" value={form.username} onChange={set('username')} autoComplete="off" required /></Field>
          <Field label="Email"><input className="input" type="email" value={form.email} onChange={set('email')} required /></Field>
          <Field label="Password (at least 8 characters)"><input className="input" type="password" value={form.password} onChange={set('password')} autoComplete="new-password" minLength={8} required /></Field>
          <Field label="Role">
            <select className="select" style={{ width: '100%' }} value={form.role} onChange={set('role')}>
              <option value="technician">Technician</option>
              <option value="manager">Manager</option>
              {isAdmin && <option value="admin">Administrator</option>}
            </select>
          </Field>
          {form.role === 'technician' && (
            <>
              <Field label="Specialization"><input className="input" value={form.specialization} onChange={set('specialization')} placeholder="For example Electrical" /></Field>
              <Field label="Availability">
                <select className="select" style={{ width: '100%' }} value={form.availability_status} onChange={set('availability_status')}>
                  {Object.entries(AVAILABILITY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
            </>
          )}
        </div>
        {error && <p className="msg-err" role="alert" style={{ marginTop: 16 }}>{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy}>{busy ? 'Adding…' : 'Add member'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Team() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => api.get('/team'));
  const [adding, setAdding] = useState(false);
  const [actionError, setActionError] = useState('');

  const patch = async (id, body) => {
    setActionError('');
    try { await api.patch(`/team/${id}`, body); reload(); } catch (e) { setActionError(e.message); }
  };

  const columns = [
    { key: 'full_name', label: 'Name', width: 'minmax(0, 1.2fr)', render: (r) => (<>{r.full_name}<small style={{ display: 'block', fontWeight: 400, color: 'var(--muted)' }}>{r.email}</small></>) },
    { key: 'role', label: 'Role', width: 'minmax(0, .7fr)', render: (r) => ROLE_LABEL[r.role] },
    { key: 'specialization', label: 'Specialization', width: 'minmax(0, 1fr)', render: (r) => r.specialization || '—' },
    {
      key: 'availability_status', label: 'Availability', width: 'minmax(0, .9fr)',
      render: (r) => (r.role !== 'technician' ? '—' : (
        <select className="select" aria-label={`Availability of ${r.full_name}`} style={{ minWidth: 0, width: '100%', padding: '4px 8px' }}
          value={r.availability_status} onChange={(e) => patch(r.user_id, { availability_status: e.target.value })}>
          {Object.entries(AVAILABILITY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      )),
    },
    { key: 'active_orders', label: 'Active', width: '64px' },
    { key: 'completed_this_week', label: 'Done / week', width: '90px' },
    {
      key: 'status', label: 'Account', width: '120px',
      render: (r) => (r.user_id === user.id ? <Pill tone="ok">You</Pill> : (r.role === 'admin' && user.role !== 'admin') ? '—' : (
        <button className="btn ghost small" onClick={() => patch(r.user_id, { status: r.status === 'active' ? 'inactive' : 'active' })}>
          {r.status === 'active' ? 'Turn off' : 'Turn on'}
        </button>
      )),
    },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Team</h1>
          <p className="lede">Who is available and how much work each person has.</p>
        </div>
        <div className="head-actions"><button className="btn" onClick={() => setAdding(true)}>Add team member</button></div>
      </div>
      {(error || actionError) && <p className="msg-err" role="alert">{error || actionError}</p>}
      <section className="card">
        <DataTable columns={columns} rows={data || []} rowKey="user_id" empty={loading ? 'Loading…' : 'No team members yet.'} />
      </section>
      {adding && <AddMember isAdmin={user.role === 'admin'} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
    </>
  );
}
