'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, money } from '@/lib/api';
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Loading, PageTitle, Pager, RequireRole } from '@/components/ui';

function Reservations() {
  const qc = useQueryClient();
  const [status, setStatus] = useState(''), [search, setSearch] = useState(''), [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['mgr-res', status, search, page], queryFn: () => api<any[]>('/manager/reservations', { query: { status, q: search, page, pageSize: 10 }, withMeta: true }), placeholderData: (p) => p });
  const cancel = useMutation({ mutationFn: (id: string) => api(`/reservations/${id}/cancel`, { method: 'POST', body: { reason: 'Cancelled by property' } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['mgr-res'] }) });
  const res = q.data as any;
  return (
    <div><PageTitle title="Reservations" sub="Guest data is limited to reservations at your properties." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Search reference / guest"><input className={inputCls} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} /></Field>
        <Field label="Status"><select className={inputCls} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option>{['confirmed', 'payment_pending', 'payment_failed', 'cancelled', 'refund_pending', 'refunded', 'partially_refunded', 'hold_expired'].map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}</select></Field>
      </div>
      {q.isLoading && <Loading />}{q.error && <ErrorBox error={q.error} />}{cancel.error && <ErrorBox error={cancel.error} />}
      {res?.data.length === 0 && <Empty title="No reservations found" />}
      {res?.data.length > 0 && (
        <Card className="overflow-x-auto"><table className="w-full text-sm"><caption className="sr-only">Reservations</caption>
          <thead><tr className="bg-slate-50 text-left text-slate-600"><th className="p-3">Reference</th><th>Guest</th><th>Room</th><th>Stay</th><th>Total</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{res.data.map((r: any) => (
            <tr key={r.id} className="border-t"><td className="p-3 font-mono">{r.reference}</td><td>{r.guests[0]?.fullName}<div className="text-xs text-slate-500">{r.guests[0]?.email}</div></td><td>{r.room}</td><td>{fmtDate(r.checkIn)} → {fmtDate(r.checkOut)}</td><td>{money(r.total, r.currency)}</td><td><Badge status={r.status} /></td>
              <td>{r.status === 'confirmed' && <Button variant="ghost" onClick={() => confirm(`Cancel ${r.reference}? Fee/refund follow the cancellation policy.`) && cancel.mutate(r.id)}>Cancel</Button>}</td></tr>))}</tbody></table></Card>
      )}
      {res && <Pager page={page} pageSize={res.meta.pageSize} total={res.meta.total} onPage={setPage} />}
    </div>
  );
}
export default function Page() { return <RequireRole roles={['property_manager', 'admin']}><Reservations /></RequireRole>; }
