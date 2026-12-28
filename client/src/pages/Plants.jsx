import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { DataTable, Field, Modal, Pill } from '../components/ui.jsx';
import { useLoad } from './useLoad.js';

function AddPlant({ onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', code: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api.post('/plants', form); onSaved(); }
    catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Add plant" onClose={onClose}>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Plant name" full><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
          <Field label="Short code (for example CAIRO)"><input className="input" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} maxLength={30} required /></Field>
        </div>
        <p className="sub" style={{ marginTop: 16 }}>
          After you add it, choose the plant in the sidebar and open Team to add its first manager.
        </p>
        {error && <p className="msg-err" role="alert" style={{ marginTop: 16 }}>{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy}>{busy ? 'Adding…' : 'Add plant'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Plants() {
  const { user, switchPlant } = useAuth();
  const { data, error, loading, reload } = useLoad(() => api.get('/plants'));
  const [adding, setAdding] = useState(false);

  const columns = [
    { key: 'name', label: 'Plant', width: 'minmax(0, 1.4fr)' },
    { key: 'code', label: 'Code', width: 'minmax(0, .7fr)' },
    { key: 'assets', label: 'Assets', width: '90px' },
    { key: 'people', label: 'People', width: '90px' },
    {
      key: 'open', label: '', width: '130px',
      render: (r) => (r.plant_id === user.plant?.plant_id
        ? <Pill tone="ok">Viewing</Pill>
        : <button className="btn ghost small" onClick={() => switchPlant(r.plant_id)}>Open plant</button>),
    },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Plants</h1>
          <p className="lede">Each plant has its own assets, people and stock. Nobody sees another plant’s data.</p>
        </div>
        <div className="head-actions"><button className="btn" onClick={() => setAdding(true)}>Add plant</button></div>
      </div>
      {error && <p className="msg-err" role="alert">{error}</p>}
      <section className="card">
        <DataTable columns={columns} rows={data || []} rowKey="plant_id" empty={loading ? 'Loading…' : 'No plants yet.'} />
      </section>
      {adding && <AddPlant onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
    </>
  );
}
