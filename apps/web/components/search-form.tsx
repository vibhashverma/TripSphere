'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { addDaysStr, todayStr } from '@/lib/api';
import { fieldErrors, stayParams } from '@/lib/validation';
import { Button, Field, inputCls } from './ui';

export function SearchForm({ initial, compact }: { initial?: { destination?: string; checkIn?: string; checkOut?: string; guests?: number }; compact?: boolean }) {
  const router = useRouter();
  const [destination, setDestination] = useState(initial?.destination ?? '');
  const [checkIn, setCheckIn] = useState(initial?.checkIn ?? addDaysStr(todayStr(), 14));
  const [checkOut, setCheckOut] = useState(initial?.checkOut ?? addDaysStr(todayStr(), 17));
  const [guests, setGuests] = useState(initial?.guests ?? 2);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = stayParams.safeParse({ checkIn, checkOut, guests, rooms: 1 });
    if (!r.success) return setErrors(fieldErrors(r.error));
    setErrors({});
    router.push(`/search?${new URLSearchParams({ destination, checkIn, checkOut, guests: String(guests) })}`);
  }
  return (
    <form onSubmit={submit} noValidate aria-label="Search stays" className={compact ? 'grid gap-3 sm:grid-cols-5' : 'grid gap-4 sm:grid-cols-2 lg:grid-cols-5'}>
      <Field label="Destination"><input className={inputCls} value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Goa, Lisbon, Bali…" list="dest" /></Field>
      <datalist id="dest">{['Goa', 'Lisbon', 'Bali', 'Tokyo', 'Paris', 'Jaipur', 'Dubai'].map((d) => <option key={d} value={d} />)}</datalist>
      <Field label="Check-in" error={errors.checkIn}><input type="date" className={inputCls} aria-invalid={!!errors.checkIn} min={todayStr()} value={checkIn} onChange={(e) => { setCheckIn(e.target.value); if (e.target.value >= checkOut) setCheckOut(addDaysStr(e.target.value, 1)); }} /></Field>
      <Field label="Check-out" error={errors.checkOut}><input type="date" className={inputCls} aria-invalid={!!errors.checkOut} min={addDaysStr(checkIn, 1)} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} /></Field>
      <Field label="Guests" error={errors.guests}><input type="number" min={1} max={20} className={inputCls} aria-invalid={!!errors.guests} value={guests} onChange={(e) => setGuests(Number(e.target.value))} /></Field>
      <div className="flex items-end"><Button type="submit" className="w-full">Search</Button></div>
    </form>
  );
}
