'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { ApiError, type Role } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');

export function Button({ variant = 'primary', loading, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; loading?: boolean }) {
  const v = { primary: 'bg-brand-600 text-white hover:bg-brand-700', secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-100', danger: 'bg-rose-600 text-white hover:bg-rose-700', ghost: 'text-brand-700 hover:bg-brand-50' }[variant];
  return <button {...p} disabled={p.disabled || loading} aria-busy={loading} className={cx('inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60', v, className)}>{loading && <Spinner small />}{children}</button>;
}
export const LinkButton = ({ href, children, variant = 'primary', className }: { href: string; children: ReactNode; variant?: 'primary' | 'secondary'; className?: string }) =>
  <Link href={href} className={cx('inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold transition', variant === 'primary' ? 'bg-brand-600 text-white hover:bg-brand-700' : 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-100', className)}>{children}</Link>;

export const Card = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx('rounded-xl border border-slate-200 bg-white shadow-sm', className)}>{children}</div>;

export function Spinner({ small }: { small?: boolean }) {
  return <span role="status" aria-label="Loading" className={cx('inline-block animate-spin rounded-full border-2 border-slate-300 border-t-brand-600', small ? 'h-4 w-4' : 'h-6 w-6')} />;
}
export const Loading = ({ label = 'Loading…' }: { label?: string }) => <div className="flex items-center gap-3 p-6 text-slate-600" aria-live="polite"><Spinner />{label}</div>;

export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  const e = error as ApiError;
  return (
    <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
      <p className="font-semibold">{e?.message ?? 'Something went wrong'}</p>
      {Array.isArray(e?.details) && <ul className="mt-1 list-disc pl-5">{e.details.map((d: any, i: number) => <li key={i}>{d.field ? `${d.field}: ` : ''}{d.message}</li>)}</ul>}
      {e?.requestId && <p className="mt-1 text-xs text-rose-600">Reference: {e.requestId}</p>}
      {retry && <button onClick={retry} className="mt-2 font-semibold underline">Try again</button>}
    </div>
  );
}
export const Empty = ({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) =>
  <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center"><p className="text-lg font-semibold">{title}</p>{hint && <p className="mt-1 text-slate-600">{hint}</p>}{action && <div className="mt-4">{action}</div>}</div>;

export function Field({ label, error, children, hint }: { label: string; error?: string; children: ReactNode; hint?: string }) {
  return <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">{label}</span>{children}{hint && !error && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}{error && <span role="alert" className="mt-1 block text-xs font-medium text-rose-700">{error}</span>}</label>;
}
export const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-brand-600 aria-[invalid=true]:border-rose-500';

const STATUS: Record<string, string> = {
  confirmed: 'bg-emerald-100 text-emerald-800', payment_pending: 'bg-amber-100 text-amber-800', payment_failed: 'bg-rose-100 text-rose-800', hold_expired: 'bg-slate-200 text-slate-700',
  cancelled: 'bg-slate-200 text-slate-700', refund_pending: 'bg-sky-100 text-sky-800', refunded: 'bg-sky-100 text-sky-800', partially_refunded: 'bg-sky-100 text-sky-800', refund_failed: 'bg-rose-100 text-rose-800',
  succeeded: 'bg-emerald-100 text-emerald-800', failed: 'bg-rose-100 text-rose-800', pending: 'bg-amber-100 text-amber-800', up: 'bg-emerald-100 text-emerald-800', down: 'bg-rose-100 text-rose-800',
};
export const Badge = ({ status }: { status: string }) => <span className={cx('inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold', STATUS[status] ?? 'bg-slate-100 text-slate-700')}>{status.replace(/_/g, ' ')}</span>;

const ART = [['#0f766e', '#22d3ee'], ['#9333ea', '#f472b6'], ['#ea580c', '#fbbf24'], ['#1d4ed8', '#38bdf8'], ['#15803d', '#a3e635'], ['#be123c', '#fb923c'], ['#0f172a', '#6366f1']];
/** Deterministic generated artwork (no third-party image licensing; synthetic data). */
export function PropertyArt({ seed, label, className }: { seed: string; label?: string; className?: string }) {
  const h = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const [a, b] = ART[h % ART.length];
  return (
    <div role="img" aria-label={label ?? `Illustration for ${seed}`} className={cx('relative overflow-hidden', className)} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
      <svg className="absolute inset-0 h-full w-full opacity-25" viewBox="0 0 200 120" preserveAspectRatio="none" aria-hidden><circle cx={40 + (h % 80)} cy="30" r="22" fill="white" /><path d="M0 120 L50 70 L90 100 L140 50 L200 110 L200 120Z" fill="white" /></svg>
    </div>
  );
}
export const Stars = ({ n }: { n?: number | null }) => n ? <span aria-label={`${n} star property`} className="text-amber-500">{'★'.repeat(n)}</span> : null;

export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { session, ready } = useAuth();
  const router = useRouter();
  useEffect(() => { if (ready && !session) router.replace('/login?next=' + encodeURIComponent(location.pathname)); }, [ready, session, router]);
  if (!ready) return <Loading />;
  if (!session) return <Loading label="Redirecting to sign in…" />;
  if (!roles.includes(session.user.role)) return <div className="mx-auto max-w-xl p-10"><Empty title="You do not have access to this area" hint="Your account role does not include this portal." action={<LinkButton href="/">Back to home</LinkButton>} /></div>;
  return <>{children}</>;
}

export function PageTitle({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-2xl font-bold tracking-tight">{title}</h1>{sub && <p className="text-slate-600">{sub}</p>}</div>{actions}</div>;
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="mt-6 flex items-center justify-center gap-3 text-sm">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
      <span aria-live="polite">Page {page} of {pages}</span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
    </nav>
  );
}
