import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth, isManager } from '../lib/auth.jsx';
import { initials } from '../lib/format.js';
import { ROLE_LABEL } from '../lib/labels.js';

const MANAGER_NAV = [
  ['/overview', 'Overview'], ['/monitoring', 'Monitoring'], ['/assets', 'Assets'], ['/work-orders', 'Work orders'],
  ['/predictions', 'AI predictions'], ['/team', 'Team'], ['/reports', 'Reports'],
];
const TECH_NAV = [
  ['/my-work', 'My work'], ['/monitoring', 'Monitoring'], ['/assets', 'Assets'], ['/work-orders', 'Work orders'],
  ['/predictions', 'AI predictions'], ['/history', 'History'],
];

export default function Layout() {
  const { user, logout, switchPlant } = useAuth();
  const { pathname } = useLocation();
  const manager = isManager(user);
  const nav = manager ? (user.superAdmin ? [...MANAGER_NAV, ['/plants', 'Plants']] : MANAGER_NAV) : TECH_NAV;
  const current = nav.find(([to]) => pathname.startsWith(to));
  const crumb = `${manager ? 'Manager' : 'Technician'} dashboard / ${current ? current[1] : ''}`;

  return (
    <div className="shell">
      <aside className="sidebar">
        <img className="logo" src="/logo.svg" alt="Petrel" />
        {user.superAdmin && user.plants.length > 1 ? (
          <select className="plant-select" aria-label="Plant" value={user.plant?.plant_id} onChange={(e) => switchPlant(e.target.value)}>
            {user.plants.map((p) => <option key={p.plant_id} value={p.plant_id}>{p.name}</option>)}
          </select>
        ) : (
          <p className="plant">{user.plant?.name}</p>
        )}
        <nav className="nav" aria-label="Main">
          {nav.map(([to, label]) => (
            <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'active' : '')}>{label}</NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <div className="who">
            <span className="avatar" aria-hidden="true">{initials(user.name)}</span>
            <span className="who-text">{user.name}<small>{ROLE_LABEL[user.role] || user.role}</small></span>
          </div>
          <span>{user.superAdmin ? 'Platform administrator' : user.role === 'admin' ? 'Administrator' : manager ? 'Manager' : 'Technician'} workspace</span>
          <button onClick={logout}>Sign out</button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">{crumb}</header>
        <main className="page"><Outlet /></main>
      </div>
    </div>
  );
}
