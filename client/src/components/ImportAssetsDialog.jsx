import { useEffect, useRef, useState } from 'react';
import { api, download } from '../lib/api.js';
import { Modal, Pill } from './ui.jsx';

const ACTION = {
  insert: ['ok', 'New'], update: ['warn', 'Update'], skip: ['mute', 'Skip'], error: ['bad', 'Error'],
};

/** Bulk import: choose file -> preview and validate -> confirm. Nothing is saved until confirm. */
export default function ImportAssetsDialog({ initialFile = null, onClose, onDone }) {
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [over, setOver] = useState(false);
  const [mode, setMode] = useState('skip');
  const [createFamilies, setCreateFamilies] = useState(true);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const runPreview = async (f = file, m = mode, c = createFamilies) => {
    if (!f) return;
    setBusy(true); setError('');
    try {
      const form = new FormData();
      form.append('file', f);
      form.append('mode', m);
      form.append('createFamilies', String(c));
      setPreview(await api.upload('/assets/import/preview', form));
    } catch (e) { setError(e.message); setPreview(null); }
    finally { setBusy(false); }
  };

  const pick = (f) => { if (f) { setFile(f); setResult(null); runPreview(f); } };

  // A file dropped on the dashboard card arrives here already chosen.
  const started = useRef(false);
  useEffect(() => {
    if (initialFile && !started.current) { started.current = true; pick(initialFile); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commit = async () => {
    setBusy(true); setError('');
    try {
      const rows = preview.rows.filter((r) => r.action !== 'error');
      setResult(await api.post('/assets/import/commit', { rows, mode, createFamilies }));
      onDone();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const s = preview?.summary;
  const importable = s ? s.insert + s.update : 0;
  const shown = preview ? [...preview.rows].sort((a, b) => (b.action === 'error') - (a.action === 'error')).slice(0, 200) : [];

  return (
    <Modal title="Import assets" onClose={onClose} wide>
      {result ? (
        <>
          <p className="msg-ok">
            Import finished: {result.inserted} added, {result.updated} updated, {result.skipped} skipped
            {result.familiesCreated ? `, ${result.familiesCreated} new families` : ''}.
          </p>
          <div className="modal-actions"><button className="btn" onClick={onClose}>Done</button></div>
        </>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>
            Upload one Excel or CSV file with all your machines. You’ll see a preview before anything is saved.{' '}
            <button className="btn ghost small" onClick={() => download('/assets/import/template', 'petrel-assets-template.xlsx').catch((e) => setError(e.message))}>
              Download template
            </button>
          </p>

          <div
            className={`drop${over ? ' over' : ''}`} role="button" tabIndex={0}
            onClick={() => input.current.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }}
          >
            {file ? <strong>{file.name}</strong> : 'Drop a file here or click to choose (.xlsx, .xls, .csv, up to 10 MB)'}
            <input ref={input} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => pick(e.target.files[0])} />
          </div>

          <div className="opts">
            <label>When a QR code already exists:{' '}
              <select className="select" value={mode} onChange={(e) => { setMode(e.target.value); runPreview(file, e.target.value, createFamilies); }}>
                <option value="skip">Skip the row</option>
                <option value="update">Update the asset</option>
              </select>
            </label>
            <label>
              <input type="checkbox" checked={createFamilies}
                onChange={(e) => { setCreateFamilies(e.target.checked); runPreview(file, mode, e.target.checked); }} />{' '}
              Create families that don’t exist yet
            </label>
          </div>

          {error && <p className="msg-err" role="alert" style={{ marginTop: 16 }}>{error}</p>}
          {busy && !preview && <p>Reading the file…</p>}

          {preview && (
            <>
              <div className="chips">
                <Pill tone="ok">{s.insert} new</Pill>
                {s.update > 0 && <Pill tone="warn">{s.update} to update</Pill>}
                {s.skip > 0 && <Pill>{s.skip} skipped</Pill>}
                <Pill tone={s.error ? 'bad' : 'mute'}>{s.error} with errors</Pill>
                {s.newFamilies.length > 0 && <Pill>New families: {s.newFamilies.join(', ')}</Pill>}
              </div>
              {preview.unknownColumns.length > 0 && (
                <p className="warns">Ignored columns: {preview.unknownColumns.join(', ')}</p>
              )}
              <div className="scroll-x" style={{ maxHeight: 280, overflowY: 'auto', marginTop: 12 }}>
                <div className="tbl" style={{ '--cols': '56px 90px minmax(0,1.2fr) minmax(0,1fr) minmax(0,1.6fr)' }}>
                  <div className="tr th"><div>Row</div><div>Result</div><div>Name</div><div>QR code</div><div>Notes</div></div>
                  {shown.map((r) => (
                    <div key={r.row} className="tr td-row" style={{ padding: '8px 0' }}>
                      <div>{r.row}</div>
                      <div><Pill tone={ACTION[r.action][0]}>{ACTION[r.action][1]}</Pill></div>
                      <div className="cell td-strong">{r.data.name || '—'}</div>
                      <div className="cell">{r.data.qr_code || '—'}</div>
                      <div className="cell">
                        {r.errors.map((m, i) => <p key={i} className="errs">{m}</p>)}
                        {r.warnings.map((m, i) => <p key={i} className="warns">{m}</p>)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              {preview.rows.length > shown.length && <p style={{ fontSize: 12 }}>Showing the first {shown.length} rows, errors first.</p>}
            </>
          )}

          <div className="modal-actions">
            <button className="btn ghost" onClick={onClose}>Cancel</button>
            <button className="btn" disabled={busy || !preview || importable === 0} onClick={commit}>
              {busy && preview ? 'Importing…' : importable ? `Import ${importable} assets` : 'Import assets'}
            </button>
          </div>
          {preview && s.error > 0 && importable > 0 && (
            <p style={{ fontSize: 12, textAlign: 'right', margin: '8px 0 0' }}>Rows with errors will not be imported.</p>
          )}
        </>
      )}
    </Modal>
  );
}
