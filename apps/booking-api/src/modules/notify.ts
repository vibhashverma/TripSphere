import { q, type Db } from '../db.js';
import { enqueue, registerHandler } from '../lib/jobs.js';
import { emailSender } from '../integrations/misc.js';

/** Insert a notification and enqueue its delivery in the caller's transaction. dedupeKey prevents duplicates on retries. */
export async function notify(db: Db, userId: string, type: string, subject: string, body: string, dedupeKey?: string) {
  const r = await q('INSERT INTO notifications(user_id,type,subject,body,dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id', [userId, type, subject, body, dedupeKey ?? null], db);
  if (r.rowCount) await enqueue(db, 'send_notification', { notificationId: r.rows[0].id }, { dedupeKey: `notif:${r.rows[0].id}` });
}

registerHandler('send_notification', async ({ notificationId }) => {
  const r = await q('SELECT n.*, u.email FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.id=$1', [notificationId]);
  const n = r.rows[0];
  if (!n || n.status === 'sent') return; // idempotent
  await q('UPDATE notifications SET attempts=attempts+1 WHERE id=$1', [notificationId]);
  try {
    await emailSender.send(n.email, n.subject, n.body);
    await q("UPDATE notifications SET status='sent' WHERE id=$1", [notificationId]);
  } catch (e) {
    await q("UPDATE notifications SET status='failed' WHERE id=$1", [notificationId]);
    throw e; // job layer retries with backoff
  }
});
