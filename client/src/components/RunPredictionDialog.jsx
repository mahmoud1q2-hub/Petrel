import { useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { cap } from '../lib/format.js';
import { AI_TYPE_LABEL } from '../lib/labels.js';
import { Field, Modal, Pill } from './ui.jsx';

const tone = (s) => ({ low: 'ok', medium: 'warn', high: 'bad', critical: 'bad' }[s] || 'mute');

function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) throw new Error('The file needs a header row and one row of values.');
  const split = (l) => l.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const head = split(lines[0]);
  const vals = split(lines[1]);
  return Object.fromEntries(head.map((h, i) => [h, vals[i]]));
}

/** Score one asset with its AI model. Readings come from the asset's sensors, pasted JSON, or a CSV/JSON file. */
export default function RunPredictionDialog({ assets, models, onClose, onDone }) {
  const eligible = useMemo(() => assets.filter((a) => a.ai_equipment_type), [assets]);
  const [assetId, setAssetId] = useState(eligible[0]?.asset_id ?? '');
  const [tab, setTab] = useState('paste');
  const [text, setText] = useState('');
  const [testFill, setTestFill] = useState(false); // synthetic values: never saved as a real result
  const [fileInfo, setFileInfo] = useState(null); // { name, data }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [out, setOut] = useState(null);
  const fileInput = useRef(null);

  const asset = eligible.find((a) => String(a.asset_id) === String(assetId));
  const model = models.find((m) => m.key === asset?.ai_equipment_type);
  const features = model?.features || [];

  const sensorData = () => {
    if (tab === 'sensors') return undefined;
    if (tab === 'file') {
      if (!fileInfo) throw new Error('Choose a file first.');
      return fileInfo.data;
    }
    if (!text.trim()) throw new Error('Paste the readings as JSON first.');
    try { return JSON.parse(text); } catch { throw new Error('That is not valid JSON.'); }
  };

  const run = async (save) => {
    setError(null); setOut(null);
    let data;
    try { data = sensorData(); } catch (e) { setError({ message: e.message }); return; }
    setBusy(true);
    try {
      const res = await api.post('/ai/predict', { asset_id: Number(assetId), source: tab === 'sensors' ? 'sensors' : 'manual', sensor_data: data, save });
      setOut(res);
      if (res.saved) onDone();
    } catch (e) {
      setError({ message: e.message, ...(e.data || {}) });
    } finally { setBusy(false); }
  };

  const onFile = async (f) => {
    if (!f) return;
    setError(null);
    try {
      const body = await f.text();
      const data = f.name.toLowerCase().endsWith('.json') ? JSON.parse(body) : parseCsv(body);
      setFileInfo({ name: f.name, data });
    } catch (e) { setFileInfo(null); setError({ message: e.message || 'This file could not be read.' }); }
  };

  const downloadTemplate = () => {
    const blob = new Blob([`${features.join(',')}\n${features.map(() => '').join(',')}\n`], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${asset.ai_equipment_type}-readings-template.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const fillTest = () => { setText(JSON.stringify(Object.fromEntries(features.map((f) => [f, 1])), null, 2)); setTab('paste'); setTestFill(true); };

  if (!eligible.length) {
    return (
      <Modal title="Run prediction" onClose={onClose}>
        <p style={{ marginTop: 0 }}>No asset has an AI model yet. Open <strong>Assets</strong>, edit a machine and choose its <strong>AI model</strong> (engine, pump or compressor).</p>
        <div className="modal-actions"><button className="btn" onClick={onClose}>OK</button></div>
      </Modal>
    );
  }

  const a = out?.assessment;
  return (
    <Modal title="Run prediction" onClose={onClose} wide>
      <div className="form-grid">
        <Field label="Asset">
          <select className="select" style={{ width: '100%' }} value={assetId} onChange={(e) => { setAssetId(e.target.value); setOut(null); setError(null); }}>
            {eligible.map((x) => <option key={x.asset_id} value={x.asset_id}>{x.name} · {AI_TYPE_LABEL[x.ai_equipment_type]}</option>)}
          </select>
        </Field>
        <div className="field">
          <span style={{ display: 'block', fontSize: 12, marginBottom: 6 }}>Needs {features.length || '…'} inputs</span>
          <button type="button" className="btn ghost small" disabled={!features.length} onClick={downloadTemplate}>Download CSV template</button>
        </div>
      </div>

      <div className="tabs" style={{ marginTop: 18 }}>
        {[['paste', 'Paste values'], ['file', 'Upload file'], ['sensors', 'Latest sensor readings']].map(([v, l]) => (
          <button key={v} type="button" className={`tab${tab === v ? ' on' : ''}`} onClick={() => setTab(v)}>{l}</button>
        ))}
      </div>

      {tab === 'paste' && (
        <>
          <textarea className="input mono" rows={7} value={text} onChange={(e) => { setText(e.target.value); setTestFill(false); }}
            placeholder={features.length ? `{ "${features[0]}": 0.0, "${features[1]}": 0.0, ... }` : '{ }'} aria-label="Readings as JSON" />
          <p className="sub" style={{ marginTop: 8 }}>
            Use the exact names and original units from training. Missing values are never replaced with zeros.{' '}
            <button type="button" className="link-btn" style={{ margin: 0 }} onClick={fillTest}>Fill test values</button> (synthetic, for trying the connection only).
          </p>
        </>
      )}
      {tab === 'file' && (
        <div className="drop" role="button" tabIndex={0} onClick={() => fileInput.current.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current.click()}>
          {fileInfo ? <strong>{fileInfo.name}</strong> : 'Choose a CSV (header row + one row of values) or a JSON file'}
          <input ref={fileInput} type="file" accept=".csv,.json" hidden onChange={(e) => onFile(e.target.files[0])} />
        </div>
      )}
      {tab === 'sensors' && (
        <p className="sub" style={{ marginTop: 0 }}>
          Uses the newest reading of each sensor on this asset whose <em>sensor type</em> has the same name as a model input
          (for example {features.slice(0, 3).join(', ') || '…'}). Every input must have a recent reading.
        </p>
      )}

      {error && (
        <div role="alert" style={{ marginTop: 16 }}>
          <p className="msg-err" style={{ margin: 0 }}>{error.message}</p>
          {[['missing', 'Missing'], ['invalid', 'Not a number'], ['stale', 'Too old']].map(([k, l]) => error[k]?.length > 0 && (
            <p key={k} className="errs">{l}: {error[k].join(', ')}</p>
          ))}
        </div>
      )}

      {out && (
        <div className="card" style={{ marginTop: 18, padding: 18 }}>
          <div className="line-flex">
            <strong style={{ fontSize: 16 }}>{a.summary}</strong>
            <Pill tone={tone(a.severity)}>{cap(a.severity)}</Pill>
            <Pill tone={out.saved ? 'ok' : 'mute'}>{out.saved ? 'Saved' : 'Not saved'}</Pill>
          </div>
          <p className="sub" style={{ margin: '10px 0 0' }}>
            {a.alert ? a.action : 'No action needed. Continue normal monitoring.'}
          </p>
          {out.saved && out.recommendation_id && (
            <p className="sub" style={{ margin: '8px 0 0' }}>
              {out.recommendation_reused ? 'An equal or stronger recommendation is already waiting for review.' : 'A recommendation is waiting for review in AI predictions.'}
            </p>
          )}
          <p className="sub" style={{ margin: '8px 0 0' }}>Advisory only. Check the sensor mapping before acting on a result.</p>
          {out.ignored?.length > 0 && <p className="warns">Ignored columns: {out.ignored.join(', ')}</p>}
        </div>
      )}

      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn ghost" disabled={busy} onClick={() => run(false)}>Test only (don’t save)</button>
        <button className="btn" disabled={busy || (testFill && tab === 'paste')} title={testFill ? 'Test values can only be run without saving' : undefined} onClick={() => run(true)}>{busy ? 'Running…' : 'Run and save'}</button>
      </div>
    </Modal>
  );
}
