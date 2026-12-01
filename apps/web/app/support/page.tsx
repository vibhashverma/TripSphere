'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, money } from '@/lib/api';
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Loading, PageTitle, RequireRole } from '@/components/ui';

function Desk() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<'reference' | 'q'>('reference');
  const [term, setTerm] = useState(''), [submitted, setSubmitted] = useState<{ mode: string; term: string } | null>(null);
  const [subject, setSubject] = useState('');
  const results = useQuery({ queryKey: ['support-search', submitted], queryFn: () => api<any[]>('/support/bookings', { query: { [submitted!.mode]: submitted!.term } }), enabled: !!submitted, retry: false });
  const requests = useQuery({ queryKey: ['support-requests'], queryFn: () => api<any[]>('/support/requests') });
  const cancel = useMutation({ mutationFn: (id: string) => api(`/reservations/${id}/cancel`, { method: 'POST', body: { reason: 'Cancelled on behalf of traveler by support' } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['support-search'] }) });
  const create = useMutation({ mutationFn: (rid: string) => api('/support/requests', { method: 'POST', body: { reservationId: rid, subject } }), onSuccess: () => { setSubject(''); qc.invalidateQueries({ queryKey: ['support-requests'] }); } });
  const resolve = useMutation({ mutationFn: (id: string) => api(`/support/requests/${id}`, { method: 'PATCH', body: { status: 'resolved' } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['support-requests'] }) });
  return (
    <div className="space-y-8"><PageTitle title="Support desk" sub="Traveler emails are masked. Every lookup is audited." />
      <Card className="p-5"><form onSubmit={(e) => { e.preventDefault(); setSubmitted({ mode, term: term.trim() }); }} className="flex flex-wrap items-end gap-3" role="search">
        <Field label="Search by"><select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as any)}><option value="reference">Booking reference</option><option value="q">Guest name / email</option></select></Field>
        <Field label={mode === 'reference' ? 'Reference (TS-XXXXXXXX)' : 'Name or email'}><input className={inputCls} required minLength={2} value={term} onChange={(e) => setTerm(e.target.value)} /></Field>
        <Button type="submit">Look up</Button></form></Card>
      {results.isFetching && <Loading />}{results.error && <ErrorBox error={results.error} />}{cancel.error && <ErrorBox error={cancel.error} />}
      {results.data?.length === 0 && <Empty title="No booking found" hint="Check the reference or try a different search." />}
      <ul className="space-y-4">{results.data?.map((r) => (
        <li key={r.id}><Card className="p-5">
          <div className="flex flex-wrap justify-between gap-2"><div><p className="font-mono text-lg font-bold">{r.reference}</p><p className="text-sm text-slate-600">{r.property.name} · {r.room} · {fmtDate(r.checkIn)} → {fmtDate(r.checkOut)}</p></div><Badge status={r.status} /></div>
          <div className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
            <div><p className="text-slate-500">Guest</p><p>{r.guests[0]?.fullName} · {r.guests[0]?.email ?? '—'}</p></div>
            <div><p className="text-slate-500">Total</p><p className="font-semibold">{money(r.total, r.currency)}</p></div>
            <div><p className="text-slate-500">Payments</p>{r.payments.map((p: any) => <p key={p.id}>{money(p.amount, p.currency)} <Badge status={p.status} /> {p.failureReason && <span className="text-xs text-rose-700">{p.failureReason}</span>}</p>)}{r.payments.length === 0 && <p>None</p>}</div>
          </div>
          {r.refund && <p className="mt-2 text-sm">Refund: {money(r.refund.amount, r.currency)} <Badge status={r.refund.status} /></p>}
          <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold text-brand-700">History</summary><ol className="mt-1 space-y-1">{r.history.map((h: any, i: number) => <li key={i}>{new Date(h.at).toLocaleString()} — <Badge status={h.to} /> by {h.by}</li>)}</ol></details>
          <div className="mt-4 flex flex-wrap items-end gap-3 border-t pt-4">
            <Field label="Log a support request"><input className={inputCls} placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
            <Button variant="secondary" disabled={subject.trim().length < 3} onClick={() => create.mutate(r.id)}>Create request</Button>
            {r.status === 'confirmed' && <Button variant="danger" onClick={() => confirm(`Cancel ${r.reference} on the traveler's behalf?`) && cancel.mutate(r.id)}>Cancel for traveler</Button>}
          </div>
        </Card></li>))}</ul>
      <section><h2 className="mb-3 text-xl font-bold">Support requests</h2>
        {requests.data?.length === 0 && <Empty title="No support requests" />}
        <ul className="space-y-2">{requests.data?.map((s) => <li key={s.id}><Card className="flex items-center justify-between p-3 text-sm"><span><strong>{s.subject}</strong> <span className="font-mono text-slate-500">{s.reference}</span></span><span className="flex items-center gap-3"><Badge status={s.status === 'resolved' ? 'succeeded' : 'pending'} />{s.status !== 'resolved' && <button className="font-semibold text-brand-700 underline" onClick={() => resolve.mutate(s.id)}>Resolve</button>}</span></Card></li>)}</ul></section>
    </div>
  );
}
export default function Page() { return <RequireRole roles={['support_agent', 'admin']}><Desk /></RequireRole>; }
