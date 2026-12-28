import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth, isManager } from './lib/auth.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Overview from './pages/Overview.jsx';
import MyWork from './pages/MyWork.jsx';
import Assets from './pages/Assets.jsx';
import WorkOrders from './pages/WorkOrders.jsx';
import Predictions from './pages/Predictions.jsx';
import Team from './pages/Team.jsx';
import Reports from './pages/Reports.jsx';
import History from './pages/History.jsx';
import Plants from './pages/Plants.jsx';
import Monitoring from './pages/Monitoring.jsx';

function Guard({ manager, children }) {
  const { user } = useAuth();
  const home = isManager(user) ? '/overview' : '/my-work';
  if (manager === true && !isManager(user)) return <Navigate to={home} replace />;
  if (manager === false && isManager(user)) return <Navigate to={home} replace />;
  return children;
}

export default function App() {
  const { user, ready } = useAuth();
  if (!ready) return null;
  if (!user) return <Routes><Route path="*" element={<Login />} /></Routes>;
  const home = isManager(user) ? '/overview' : '/my-work';

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/overview" element={<Guard manager><Overview /></Guard>} />
        <Route path="/team" element={<Guard manager><Team /></Guard>} />
        <Route path="/reports" element={<Guard manager><Reports /></Guard>} />
        <Route path="/plants" element={user.superAdmin ? <Plants /> : <Navigate to={home} replace />} />
        <Route path="/my-work" element={<Guard manager={false}><MyWork /></Guard>} />
        <Route path="/history" element={<Guard manager={false}><History /></Guard>} />
        <Route path="/assets" element={<Assets />} />
        <Route path="/monitoring" element={<Monitoring />} />
        <Route path="/work-orders" element={<WorkOrders />} />
        <Route path="/predictions" element={<Predictions />} />
      </Route>
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes>
  );
}
