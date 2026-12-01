'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { loadSession, onSession, setSession, api, type Session, type Role } from './api';

const Ctx = createContext<{ session: Session | null; ready: boolean; logout: () => Promise<void> }>({ session: null, ready: false, logout: async () => {} });
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setS] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => { setS(loadSession()); setReady(true); return onSession(() => setS(loadSession())); }, []);
  const logout = async () => { const s = loadSession(); if (s) await api('/auth/logout', { method: 'POST', body: { refreshToken: s.refreshToken } }).catch(() => {}); setSession(null); };
  return <Ctx.Provider value={{ session, ready, logout }}>{children}</Ctx.Provider>;
}

export const homeFor = (r: Role) => ({ traveler: '/account/bookings', property_manager: '/manager', support_agent: '/support', admin: '/admin' }[r]);
