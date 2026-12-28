// Talks to the private ML prediction service (Python, FastAPI). It has no login of its own,
// so only this backend may call it and it must stay on the local machine.
import 'dotenv/config';

export class MlError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const base = () => (process.env.ML_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

async function call(path, { method = 'GET', body, timeout = 15000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(`${base()}${path}`, {
      method, signal: ctrl.signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw new MlError(504, 'The AI service took too long to answer.');
    throw new MlError(503, 'The AI service is not running. Start it and try again.');
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const d = data?.detail;
    const detail = typeof d === 'string' ? d : Array.isArray(d) ? d.map((x) => x.msg).join('; ') : null;
    const status = res.status === 422 || res.status === 409 ? res.status : 502;
    throw new MlError(status, detail || `The AI service returned an error (${res.status}).`);
  }
  return data;
}

export const mlHealth = () => call('/health', { timeout: 4000 });
export const mlModels = () => call('/models', { timeout: 6000 });
export const mlPredict = (item) => call('/predict', { method: 'POST', body: item });
export const mlBatch = (items) => call('/batch-predict', { method: 'POST', body: { items }, timeout: 60000 });
