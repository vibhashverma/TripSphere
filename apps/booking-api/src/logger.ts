// Structured JSON logs. Never log passwords, tokens, card data or traveler PII.
const SENSITIVE = /password|token|secret|authorization|card|cvv|email|phone/i;
function scrub(o: any, depth = 0): any {
  if (o === null || typeof o !== 'object' || depth > 4) return o;
  if (Array.isArray(o)) return o.map((x) => scrub(x, depth + 1));
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, SENSITIVE.test(k) ? '[redacted]' : scrub(v, depth + 1)]));
}
const quiet = () => !!process.env.VITEST || process.env.LOG_LEVEL === 'silent';
const emit = (level: 'info' | 'warn' | 'error', msg: string, ctx: object) => {
  if (quiet()) return;
  const line = JSON.stringify({ level, ts: new Date().toISOString(), msg, ...scrub(ctx) });
  (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
};
export const log = {
  info: (msg: string, ctx: object = {}) => emit('info', msg, ctx),
  warn: (msg: string, ctx: object = {}) => emit('warn', msg, ctx),
  error: (msg: string, ctx: object = {}) => emit('error', msg, ctx),
};
