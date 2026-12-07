import assert from 'node:assert/strict';
import { test } from 'node:test';
import chat, { fromOurSite, privateAddress, readSite, siteFacts, siteHost, usable } from '../api/chat-reply.ts';
import plan from '../api/parse-plan.ts';

type Res = { code?: number; body?: Record<string, unknown> };
const reply = () => { const r: Res & { status(c: number): typeof r; json(d: unknown): typeof r } = { status(c) { r.code = c; return r; }, json(d) { r.body = d as Record<string, unknown>; return r; } }; return r; };
let ipN = 0;
const req = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST', body, socket: {},
  headers: { host: 'planner.test', origin: 'https://planner.test', 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${++ipN}`, ...headers },
}) as never;
const looks = [{ id: 'warm-minimal', name: 'Warm Minimal', blurb: 'Light oak.' }, { id: 'tech-bold', name: 'Tech Bold', blurb: 'Charcoal and teal.' }];

test('guards: only POSTed JSON from our own pages reaches the AI', async () => {
  for (const handler of [chat, plan]) {
    let r = reply(); await handler(req({}, { origin: '' }), r as never); assert.equal(r.code, 403, 'no Origin');
    r = reply(); await handler(req({}, { origin: 'https://elsewhere.example' }), r as never); assert.equal(r.code, 403, 'another site');
    r = reply(); await handler(req({}, { 'content-type': 'text/plain' }), r as never); assert.equal(r.code, 415, 'not JSON');
    r = reply(); await handler({ ...(req({}) as object), method: 'GET' } as never, r as never); assert.equal(r.code, 405);
  }
  assert.ok(fromOurSite({ host: 'planner.test', origin: 'https://planner.test' }));
  assert.ok(fromOurSite({ host: 'x.vercel.app', 'x-forwarded-host': 'planner.test', origin: 'https://planner.test' }));
  process.env.ALLOWED_ORIGINS = 'https://www.burosys.com';
  assert.ok(fromOurSite({ host: 'planner.test', origin: 'https://www.burosys.com' }));
  delete process.env.ALLOWED_ORIGINS;
  assert.ok(!fromOurSite({ host: 'planner.test', origin: 'https://www.burosys.com' }));
  assert.ok(!fromOurSite({ host: 'planner.test', origin: 'null' }));
});

test('website reading: only public host names and public addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', 'garbage']) assert.ok(privateAddress(ip), ip);
  for (const ip of ['8.8.8.8', '104.16.1.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.ok(!privateAddress(ip), ip);
  assert.equal(siteHost('Acme.co.in/about'), 'acme.co.in');
  assert.equal(siteHost('https://www.acme.com'), 'www.acme.com');
  for (const bad of ['localhost', '127.0.0.1', '10.0.0.1', 'intranet.local', 'printer.lan', 'a b.com', 'http://user@x', '']) assert.equal(siteHost(bad), null, bad);
});

test('website reading: what a home page says about itself', () => {
  const f = siteFacts(`<html><head><title>Acme &amp; Sons | Since 1998</title><meta name="description" content="Steel pipes for India&#39;s builders.">
    <meta property="og:site_name" content='Acme'><meta name="theme-color" content="#c8102e"></head><body><h1>Built <b>strong</b></h1></body></html>`);
  assert.deepEqual(f, { name: 'Acme', title: 'Acme & Sons | Since 1998', description: "Steel pipes for India's builders.", heading: 'Built strong', colour: '#c8102e' });
  assert.equal(siteFacts('<meta name="theme-color" content="javascript:alert(1)">').colour, undefined);
  assert.deepEqual(siteFacts('not a page'), {});
});

test('website reading: redirects and addresses are checked at every step; size and type are limited', async () => {
  const page = (html: string, type = 'text/html; charset=utf-8') => new Response(html, { headers: { 'content-type': type } });
  const pub = async () => ['93.184.216.34'];
  let r = await readSite('acme.com', pub, (async () => page('<title>Acme</title>')) as typeof fetch);
  assert.deepEqual(r, { title: 'Acme' });
  // a name that points into the private network is never fetched
  let fetched = 0;
  r = await readSite('acme.com', async () => ['10.0.0.5'], (async () => { fetched++; return page('<title>x</title>'); }) as typeof fetch);
  assert.equal(r, null); assert.equal(fetched, 0);
  // nor is a redirect to an address, to an odd port, or to a name that resolves privately
  for (const to of ['http://169.254.169.254/latest', 'https://acme.com:8443/', 'https://inside.acme.com/']) {
    const seen: string[] = [];
    r = await readSite('acme.com', async h => (h === 'inside.acme.com' ? ['192.168.0.2'] : ['93.184.216.34']), (async (u: URL) => { seen.push(u.href); return seen.length === 1 ? new Response(null, { status: 301, headers: { location: to } }) : page('<title>secret</title>'); }) as typeof fetch);
    assert.equal(r, null, to); assert.equal(seen.length, 1, to);
  }
  // a redirect to a public page is followed
  r = await readSite('acme.com', pub, (async (u: URL) => (u.hostname === 'acme.com' ? new Response(null, { status: 302, headers: { location: 'https://www.acme.com/' } }) : page('<title>Www</title>'))) as typeof fetch);
  assert.deepEqual(r, { title: 'Www' });
  assert.equal(await readSite('acme.com', pub, (async () => page('{}', 'application/json')) as typeof fetch), null);
  // a huge page is read only to 1 MB
  const big = '<title>Big</title>' + 'x'.repeat(3_000_000);
  assert.deepEqual(await readSite('acme.com', pub, (async () => page(big)) as typeof fetch), { title: 'Big' });
});

test('replies: short, no links and nothing about money, or the script is used', () => {
  assert.ok(usable('Acme has been making steel pipes since 1998. Corporate Classic suits a team that values trust.'));
  for (const bad of ['Hi', 'See https://acme.com for more.', 'We can fit this within your budget easily, trust us.', 'Desks start at ₹12,000 each for your team.', 'x'.repeat(500)]) assert.ok(!usable(bad), bad);
});

test('the reply: only the industry, reason and website facts go to the AI; the look must be one offered', async () => {
  const realFetch = globalThis.fetch, env = { ...process.env };
  process.env.ANTHROPIC_API_KEY = 'test-key-not-real'; process.env.ANTHROPIC_BASE_URL = 'https://api.anthropic.test';
  const sent: string[] = [];
  const answer = (out: unknown) => new Response(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'm', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(out) }] }), { headers: { 'content-type': 'application/json' } });
  try {
    let out: unknown = { reply: 'A technology team that is growing needs room for new desks. Tech Bold gives it energy.', look: 'tech-bold' };
    globalThis.fetch = (async (_u: unknown, init?: RequestInit) => { sent.push(String(init?.body)); return answer(out); }) as typeof fetch;
    let r = reply(); await chat(req({ industry: 'Technology', motive: 'Growing the team', looks }), r as never);
    assert.equal(r.code, 200); assert.deepEqual(r.body, { reply: (out as { reply: string }).reply, look: 'tech-bold', read: false });
    const body = JSON.parse(sent[0]);
    assert.match(JSON.stringify(body.messages), /Technology/); assert.match(JSON.stringify(body.messages), /Growing the team/);
    // a look we did not offer is dropped; a reply that talks money falls back to the script
    out = { reply: 'Industrial would suit you well, with black steel and concrete floors.', look: 'industrial' };
    r = reply(); await chat(req({ industry: 'Technology', looks }), r as never); assert.equal(r.code, 200); assert.equal(r.body!.look, null);
    out = { reply: 'We can keep this well within your budget, with desks for everyone.', look: 'tech-bold' };
    r = reply(); await chat(req({ industry: 'Technology', looks }), r as never); assert.equal(r.code, 502);
    // nonsense is refused before any call
    const before = sent.length;
    r = reply(); await chat(req({ industry: '', looks: [] }), r as never); assert.equal(r.code, 400); assert.equal(sent.length, before);
    // and one visitor gets five replies in ten minutes
    const ip = { 'x-forwarded-for': '203.0.113.9' }, codes: number[] = [];
    for (let i = 0; i < 7; i++) { r = reply(); await chat(req({ industry: 'Technology', looks }, ip), r as never); codes.push(r.code!); }
    assert.deepEqual(codes.slice(-2), [429, 429]);
    process.env.CHAT_AI = 'off'; r = reply(); await chat(req({ industry: 'Technology', looks }), r as never); assert.equal(r.code, 501);
  } finally { globalThis.fetch = realFetch; process.env = env; }
});
