'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, fmtDate, money } from '@/lib/api';
import { Badge, Card, Empty, ErrorBox, LinkButton, Loading, PageTitle, Pager } from '@/components/ui';

export default function Bookings() {
  const [scope, setScope] = useState<'all' | 'upcoming' | 'past'>('all');
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['reservations', scope, page], queryFn: () => api<any[]>('/reservations', { query: { scope, page, pageSize: 8 }, withMeta: true }), placeholderData: (p) => p });
  const res = q.data as any;
  return (
    <div>
      <PageTitle title="My bookings" actions={<LinkButton href="/search">Find a stay</LinkButton>} />
      <div role="tablist" aria-label="Booking filter" className="mb-4 flex gap-2">
        {(['all', 'upcoming', 'past'] as const).map((s) => <button key={s} role="tab" aria-selected={scope === s} onClick={() => { setScope(s); setPage(1); }} className={`rounded-full px-4 py-1.5 text-sm font-semibold capitalize ${scope === s ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-slate-300'}`}>{s}</button>)}
      </div>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} retry={() => q.refetch()} />}
      {res && res.data.length === 0 && <Empty title="No bookings here yet" hint="When you book a stay it will appear here." action={<LinkButton href="/">Start exploring</LinkButton>} />}
      <ul className="space-y-3">
        {res?.data.map((r: any) => (
          <li key={r.id}>
            <Link href={`/account/bookings/${r.id}`} className="block"><Card className="flex flex-wrap items-center justify-between gap-3 p-4 transition hover:shadow-md">
              <div><p className="font-semibold">{r.property.name} <span className="font-normal text-slate-500">· {r.room}</span></p><p className="text-sm text-slate-600">{fmtDate(r.checkIn)} → {fmtDate(r.checkOut)} · <span className="font-mono">{r.reference}</span></p></div>
              <div className="flex items-center gap-4"><Badge status={r.status} /><span className="font-bold">{money(r.total, r.currency)}</span></div>
            </Card></Link>
          </li>
        ))}
      </ul>
      {res && <Pager page={page} pageSize={res.meta.pageSize} total={res.meta.total} onPage={setPage} />}
    </div>
  );
}
