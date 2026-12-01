'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, money } from '@/lib/api';
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Loading, PageTitle, RequireRole } from '@/components/ui';

function Dashboard() {
  const qc = useQueryClient();
  const dash = useQuery({ queryKey: ['mgr-dash'], queryFn: () => api<any>('/manager/dashboard') });
  const props = useQuery({ queryKey: ['mgr-props'], queryFn: () => api<any[]>('/manager/properties') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', destination: '', city: '', country: '', currency: 'USD' });
  const create = useMutation({ mutationFn: () => api('/manager/properties', { method: 'POST', body: f }), onSuccess: () => { setOpen(false); setF({ name: '', destination: '', city: '', country: '', currency: 'USD' }); qc.invalidateQueries({ queryKey: ['mgr-props'] }); } });
  const stat = (label: string, v: React.ReactNode) => <Card className="p-4"><p className="text-sm text-slate-500">{label}</p><p className="text-2xl font-bold">{v}</p></Card>;
  return (
    <div>
      <PageTitle title="Property portal" sub="Manage properties, inventory, rates and reservations you are assigned to." actions={<div className="flex gap-2"><Link className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-100" href="/manager/reservations">Reservations</Link><Button onClick={() => setOpen(!open)}>{open ? 'Close' : 'Add property'}</Button></div>} />
      {dash.isLoading && <Loading />}{dash.error && <ErrorBox error={dash.error} />}
      {dash.data && <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">{stat('Confirmed bookings', dash.data.confirmedBookings)}{stat('Cancelled', dash.data.cancelledBookings)}{stat('Occupancy (next 30d)', `${dash.data.occupancyNext30DaysPct}%`)}{stat('Arrivals today', dash.data.arrivalsToday)}{stat('Arrivals next 7 days', dash.data.arrivalsNext7Days)}</div>}
      {open && (
        <Card className="mb-6 p-5"><form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="grid gap-3 sm:grid-cols-5">
          <Field label="Name"><input required minLength={2} className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Destination"><input required minLength={2} className={inputCls} value={f.destination} onChange={(e) => setF({ ...f, destination: e.target.value })} /></Field>
          <Field label="City"><input required minLength={2} className={inputCls} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
          <Field label="Country"><input required minLength={2} className={inputCls} value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} /></Field>
          <div className="flex items-end"><Button type="submit" loading={create.isPending} className="w-full">Create</Button></div>
          {create.error && <div className="sm:col-span-5"><ErrorBox error={create.error} /></div>}
        </form></Card>
      )}
      <h2 className="mb-3 text-xl font-bold">Your properties</h2>
      {props.isLoading && <Loading />}
      {props.data?.length === 0 && <Empty title="No properties assigned" hint="Create one, or ask an administrator to assign you." />}
      <ul className="grid gap-4 md:grid-cols-2">
        {props.data?.map((p) => <li key={p.id}><Link href={`/manager/properties/${p.id}`} className="block"><Card className="p-4 transition hover:shadow-md"><div className="flex justify-between"><p className="font-semibold">{p.name}</p><Badge status={p.status === 'active' ? 'succeeded' : 'cancelled'} /></div><p className="text-sm text-slate-600">{p.city}, {p.country} · {p.roomTypes} room types · {p.currency} · tax {(Number(p.taxRate) * 100).toFixed(0)}%</p></Card></Link></li>)}
      </ul>
    </div>
  );
}
export default function Page() { return <RequireRole roles={['property_manager', 'admin']}><Dashboard /></RequireRole>; }
void money;
