// Typed API client. Tokens: access token in memory + localStorage, refresh token in localStorage (trade-off documented in docs/security).
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any, public requestId?: string) { super(message); }
}
export interface Session { accessToken: string; refreshToken: string; user: { id: string; email: string; fullName: string; role: Role; phone?: string | null } }
export type Role = 'traveler' | 'property_manager' | 'support_agent' | 'admin';

const KEY = 'tripsphere.session';
let session: Session | null = null;
const listeners = new Set<() => void>();

export function loadSession(): Session | null {
  if (session) return session;
  if (typeof window === 'undefined') return null;
  try { session = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { session = null; }
  return session;
}
export function setSession(s: Session | null) {
  session = s;
  if (typeof window !== 'undefined') { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); }
  listeners.forEach((l) => l());
}
export const onSession = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const s = loadSession();
  if (!s) return false;
  refreshing ??= (async () => {
    try {
      const r = await fetch(`${API_URL}/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: s.refreshToken }) });
      if (!r.ok) { setSession(null); return false; }
      setSession((await r.json()).data); return true;
    } catch { return false; } finally { setTimeout(() => (refreshing = null), 0); }
  })();
  return refreshing;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; query?: Record<string, unknown>; idempotencyKey?: string; auth?: boolean; withMeta?: boolean } = {}): Promise<T> {
  const qs = opts.query ? '?' + new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => [k, String(v)])).toString() : '';
  const run = async () => {
    const s = loadSession();
    return fetch(`${API_URL}${path}${qs}`, {
      method: opts.method ?? 'GET',
      headers: { ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(s ? { authorization: `Bearer ${s.accessToken}` } : {}), ...(opts.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  };
  let res: Response;
  try { res = await run(); } catch { throw new ApiError(0, 'network', 'Cannot reach the server. Check your connection and try again.'); }
  if (res.status === 401 && loadSession() && (await refresh())) res = await run();
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'error', json?.error?.message ?? 'Something went wrong', json?.error?.details, json?.error?.requestId);
  return (opts.withMeta ? json : json.data) as T;
}

export const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());

export const money = (v: string | number, cur: string) => new Intl.NumberFormat('en', { style: 'currency', currency: cur, maximumFractionDigits: cur === 'JPY' ? 0 : 2 }).format(Number(v));
export const fmtDate = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const todayStr = () => new Date().toISOString().slice(0, 10);
export const addDaysStr = (d: string, n: number) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
