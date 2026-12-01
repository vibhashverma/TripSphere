'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Badge, Card, Empty, ErrorBox, Loading, PageTitle } from '@/components/ui';

export default function Notifications() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<any[]>('/notifications') });
  const read = useMutation({ mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  return (
    <div>
      <PageTitle title="Notifications" sub="Booking confirmations, payment updates and refunds. E-mail delivery is a mock adapter in this demo; this is the delivery log." />
      {q.isLoading && <Loading />}{q.error && <ErrorBox error={q.error} />}
      {q.data?.length === 0 && <Empty title="No notifications yet" />}
      <ul className="space-y-3">
        {q.data?.map((n) => (
          <li key={n.id}><Card className={`p-4 ${n.read ? '' : 'border-brand-500 ring-1 ring-brand-100'}`}>
            <div className="flex items-start justify-between gap-3"><div><p className="font-semibold">{n.subject}</p><p className="text-sm text-slate-700">{n.body}</p><p className="mt-1 text-xs text-slate-500">{new Date(n.createdAt).toLocaleString()} · delivery: <Badge status={n.deliveryStatus === 'sent' ? 'succeeded' : n.deliveryStatus} /></p></div>
              {!n.read && <button className="text-sm font-semibold text-brand-700 underline" onClick={() => read.mutate(n.id)}>Mark read</button>}</div>
          </Card></li>
        ))}
      </ul>
    </div>
  );
}
