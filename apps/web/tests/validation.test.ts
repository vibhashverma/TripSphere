import { describe, expect, it } from 'vitest';
import { fieldErrors, guestSchema, loginSchema, registerSchema, stayParams } from '@/lib/validation';
import { addDaysStr, money, todayStr } from '@/lib/api';

describe('stay validation (client UX only; the API re-validates)', () => {
  const ok = { checkIn: addDaysStr(todayStr(), 5), checkOut: addDaysStr(todayStr(), 8), guests: 2, rooms: 1 };
  it('accepts a valid stay', () => expect(stayParams.safeParse(ok).success).toBe(true));
  it('rejects past check-in, inverted dates, >30 nights, bad guests', () => {
    expect(fieldErrors((stayParams.safeParse({ ...ok, checkIn: '2000-01-01' }) as any).error).checkIn).toMatch(/past/);
    expect(fieldErrors((stayParams.safeParse({ ...ok, checkOut: ok.checkIn }) as any).error).checkOut).toMatch(/after/);
    expect(fieldErrors((stayParams.safeParse({ ...ok, checkOut: addDaysStr(ok.checkIn, 31) }) as any).error).checkOut).toMatch(/30/);
    expect(stayParams.safeParse({ ...ok, guests: 0 }).success).toBe(false);
    expect(stayParams.safeParse({ ...ok, checkIn: '' }).success).toBe(false);
  });
});

describe('forms', () => {
  it('login/register/guest schemas', () => {
    expect(loginSchema.safeParse({ email: 'nope', password: 'x' }).success).toBe(false);
    expect(registerSchema.safeParse({ fullName: 'A', email: 'a@b.co', password: 'short' }).success).toBe(false);
    expect(registerSchema.safeParse({ fullName: 'Ann Lee', email: 'a@b.co', password: 'Longenough1' }).success).toBe(true);
    expect(guestSchema.safeParse({ fullName: 'Al', email: '' }).success).toBe(true);
    expect(guestSchema.safeParse({ fullName: 'Al', email: 'bad' }).success).toBe(false);
  });
});

describe('money formatting', () => {
  it('formats currencies with correct exponent', () => {
    expect(money('1234.5', 'USD')).toBe('$1,234.50');
    expect(money('11000', 'JPY')).toMatch(/11,000/);
    expect(money('11000', 'JPY')).not.toMatch(/\./);
  });
});
