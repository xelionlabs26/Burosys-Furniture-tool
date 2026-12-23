import assert from 'node:assert/strict';
import { test } from 'node:test';
import plan from '../api/parse-plan.ts';

type Res = { code?: number; body?: Record<string, unknown> };
const reply = () => { const r: Res & { status(c: number): typeof r; json(d: unknown): typeof r } = { status(c) { r.code = c; return r; }, json(d) { r.body = d as Record<string, unknown>; return r; } }; return r; };
let ipN = 0;
const req = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST', body, socket: {},
  headers: { host: 'planner.test', origin: 'https://planner.test', 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${++ipN}`, ...headers },
}) as never;

test('the plan reader: only POSTed JSON from our own pages reaches the AI', async () => {
  for (const handler of [plan]) {
    let r = reply(); await handler(req({}, { origin: '' }), r as never); assert.equal(r.code, 403, 'no Origin');
    r = reply(); await handler(req({}, { origin: 'https://elsewhere.example' }), r as never); assert.equal(r.code, 403, 'another site');
    r = reply(); await handler(req({}, { 'content-type': 'text/plain' }), r as never); assert.equal(r.code, 415, 'not JSON');
    r = reply(); await handler({ ...(req({}) as object), method: 'GET' } as never, r as never); assert.equal(r.code, 405);
  }
  // another site listed in ALLOWED_ORIGINS gets past the origin check (and then fails on the empty body)
  process.env.ALLOWED_ORIGINS = 'https://www.burosys.com';
  const r = reply(); await plan(req({}, { origin: 'https://www.burosys.com' }), r as never); assert.notEqual(r.code, 403);
  delete process.env.ALLOWED_ORIGINS;
});

test('the plan reader: a task is rooms or furniture, nothing else', async () => {
  const had = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  let r = reply(); await plan(req({ task: 'essay' }), r as never); assert.equal(r.code, 400, 'unknown task');
  r = reply(); await plan(req({ task: { $ne: 1 } }), r as never); assert.equal(r.code, 400, 'not a string');
  // both known tasks get past the check (and stop at the missing key)
  for (const task of ['rooms', 'furniture', undefined]) { r = reply(); await plan(req({ task }), r as never); assert.equal(r.code, 501, String(task)); }
  if (had !== undefined) process.env.ANTHROPIC_API_KEY = had;
});

test('the AI brief test answers on previews and in development, never on the live site', async () => {
  const keep = { ...process.env }, ask = async (env: Record<string, string>, body: unknown = { task: 'brief', text: '20 desks' }) => {
    for (const k of ['VERCEL', 'VERCEL_ENV', 'NODE_ENV', 'ANTHROPIC_API_KEY']) delete process.env[k];
    Object.assign(process.env, env); const r = reply(); await plan(req(body), r as never); return r.code;
  };
  assert.equal(await ask({ VERCEL: '1', VERCEL_ENV: 'production', NODE_ENV: 'production', ANTHROPIC_API_KEY: 'x' }), 400, 'live');
  assert.equal(await ask({ VERCEL: '1' }), 400, 'a server that does not say what it is counts as live');
  assert.equal(await ask({ NODE_ENV: 'production' }), 400);
  assert.equal(await ask({ VERCEL: '1', VERCEL_ENV: 'preview' }), 501, 'preview: past the check, stopped by the missing key');
  assert.equal(await ask({}), 501, 'development');
  for (const text of [undefined, '', 5, 'x'.repeat(2001)]) assert.equal(await ask({ VERCEL_ENV: 'preview', ANTHROPIC_API_KEY: 'x' }, { task: 'brief', text }), 400, 'not a brief');
  process.env = keep;
});
