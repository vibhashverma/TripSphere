import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { forbidden, unauthorized } from '../errors.js';
import { can } from '../lib/rbac.js';
import { q } from '../db.js';

export interface Actor { id: string; role: string; email?: string }
declare module 'express-serve-static-core' { interface Request { actor?: Actor; requestId?: string } }

export const signAccess = (u: Actor) => jwt.sign({ sub: u.id, role: u.role }, config.jwtAccessSecret, { expiresIn: config.accessTtl as any, issuer: 'tripsphere' });

/** Verifies the JWT, then re-reads role/status from the DB so suspension and role changes apply immediately. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) throw unauthorized();
    let payload: any;
    try { payload = jwt.verify(h.slice(7), config.jwtAccessSecret, { issuer: 'tripsphere' }); } catch { throw unauthorized('Invalid or expired token'); }
    const r = await q('SELECT id, role, status, email FROM users WHERE id=$1', [payload.sub]);
    if (!r.rowCount || r.rows[0].status !== 'active') throw unauthorized('Account unavailable');
    req.actor = { id: r.rows[0].id, role: r.rows[0].role, email: r.rows[0].email };
    next();
  } catch (e) { next(e); }
}

export const requirePerm = (...perms: string[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.actor) return next(unauthorized());
  if (!perms.some((p) => can(req.actor!.role, p))) return next(forbidden());
  next();
};
export const requireRole = (...roles: string[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.actor) return next(unauthorized());
  if (!roles.includes(req.actor.role)) return next(forbidden());
  next();
};
