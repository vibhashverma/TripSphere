/** Assessment 13: the API documentation must match the implementation. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { adminRouter, managerRouter, supportRouter } from '../src/routes/staff.js';
import { authRouter } from '../src/routes/auth.js';
import { travelRouter } from '../src/routes/travel.js';
import { api, freshDb, tokenFor, auth, clearTokens } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function routesOf(router: any, prefix: string) {
  const out: string[] = [];
  for (const layer of router.stack) if (layer.route) for (const m of Object.keys(layer.route.methods)) out.push(`${m.toUpperCase()} ${prefix}${layer.route.path}`);
  return out;
}

describe('OpenAPI / Postman vs implementation', async () => {
  const gen = await import(pathToFileURL(path.join(root, 'docs/api/build-api-docs.mjs')).href);
  const implemented = new Set([
    ...routesOf(authRouter, '/auth'), ...routesOf(managerRouter, '/manager'), ...routesOf(supportRouter, '/support'), ...routesOf(adminRouter, '/admin'), ...routesOf(travelRouter, ''),
  ]);
  const documented = new Set(gen.endpoints.map((e: any) => `${e[0]} ${e[1]}`));

  it('every implemented route is documented', () => { for (const r of implemented) expect(documented.has(r), `undocumented route: ${r}`).toBe(true); });
  it('every documented route is implemented', () => { for (const r of documented) expect(implemented.has(r as string), `documented but not implemented: ${r}`).toBe(true); });
  it('committed openapi.yaml is up to date with the endpoint table and is valid YAML/OpenAPI-shaped', () => {
    const spec: any = yaml.load(fs.readFileSync(path.join(root, 'docs/api/openapi.yaml'), 'utf8'));
    expect(spec.openapi).toMatch(/^3\./);
    const ops = Object.values(spec.paths).flatMap((p: any) => Object.keys(p));
    expect(ops.length).toBe(gen.endpoints.length);
    // every $ref resolves
    const text = fs.readFileSync(path.join(root, 'docs/api/openapi.yaml'), 'utf8');
    for (const m of text.matchAll(/#\/components\/schemas\/(\w+)/g)) expect(spec.components.schemas[m[1]], `dangling $ref ${m[1]}`).toBeTruthy();
  });
  it('Postman collection covers every operation', () => {
    const col = JSON.parse(fs.readFileSync(path.join(root, 'docs/api/TripSphere.postman_collection.json'), 'utf8'));
    const items = col.item.flatMap((f: any) => f.item);
    expect(items.length).toBe(gen.endpoints.length);
  });
  it('the running API serves the spec and Swagger UI', async () => {
    await freshDb(); clearTokens();
    const j = await api().get('/api/v1/openapi.json');
    expect(j.status).toBe(200); expect(j.body.info.title).toBe('TripSphere Booking API');
    expect((await api().get('/api/docs/')).status).toBe(200);
  });
  it('documented error contract is what the API returns', async () => {
    const t = await tokenFor('traveler');
    const r = await api().get('/api/v1/admin/users').set(auth(t));
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ error: { code: 'forbidden', message: expect.any(String), requestId: expect.any(String) } });
  });
});
