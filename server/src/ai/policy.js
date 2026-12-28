// Turns raw model output into a severity, a score for the risk_score table, and a review recommendation.
// These cut-offs are local review policies from the ML handoff (pending site validation). They are advice only:
// nothing here controls equipment, and a person approves every recommendation before a work order exists.

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const pct = (n) => Math.round(clamp(Number(n) || 0, 0, 1) * 10000) / 100;

export const PRIORITY_RANK = ['low', 'medium', 'high', 'critical'];

export function assess(type, r) {
  if (type === 'engine') {
    const p = clamp(Number(r.risk_score), 0, 1);
    const severity = p >= 0.8 ? 'critical' : p >= 0.5 ? 'high' : p >= 0.3 ? 'medium' : 'low';
    const alert = p >= 0.5;
    return {
      type, alert, severity, priority: alert ? severity : null,
      score: pct(p), probability: Math.round(p * 10000) / 10000,
      condition: String(r.prediction ?? ''), faultType: r.failure_type && r.failure_type !== 'normal' ? String(r.failure_type) : null,
      summary: `Failure risk ${(p * 100).toFixed(1)}% within 30 cycles`,
      reason: `Near-failure score ${p.toFixed(4)}, alert from 0.5`,
      action: 'Review the engine cycle history and sensor trends with a qualified technician.',
    };
  }
  if (type === 'pump') {
    const stage = Number(r.failure_stage);
    const severity = ['low', 'medium', 'medium', 'high', 'critical'][stage] ?? 'low';
    const alert = stage >= 2;
    const guidance = r.recommended_action ? ` Model guidance: ${r.recommended_action}.` : '';
    return {
      type, alert, severity, priority: alert ? severity : null,
      score: pct(r.risk_score), probability: null,
      condition: String(r.prediction ?? ''), faultType: r.severity ? String(r.severity) : null,
      summary: `Fault stage ${stage} of 4${r.severity ? ` · ${String(r.severity).replace(/_/g, ' ').toLowerCase()}` : ''}`,
      reason: `Pump stage ${stage}, alert from stage 2`,
      action: `Confirm the pump fault stage against vibration, bearing temperature and flow trends.${guidance}`,
    };
  }
  const score = Number(r.anomaly_score);
  const alert = Boolean(r.is_anomaly) && score <= 0;
  return {
    type, alert, severity: alert ? 'high' : 'low', priority: alert ? 'high' : null,
    score: pct(r.normalized_risk), probability: null,
    condition: r.is_anomaly ? 'Anomaly' : 'Normal', faultType: null,
    summary: r.is_anomaly ? `Anomaly detected (score ${score.toFixed(3)})` : `Normal operation (score ${score.toFixed(3)})`,
    reason: `Anomaly score ${score.toFixed(5)}, alert at or below 0`,
    action: 'Compare pressure and motor current with the compressor operating state and recent history.',
  };
}

// Days until a recommendation's work order is due once a person approves it.
export const DUE_DAYS = { critical: 0, high: 1, medium: 3, low: 7 };
