import { q, type Db } from '../db.js';
import type { Actor } from '../http/auth.js';

export async function audit(db: Db, actor: Actor | null, action: string, entityType: string, entityId: string | null, details: object = {}, requestId?: string) {
  await q('INSERT INTO audit_logs(actor_id,actor_role,action,entity_type,entity_id,details,request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [actor?.id ?? null, actor?.role ?? 'system', action, entityType, entityId, JSON.stringify(details), requestId ?? null], db);
}
