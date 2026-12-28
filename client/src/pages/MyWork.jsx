import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { dueLabel, firstNameOf, greeting } from '../lib/format.js';
import { PRIORITY_LABEL, STATUS_LABEL, levelTone } from '../lib/labels.js';
import { CountUp, Icon, LiveBadge, Meter } from '../components/Live.jsx';
import { Pill } from '../components/ui.jsx';
import WorkOrderTable from '../components/WorkOrderTable.jsx';
import { useDebounced, useLiveStream } from '../lib/live.js';
import { useLoad } from './useLoad.js';

const rise = (n) => ({ animationDelay: `${n * 70}ms` });

export default function MyWork() {
  const { user } = useAuth();
  const { data, error, updatedAt, reload, refresh } = useLoad(() => api.get('/dashboard/technician'), [], { every: 30000 });
  const refreshSoon = useDebounced(refresh, 2500);
  const connected = useLiveStream((ev) => { if (ev.type === 'alert') refreshSoon(); });
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);

  const next = data?.workOrders[0];
  const move = async (status) => {
    setBusy(true); setActionError('');
    try { await api.patch(`/work-orders/${next.work_order_id}/status`, { status }); await reload(); }
    catch (e) { setActionError(e.message); }
    finally { setBusy(false); }
  };

  const active = data ? data.assigned : 0;
  const done = data ? data.completedThisWeek : 0;

  return (
    <>
      <div className="page-head rise">
        <div>
          <p className="eyebrow">{greeting()}</p>
          <h1>Ready for your next task, {firstNameOf(user.name)}?</h1>
          <p className="lede">Your maintenance priorities, all in one place.</p>
        </div>
        <div className="head-actions"><LiveBadge updatedAt={updatedAt} connected={connected} /></div>
      </div>

      {(error || actionError) && <p className="msg-err" role="alert">{error || actionError}</p>}
      {data && (
        <>
          <div className="stats">
            <section className="card stat rise" style={rise(1)}>
              <div className="stat-head"><h2>Assigned to you</h2><span className="chip blue"><Icon name="clipboard" /></span></div>
              <div className="num"><CountUp value={data.assigned} pad={2} /></div>
              <p>Work orders for today</p>
            </section>
            <section className="card stat rise" style={rise(2)}>
              <div className="stat-head"><h2>In progress</h2><span className="chip teal"><Icon name="play" /></span></div>
              <div className="num"><CountUp value={data.inProgress} pad={2} /></div>
              <p>Keep your work moving</p>
            </section>
            <section className="card stat rise" style={rise(3)}>
              <div className="stat-head"><h2>Completed this week</h2><span className="chip violet"><Icon name="check" /></span></div>
              <div className="num"><CountUp value={data.completedThisWeek} pad={2} /></div>
              <Meter value={done} max={done + active} />
              <p>Reliable work. Real impact.</p>
            </section>
          </div>

          {next && (
            <section className="card next rise" style={rise(4)}>
              <div className="grow">
                <p className="eyebrow">Next up</p>
                <h2 className="title" style={{ margin: '0 0 6px' }}>{next.title}</h2>
                <p className="sub">{next.asset} · {next.due_date ? dueLabel(next.due_date) : 'No due date'}</p>
                <div className="chips" style={{ margin: '12px 0 0' }}>
                  <Pill tone={levelTone(next.priority)}>{PRIORITY_LABEL[next.priority]} priority</Pill>
                  <Pill>{STATUS_LABEL[next.status]}</Pill>
                </div>
              </div>
              {next.status === 'in_progress'
                ? <button className="btn" disabled={busy} onClick={() => move('completed')}><Icon name="check" size={16} /> Mark complete</button>
                : <button className="btn" disabled={busy} onClick={() => move('in_progress')}><Icon name="play" size={16} /> Start work</button>}
            </section>
          )}

          <section className="card rise" style={rise(5)}>
            <h2 className="title" style={{ marginBottom: 28 }}>Your assigned work orders</h2>
            <WorkOrderTable rows={data.workOrders} empty="Nothing is assigned to you right now." />
          </section>
        </>
      )}
      <p className="foot-note">Workspace access is managed by your administrator.</p>
    </>
  );
}
