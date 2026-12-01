'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { homeFor, useAuth } from '@/lib/auth';
import { Button } from './ui';

export function Header() {
  const { session, ready, logout } = useAuth();
  const router = useRouter();
  const role = session?.user.role;
  const unread = useQuery({ queryKey: ['notifications'], queryFn: () => api<any[]>('/notifications'), enabled: role === 'traveler', refetchInterval: 30_000 });
  const n = unread.data?.filter((x) => !x.read).length ?? 0;
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-brand-700"><span aria-hidden className="grid h-8 w-8 place-items-center rounded-lg bg-brand-600 text-white">T</span>TripSphere</Link>
        <nav aria-label="Main" className="flex flex-wrap items-center gap-1 text-sm font-medium">
          <Link className="rounded px-3 py-2 hover:bg-slate-100" href="/search">Search stays</Link>
          {role === 'traveler' && <>
            <Link className="rounded px-3 py-2 hover:bg-slate-100" href="/account/bookings">My trips</Link>
            <Link className="rounded px-3 py-2 hover:bg-slate-100" href="/account/itinerary">Itinerary</Link>
            <Link className="relative rounded px-3 py-2 hover:bg-slate-100" href="/account/notifications">Notifications{n > 0 && <span className="ml-1 rounded-full bg-rose-600 px-1.5 text-xs text-white" aria-label={`${n} unread`}>{n}</span>}</Link>
          </>}
          {role === 'property_manager' && <Link className="rounded px-3 py-2 hover:bg-slate-100" href="/manager">Property portal</Link>}
          {role === 'support_agent' && <Link className="rounded px-3 py-2 hover:bg-slate-100" href="/support">Support desk</Link>}
          {role === 'admin' && <Link className="rounded px-3 py-2 hover:bg-slate-100" href="/admin">Admin</Link>}
          {ready && (session ? (
            <>
              <Link className="rounded px-3 py-2 text-slate-600 hover:bg-slate-100" href={role === 'traveler' ? '/account/profile' : homeFor(role!)}>{session.user.fullName.split(' ')[0]}</Link>
              <Button variant="secondary" onClick={async () => { await logout(); router.push('/'); }}>Sign out</Button>
            </>
          ) : (
            <><Link className="rounded px-3 py-2 hover:bg-slate-100" href="/login">Sign in</Link><Link href="/register" className="rounded-lg bg-brand-600 px-3 py-2 text-white hover:bg-brand-700">Create account</Link></>
          ))}
        </nav>
      </div>
    </header>
  );
}
