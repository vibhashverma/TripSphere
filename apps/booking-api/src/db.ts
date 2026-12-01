import pg from 'pg';
import { config } from './config.js';

// NUMERIC -> string (exact money). DATE -> 'YYYY-MM-DD' string (no timezone drift).
pg.types.setTypeParser(1700, (v) => v);
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20, statement_timeout: 15000 });
export type Db = pg.Pool | pg.PoolClient;

export const q = <T extends pg.QueryResultRow = any>(text: string, params?: unknown[], db: Db = pool) => db.query<T>(text, params as any[]);

/** Run fn in one transaction. Retries the whole tx on serialization failure / deadlock. */
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e: any) {
      await c.query('ROLLBACK').catch(() => {});
      if ((e.code === '40001' || e.code === '40P01') && i < attempts) continue;
      throw e;
    } finally {
      c.release();
    }
  }
}
