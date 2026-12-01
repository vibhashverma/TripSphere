'use client';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, addDaysStr, fmtDate, todayStr } from '@/lib/api';
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Loading, PageTitle, RequireRole } from '@/components/ui';

function SeasonForm({ onSave }: { onSave: (b: { name: string; startDate: string; endDate: string; multiplier: number }) => void }) {
  const [f, setF] = useState({ name: '', startDate: todayStr(), endDate: addDaysStr(todayStr(), 7), multiplier: 1.2 });
  return (
    <details className="text-xs"><summary className="cursor-pointer text-brand-700">Add season</summary>
      <div className="mt-1 flex flex-wrap items-end gap-1">
        <input aria-label="Season name" placeholder="Name" className="w-24 rounded border px-1" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input aria-label="Season start" type="date" className="rounded border px-1" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
        <input aria-label="Season end" type="date" className="rounded border px-1" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />
        <input aria-label="Multiplier" type="number" step="0.05" className="w-16 rounded border px-1" value={f.multiplier} onChange={(e) => setF({ ...f, multiplier: Number(e.target.value) })} />
        <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => onSave(f)}>Save</Button></div></details>
  );
}

function RoomsAndRates({ pid }: { pid: string }) {
  const qc = useQueryClient();
  const rooms = useQuery({ queryKey: ['mgr-rooms', pid], queryFn: () => api<any[]>(`/manager/properties/${pid}/rooms`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['mgr-rooms', pid] });
  const [nr, setNr] = useState({ name: '', totalUnits: 5, maxOccupancy: 2 });
  const addRoom = useMutation({ mutationFn: () => api(`/manager/properties/${pid}/rooms`, { method: 'POST', body: nr }), onSuccess: () => { setNr({ name: '', totalUnits: 5, maxOccupancy: 2 }); refresh(); } });
  const [plan, setPlan] = useState<Record<string, { name: string; baseRate: number }>>({});
  const addPlan = useMutation({ mutationFn: (rid: string) => api(`/manager/rooms/${rid}/rate-plans`, { method: 'POST', body: plan[rid] }), onSuccess: refresh });
  const setRate = useMutation({ mutationFn: (v: { id: string; baseRate: number }) => api(`/manager/rate-plans/${v.id}`, { method: 'PATCH', body: { baseRate: v.baseRate } }), onSuccess: refresh });
  const addSeason = useMutation({ mutationFn: (v: { id: string; body: object }) => api(`/manager/rate-plans/${v.id}/seasons`, { method: 'POST', body: v.body }), onSuccess: refresh });
  const delSeason = useMutation({ mutationFn: (id: string) => api(`/manager/seasons/${id}`, { method: 'DELETE' }), onSuccess: refresh });
  return (
    <div className="space-y-6">
      {rooms.isLoading && <Loading />}{rooms.error && <ErrorBox error={rooms.error} />}
      {rooms.data?.map((r) => (
        <Card key={r.id} className="p-5">
          <div className="flex flex-wrap justify-between gap-2"><h3 className="text-lg font-bold">{r.name}</h3><p className="text-sm text-slate-600">{r.totalUnits} units · max {r.maxOccupancy} guests</p></div>
          <table className="mt-3 w-full text-sm"><caption className="sr-only">Rate plans for {r.name}</caption><thead><tr className="text-left text-slate-500"><th className="py-1">Rate plan</th><th>Base rate</th><th>Terms</th><th>Seasons</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {r.ratePlans.map((p: any) => (
                <tr key={p.id} className="border-t align-top"><td className="py-2 font-medium">{p.name}</td>
                  <td><input aria-label={`Base rate for ${p.name}`} className="w-24 rounded border px-2 py-1" type="number" step="0.01" min="0.01" defaultValue={p.baseRate} onBlur={(e) => Number(e.target.value) !== Number(p.baseRate) && setRate.mutate({ id: p.id, baseRate: Number(e.target.value) })} /></td>
                  <td>{p.refundable ? 'Refundable' : 'Non-refundable'}{p.breakfast ? ' · breakfast' : ''}</td>
                  <td>{p.seasons.map((s: any) => <div key={s.id} className="text-xs">{s.name} ×{s.multiplier} ({fmtDate(s.start_date)}–{fmtDate(s.end_date)}) <button className="text-rose-700 underline" onClick={() => delSeason.mutate(s.id)} aria-label={`Delete season ${s.name}`}>x</button></div>)}
                    <SeasonForm onSave={(body) => addSeason.mutate({ id: p.id, body })} /></td>
                  <td><Badge status={p.status === 'active' ? 'succeeded' : 'cancelled'} /></td></tr>
              ))}
            </tbody></table>
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); addPlan.mutate(r.id); }}>
            <Field label="New rate plan"><input required minLength={2} className={inputCls} value={plan[r.id]?.name ?? ''} onChange={(e) => setPlan({ ...plan, [r.id]: { baseRate: plan[r.id]?.baseRate ?? 100, name: e.target.value } })} /></Field>
            <Field label="Base rate"><input required type="number" step="0.01" min="0.01" className={inputCls} value={plan[r.id]?.baseRate ?? 100} onChange={(e) => setPlan({ ...plan, [r.id]: { name: plan[r.id]?.name ?? '', baseRate: Number(e.target.value) } })} /></Field>
            <Button type="submit" variant="secondary">Add plan</Button>
          </form>
        </Card>
      ))}
      {(addPlan.error || setRate.error || addSeason.error) && <ErrorBox error={addPlan.error ?? setRate.error ?? addSeason.error} />}
      <Card className="p-5"><h3 className="mb-3 font-bold">Add room type</h3>
        <form onSubmit={(e) => { e.preventDefault(); addRoom.mutate(); }} className="flex flex-wrap items-end gap-3">
          <Field label="Name"><input required minLength={2} className={inputCls} value={nr.name} onChange={(e) => setNr({ ...nr, name: e.target.value })} /></Field>
          <Field label="Units"><input type="number" min={0} className={inputCls} value={nr.totalUnits} onChange={(e) => setNr({ ...nr, totalUnits: Number(e.target.value) })} /></Field>
          <Field label="Max guests"><input type="number" min={1} max={12} className={inputCls} value={nr.maxOccupancy} onChange={(e) => setNr({ ...nr, maxOccupancy: Number(e.target.value) })} /></Field>
          <Button type="submit" loading={addRoom.isPending}>Add room type</Button>
        </form>{addRoom.error && <div className="mt-3"><ErrorBox error={addRoom.error} /></div>}
        <p className="mt-2 text-xs text-slate-500">After adding a room, set its inventory in the Inventory tab so it can be searched and booked.</p>
      </Card>
    </div>
  );
}

function InventoryCalendar({ pid }: { pid: string }) {
  const qc = useQueryClient();
  const rooms = useQuery({ queryKey: ['mgr-rooms', pid], queryFn: () => api<any[]>(`/manager/properties/${pid}/rooms`) });
  const [rid, setRid] = useState('');
  const [start, setStart] = useState(todayStr());
  const room = rid || rooms.data?.[0]?.id;
  const to = addDaysStr(start, 34);
  const inv = useQuery({ queryKey: ['mgr-inv', room, start], queryFn: () => api<any[]>(`/manager/rooms/${room}/inventory`, { query: { from: start, to } }), enabled: !!room });
  const [bulk, setBulk] = useState({ startDate: todayStr(), endDate: addDaysStr(todayStr(), 29), totalUnits: 5 });
  const save = useMutation({ mutationFn: () => api(`/manager/rooms/${room}/inventory`, { method: 'PUT', body: bulk }), onSuccess: () => qc.invalidateQueries({ queryKey: ['mgr-inv'] }) });
  if (rooms.isLoading) return <Loading />;
  if (!rooms.data?.length) return <Empty title="Add a room type first" />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Room type"><select className={inputCls} value={room} onChange={(e) => setRid(e.target.value)}>{rooms.data.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
        <Field label="Show 5 weeks from"><input type="date" className={inputCls} value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      </div>
      {inv.isLoading && <Loading />}{inv.error && <ErrorBox error={inv.error} />}
      {inv.data && (
        <div role="grid" aria-label="Inventory calendar" className="grid grid-cols-7 gap-1 text-xs">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} role="columnheader" className="text-center font-semibold text-slate-500">{d}</div>)}
          {Array.from({ length: (new Date(start + 'T00:00:00Z').getUTCDay() + 6) % 7 }).map((_, i) => <div key={'pad' + i} />)}
          {inv.data.map((d) => {
            const full = d.available === 0;
            return <div key={d.date} role="gridcell" aria-label={`${d.date}: ${d.available} available of ${d.total}`} className={`rounded-lg border p-1.5 ${full ? 'border-rose-300 bg-rose-50' : d.available <= 1 ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}>
              <div className="font-semibold">{Number(d.date.slice(8))}<span className="ml-1 font-normal text-slate-400">{d.date.slice(5, 7)}</span></div>
              <div>{d.available}/{d.total} free</div><div className="text-slate-500">h{d.held} b{d.booked}</div></div>;
          })}
        </div>
      )}
      <p className="text-xs text-slate-500">h = held (checkout in progress), b = booked (confirmed). Totals cannot be lowered below held + booked.</p>
      <Card className="p-4"><h3 className="mb-2 font-bold">Set total units for a date range</h3>
        <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="flex flex-wrap items-end gap-3">
          <Field label="From"><input type="date" min={todayStr()} className={inputCls} value={bulk.startDate} onChange={(e) => setBulk({ ...bulk, startDate: e.target.value })} /></Field>
          <Field label="To (inclusive)"><input type="date" className={inputCls} value={bulk.endDate} onChange={(e) => setBulk({ ...bulk, endDate: e.target.value })} /></Field>
          <Field label="Total units"><input type="number" min={0} className={inputCls} value={bulk.totalUnits} onChange={(e) => setBulk({ ...bulk, totalUnits: Number(e.target.value) })} /></Field>
          <Button type="submit" loading={save.isPending}>Apply</Button>
        </form>
        {save.error && <div className="mt-3"><ErrorBox error={save.error} /></div>}{save.isSuccess && <p role="status" className="mt-2 text-sm text-emerald-700">Inventory updated.</p>}
      </Card>
    </div>
  );
}

function Policy({ pid }: { pid: string }) {
  const [p, setP] = useState({ name: 'Custom', freeUntilDays: 2, lateFeePercent: 50, noshowFeePercent: 100 });
  const save = useMutation({ mutationFn: () => api(`/manager/properties/${pid}/cancellation-policy`, { method: 'PUT', body: p }) });
  return (
    <Card className="max-w-lg p-5"><form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
      <Field label="Policy name"><input className={inputCls} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
      <Field label="Free cancellation until (days before check-in)"><input type="number" min={0} max={60} className={inputCls} value={p.freeUntilDays} onChange={(e) => setP({ ...p, freeUntilDays: Number(e.target.value) })} /></Field>
      <Field label="Late cancellation fee (% of total)"><input type="number" min={0} max={100} className={inputCls} value={p.lateFeePercent} onChange={(e) => setP({ ...p, lateFeePercent: Number(e.target.value) })} /></Field>
      <Field label="No-show fee (%)"><input type="number" min={0} max={100} className={inputCls} value={p.noshowFeePercent} onChange={(e) => setP({ ...p, noshowFeePercent: Number(e.target.value) })} /></Field>
      {save.error && <ErrorBox error={save.error} />}{save.isSuccess && <p role="status" className="text-sm text-emerald-700">Policy saved. Applies to new bookings; existing bookings keep the policy they were made under.</p>}
      <Button type="submit" loading={save.isPending}>Save policy</Button></form></Card>
  );
}

function Page() {
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useState<'rooms' | 'inventory' | 'policy'>('rooms');
  const tabs = [['rooms', 'Rooms & rates'], ['inventory', 'Inventory calendar'], ['policy', 'Cancellation policy']] as const;
  return (
    <div><PageTitle title="Manage property" />
      <div role="tablist" className="mb-5 flex gap-1 border-b">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600'}`}>{l}</button>)}</div>
      {tab === 'rooms' && <RoomsAndRates pid={id} />}{tab === 'inventory' && <InventoryCalendar pid={id} />}{tab === 'policy' && <Policy pid={id} />}
    </div>
  );
}
export default function ManagePage() { return <RequireRole roles={['property_manager', 'admin']}><Page /></RequireRole>; }
