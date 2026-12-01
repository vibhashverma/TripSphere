'use client';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, addDaysStr, money, newKey, todayStr, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fieldErrors, stayParams } from '@/lib/validation';
import { Badge, Button, Card, Empty, ErrorBox, Field, inputCls, Loading, PropertyArt, Stars } from '@/components/ui';

function Detail() {
  const { slug } = useParams<{ slug: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const { session } = useAuth();
  const [checkIn, setCheckIn] = useState(sp.get('checkIn') ?? addDaysStr(todayStr(), 14));
  const [checkOut, setCheckOut] = useState(sp.get('checkOut') ?? addDaysStr(todayStr(), 17));
  const [guests, setGuests] = useState(Number(sp.get('guests') ?? 2));
  const [rooms, setRooms] = useState(1);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [applied, setApplied] = useState({ checkIn, checkOut, guests, rooms });
  const q = useQuery({ queryKey: ['property', slug, applied], queryFn: () => api<any>(`/properties/${slug}`, { query: applied }) });
  const similar = useQuery({ queryKey: ['similar', slug], queryFn: () => api<any[]>(`/properties/${slug}/similar`) });

  const hold = useMutation({
    mutationFn: (v: { roomTypeId: string; ratePlanId: string }) => api<any>('/holds', { method: 'POST', idempotencyKey: newKey(), body: { ...v, checkIn: applied.checkIn, checkOut: applied.checkOut, units: applied.rooms, adults: applied.guests, children: 0 } }),
    onSuccess: (h) => router.push(`/checkout/${h.id}`),
  });
  const update = (e: React.FormEvent) => { e.preventDefault(); const r = stayParams.safeParse({ checkIn, checkOut, guests, rooms }); if (!r.success) return setErrors(fieldErrors(r.error)); setErrors({}); setApplied({ checkIn, checkOut, guests, rooms }); };
  const reserve = (roomTypeId: string, ratePlanId: string) => { if (!session) return router.push(`/login?next=${encodeURIComponent(location.pathname + location.search)}`); if (session.user.role !== 'traveler') return; hold.mutate({ roomTypeId, ratePlanId }); };

  if (q.isLoading) return <Loading label="Loading property…" />;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const p = q.data;
  const nights = Math.round((Date.parse(applied.checkOut) - Date.parse(applied.checkIn)) / 864e5);

  return (
    <div className="space-y-8">
      <PropertyArt seed={p.slug} className="h-56 rounded-2xl sm:h-72" label={`${p.name} illustration`} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">{p.name}</h1>
          <p className="text-slate-600"><Stars n={p.starRating} /> {p.address || p.city}, {p.country} · <span className="capitalize">{p.propertyType}</span></p>
          <a className="text-sm text-brand-700 underline" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=13/${p.lat}/${p.lng}`}>View on map ({Number(p.lat).toFixed(3)}, {Number(p.lng).toFixed(3)})</a>
        </div>
        <div className="rounded-xl bg-brand-600 px-4 py-2 text-center text-white"><p className="text-2xl font-bold">{p.rating.toFixed(1)}</p><p className="text-xs">{p.reviewCount} reviews (sample data)</p></div>
      </div>
      <p className="max-w-3xl text-slate-700">{p.description}</p>
      <ul aria-label="Amenities" className="flex flex-wrap gap-2">{p.amenities.map((a: string) => <li key={a} className="rounded-full bg-white px-3 py-1 text-sm capitalize shadow-sm ring-1 ring-slate-200">{a}</li>)}</ul>

      <Card className="p-4">
        <form onSubmit={update} noValidate className="grid gap-3 sm:grid-cols-5" aria-label="Change stay details">
          <Field label="Check-in" error={errors.checkIn}><input type="date" className={inputCls} aria-invalid={!!errors.checkIn} min={todayStr()} value={checkIn} onChange={(e) => setCheckIn(e.target.value)} /></Field>
          <Field label="Check-out" error={errors.checkOut}><input type="date" className={inputCls} aria-invalid={!!errors.checkOut} min={addDaysStr(checkIn, 1)} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} /></Field>
          <Field label="Guests" error={errors.guests}><input type="number" min={1} max={20} className={inputCls} value={guests} onChange={(e) => setGuests(Number(e.target.value))} /></Field>
          <Field label="Rooms"><input type="number" min={1} max={5} className={inputCls} value={rooms} onChange={(e) => setRooms(Number(e.target.value))} /></Field>
          <div className="flex items-end"><Button type="submit" className="w-full">Check availability</Button></div>
        </form>
      </Card>

      {hold.error && <ErrorBox error={hold.error} />}
      {session && session.user.role !== 'traveler' && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Staff accounts cannot make bookings. Sign in with a traveler account to reserve.</p>}

      <section aria-labelledby="rooms">
        <h2 id="rooms" className="mb-3 text-2xl font-bold">Rooms & rates · {nights} night{nights !== 1 ? 's' : ''}</h2>
        {p.rooms.length === 0 && <Empty title="No rooms are listed for this property yet" />}
        <ul className="space-y-4">
          {p.rooms.map((r: any) => (
            <li key={r.id}>
              <Card className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h3 className="text-lg font-bold">{r.name}</h3><p className="text-sm text-slate-600">{r.description} · up to {r.maxOccupancy} guests · {r.bedType} bed</p></div>
                  {r.bookable ? <Badge status={r.available <= 3 ? 'pending' : 'confirmed'} /> : <Badge status="hold_expired" />}
                  <span className="sr-only">{r.bookable ? `${r.available} rooms left` : 'Not available'}</span>
                </div>
                {r.bookable && r.available <= 3 && <p className="mt-1 text-sm font-medium text-amber-700">Only {r.available} left for your dates</p>}
                {!r.bookable && <p className="mt-2 text-sm text-rose-700">Not available for these dates/guests. Try other dates.</p>}
                <ul className="mt-4 divide-y divide-slate-100">
                  {r.ratePlans.map((rp: any) => (
                    <li key={rp.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <p className="font-semibold">{rp.name}</p>
                        <p className="text-xs text-slate-600">{rp.refundable ? `Free cancellation until ${p.cancellationPolicy?.free_until_days ?? 2} days before check-in` : 'Non-refundable'}{rp.breakfast ? ' · Breakfast included' : ''}</p>
                        {rp.quote?.lines?.some((l: any) => l.season) && <p className="text-xs text-amber-700">Includes seasonal pricing ({[...new Set(rp.quote.lines.map((l: any) => l.season).filter(Boolean))].join(', ')})</p>}
                      </div>
                      {rp.quote ? (
                        <div className="flex items-center gap-4">
                          <div className="text-right">
                            <p className="text-xl font-bold">{money(rp.quote.total, p.currency)}</p>
                            <details className="text-xs text-slate-600"><summary className="cursor-pointer">Price breakdown</summary>
                              <dl className="mt-1 grid grid-cols-2 gap-x-3 text-left"><dt>Room ({rp.quote.nights}n)</dt><dd>{money(rp.quote.subtotal, p.currency)}</dd>{Number(rp.quote.discount) > 0 && <><dt>Discount ({rp.quote.discount_percent}%)</dt><dd>−{money(rp.quote.discount, p.currency)}</dd></>}<dt>Taxes ({(Number(rp.quote.tax_rate) * 100).toFixed(0)}%)</dt><dd>{money(rp.quote.tax, p.currency)}</dd></dl>
                            </details>
                          </div>
                          <Button onClick={() => reserve(r.id, rp.id)} loading={hold.isPending && hold.variables?.ratePlanId === rp.id}>{session ? 'Reserve' : 'Sign in to reserve'}</Button>
                        </div>
                      ) : <p className="text-sm text-slate-500">{rp.quoteError ? 'Pricing temporarily unavailable' : 'Unavailable'}</p>}
                    </li>
                  ))}
                </ul>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      {p.cancellationPolicy && <Card className="p-5"><h2 className="font-bold">Cancellation policy — {p.cancellationPolicy.name}</h2><p className="mt-1 text-sm text-slate-700">Free cancellation until {p.cancellationPolicy.free_until_days} days before check-in (property local time). After that a {Number(p.cancellationPolicy.late_fee_percent)}% fee applies; no-shows are charged {Number(p.cancellationPolicy.noshow_fee_percent)}%. Non-refundable rates are charged in full.</p></Card>}

      {similar.data && similar.data.length > 0 && (
        <section aria-labelledby="sim"><h2 id="sim" className="mb-3 text-xl font-bold">Similar stays</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{similar.data.map((s) => <li key={s.id}><a href={`/properties/${s.slug}?checkIn=${applied.checkIn}&checkOut=${applied.checkOut}&guests=${applied.guests}`} className="block rounded-lg border border-slate-200 bg-white p-3 text-sm hover:shadow"><p className="font-semibold">{s.name}</p><p className="text-slate-600">{s.destination} · from {money(s.fromPrice, s.currency)}</p></a></li>)}</ul>
        </section>
      )}
    </div>
  );
}
export default function PropertyPage() { return <Suspense fallback={<Loading />}><Detail /></Suspense>; }
void ApiError;
