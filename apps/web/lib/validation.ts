import { z } from 'zod';

const iso = /^\d{4}-\d{2}-\d{2}$/;

/** Client-side validation is UX only. The API re-validates everything and is the source of truth. */
export const stayParams = z.object({
  checkIn: z.string().regex(iso, 'Choose a check-in date'),
  checkOut: z.string().regex(iso, 'Choose a check-out date'),
  guests: z.number().int().min(1, 'At least 1 guest').max(20, 'Max 20 guests'),
  rooms: z.number().int().min(1).max(5),
}).superRefine((v, ctx) => {
  const today = new Date().toISOString().slice(0, 10);
  if (v.checkIn < today) ctx.addIssue({ code: 'custom', path: ['checkIn'], message: 'Check-in cannot be in the past' });
  const nights = (Date.parse(v.checkOut) - Date.parse(v.checkIn)) / 864e5;
  if (!(nights >= 1)) ctx.addIssue({ code: 'custom', path: ['checkOut'], message: 'Check-out must be after check-in' });
  if (nights > 30) ctx.addIssue({ code: 'custom', path: ['checkOut'], message: 'Maximum stay is 30 nights' });
});

export const loginSchema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Enter your password') });
export const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name'),
  email: z.string().trim().email('Enter a valid email'),
  password: z.string().min(10, 'At least 10 characters').regex(/[A-Za-z]/, 'Include a letter').regex(/\d/, 'Include a digit'),
});
export const guestSchema = z.object({ fullName: z.string().trim().min(2, 'Enter the guest name'), email: z.string().trim().email('Enter a valid email').or(z.literal('')) });

export function fieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) { const k = i.path.join('.'); if (!out[k]) out[k] = i.message; }
  return out;
}
