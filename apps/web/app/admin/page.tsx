'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, money } from '@/lib/api';
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, PageTitle, Pager, RequireRole } from '@/components/ui';

const TABS = ['Overview', 'Users', 'Payments', 'Audit log', 'System'] as const;

function Overview() {
  const q = useQuery({ queryKey: ['adm-analytics'], queryFn: () => api<any>('/admin/analytics') });
  if (q.isLoading) return <Loading />; if (q.error) return <ErrorBox error={q.error} />;
  const t = q.data.totals;
  const stat = (l: string, v: React.ReactNode) => <Card key={l} className="p-4"><p className="text-sm text-slate-500">{l}</p><p className="text-2xl font-bold">{v}</p></Card>;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">{[stat('Users', t.users), stat('Active properties', t.activeProperties), stat('Confirmed', t.confirmedBookings), stat('All reservations', t.totalReservations), stat('Cancelled', t.cancelledBookings), stat('Gross revenue*', t.grossRevenue)]}</div>
      <p className="text-xs text-slate-500">*Sum of confirmed amounts across currencies (demo figure, not converted).</p>
      <Card className="overflow-x-auto"><table className="w-full text-sm"><caption className="p-3 text-left font-bold">Destination analytics (computed by the search service)</caption><thead><tr className="bg-slate-50 text-left"><th className="p-3">Destination</th><th>Properties</th><th>Avg from-price</th><th>Avg rating</th><th>Bookings</th><th>30-day occupancy</th></tr></thead>
        <tbody>{q.data.destinations.map((d: any) => <tr key={d.destination} className="border-t"><td className="p-3 font-medium">{d.destination}</td><td>{d.properties}</td><td>{d.avg_from_price}</td><td>{d.avg_rating}</td><td>{d.bookings}</td><td>{d.occupancy_pct}%</td></tr>)}</tbody></table></Card>
    </div>
  );
}

function Users() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1), [s, setS] = useState('');
  const q = useQuery({ queryKey: ['adm-users', page, s], queryFn: () => api<any[]>('/admin/users', { query: { page, pageSize: 10, q: s }, withMeta: true }), placeholderData: (p) => p });
  const upd = useMutation({ mutationFn: (v: { id: string; body: object }) => api(`/admin/users/${v.id}`, { method: 'PATCH', body: v.body }), onSuccess: () => qc.invalidateQueries({ queryKey: ['adm-users'] }) });
  const res = q.data as any;
  return (
    <div><Field label="Search users"><input className={inputCls + ' max-w-sm'} value={s} onChange={(e) => { setS(e.target.value); setPage(1); }} /></Field>
      {q.isLoading && <Loading />}{upd.error && <ErrorBox error={upd.error} />}
      {res && <Card className="mt-3 overflow-x-auto"><table className="w-full text-sm"><caption className="sr-only">Users</caption><thead><tr className="bg-slate-50 text-left"><th className="p-3">User</th><th>Role</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{res.data.map((u: any) => <tr key={u.id} className="border-t"><td className="p-3">{u.fullName}<div className="text-xs text-slate-500">{u.email}</div></td>
          <td><select aria-label={`Role for ${u.email}`} className="rounded border px-2 py-1" value={u.role} onChange={(e) => upd.mutate({ id: u.id, body: { role: e.target.value } })}>{['traveler', 'property_manager', 'support_agent', 'admin'].map((r) => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}</select></td>
          <td><Badge status={u.status === 'active' ? 'succeeded' : 'failed'} /> <span className="text-xs">{u.status}</span></td>
          <td><Button variant="ghost" onClick={() => upd.mutate({ id: u.id, body: { status: u.status === 'active' ? 'suspended' : 'active' } })}>{u.status === 'active' ? 'Suspend' : 'Reactivate'}</Button></td></tr>)}</tbody></table></Card>}
      {res && <Pager page={page} pageSize={res.meta.pageSize} total={res.meta.total} onPage={setPage} />}
    </div>
  );
}

function Payments() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['adm-pay'], queryFn: () => api<any>('/admin/payments', { query: { pageSize: 25 } }) });
  const jobs = useQuery({ queryKey: ['adm-jobs'], queryFn: () => api<any>('/admin/jobs') });
  const recon = useMutation({ mutationFn: () => api<any>('/admin/reconcile', { method: 'POST' }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['adm-pay'] }); } });
  const requeue = useMutation({ mutationFn: (id: number) => api(`/admin/jobs/${id}/requeue`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['adm-jobs'] }) });
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3"><Button onClick={() => recon.mutate()} loading={recon.isPending}>Run provider reconciliation</Button>{recon.data && <span role="status" className="text-sm">Checked {recon.data.paymentsChecked} payments ({recon.data.paymentMismatches} mismatches), {recon.data.inventoryChecked} rooms ({recon.data.inventoryMismatches} mismatches)</span>}</div>
      {q.isLoading && <Loading />}{q.error && <ErrorBox error={q.error} />}
      {q.data && <Card className="overflow-x-auto"><table className="w-full text-sm"><caption className="p-3 text-left font-bold">Recent payments (sandbox)</caption><thead><tr className="bg-slate-50 text-left"><th className="p-3">Booking</th><th>Amount</th><th>Payment</th><th>Reservation</th><th>Note</th></tr></thead>
        <tbody>{q.data.payments.map((p: any) => <tr key={p.id} className="border-t"><td className="p-3 font-mono">{p.reference}</td><td>{money(p.amount, p.currency)}</td><td><Badge status={p.status} /></td><td><Badge status={p.reservationStatus} /></td><td className="text-xs text-rose-700">{p.failureReason}</td></tr>)}</tbody></table></Card>}
      <Card className="p-4"><h3 className="font-bold">Reconciliation mismatches</h3>{q.data?.reconciliationMismatches.length === 0 ? <p className="text-sm text-slate-600">None recorded.</p> : <ul className="mt-2 text-sm">{q.data?.reconciliationMismatches.map((m: any) => <li key={m.id}>{m.entity_type} · internal <strong>{m.internal_state}</strong> vs provider <strong>{m.provider_state}</strong> → {m.resolution}</li>)}</ul>}</Card>
      <Card className="p-4"><h3 className="font-bold">Failed / dead background jobs</h3>
        {jobs.data && <p className="text-xs text-slate-500">Queue: {Object.entries(jobs.data.stats).map(([k, v]) => `${k} ${v}`).join(' · ')}</p>}
        {jobs.data?.jobs.length === 0 ? <p className="text-sm text-slate-600">No failed jobs.</p> : <ul className="mt-2 space-y-1 text-sm">{jobs.data?.jobs.map((j: any) => <li key={j.id} className="flex items-center justify-between gap-3"><span>#{j.id} {j.type} <Badge status={j.status === 'dead' ? 'failed' : 'pending'} /> {j.last_error}</span><Button variant="secondary" onClick={() => requeue.mutate(j.id)}>Requeue</Button></li>)}</ul>}</Card>
    </div>
  );
}

function Audit() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['adm-audit', page], queryFn: () => api<any[]>('/admin/audit-logs', { query: { page, pageSize: 15 }, withMeta: true }), placeholderData: (p) => p });
  const res = q.data as any;
  return (<div>{q.isLoading && <Loading />}{res && <Card className="overflow-x-auto"><table className="w-full text-sm"><caption className="sr-only">Audit log</caption><thead><tr className="bg-slate-50 text-left"><th className="p-3">When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Request</th></tr></thead>
    <tbody>{res.data.map((a: any) => <tr key={a.id} className="border-t"><td className="p-3 whitespace-nowrap">{new Date(a.at).toLocaleString()}</td><td>{a.actorRole}</td><td className="font-mono text-xs">{a.action}</td><td>{a.entityType} <span className="text-xs text-slate-500">{a.entityId?.slice(0, 8)}</span></td><td className="font-mono text-xs text-slate-500">{a.requestId?.slice(0, 8)}</td></tr>)}</tbody></table></Card>}
    {res && <Pager page={page} pageSize={res.meta.pageSize} total={res.meta.total} onPage={setPage} />}</div>);
}

function System() {
  const q = useQuery({ queryKey: ['adm-sys'], queryFn: () => api<any>('/admin/system'), refetchInterval: 10_000 });
  if (q.isLoading) return <Loading />; if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (<div className="grid gap-4 md:grid-cols-2"><Card className="p-5"><h3 className="mb-2 font-bold">Services</h3><ul className="space-y-1 text-sm">{[['Database', d.database], ['Pricing service', d.pricingService], ['Search service', d.searchService]].map(([n, s]) => <li key={n} className="flex justify-between">{n}<Badge status={s} /></li>)}</ul></Card>
    <Card className="p-5"><h3 className="mb-2 font-bold">Configuration</h3><p className="text-sm">Environment: {d.env}<br />Hold TTL: {d.holdTtlSeconds}s<br />Job queue: {Object.entries(d.jobs).map(([k, v]) => `${k} ${v}`).join(' · ')}</p></Card>
    <Card className="p-5 md:col-span-2"><h3 className="mb-2 font-bold">Role permission matrix</h3><div className="grid gap-3 sm:grid-cols-2">{Object.entries(d.permissions).map(([r, p]: any) => <div key={r}><p className="font-semibold">{r.replace('_', ' ')}</p><p className="text-xs text-slate-600">{p.join(' · ')}</p></div>)}</div></Card></div>);
}

function Admin() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview');
  return (
    <div><PageTitle title="Platform administration" />
      <div role="tablist" className="mb-5 flex flex-wrap gap-1 border-b">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600'}`}>{t}</button>)}</div>
      {tab === 'Overview' && <Overview />}{tab === 'Users' && <Users />}{tab === 'Payments' && <Payments />}{tab === 'Audit log' && <Audit />}{tab === 'System' && <System />}
    </div>
  );
}
export default function Page() { return <RequireRole roles={['admin']}><Admin /></RequireRole>; }
