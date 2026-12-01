'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, setSession, type Session } from '@/lib/api';
import { fieldErrors, registerSchema } from '@/lib/validation';
import { Button, Card, ErrorBox, Field, inputCls } from '@/components/ui';

export default function RegisterPage() {
  const router = useRouter();
  const [f, setF] = useState({ fullName: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: async () => { const r = registerSchema.safeParse(f); if (!r.success) { setErrors(fieldErrors(r.error)); throw new Error('validation'); } setErrors({}); return api<Session>('/auth/register', { method: 'POST', body: f }); },
    onSuccess: (s) => { setSession(s); router.push('/account/bookings'); },
  });
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }), 'aria-invalid': !!errors[k] });
  return (
    <Card className="mx-auto max-w-md p-6">
      <h1 className="text-2xl font-bold">Create your traveler account</h1>
      <form noValidate onSubmit={(e) => { e.preventDefault(); m.mutate(); }} className="mt-4 space-y-4">
        <Field label="Full name" error={errors.fullName}><input className={inputCls} autoComplete="name" {...bind('fullName')} /></Field>
        <Field label="Email" error={errors.email}><input type="email" className={inputCls} autoComplete="email" {...bind('email')} /></Field>
        <Field label="Password" error={errors.password} hint="At least 10 characters with a letter and a digit"><input type="password" className={inputCls} autoComplete="new-password" {...bind('password')} /></Field>
        {m.error && (m.error as Error).message !== 'validation' && <ErrorBox error={m.error} />}
        <Button type="submit" loading={m.isPending} className="w-full">Create account</Button>
      </form>
      <p className="mt-4 text-sm text-slate-600">Already registered? <Link className="font-semibold text-brand-700 underline" href="/login">Sign in</Link></p>
    </Card>
  );
}
