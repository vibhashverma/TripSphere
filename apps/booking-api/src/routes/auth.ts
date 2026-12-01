import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, q, tx } from '../db.js';
import { AppError, unauthorized } from '../errors.js';
import { authenticate, signAccess } from '../http/auth.js';
import { ok, parse, wrap } from '../http/util.js';
import { audit } from '../lib/audit.js';

export const authRouter = Router();
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10); // equalises timing when the email is unknown

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(10, 'Password must be at least 10 characters').max(128).regex(/[A-Za-z]/, 'Password needs a letter').regex(/\d/, 'Password needs a digit'),
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).optional(),
});

async function issueTokens(user: { id: string; role: string }, c = undefined as any) {
  const refresh = crypto.randomBytes(48).toString('base64url');
  await q("INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES ($1,$2, now() + make_interval(days => $3))", [user.id, sha(refresh), config.refreshTtlDays], c);
  return { accessToken: signAccess(user), refreshToken: refresh, expiresIn: 900 };
}
const publicUser = (u: any) => ({ id: u.id, email: u.email, fullName: u.full_name, phone: u.phone, role: u.role });

authRouter.post('/register', wrap(async (req, res) => {
  const b = parse(registerSchema, req.body);
  try {
    const u = (await q("INSERT INTO users(email,password_hash,full_name,phone,role) VALUES ($1,$2,$3,$4,'traveler') RETURNING *", [b.email, await bcrypt.hash(b.password, 10), b.fullName, b.phone ?? null])).rows[0];
    await audit(pool, { id: u.id, role: 'traveler' }, 'user.registered', 'user', u.id, {}, req.requestId);
    ok(res, { user: publicUser(u), ...(await issueTokens(u)) }, undefined, 201);
  } catch (e: any) {
    if (e.code === '23505') throw new AppError(409, 'email_taken', 'An account with this email already exists');
    throw e;
  }
}));

authRouter.post('/login', wrap(async (req, res) => {
  const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) }), req.body);
  const u = (await q('SELECT * FROM users WHERE lower(email)=$1', [b.email])).rows[0];
  const good = await bcrypt.compare(b.password, u?.password_hash ?? DUMMY_HASH);
  if (!u || !good || u.status !== 'active') throw unauthorized('Invalid email or password'); // same message for all failures
  ok(res, { user: publicUser(u), ...(await issueTokens(u)) });
}));

/** Rotating refresh tokens. Presenting an already-revoked token = probable theft => revoke the whole family. */
authRouter.post('/refresh', wrap(async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(20).max(200) }), req.body);
  const out = await tx(async (c) => {
    const t = (await q('SELECT * FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE', [sha(refreshToken)], c)).rows[0];
    if (!t) throw unauthorized('Invalid refresh token');
    if (t.revoked_at) { await q('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [t.user_id], c); return { reuse: true as const }; } // commit the revocation, THEN reject (throwing here would roll it back)
    if (new Date(t.expires_at) < new Date()) throw unauthorized('Refresh token expired');
    const u = (await q('SELECT * FROM users WHERE id=$1', [t.user_id], c)).rows[0];
    if (!u || u.status !== 'active') throw unauthorized('Account unavailable');
    await q('UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1', [t.id], c);
    return { reuse: false as const, user: publicUser(u), ...(await issueTokens(u, c)) };
  });
  if (out.reuse) throw unauthorized('Refresh token reuse detected; all sessions revoked');
  const { reuse: _r, ...data } = out;
  ok(res, data);
}));

authRouter.post('/logout', wrap(async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(20).max(200) }), req.body);
  await q('UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [sha(refreshToken)]);
  ok(res, { loggedOut: true });
}));

authRouter.get('/me', authenticate, wrap(async (req, res) => {
  const u = (await q('SELECT * FROM users WHERE id=$1', [req.actor!.id])).rows[0];
  const props = u.role === 'property_manager' ? (await q('SELECT property_id FROM property_managers WHERE user_id=$1', [u.id])).rows.map((r) => r.property_id) : undefined;
  ok(res, { ...publicUser(u), propertyIds: props });
}));

authRouter.patch('/me', authenticate, wrap(async (req, res) => {
  const b = parse(z.object({ fullName: z.string().trim().min(2).max(120).optional(), phone: z.string().trim().max(30).nullable().optional() }).strict(), req.body); // .strict(): role/email cannot be set here
  const u = (await q('UPDATE users SET full_name=COALESCE($2,full_name), phone=CASE WHEN $4 THEN $3 ELSE phone END WHERE id=$1 RETURNING *', [req.actor!.id, b.fullName ?? null, b.phone ?? null, b.phone !== undefined])).rows[0];
  ok(res, publicUser(u));
}));
