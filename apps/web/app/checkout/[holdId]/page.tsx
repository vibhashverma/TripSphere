'use client';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, fmtDate, money, newKey } from '@/lib/api';
import { fieldErrors, guestSchema } from '@/lib/validation';
import { Button, Card, ErrorBox, Field, inputCls, Loading, PageTitle, RequireRole } from '@/components/ui';
import { useAuth } from '@/lib/auth';

const TOKENS = [
  { v: 'tok_success', label: 'Sandbox card — succeeds' },
  { v: 'tok_decline', label: 'Sandbox card — declined' },
  { v: 'tok_delayed', label: 'Sandbox card — delayed confirmation (webhook)' },
];

function Checkout() {
  const { holdId } = useParams<{ holdId: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { session } = useAuth();
  const [guestName, setGuestName] = useState(session?.user.fullName ?? '');
  const [guestEmail, setGuestEmail] = useState(session?.user.email ?? '');
  const [token, setToken] = useState('tok_success');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<number | null>(null);
  const payKey = useRef(newKey()); // one idempotency key per payment attempt; reused on double-click/retry of the same attempt

  const hold = useQuery({ queryKey: ['hold', holdId], queryFn: () => api<any>(`/holds/${holdId}`), staleTime: Infinity, retry: false });

  const h = hold.data as any;
  useEffect(() => {
    if (!h?.expiresAt) return;
    const tick = () => setLeft(Math.max(0, Math.floor((Date.parse(h.expiresAt) - Date.now()) / 1000)));
    tick(); const t = setInterval(tick, 1000); return () => clearInterval(t);
  }, [h?.expiresAt]);

  const book = useMutation({
    mutationFn: async () => {
      const g = guestSchema.safeParse({ fullName: guestName, email: guestEmail });
      if (!g.success) { setErrors(fieldErrors(g.error)); throw new Error('validation'); }
      setErrors({});
      const r = await api<any>('/reservations', { method: 'POST', body: { holdId, guests: [{ fullName: guestName.trim(), ...(guestEmail ? { email: guestEmail.trim() } : {}) }] } });
      return api<any>(`/reservations/${r.id}/payments`, { method: 'POST', idempotencyKey: payKey.current, body: { paymentToken: token } });
    },
    onSuccess: (p) => { qc.invalidateQueries({ queryKey: ['reservation'] }); qc.invalidateQueries({ queryKey: ['reservations'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); router.push(`/account/bookings/${p.reservation.id}?just=1`); },
    onError: () => { payKey.current = newKey(); }, // a failed attempt gets a fresh key for the retry
  });

  if (hold.isLoading) return <Loading />;
  if (hold.error || !h) return <div className="mx-auto max-w-xl"><ErrorBox error={hold.error ?? { message: 'This checkout session was not found.' }} /></div>;
  const expired = left === 0 || h.status !== 'active';
  const mm = left === null ? '--' : String(Math.floor(left / 60)).padStart(2, '0'), ss = left === null ? '--' : String(left % 60).padStart(2, '0');
  const quote = h.quote;
  return (
    <div className="mx-auto max-w-4xl">
      <PageTitle title="Checkout" sub="Your room is held while you complete payment." />
      <div className={`mb-6 rounded-lg p-3 text-sm font-medium ${expired ? 'bg-rose-100 text-rose-800' : left !== null && left < 120 ? 'bg-amber-100 text-amber-900' : 'bg-brand-50 text-brand-900'}`} role="timer" aria-live="polite">
        {expired ? 'Your hold has expired. Please search again.' : <>Room held for <strong>{mm}:{ss}</strong></>}
      </div>
      <div className="grid gap-6 md:grid-cols-[1fr_320px]">
        <form noValidate onSubmit={(e) => { e.preventDefault(); book.mutate(); }} className="space-y-6">
          <Card className="space-y-4 p-5">
            <h2 className="text-lg font-bold">Primary guest</h2>
            <Field label="Full name" error={errors.fullName}><input className={inputCls} aria-invalid={!!errors.fullName} value={guestName} onChange={(e) => setGuestName(e.target.value)} autoComplete="name" /></Field>
            <Field label="Email for confirmation (optional)" error={errors.email}><input type="email" className={inputCls} aria-invalid={!!errors.email} value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} autoComplete="email" /></Field>
          </Card>
          <Card className="space-y-3 p-5">
            <h2 className="text-lg font-bold">Payment <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">SANDBOX</span></h2>
            <p className="text-sm text-slate-600">No real payment is taken and no card number is collected. Pick a sandbox outcome to test the flow.</p>
            <fieldset><legend className="sr-only">Sandbox payment outcome</legend>
              {TOKENS.map((t) => <label key={t.v} className="mb-1 flex items-center gap-2 text-sm"><input type="radio" name="token" checked={token === t.v} onChange={() => setToken(t.v)} />{t.label}</label>)}
            </fieldset>
          </Card>
          {book.error && (book.error as Error).message !== 'validation' && <ErrorBox error={book.error} />}
          <Button type="submit" loading={book.isPending} disabled={expired} className="w-full py-3 text-base">Pay {money(h.total, h.currency)} (sandbox)</Button>
          <p className="text-xs text-slate-500">Your booking is confirmed only after the payment succeeds. If payment fails you can retry while the hold lasts.</p>
        </form>
        <Card className="h-fit p-5">
          <h2 className="text-lg font-bold">Price summary</h2>
          <p className="mt-1 text-sm text-slate-600">{fmtDate(h.checkIn)} → {fmtDate(h.checkOut)} · {quote.nights} night{quote.nights > 1 ? 's' : ''} · {h.units} room{h.units > 1 ? 's' : ''}</p>
          <dl className="mt-3 space-y-1 text-sm">
            {quote.lines.map((l: any) => <div key={l.date} className="flex justify-between"><dt>{fmtDate(l.date)}{l.weekend ? ' · weekend' : ''}{l.season ? ` · ${l.season}` : ''}</dt><dd>{money(l.nightly_rate, h.currency)}</dd></div>)}
            <div className="flex justify-between border-t pt-1"><dt>Subtotal</dt><dd>{money(quote.subtotal, h.currency)}</dd></div>
            {Number(quote.discount) > 0 && <div className="flex justify-between text-emerald-700"><dt>Discount ({quote.discount_percent}%)</dt><dd>−{money(quote.discount, h.currency)}</dd></div>}
            <div className="flex justify-between"><dt>Taxes ({(Number(quote.tax_rate) * 100).toFixed(0)}%)</dt><dd>{money(quote.tax, h.currency)}</dd></div>
            <div className="flex justify-between border-t pt-2 text-base font-bold"><dt>Total</dt><dd>{money(h.total, h.currency)}</dd></div>
          </dl>
        </Card>
      </div>
    </div>
  );
}
export default function CheckoutPage() { return <RequireRole roles={['traveler']}><Checkout /></RequireRole>; }
