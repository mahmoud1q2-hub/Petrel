import { DataTable, Pill } from './ui.jsx';
import { PRIORITY_LABEL, STATUS_LABEL } from '../lib/labels.js';

const COLS = (extra = []) => [
  { key: 'title', label: 'Work order', width: 'minmax(0, 1.75fr)' },
  { key: 'asset', label: 'Asset', width: 'minmax(0, 1fr)' },
  { key: 'priority', label: 'Priority', width: 'minmax(0, .65fr)', render: (r) => PRIORITY_LABEL[r.priority] },
  { key: 'status', label: 'Status', width: 'minmax(0, .8fr)', render: (r) => STATUS_LABEL[r.status] },
  ...extra,
];

export default function WorkOrderTable({ rows, empty }) {
  return <DataTable columns={COLS()} rows={rows} rowKey="work_order_id" empty={empty} />;
}
export { COLS as workOrderColumns, Pill };
