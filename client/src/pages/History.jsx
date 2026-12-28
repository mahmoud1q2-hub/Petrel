import { api } from '../lib/api.js';
import { DataTable } from '../components/ui.jsx';
import { workOrderColumns } from '../components/WorkOrderTable.jsx';
import { useLoad } from './useLoad.js';

export default function History() {
  const { data, error, loading } = useLoad(() => api.get('/work-orders?group=done'));
  const columns = workOrderColumns([{ key: 'completed_at', label: 'Completed', width: 'minmax(0, .9fr)', render: (r) => (r.completed_at || '—').slice(0, 10) }]);
  return (
    <>
      <h1>History</h1>
      <p className="lede">The work you have finished.</p>
      {error && <p className="msg-err" role="alert">{error}</p>}
      <section className="card">
        <DataTable columns={columns} rows={data || []} rowKey="work_order_id" empty={loading ? 'Loading…' : 'Completed work orders will appear here.'} />
      </section>
    </>
  );
}
