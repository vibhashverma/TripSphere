'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, addDaysStr, money, todayStr } from '@/lib/api';
import { SearchForm } from '@/components/search-form';
import { Button, Card, Empty, ErrorBox, Field, inputCls, Loading, Pager, PropertyArt, Stars } from '@/components/ui';

const AMENITIES = ['wifi', 'pool', 'spa', 'breakfast', 'parking', 'gym', 'beach'];
const TYPES = ['hotel', 'resort', 'apartment', 'hostel', 'villa'];

function Results() {
  const sp = useSearchParams();
  const router = useRouter();
  const get = (k: string, d = '') => sp.get(k) ?? d;
  const checkIn = get('checkIn', addDaysStr(todayStr(), 14)), checkOut = get('checkOut', addDaysStr(todayStr(), 17));
  const guests = Number(get('guests', '2')), page = Number(get('page', '1'));
  const query = useMemo(() => ({ destination: get('destination'), checkIn, checkOut, guests, minPrice: get('minPrice'), maxPrice: get('maxPrice'), type: get('type'), amenities: get('amenities'), minRating: get('minRating'), sort: get('sort', 'recommended'), page, pageSize: 6 }), [sp]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = useQuery({ queryKey: ['search', query], queryFn: () => api<any[]>('/properties', { query: query as any, withMeta: true }), placeholderData: (p) => p });
  // Always build the next URL from the LATEST params (not the render-time snapshot) so rapid successive filter changes never overwrite each other.
  const latest = useRef(sp.toString());
  useEffect(() => { latest.current = sp.toString(); }, [sp]);
  const set = (k: string, v: string) => { const n = new URLSearchParams(latest.current); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); latest.current = n.toString(); router.push(`/search?${n}`); };
  const toggle = (k: 'amenities' | 'type', v: string) => { const cur = (new URLSearchParams(latest.current).get(k) ?? '').split(',').filter(Boolean); set(k, (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]).join(',')); };
  const res = q.data as any;

  return (
    <div className="space-y-6">
      <Card className="p-4"><SearchForm compact initial={{ destination: get('destination'), checkIn, checkOut, guests }} /></Card>
      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <aside aria-label="Filters" className="space-y-5">
          <Card className="space-y-4 p-4">
            <h2 className="font-semibold">Filters</h2>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Min price"><input inputMode="numeric" className={inputCls} defaultValue={get('minPrice')} onBlur={(e) => set('minPrice', e.target.value)} /></Field>
              <Field label="Max price"><input inputMode="numeric" className={inputCls} defaultValue={get('maxPrice')} onBlur={(e) => set('maxPrice', e.target.value)} /></Field>
            </div>
            <fieldset><legend className="mb-1 text-sm font-medium">Property type</legend>{TYPES.map((t) => <label key={t} className="mr-3 inline-flex items-center gap-1 text-sm capitalize"><input type="checkbox" checked={get('type').split(',').includes(t)} onChange={() => toggle('type', t)} />{t}</label>)}</fieldset>
            <fieldset><legend className="mb-1 text-sm font-medium">Amenities (must have all)</legend>{AMENITIES.map((a) => <label key={a} className="mr-3 inline-flex items-center gap-1 text-sm capitalize"><input type="checkbox" checked={get('amenities').split(',').includes(a)} onChange={() => toggle('amenities', a)} />{a}</label>)}</fieldset>
            <Field label="Minimum rating"><select className={inputCls} value={get('minRating', '0')} onChange={(e) => set('minRating', e.target.value === '0' ? '' : e.target.value)}><option value="0">Any</option><option value="7">7+</option><option value="8">8+</option><option value="9">9+</option></select></Field>
            <Button variant="ghost" onClick={() => router.push(`/search?${new URLSearchParams({ destination: get('destination'), checkIn, checkOut, guests: String(guests) })}`)}>Clear filters</Button>
          </Card>
        </aside>

        <section aria-live="polite">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-slate-700">{q.isLoading ? 'Searching…' : <><strong>{res?.meta?.total ?? 0}</strong> stays available {get('destination') && <>in <strong>{get('destination')}</strong></>}</>}</p>
            <Field label="Sort by"><select className={inputCls} value={get('sort', 'recommended')} onChange={(e) => set('sort', e.target.value)}><option value="recommended">Recommended</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option><option value="rating">Guest rating</option></select></Field>
          </div>
          {res?.meta?.degraded && <div role="status" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Recommendations are temporarily unavailable — showing availability sorted by rating.</div>}
          {q.isLoading && <Loading label="Finding available stays…" />}
          {q.error && <ErrorBox error={q.error} retry={() => q.refetch()} />}
          {res && res.data.length === 0 && <Empty title="No stays match your search" hint="Try different dates, fewer filters, or another destination." />}
          <ul className="space-y-4">
            {res?.data.map((p: any) => {
              const nights = res.meta.nights ?? Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 864e5);
              return (
                <li key={p.id}>
                  <Card className="grid overflow-hidden sm:grid-cols-[220px_1fr]">
                    <PropertyArt seed={p.slug} className="h-40 sm:h-full" label={`${p.name} illustration`} />
                    <div className="flex flex-col justify-between gap-3 p-5">
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div><h2 className="text-lg font-bold"><Link className="hover:text-brand-700" href={`/properties/${p.slug}?${new URLSearchParams({ checkIn, checkOut, guests: String(guests) })}`}>{p.name}</Link></h2><p className="text-sm text-slate-600"><Stars n={p.starRating} /> {p.city}, {p.country} · <span className="capitalize">{p.propertyType}</span></p></div>
                          <div className="rounded-lg bg-brand-600 px-2 py-1 text-sm font-bold text-white" aria-label={`Rated ${p.rating} out of 10`}>{p.rating.toFixed(1)}</div>
                        </div>
                        <p className="mt-2 line-clamp-2 text-sm text-slate-600">{p.description}</p>
                        <p className="mt-2 flex flex-wrap gap-1">{p.amenities.slice(0, 5).map((a: string) => <span key={a} className="rounded bg-slate-100 px-2 py-0.5 text-xs capitalize">{a}</span>)}</p>
                      </div>
                      <div className="flex items-end justify-between">
                        <p className="text-sm text-slate-600">{p.rooms.length} room type{p.rooms.length > 1 ? 's' : ''} · {nights} night{nights > 1 ? 's' : ''}</p>
                        <div className="text-right"><p className="text-xs text-slate-500">from</p><p className="text-xl font-bold">{money(p.fromPrice, p.currency)}<span className="text-sm font-normal text-slate-500">/night</span></p><p className="text-xs text-slate-500">excl. taxes; exact price on next page</p></div>
                      </div>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
          {res && <Pager page={page} pageSize={res.meta.pageSize} total={res.meta.total} onPage={(n) => set('page', String(n))} />}
        </section>
      </div>
    </div>
  );
}
export default function SearchPage() { return <Suspense fallback={<Loading />}><Results /></Suspense>; }
