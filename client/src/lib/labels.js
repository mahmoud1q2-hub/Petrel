export const STATUS_LABEL = {
  open: 'Review required', assigned: 'Scheduled', in_progress: 'In progress', on_hold: 'On hold',
  completed: 'Completed', closed: 'Closed', cancelled: 'Cancelled',
};
export const PRIORITY_LABEL = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
export const ASSET_STATUS_LABEL = {
  operational: 'Operational', under_maintenance: 'Under maintenance', out_of_service: 'Out of service', decommissioned: 'Decommissioned',
};
export const ASSET_STATUSES = Object.keys(ASSET_STATUS_LABEL);
export const AVAILABILITY_LABEL = { available: 'Available', busy: 'Busy', off_duty: 'Off duty', on_leave: 'On leave' };

export const pad2 = (n) => String(n ?? 0).padStart(2, '0');
export const firstName = (full = '') => full.split(' ')[0];
export const pct = (v) => `${Math.round(Number(v) * 100)}%`;

export const assetTone = (s) => ({ operational: 'ok', under_maintenance: 'warn', out_of_service: 'bad', decommissioned: 'mute' }[s] || 'mute');
export const levelTone = (s) => ({ low: 'ok', medium: 'warn', high: 'bad', critical: 'bad' }[s] || 'mute');
export const ROLE_LABEL = { admin: 'Administrator', manager: 'Manager', technician: 'Technician' };
export const AI_TYPE_LABEL = { engine: 'Engine model', pump: 'Pump model', compressor: 'Compressor model' };
