import { createContext, useContext, useEffect, useState } from 'react';
import { api, getToken, setPlant, setToken } from './api.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);
export const isManager = (user) => user && ['manager', 'admin'].includes(user.role);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!getToken());

  const loadMe = async () => {
    const { user: me } = await api.get('/auth/me');
    // keep the stored plant choice in step with what the server actually used
    if (me.superAdmin) setPlant(me.plant?.plant_id); else setPlant(null);
    setUser(me);
    return me;
  };

  useEffect(() => {
    if (!getToken()) return;
    loadMe().catch(() => setToken(null)).finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const out = () => setUser(null);
    window.addEventListener('petrel:signed-out', out);
    return () => window.removeEventListener('petrel:signed-out', out);
  }, []);

  const login = async (username, password) => {
    const { token } = await api.post('/auth/login', { username, password });
    setToken(token);
    try { return await loadMe(); } catch (e) { setToken(null); throw e; }
  };
  const logout = () => { setToken(null); setPlant(null); setUser(null); };

  // Platform administrators only: look at another plant. Reloading re-fetches everything for that plant.
  const switchPlant = (id) => { setPlant(id); window.location.assign('/'); };

  return <AuthContext.Provider value={{ user, ready, login, logout, switchPlant, reloadUser: loadMe }}>{children}</AuthContext.Provider>;
}
