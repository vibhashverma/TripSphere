import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const procs: ChildProcess[] = [];
const py = process.env.PYTHON ?? 'python';

// Verifies the service identity too, so an unrelated process on the same port is never mistaken for ours.
async function healthy(url: string, svc?: string) { try { const r = await fetch(url, { signal: AbortSignal.timeout(800) }); if (!r.ok) return false; return !svc || (await r.json()).service === svc; } catch { return false; } }

async function ensure(name: string, dir: string, port: number) {
  const svc = name.split('-')[0];
  if (await healthy(`http://127.0.0.1:${port}/health`, svc)) return; // already running (e.g. CI service or dev instance)
  const p = spawn(py, ['-m', 'uvicorn', 'app.main:app', '--port', String(port), '--log-level', 'warning'], { cwd: path.join(root, 'apps', dir), stdio: 'ignore', windowsHide: true });
  procs.push(p);
  for (let i = 0; i < 60; i++) { if (await healthy(`http://127.0.0.1:${port}/health`, svc)) return; await new Promise((r) => setTimeout(r, 500)); }
  throw new Error(`${name} did not become healthy`);
}

export async function setup() {
  process.env.NODE_ENV = 'test';
  const { migrate } = await import('../src/migrate.js');
  await migrate();
  const { pool } = await import('../src/db.js');
  await pool.end();
  await ensure('pricing-service', 'pricing-service', 8101);
  await ensure('search-service', 'search-service', 8102);
}

export async function teardown() { for (const p of procs) p.kill(); }
