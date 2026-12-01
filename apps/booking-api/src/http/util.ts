import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z, ZodError } from 'zod';
import { badRequest } from '../errors.js';

export const wrap = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res, next: NextFunction) => { fn(req, res).catch(next); };

export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  try { return schema.parse(data); } catch (e) {
    if (e instanceof ZodError) throw badRequest('Validation failed', e.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    throw e;
  }
}

export const pageSchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) });
export const uuid = z.string().uuid();
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const ok = (res: Response, data: unknown, meta?: object, status = 200) => res.status(status).json(meta ? { data, meta } : { data });

/** Strip internal columns before returning rows to clients. */
export function maskEmail(e?: string | null) {
  if (!e) return null;
  const [u, d] = e.split('@');
  return `${u.slice(0, 1)}***@${d}`;
}
