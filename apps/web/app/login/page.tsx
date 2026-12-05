'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, setSession, type Session } from '@/lib/api';
import { homeFor } from '@/lib/auth';
import { fieldErrors, loginSchema } from '@/lib/validation';
import { Button, Card, ErrorBox, Field, inputCls, Loading } from '@/components/ui';

function Login() {
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: async () => { const r = loginSchema.safeParse({ email, password }); if (!r.success) { setErrors(fieldErrors(r.error)); throw new Error('validation'); } setErrors({}); return api<Session>('/auth/login', { method: 'POST', body: { email, password } }); },
    onSuccess: (s) => { setSession(s); router.push(next && next.startsWith('/') ? next : homeFor(s.user.role)); },
  });
  return (
    <Card className="mx-auto max-w-md p-6">
      <h1 className="text-2xl font-bold">Sign in</h1>
      <form noValidate onSubmit={(e) => { e.preventDefault(); m.mutate(); }} className="mt-4 space-y-4">
        <Field label="Email" error={errors.email}><input type="email" autoComplete="email" className={inputCls} aria-invalid={!!errors.email} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password" error={errors.password}><input type="password" autoComplete="current-password" className={inputCls} aria-invalid={!!errors.password} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {m.error && (m.error as Error).message !== 'validation' && <ErrorBox error={m.error} />}
        <Button type="submit" loading={m.isPending} className="w-full">Sign in</Button>
      </form>
      <p className="mt-4 text-sm text-slate-600">New here? <Link className="font-semibold text-brand-700 underline" href="/register">Create an account</Link></p>
      <details className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600"><summary className="cursor-pointer font-semibold">Demo accounts (synthetic data) — traveler password <code>Passw0rd!demo</code></summary>
        <ul className="mt-2 space-y-1"><li>traveler@tripsphere.test</li><li>manager@tripsphere.test (property manager)</li><li>support@tripsphere.test (support agent)</li><li>admin@tripsphere.test (administrator)</li></ul><p className="mt-2">On hosted deployments, staff accounts use a private password.</p></details>
    </Card>
  );
}
export default function LoginPage() { return <Suspense fallback={<Loading />}><Login /></Suspense>; }
