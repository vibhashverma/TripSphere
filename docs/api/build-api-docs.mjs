// Generates docs/api/openapi.yaml and docs/api/TripSphere.postman_collection.json from ONE endpoint table.
// A test (apps/booking-api/tests/api-docs.test.ts) asserts this table matches the routes mounted in Express.
// Run: node docs/api/build-api-docs.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const S = (name) => ({ $ref: `#/components/schemas/${name}` });

export const schemas = {
  Error: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string', example: 'sold_out' }, message: { type: 'string' }, details: {}, requestId: { type: 'string', format: 'uuid' } } } } },
  Money: { type: 'string', pattern: '^\\d+(\\.\\d{1,2})?$', example: '231.00', description: 'Exact decimal string (never a float)' },
  Date: { type: 'string', format: 'date', example: '2027-03-01' },
  Quote: { type: 'object', properties: { currency: { type: 'string' }, nights: { type: 'integer' }, units: { type: 'integer' }, lines: { type: 'array', items: { type: 'object', properties: { date: S('Date'), base_rate: S('Money'), season: { type: 'string', nullable: true }, weekend: { type: 'boolean' }, nightly_rate: S('Money') } } }, subtotal: S('Money'), discount_percent: { type: 'string' }, discount: S('Money'), tax_rate: { type: 'string' }, tax: S('Money'), total: S('Money') } },
  RegisterRequest: { type: 'object', required: ['email', 'password', 'fullName'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 10, description: 'letter + digit required' }, fullName: { type: 'string', minLength: 2 }, phone: { type: 'string' } } },
  LoginRequest: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string' } } },
  Session: { type: 'object', properties: { user: S('User'), accessToken: { type: 'string', description: 'JWT, 15 min' }, refreshToken: { type: 'string', description: 'opaque, rotating, 14 days' }, expiresIn: { type: 'integer' } } },
  User: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, email: { type: 'string' }, fullName: { type: 'string' }, phone: { type: 'string', nullable: true }, role: { type: 'string', enum: ['traveler', 'property_manager', 'support_agent', 'admin'] } } },
  HoldRequest: { type: 'object', required: ['roomTypeId', 'ratePlanId', 'checkIn', 'checkOut', 'adults'], additionalProperties: false, properties: { roomTypeId: { type: 'string', format: 'uuid' }, ratePlanId: { type: 'string', format: 'uuid' }, checkIn: S('Date'), checkOut: S('Date'), units: { type: 'integer', minimum: 1, maximum: 5, default: 1 }, adults: { type: 'integer', minimum: 1 }, children: { type: 'integer', minimum: 0, default: 0 } } },
  Hold: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, status: { type: 'string', enum: ['active', 'converted', 'expired', 'released'] }, expiresAt: { type: 'string', format: 'date-time' }, checkIn: S('Date'), checkOut: S('Date'), units: { type: 'integer' }, total: S('Money'), currency: { type: 'string' }, quote: S('Quote'), replayed: { type: 'boolean' } } },
  ReservationRequest: { type: 'object', required: ['holdId', 'guests'], properties: { holdId: { type: 'string', format: 'uuid' }, guests: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'object', required: ['fullName'], properties: { fullName: { type: 'string' }, email: { type: 'string', format: 'email' } } } } } },
  Reservation: { type: 'object', description: 'PII is adapted to the viewer: travelers/admins/managers see full guest e-mail, support agents see masked e-mail.', properties: { id: { type: 'string', format: 'uuid' }, reference: { type: 'string', pattern: '^TS-[A-Z2-9]{8}$' }, status: { type: 'string', enum: ['payment_pending', 'payment_failed', 'confirmed', 'hold_expired', 'cancelled', 'refund_pending', 'partially_refunded', 'refunded', 'refund_failed'] }, checkIn: S('Date'), checkOut: S('Date'), total: S('Money'), currency: { type: 'string' }, guests: { type: 'array', items: { type: 'object' } }, payments: { type: 'array', items: { type: 'object' } }, refund: { type: 'object', nullable: true }, history: { type: 'array', items: { type: 'object' } } } },
  PaymentRequest: { type: 'object', required: ['paymentToken'], additionalProperties: false, properties: { paymentToken: { type: 'string', enum: ['tok_success', 'tok_decline', 'tok_delayed', 'tok_timeout'], description: 'SANDBOX tokens only. Card numbers are rejected. The amount is NEVER accepted from the client.' } } },
  CancellationQuote: { type: 'object', properties: { tier: { type: 'string', enum: ['free', 'late', 'no_show', 'non_refundable'] }, fee_percent: { type: 'string' }, fee: S('Money'), refund: S('Money'), free_cancellation_deadline: { type: 'string', format: 'date-time' } } },
  WebhookEvent: { type: 'object', required: ['id', 'type', 'data'], properties: { id: { type: 'string', description: 'Unique event id; duplicates are ignored' }, type: { type: 'string', enum: ['payment.succeeded', 'payment.failed', 'refund.succeeded'] }, data: { type: 'object', required: ['provider_ref'], properties: { provider_ref: { type: 'string' }, failure_reason: { type: 'string' } } } } },
  PropertyInput: { type: 'object', required: ['name', 'destination', 'city', 'country'], additionalProperties: false, properties: { name: { type: 'string' }, description: { type: 'string' }, destination: { type: 'string' }, city: { type: 'string' }, country: { type: 'string' }, address: { type: 'string' }, propertyType: { type: 'string', enum: ['hotel', 'resort', 'apartment', 'hostel', 'villa'] }, starRating: { type: 'integer', minimum: 1, maximum: 5 }, amenities: { type: 'array', items: { type: 'string' } }, currency: { type: 'string', enum: ['USD', 'EUR', 'GBP', 'INR', 'JPY', 'AUD', 'CAD'] }, taxRate: { type: 'number', minimum: 0, maximum: 0.5 }, timezone: { type: 'string', example: 'Europe/Lisbon' } } },
  RoomInput: { type: 'object', required: ['name', 'totalUnits'], additionalProperties: false, properties: { name: { type: 'string' }, description: { type: 'string' }, bedType: { type: 'string' }, baseOccupancy: { type: 'integer' }, maxOccupancy: { type: 'integer' }, totalUnits: { type: 'integer', minimum: 0 } } },
  InventoryInput: { type: 'object', required: ['startDate', 'endDate', 'totalUnits'], properties: { startDate: S('Date'), endDate: { ...S('Date'), description: 'inclusive' }, totalUnits: { type: 'integer', minimum: 0, description: 'Cannot be lower than held+booked units on any date in the range (409 inventory_in_use)' } } },
  RatePlanInput: { type: 'object', required: ['name', 'baseRate'], additionalProperties: false, properties: { name: { type: 'string' }, baseRate: { type: 'number', exclusiveMinimum: 0 }, extraAdultFee: { type: 'number' }, childFee: { type: 'number' }, discountPercent: { type: 'number', maximum: 90 }, refundable: { type: 'boolean' }, breakfast: { type: 'boolean' } } },
  SeasonInput: { type: 'object', required: ['name', 'startDate', 'endDate', 'multiplier'], properties: { name: { type: 'string' }, startDate: S('Date'), endDate: S('Date'), multiplier: { type: 'number', minimum: 0.1, maximum: 5 } } },
  PolicyInput: { type: 'object', required: ['freeUntilDays', 'lateFeePercent'], properties: { name: { type: 'string' }, freeUntilDays: { type: 'integer' }, lateFeePercent: { type: 'number' }, noshowFeePercent: { type: 'number' } } },
  ItineraryItemInput: { type: 'object', required: ['kind', 'title', 'date'], additionalProperties: false, properties: { kind: { type: 'string', enum: ['activity', 'transport', 'note'] }, title: { type: 'string' }, date: S('Date'), notes: { type: 'string' } } },
  Generic: { type: 'object', additionalProperties: true },
};

const T = 'traveler', M = 'property_manager', A = 'admin', SU = 'support_agent';
const page = [{ n: 'page', t: 'integer' }, { n: 'pageSize', t: 'integer' }];

/** method, path, tag, summary, {auth: roles|null, body: schema, query: [...], status: 200, idem: 'optional'|'required', desc, errors:[...]} */
export const endpoints = [
  ['POST', '/auth/register', 'Auth', 'Create a traveler account (role cannot be chosen)', { body: 'RegisterRequest', status: 201, res: 'Session', errors: [400, 409, 429] }],
  ['POST', '/auth/login', 'Auth', 'Sign in (uniform error for unknown user / bad password)', { body: 'LoginRequest', res: 'Session', errors: [400, 401, 429] }],
  ['POST', '/auth/refresh', 'Auth', 'Rotate refresh token. Re-use of a rotated token revokes all sessions.', { body: 'Generic', res: 'Session', errors: [401] }],
  ['POST', '/auth/logout', 'Auth', 'Revoke a refresh token', { body: 'Generic' }],
  ['GET', '/auth/me', 'Auth', 'Current user', { auth: [T, M, SU, A], res: 'User' }],
  ['PATCH', '/auth/me', 'Auth', 'Update own name/phone (role/e-mail cannot be changed)', { auth: [T, M, SU, A], body: 'Generic', errors: [400] }],

  ['GET', '/destinations', 'Search', 'Popular destinations', {}],
  ['GET', '/properties', 'Search', 'Search properties with availability, filters, ranking (search service) and pagination. Sold-out rooms are never returned.', { query: [{ n: 'destination' }, { n: 'checkIn', t: 'date' }, { n: 'checkOut', t: 'date' }, { n: 'guests', t: 'integer' }, { n: 'rooms', t: 'integer' }, { n: 'minPrice', t: 'number' }, { n: 'maxPrice', t: 'number' }, { n: 'type', d: 'comma list' }, { n: 'amenities', d: 'comma list; must have all' }, { n: 'minRating', t: 'number' }, { n: 'sort', e: ['recommended', 'price_asc', 'price_desc', 'rating'] }, ...page], errors: [400], meta: true }],
  ['GET', '/properties/:id', 'Search', 'Property detail; with dates adds per-room availability and exact price quotes. :id may be a uuid or slug.', { query: [{ n: 'checkIn', t: 'date' }, { n: 'checkOut', t: 'date' }, { n: 'guests', t: 'integer' }, { n: 'rooms', t: 'integer' }], errors: [400, 404] }],
  ['GET', '/properties/:id/similar', 'Search', 'Similar properties (explainable scoring)', { errors: [404] }],
  ['GET', '/properties/:id/availability', 'Search', 'Per-night availability for a date range (max 92 days)', { query: [{ n: 'from', t: 'date', r: true }, { n: 'to', t: 'date', r: true }], errors: [400, 404] }],

  ['POST', '/holds', 'Booking', 'Create an inventory hold (10 min). Atomic across all nights; 409 sold_out if any night lacks capacity.', { auth: [T], body: 'HoldRequest', status: 201, res: 'Hold', idem: 'optional', errors: [400, 401, 409, 422, 503] }],
  ['GET', '/holds/:id', 'Booking', 'Read own hold (status, expiry, locked quote)', { auth: [T], res: 'Hold', errors: [404] }],
  ['DELETE', '/holds/:id', 'Booking', 'Release own hold early (idempotent)', { auth: [T], errors: [404, 409] }],
  ['POST', '/reservations', 'Booking', 'Create a reservation (payment_pending) from an active hold. Idempotent per hold.', { auth: [T], body: 'ReservationRequest', status: 201, res: 'Reservation', errors: [400, 404, 409] }],
  ['GET', '/reservations', 'Booking', 'My reservations (traveler)', { auth: [T], query: [{ n: 'scope', e: ['all', 'upcoming', 'past'] }, { n: 'status' }, ...page], meta: true }],
  ['GET', '/reservations/by-reference/:ref', 'Booking', 'Lookup by reference. Same authorization as by-id; 404 for non-owners (no existence oracle); rate limited.', { auth: [T, M, SU, A], res: 'Reservation', errors: [400, 404, 429] }],
  ['GET', '/reservations/:id', 'Booking', 'Reservation detail (owner, assigned manager, support, admin)', { auth: [T, M, SU, A], res: 'Reservation', errors: [404] }],
  ['POST', '/reservations/:id/payments', 'Payments', 'Pay with a SANDBOX token. Idempotency-Key required. Amount is server-side. 202 = outcome pending (webhook/reconciliation decides).', { auth: [T], body: 'PaymentRequest', idem: 'required', errors: [400, 404, 409, 503] }],
  ['GET', '/reservations/:id/cancellation-quote', 'Cancellation', 'Fee/refund if cancelled now (pricing service, property-local time)', { auth: [T, M, SU, A], res: 'CancellationQuote', errors: [400, 404, 503] }],
  ['POST', '/reservations/:id/cancel', 'Cancellation', 'Cancel a confirmed booking: applies policy, releases inventory, queues refund. Idempotent (replayed=true).', { auth: [T, M, SU, A], body: 'Generic', errors: [404, 409, 503] }],
  ['POST', '/webhooks/payment', 'Payments', 'Provider webhook. HMAC-SHA256 over `${t}.${rawBody}` in x-sandbox-signature: t=<unix>,v1=<hex>. 5 min tolerance. Duplicate event ids are ignored.', { body: 'WebhookEvent', errors: [400, 401], sig: true }],

  ['GET', '/itinerary', 'Itinerary', 'My itinerary (confirmed stays + custom items)', { auth: [T] }],
  ['POST', '/itinerary/items', 'Itinerary', 'Add custom item', { auth: [T], body: 'ItineraryItemInput', status: 201, errors: [400] }],
  ['DELETE', '/itinerary/items/:id', 'Itinerary', 'Remove custom item (stays are managed by bookings)', { auth: [T], errors: [404] }],
  ['GET', '/notifications', 'Notifications', 'My notifications with delivery status', { auth: [T] }],
  ['POST', '/notifications/:id/read', 'Notifications', 'Mark read', { auth: [T], errors: [404] }],

  ['GET', '/manager/properties', 'Property manager', 'Properties I manage (admin: all)', { auth: [M, A] }],
  ['POST', '/manager/properties', 'Property manager', 'Create property (geocoded by the MOCK geocoder)', { auth: [M, A], body: 'PropertyInput', status: 201, errors: [400] }],
  ['PATCH', '/manager/properties/:id', 'Property manager', 'Update property', { auth: [M, A], body: 'Generic', errors: [400, 403] }],
  ['PUT', '/manager/properties/:id/cancellation-policy', 'Property manager', 'Set cancellation policy (applies to NEW bookings; existing keep their snapshot)', { auth: [M, A], body: 'PolicyInput', errors: [400, 403] }],
  ['GET', '/manager/properties/:id/rooms', 'Property manager', 'Room types with rate plans and seasons', { auth: [M, A], errors: [403] }],
  ['POST', '/manager/properties/:id/rooms', 'Property manager', 'Add room type', { auth: [M, A], body: 'RoomInput', status: 201, errors: [400, 403] }],
  ['GET', '/manager/rooms/:roomTypeId/inventory', 'Property manager', 'Inventory calendar (total/held/booked/available)', { auth: [M, A], query: [{ n: 'from', t: 'date', r: true }, { n: 'to', t: 'date', r: true }], errors: [403] }],
  ['PUT', '/manager/rooms/:roomTypeId/inventory', 'Property manager', 'Set total units for a date range (409 inventory_in_use if below held+booked)', { auth: [M, A], body: 'InventoryInput', errors: [400, 403, 409] }],
  ['POST', '/manager/rooms/:roomTypeId/rate-plans', 'Property manager', 'Add rate plan', { auth: [M, A], body: 'RatePlanInput', status: 201, errors: [400, 403] }],
  ['PATCH', '/manager/rate-plans/:id', 'Property manager', 'Update rate plan', { auth: [M, A], body: 'Generic', errors: [400, 403] }],
  ['POST', '/manager/rate-plans/:id/seasons', 'Property manager', 'Add seasonal multiplier', { auth: [M, A], body: 'SeasonInput', status: 201, errors: [400, 403] }],
  ['DELETE', '/manager/seasons/:id', 'Property manager', 'Delete seasonal rule', { auth: [M, A], errors: [403, 404] }],
  ['GET', '/manager/reservations', 'Property manager', 'Reservations at my properties', { auth: [M, A], query: [{ n: 'propertyId' }, { n: 'status' }, { n: 'q' }, ...page], meta: true, errors: [403] }],
  ['GET', '/manager/dashboard', 'Property manager', 'KPIs: bookings, revenue, occupancy, arrivals', { auth: [M, A] }],

  ['GET', '/support/bookings', 'Support', 'Search bookings by reference or guest name/e-mail (audited; e-mails masked)', { auth: [SU, A], query: [{ n: 'reference' }, { n: 'q' }, { n: 'status' }, ...page], errors: [400, 403] }],
  ['GET', '/support/requests', 'Support', 'List support requests', { auth: [SU, A] }],
  ['POST', '/support/requests', 'Support', 'Create support request', { auth: [SU, A], body: 'Generic', status: 201, errors: [400, 404] }],
  ['PATCH', '/support/requests/:id', 'Support', 'Update support request', { auth: [SU, A], body: 'Generic', errors: [404] }],

  ['GET', '/admin/users', 'Admin', 'List users', { auth: [A], query: [{ n: 'q' }, { n: 'role' }, ...page], meta: true }],
  ['PATCH', '/admin/users/:id', 'Admin', 'Change role/status (suspension revokes sessions; cannot change self)', { auth: [A], body: 'Generic', errors: [400, 404] }],
  ['POST', '/admin/property-managers', 'Admin', 'Assign a manager to a property', { auth: [A], body: 'Generic', status: 201, errors: [400, 404] }],
  ['GET', '/admin/analytics', 'Admin', 'Platform totals + destination analytics (search service)', { auth: [A] }],
  ['GET', '/admin/audit-logs', 'Admin', 'Audit trail', { auth: [A], query: [{ n: 'entityType' }, { n: 'action' }, ...page], meta: true }],
  ['GET', '/admin/payments', 'Admin', 'Payment monitoring + reconciliation mismatches', { auth: [A], query: [{ n: 'status' }, ...page] }],
  ['POST', '/admin/reconcile', 'Admin', 'Compare provider state vs internal state (payments + inventory)', { auth: [A] }],
  ['GET', '/admin/jobs', 'Admin', 'Failed/dead background jobs + queue stats', { auth: [A] }],
  ['POST', '/admin/jobs/:id/requeue', 'Admin', 'Controlled recovery: requeue a failed job', { auth: [A], errors: [404] }],
  ['POST', '/admin/reservations/:id/retry-refund', 'Admin', 'Controlled recovery: retry a failed refund', { auth: [A], errors: [404] }],
  ['GET', '/admin/system', 'Admin', 'Dependency health, config, permission matrix', { auth: [A] }],

  ['POST', '/sandbox/settle', 'Sandbox (non-production)', 'Settle a pending sandbox payment and deliver the signed webhook', { auth: [T, A], body: 'Generic', errors: [404] }],
  ['POST', '/sandbox/outage', 'Sandbox (non-production)', 'Admin: toggle simulated payment/refund provider outage', { auth: [A], body: 'Generic' }],
];

const oaPath = (p) => p.replace(/:(\w+)/g, '{$1}');

function build() {
  const paths = {};
  for (const [method, p, tag, summary, o] of endpoints) {
    const params = [...(p.match(/:(\w+)/g) ?? []).map((x) => ({ name: x.slice(1), in: 'path', required: true, schema: { type: 'string' } }))];
    for (const q of o.query ?? []) params.push({ name: q.n, in: 'query', required: !!q.r, description: q.d, schema: q.e ? { type: 'string', enum: q.e } : q.t === 'date' ? S('Date') : { type: q.t ?? 'string' } });
    if (o.idem) params.push({ name: 'Idempotency-Key', in: 'header', required: o.idem === 'required', schema: { type: 'string', minLength: 8, maxLength: 100 }, description: 'Same key => same result; reuse with different parameters => 422' });
    if (o.sig) params.push({ name: 'x-sandbox-signature', in: 'header', required: true, schema: { type: 'string' } });
    const errs = Object.fromEntries([...new Set([...(o.errors ?? []), ...(o.auth ? [401, 403] : [])])].map((c) => [String(c), { description: { 400: 'Validation failed', 401: 'Not authenticated', 403: 'Not permitted', 404: 'Not found (also used for resources you may not access)', 409: 'State conflict (sold_out, invalid_state, hold_expired…)', 422: 'Idempotency-Key reuse', 429: 'Rate limited', 503: 'Dependency unavailable; no state changed' }[c], content: { 'application/json': { schema: S('Error') } } }]));
    const okSchema = o.res ? S(o.res) : { type: o.meta ? 'array' : 'object', items: { type: 'object' } };
    (paths[oaPath(p)] ??= {})[method.toLowerCase()] = {
      tags: [tag], summary, ...(o.auth ? { security: [{ bearerAuth: [] }], description: `Roles: ${o.auth.join(', ')}` } : {}), parameters: params.length ? params : undefined,
      ...(o.body ? { requestBody: { required: true, content: { 'application/json': { schema: S(o.body) } } } } : {}),
      responses: { [String(o.status ?? 200)]: { description: 'Success. Body is `{ data: ... }`' + (o.meta ? ' plus `meta` {page,pageSize,total}' : ''), content: { 'application/json': { schema: { type: 'object', properties: { data: okSchema, ...(o.meta ? { meta: { type: 'object' } } : {}) } } } } }, ...errs },
    };
  }
  return {
    openapi: '3.0.3',
    info: { title: 'TripSphere Booking API', version: '1.0.0', description: 'Primary business API. Money values are exact decimal strings. Errors: `{ error: { code, message, details?, requestId } }`. Every response carries `x-request-id`. Payments are a SANDBOX (mock provider); card numbers are never accepted.' },
    servers: [{ url: 'http://localhost:4000/api/v1' }],
    tags: [...new Set(endpoints.map((e) => e[2]))].map((name) => ({ name })),
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } }, schemas },
    paths,
  };
}

// --- minimal YAML emitter (no dependency)
function yamlStr(v) { return /^[\w./:@-]+$/.test(v) && !/^(true|false|null|\d.*)$/i.test(v) ? v : JSON.stringify(v); }
function toYaml(o, ind = 0) {
  const pad = ' '.repeat(ind);
  if (Array.isArray(o)) return o.length ? o.map((x) => (typeof x === 'object' && x !== null ? `${pad}- ${toYaml(x, ind + 2).trimStart()}` : `${pad}- ${scalar(x)}`)).join('\n') : `${pad}[]`;
  if (typeof o === 'object' && o !== null) {
    const e = Object.entries(o).filter(([, v]) => v !== undefined);
    return e.map(([k, v]) => (typeof v === 'object' && v !== null && (Array.isArray(v) ? v.length : Object.keys(v).length) ? `${pad}${yamlStr(k)}:\n${toYaml(v, ind + 2)}` : `${pad}${yamlStr(k)}: ${typeof v === 'object' && v !== null ? (Array.isArray(v) ? '[]' : '{}') : scalar(v)}`)).join('\n');
  }
  return pad + scalar(o);
}
function scalar(v) { return typeof v === 'string' ? JSON.stringify(v) : String(v); }

function postman(spec) {
  const folders = {};
  for (const [method, p, tag, summary, o] of endpoints) {
    const url = '{{baseUrl}}' + p.replace(/:(\w+)/g, '{{$1}}');
    const item = {
      name: `${method} ${p}`, request: {
        method, header: [{ key: 'Content-Type', value: 'application/json' }, ...(o.idem ? [{ key: 'Idempotency-Key', value: '{{$guid}}' }] : [])],
        ...(o.auth ? { auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] } } : { auth: { type: 'noauth' } }),
        url: { raw: url, host: ['{{baseUrl}}'], path: p.split('/').filter(Boolean).map((s) => (s.startsWith(':') ? `{{${s.slice(1)}}}` : s)), query: (o.query ?? []).map((q) => ({ key: q.n, value: '', disabled: !q.r })) },
        description: summary, ...(o.body ? { body: { mode: 'raw', raw: JSON.stringify(exampleFor(o.body), null, 2) } } : {}),
      },
      ...(p === '/auth/login' ? { event: [{ listen: 'test', script: { type: 'text/javascript', exec: ['const j = pm.response.json();', 'if (j.data && j.data.accessToken) { pm.collectionVariables.set("accessToken", j.data.accessToken); pm.collectionVariables.set("refreshToken", j.data.refreshToken); }'] } }] } : {}),
    };
    (folders[tag] ??= []).push(item);
  }
  return {
    info: { name: 'TripSphere API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json', description: 'Generated from docs/api/build-api-docs.mjs. Run "POST /auth/login" first (demo password Passw0rd!demo); the token is stored automatically.' },
    variable: [{ key: 'baseUrl', value: 'http://localhost:4000/api/v1' }, { key: 'accessToken', value: '' }, { key: 'refreshToken', value: '' }, ...['id', 'ref', 'roomTypeId'].map((k) => ({ key: k, value: '' }))],
    item: Object.entries(folders).map(([name, item]) => ({ name, item })),
  };
}
function exampleFor(name) {
  const ex = { LoginRequest: { email: 'traveler@tripsphere.test', password: 'Passw0rd!demo' }, RegisterRequest: { email: 'new.user@example.test', password: 'Passw0rd!demo1', fullName: 'New User' },
    HoldRequest: { roomTypeId: '{{roomTypeId}}', ratePlanId: '{{ratePlanId}}', checkIn: '2027-03-10', checkOut: '2027-03-12', units: 1, adults: 2, children: 0 },
    ReservationRequest: { holdId: '{{holdId}}', guests: [{ fullName: 'Taylor Traveler', email: 'traveler@tripsphere.test' }] }, PaymentRequest: { paymentToken: 'tok_success' },
    WebhookEvent: { id: 'evt_demo_1', type: 'payment.succeeded', data: { provider_ref: 'pay_xxx' } }, InventoryInput: { startDate: '2027-03-01', endDate: '2027-03-31', totalUnits: 10 },
    RatePlanInput: { name: 'Flexible', baseRate: 120.0 }, RoomInput: { name: 'Deluxe King', totalUnits: 8, maxOccupancy: 3 }, SeasonInput: { name: 'Peak', startDate: '2027-07-01', endDate: '2027-08-31', multiplier: 1.3 },
    PropertyInput: { name: 'Harbour Lights Inn', destination: 'Lisbon', city: 'Lisbon', country: 'Portugal', currency: 'EUR', taxRate: 0.06, timezone: 'Europe/Lisbon' }, PolicyInput: { freeUntilDays: 3, lateFeePercent: 50 }, ItineraryItemInput: { kind: 'activity', title: 'City walking tour', date: '2027-03-11' } };
  return ex[name] ?? {};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const spec = build();
  fs.writeFileSync(path.join(here, 'openapi.yaml'), '# GENERATED by docs/api/build-api-docs.mjs — edit the endpoint table there, then re-run.\n' + toYaml(spec) + '\n');
  fs.writeFileSync(path.join(here, 'TripSphere.postman_collection.json'), JSON.stringify(postman(spec), null, 2));
  console.log(`wrote openapi.yaml (${Object.keys(spec.paths).length} paths, ${endpoints.length} operations) and Postman collection`);
}
