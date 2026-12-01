'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Button, Card, ErrorBox, Field, inputCls, Loading, PageTitle } from '@/components/ui';

export default function Profile() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['me'], queryFn: () => api<any>('/auth/me') });
  const [name, setName] = useState<string | null>(null), [phone, setPhone] = useState<string | null>(null);
  const save = useMutation({ mutationFn: () => api('/auth/me', { method: 'PATCH', body: { fullName: name ?? q.data.fullName, phone: (phone ?? q.data.phone) || null } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['me'] }); setName(null); setPhone(null); } });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <div className="max-w-lg"><PageTitle title="Profile" />
      <Card className="p-5"><form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-4">
        <Field label="Email"><input className={inputCls} value={q.data.email} disabled /></Field>
        <Field label="Full name"><input className={inputCls} value={name ?? q.data.fullName} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Phone (optional)"><input className={inputCls} value={phone ?? q.data.phone ?? ''} onChange={(e) => setPhone(e.target.value)} /></Field>
        {save.error && <ErrorBox error={save.error} />}{save.isSuccess && <p role="status" className="text-sm text-emerald-700">Saved.</p>}
        <Button type="submit" loading={save.isPending}>Save changes</Button>
      </form></Card>
    </div>
  );
}
