'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, todayStr } from '@/lib/api';
import { Button, Card, Empty, ErrorBox, Field, inputCls, Loading, PageTitle } from '@/components/ui';

export default function Itinerary() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['itinerary'], queryFn: () => api<any[]>('/itinerary') });
  const [f, setF] = useState({ kind: 'activity', title: '', date: todayStr(), notes: '' });
  const add = useMutation({ mutationFn: () => api('/itinerary/items', { method: 'POST', body: f }), onSuccess: () => { setF({ ...f, title: '', notes: '' }); qc.invalidateQueries({ queryKey: ['itinerary'] }); } });
  const del = useMutation({ mutationFn: (id: string) => api(`/itinerary/items/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['itinerary'] }) });
  const details = (add.error as any)?.details as { field: string; message: string }[] | undefined;
  return (
    <div>
      <PageTitle title="Trip itinerary" sub="Confirmed stays appear automatically. Add your own plans." />
      <div className="grid gap-6 md:grid-cols-[1fr_320px]">
        <section>
          {q.isLoading && <Loading />}{q.error && <ErrorBox error={q.error} />}
          {q.data?.length === 0 && <Empty title="Your itinerary is empty" hint="Book a stay or add an activity." />}
          <ol className="space-y-3">
            {q.data?.map((i) => (
              <li key={i.id}><Card className="flex items-start justify-between gap-3 p-4">
                <div><p className="text-xs font-semibold uppercase tracking-wide text-brand-700">{i.kind}</p><p className="font-semibold">{i.title}</p><p className="text-sm text-slate-600">{fmtDate(i.date)}{i.endDate ? ` → ${fmtDate(i.endDate)}` : ''}{i.reference ? ` · ${i.reference}` : ''}</p>{i.notes && <p className="text-sm text-slate-500">{i.notes}</p>}</div>
                {i.kind !== 'stay' && <Button variant="ghost" aria-label={`Remove ${i.title}`} onClick={() => del.mutate(i.id)}>Remove</Button>}
              </Card></li>
            ))}
          </ol>
        </section>
        <Card className="h-fit p-4">
          <h2 className="mb-3 font-bold">Add to itinerary</h2>
          <form onSubmit={(e) => { e.preventDefault(); add.mutate(); }} className="space-y-3">
            <Field label="Type"><select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="activity">Activity</option><option value="transport">Transport</option><option value="note">Note</option></select></Field>
            <Field label="Title" error={details?.find((d) => d.field === 'title')?.message}><input className={inputCls} required minLength={2} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
            <Field label="Date"><input type="date" className={inputCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Notes"><textarea className={inputCls} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
            {add.error && !details && <ErrorBox error={add.error} />}
            <Button type="submit" loading={add.isPending} className="w-full">Add</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
