'use client';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, money } from '@/lib/api';
import { Badge, Button, Card, ErrorBox, LinkButton, Loading } from '@/components/ui';

function Detail() {
  const { id } = useParams<{ id: string }>();
  const just = useSearchParams().get('just');
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const q = useQuery({ queryKey: ['reservation', id], queryFn: () => api<any>(`/reservations/${id}`), staleTime: 0, refetchInterval: (query) => ['payment_pending', 'refund_pending'].includes((query.state.data as any)?.status) ? 4000 : false });
  const quote = useQuery({ queryKey: ['cancel-quote', id], queryFn: () => api<any>(`/reservations/${id}/cancellation-quote`), enabled: confirming, retry: false });
  const cancel = useMutation({ mutationFn: () => api<any>(`/reservations/${id}/cancel`, { method: 'POST', body: { reason: 'Cancelled by traveler' } }), onSuccess: () => { setConfirming(false); qc.invalidateQueries(); } });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const r = q.data;
  const cur = r.currency;
  const msg: Record<string, string> = {
    confirmed: 'Your booking is confirmed. A confirmation has been sent to your notifications.', payment_pending: 'Waiting for the payment provider to confirm. This page updates automatically.',
    payment_failed: 'Payment failed — your booking is NOT confirmed. You can retry from checkout while the hold lasts.', hold_expired: 'The hold expired before payment completed. No booking was made.',
    cancelled: 'This booking was cancelled.', refund_pending: 'Cancelled — your refund is being processed.', refunded: 'Cancelled and fully refunded.', partially_refunded: 'Cancelled — refunded minus the cancellation fee.', refund_failed: 'Cancelled — the refund hit a problem and support is resolving it.',
  };
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {just && r.status === 'confirmed' && <div role="status" className="rounded-xl bg-emerald-50 p-4 font-semibold text-emerald-900 ring-1 ring-emerald-200">🎉 Booking confirmed! Reference <span className="font-mono">{r.reference}</span></div>}
      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-bold">{r.property.name}</h1><p className="text-slate-600">{r.room} · {r.ratePlan} · {r.property.city}, {r.property.country}</p></div><Badge status={r.status} /></div>
        <p className="mt-3 text-sm" role="status">{msg[r.status]}</p>
        <dl className="mt-4 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          <div><dt className="text-slate-500">Reference</dt><dd className="font-mono font-semibold">{r.reference}</dd></div>
          <div><dt className="text-slate-500">Dates</dt><dd>{fmtDate(r.checkIn)} → {fmtDate(r.checkOut)}</dd></div>
          <div><dt className="text-slate-500">Guests</dt><dd>{r.guests.map((g: any) => g.fullName).join(', ')} ({r.adults} adult{r.adults > 1 ? 's' : ''}{r.children ? `, ${r.children} children` : ''})</dd></div>
          <div><dt className="text-slate-500">Total paid</dt><dd className="font-bold">{money(r.total, cur)} <span className="font-normal text-slate-500">(incl. {money(r.tax, cur)} tax)</span></dd></div>
          {r.cancellationFee && <div><dt className="text-slate-500">Cancellation fee</dt><dd>{money(r.cancellationFee, cur)}</dd></div>}
          {r.refund && <div><dt className="text-slate-500">Refund</dt><dd>{money(r.refund.amount, cur)} <Badge status={r.refund.status} /></dd></div>}
        </dl>
        {r.status === 'confirmed' && !confirming && <Button variant="danger" className="mt-5" onClick={() => setConfirming(true)}>Cancel booking</Button>}
        {r.status === 'confirmed' && confirming && (
          <div className="mt-5 rounded-lg border border-rose-200 bg-rose-50 p-4" role="alertdialog" aria-label="Confirm cancellation">
            {quote.isLoading && <Loading label="Calculating your refund…" />}
            {quote.error && <ErrorBox error={quote.error} />}
            {quote.data && <p className="text-sm">If you cancel now: fee <strong>{money(quote.data.fee, cur)}</strong>, refund <strong>{money(quote.data.refund, cur)}</strong> <span className="text-slate-600">({quote.data.tier.replace('_', ' ')} cancellation; free until {new Date(quote.data.free_cancellation_deadline).toLocaleDateString()})</span>.</p>}
            {cancel.error && <ErrorBox error={cancel.error} />}
            <div className="mt-3 flex gap-2"><Button variant="danger" loading={cancel.isPending} disabled={!quote.data} onClick={() => cancel.mutate()}>Confirm cancellation</Button><Button variant="secondary" onClick={() => setConfirming(false)}>Keep booking</Button></div>
          </div>
        )}
        {r.status === 'payment_failed' && <div className="mt-4 flex flex-wrap items-center gap-3"><LinkButton href={`/checkout/${r.holdId}`}>Retry payment</LinkButton><span className="text-sm text-slate-600">Works while your room hold is still active; otherwise search again.</span></div>}
      </Card>
      <Card className="p-6"><h2 className="font-bold">Cancellation policy</h2><p className="mt-1 text-sm text-slate-700">{r.cancellationPolicy.refundable ? `Free until ${r.cancellationPolicy.free_until_days} days before check-in; then ${Number(r.cancellationPolicy.late_fee_percent)}% fee.` : 'Non-refundable rate: charged in full on cancellation.'} Evaluated in property local time ({r.property.timezone}).</p></Card>
      <Card className="p-6"><h2 className="mb-2 font-bold">Booking timeline</h2><ol className="space-y-1 text-sm">{r.history.map((h: any, i: number) => <li key={i} className="flex gap-3"><span className="w-40 text-slate-500">{new Date(h.at).toLocaleString()}</span><Badge status={h.to} /><span className="text-slate-500">{h.reason?.replace(/_/g, ' ')}</span></li>)}</ol></Card>
      <LinkButton href="/account/bookings" variant="secondary">← All bookings</LinkButton>
    </div>
  );
}
export default function Page() { return <Suspense fallback={<Loading />}><Detail /></Suspense>; }
