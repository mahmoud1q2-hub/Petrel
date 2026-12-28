import { useState } from 'react';
import { api } from '../lib/api.js';
import { ASSET_STATUSES, ASSET_STATUS_LABEL } from '../lib/labels.js';
import { Field, Modal } from './ui.jsx';

const EMPTY = {
  name: '', category: '', family_id: '', qr_code: '', status: 'operational', install_date: '',
  location: '', operational_hours: 0, manufacturer: '', model: '', serial_number: '', ai_equipment_type: '',
};

export default function AssetForm({ asset, families, onClose, onSaved }) {
  const [form, setForm] = useState(asset ? { ...EMPTY, ...Object.fromEntries(Object.entries(asset).map(([k, v]) => [k, v ?? ''])) } : EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = { ...form, family_id: form.family_id || null };
      if (asset) await api.put(`/assets/${asset.asset_id}`, body);
      else await api.post('/assets', body);
      onSaved();
    } catch (err) { setError(err.message); setBusy(false); }
  };

  const remove = async () => {
    if (!window.confirm(`Delete ${asset.name}? This cannot be undone.`)) return;
    try { await api.del(`/assets/${asset.asset_id}`); onSaved(); } catch (err) { setError(err.message); }
  };

  return (
    <Modal title={asset ? 'Edit asset' : 'Add asset'} onClose={onClose}>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Name" full><input className="input" value={form.name} onChange={set('name')} required maxLength={150} /></Field>
          <Field label="Category"><input className="input" value={form.category} onChange={set('category')} /></Field>
          <Field label="Family">
            <select className="select" style={{ width: '100%' }} value={form.family_id} onChange={set('family_id')}>
              <option value="">None</option>
              {families.map((f) => <option key={f.family_id} value={f.family_id}>{f.family_name}</option>)}
            </select>
          </Field>
          <Field label="QR code"><input className="input" value={form.qr_code} onChange={set('qr_code')} /></Field>
          <Field label="Status">
            <select className="select" style={{ width: '100%' }} value={form.status} onChange={set('status')}>
              {ASSET_STATUSES.map((s) => <option key={s} value={s}>{ASSET_STATUS_LABEL[s]}</option>)}
            </select>
          </Field>
          <Field label="Location"><input className="input" value={form.location} onChange={set('location')} /></Field>
          <Field label="Install date"><input className="input" type="date" value={form.install_date} onChange={set('install_date')} /></Field>
          <Field label="Operational hours"><input className="input" type="number" min="0" step="0.01" value={form.operational_hours} onChange={set('operational_hours')} /></Field>
          <Field label="Manufacturer"><input className="input" value={form.manufacturer} onChange={set('manufacturer')} /></Field>
          <Field label="Model"><input className="input" value={form.model} onChange={set('model')} /></Field>
          <Field label="Serial number"><input className="input" value={form.serial_number} onChange={set('serial_number')} /></Field>
          <Field label="AI model" full>
            <select className="select" style={{ width: '100%' }} value={form.ai_equipment_type} onChange={set('ai_equipment_type')}>
              <option value="">None (no AI predictions)</option>
              <option value="engine">Engine (failure within 30 cycles)</option>
              <option value="pump">Pump (fault stage 0 to 4)</option>
              <option value="compressor">Compressor (anomaly detection)</option>
            </select>
            <small style={{ display: 'block', marginTop: 6, color: 'var(--muted)' }}>
              Choose a model only if this machine’s sensors match what the model was trained on.
            </small>
          </Field>
        </div>
        {error && <p className="msg-err" role="alert" style={{ marginTop: 16 }}>{error}</p>}
        <div className="modal-actions">
          {asset && <button type="button" className="btn ghost" style={{ marginRight: 'auto' }} onClick={remove}>Delete asset</button>}
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy}>{asset ? 'Save changes' : 'Add asset'}</button>
        </div>
      </form>
    </Modal>
  );
}
