import { execSync } from 'node:child_process';
import path from 'node:path';

// Reset the dev database to the known synthetic seed so tests are repeatable. Requires API/services to be running.
export default async function setup() {
  const root = path.resolve(__dirname, '../../..');
  execSync('npm run seed', { cwd: root, stdio: 'inherit' });
  const api = process.env.E2E_API_URL ?? 'http://localhost:4000';
  const r = await fetch(`${api}/ready`).catch(() => null);
  if (!r?.ok) throw new Error('API is not running at ' + api);
}
