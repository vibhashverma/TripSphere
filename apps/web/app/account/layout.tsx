'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { RequireRole, cx } from '@/components/ui';

const TABS = [['/account/bookings', 'My bookings'], ['/account/itinerary', 'Itinerary'], ['/account/notifications', 'Notifications'], ['/account/profile', 'Profile']];
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <RequireRole roles={['traveler']}>
      <nav aria-label="Account" className="mb-6 flex gap-1 border-b border-slate-200">
        {TABS.map(([h, l]) => <Link key={h} href={h} aria-current={path.startsWith(h) ? 'page' : undefined} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-semibold', path.startsWith(h) ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900')}>{l}</Link>)}
      </nav>
      {children}
    </RequireRole>
  );
}
