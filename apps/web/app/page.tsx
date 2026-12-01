'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, money } from '@/lib/api';
import { SearchForm } from '@/components/search-form';
import { Card, ErrorBox, Loading, PropertyArt } from '@/components/ui';

export default function Home() {
  const dest = useQuery({ queryKey: ['destinations'], queryFn: () => api<any[]>('/destinations') });
  return (
    <div className="space-y-12">
      <section className="rounded-2xl bg-gradient-to-br from-brand-900 via-brand-700 to-brand-500 p-8 text-white shadow-lg sm:p-12">
        <h1 className="max-w-2xl text-4xl font-extrabold tracking-tight sm:text-5xl">Find a stay. Hold the room. Book with confidence.</h1>
        <p className="mt-3 max-w-xl text-brand-100">Live availability, exact pricing, and a hold that guarantees your room while you check out.</p>
        <Card className="mt-8 p-5 text-slate-900"><SearchForm /></Card>
      </section>

      <section aria-labelledby="pop">
        <h2 id="pop" className="mb-4 text-2xl font-bold">Popular destinations</h2>
        {dest.isLoading && <Loading />}
        {dest.error && <ErrorBox error={dest.error} retry={() => dest.refetch()} />}
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {dest.data?.map((d) => (
            <li key={d.destination}>
              <Link href={`/search?destination=${encodeURIComponent(d.destination)}`} className="group block overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md">
                <PropertyArt seed={d.destination} className="h-32" label={`${d.destination} illustration`} />
                <div className="p-4"><p className="font-semibold group-hover:text-brand-700">{d.destination}, {d.country}</p><p className="text-sm text-slate-600">{d.properties} {d.properties === 1 ? 'property' : 'properties'} · from {money(d.fromPrice, d.currency)}/night</p></div>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="how" className="grid gap-6 sm:grid-cols-3">
        <h2 id="how" className="sr-only">How it works</h2>
        {[['1. Search', 'Real inventory by date. Sold-out rooms are never shown as bookable.'], ['2. Hold', 'We reserve your room for 10 minutes while you check out — nobody else can take it.'], ['3. Pay & confirm', 'Sandbox payment. Your booking is confirmed only after payment succeeds.']].map(([t, d]) => (
          <Card key={t} className="p-5"><h3 className="font-semibold text-brand-700">{t}</h3><p className="mt-1 text-sm text-slate-600">{d}</p></Card>
        ))}
      </section>
    </div>
  );
}
