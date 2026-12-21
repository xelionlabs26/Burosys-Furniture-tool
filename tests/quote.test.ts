import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import handler from '../api/quotes.ts';
import { PRODUCT } from '../src/catalog/products.ts';
import { samplePlan } from '../src/model/planTools.ts';
import type { Design } from '../src/model/types.ts';
import { cleanLead, cleanPhone, cleanWebsite, leadErrors, showPhone } from '../src/quote/lead.ts';
import { makeQuotePdf } from '../src/quote/pdf.ts';
import { fitPlan, planDrawing } from '../src/quote/plan2d.ts';
import { qrGrid } from '../src/quote/qr.ts';
import { buildQuote, quoteNumber, type Customer } from '../src/quote/quote.ts';
import { aboutOf, forSaving, savedId, savedLink, summaryOf } from '../src/quote/saved.ts';

const desk = Object.values(PRODUCT).find(p => p.surface && !p.round)!, chair = Object.values(PRODUCT).find(p => p.tuck)!;
const design = (): Design => ({
  plan: { ...samplePlan(), partitions: [{ id: 'p1', hz: false, c: 6, u: 2, kind: 'glass', film: 'band' }] },
  items: [{ id: 'i1', sku: desk.sku, x: 12, z: 4, r: 0, fin: {} }, { id: 'i2', sku: chair.sku, x: 12, z: 5, r: Math.PI, fin: {} }],
  floors: {}, wallFinish: 'paint-white', light: 'morning',
});
const person: Customer = { name: ' Asha Rao ', company: 'Northwind Interiors', city: 'Pune', phone: '98765 43210', email: '', notes: '', offers: false };

test('lead: name, company, city and a phone number are needed; the phone is kept in one form', () => {
  assert.deepEqual(Object.keys(leadErrors({ name: '', company: '', city: '', phone: '', email: '', notes: '' })).sort(), ['city', 'company', 'name', 'phone']);
  assert.deepEqual(leadErrors(person), {});
  assert.ok(leadErrors({ ...person, phone: '12345' }).phone);
  assert.ok(leadErrors({ ...person, email: 'asha@' }).email);
  for (const p of ['9876543210', '098765 43210', '+91 98765-43210', '91 9876543210']) assert.equal(cleanPhone(p), '+919876543210', p);
  assert.equal(cleanPhone('+44 20 7946 0958'), '+442079460958');
  assert.equal(cleanPhone('5876543210'), null);          // Indian mobile numbers start with 6 to 9
  assert.equal(cleanLead(person).name, 'Asha Rao');
  assert.equal(showPhone(cleanLead(person).phone), '+91 98765 43210');
  assert.equal(cleanWebsite(' https://www.Example.co.in/ '), 'www.example.co.in'); assert.equal(cleanWebsite('example.com/about'), 'example.com/about');
  for (const bad of ['', 'hello', 'not a site.com', 'javascript:alert(1)', 'a@b.com']) assert.equal(cleanWebsite(bad), '', bad);
});

test('2D layout: floors, furniture, walls cut at doors, door leaves, the floor box under the desk; names only when asked', () => {
  const d = design(), dr = planDrawing(d), named = planDrawing(d, { names: true });
  const count = (k: string) => dr.shapes.filter(s => s.k === k).length;
  assert.ok(count('poly') > d.plan.rooms.length + 2);
  assert.equal(dr.shapes.filter(s => s.k === 'circle' && s.r < 0.2).length, 1);
  const doors = d.plan.openings.filter(o => o.kind === 'door' || o.kind === 'glassdoor').length;
  assert.equal(count('line') >= doors * 2, true);
  assert.equal(count('text'), 0);
  assert.equal(named.shapes.filter(s => s.k === 'text').length, d.plan.rooms.length);
  // the box holds the whole plan with a margin, and fits a page box without changing shape
  assert.deepEqual([dr.box.x0, dr.box.z0, dr.box.x1, dr.box.z1], [-0.25, -0.25, 20.25, 14.25]);
  const f = fitPlan(dr.box, 10, 20, 100, 50);
  assert.ok(Math.abs(f.k - 50 / 14.5) < 1e-9); assert.ok(Math.abs(f.h - 50) < 1e-9); assert.ok(f.w < 100);
  assert.ok(Math.abs(f.ox + dr.box.x0 * f.k - (10 + (100 - f.w) / 2)) < 1e-9);
  assert.equal(planDrawing({ ...d, plan: { height: 2.9, rooms: [], openings: [] } }).shapes.length, 0);
});

test('QR code: a square grid with the three corner marks; a longer link gives a larger code', () => {
  const g = qrGrid(savedLink('abcdefghijklmnopqrstuv', 'https://burosys-furniture-tool.vercel.app'));
  assert.ok(g.length >= 21 && g.every(r => r.length === g.length));
  for (const [r, c] of [[0, 0], [0, g.length - 7], [g.length - 7, 0]]) { assert.ok(g[r].slice(c, c + 7).every(Boolean)); assert.ok(g[r + 3][c + 3]); assert.equal(g[r + 1][c + 1], false); }
  assert.ok(g.length <= 41, 'the link stays short enough for a code that prints well at 25 mm');
});

test('saved links: the id is read from the address, and the saved design leaves the drawing\'s bill of quantities out', () => {
  assert.equal(savedId('?d=abcdefghijklmnopqrstuv'), 'abcdefghijklmnopqrstuv');
  assert.equal(savedId('?d=short'), null); assert.equal(savedId(''), null);
  const d = { ...design(), boq: { lines: [], blocks: [] } as unknown as Design['boq'] };
  assert.equal('boq' in forSaving(d), false); assert.equal(forSaving(d).items.length, 2);
  const s = summaryOf(buildQuote(d)); assert.equal(s.pieces, 2); assert.equal(s.lines.reduce((n, l) => n + l.qty, 0), 2);
});

test('quotation PDF: the 2D layout gets a page of its own, and the QR code is a link', () => {
  const d = design(), q = buildQuote(d), link = savedLink('abcdefghijklmnopqrstuv', 'https://example.test');
  const text = async (b: Blob) => Buffer.from(await b.arrayBuffer()).toString('latin1');
  const pages = (s: string) => (s.match(/\/Type \/Page\b/g) ?? []).length;
  return (async () => {
    const plain = await text(makeQuotePdf(q, cleanLead(person), 'BQ-261205-TEST', null).blob);
    const full = await text(makeQuotePdf(q, cleanLead(person), 'BQ-261205-TEST', null, {}, null, { design: d, link }).blob);
    assert.ok(pages(full) > pages(plain));
    assert.ok(full.includes('(Layout plan)')); assert.equal(plain.includes('(Layout plan)'), false);
    assert.ok(full.includes(link)); assert.equal(plain.includes('example.test'), false);
    // with no saved copy the layout is still drawn, without a code
    const noLink = await text(makeQuotePdf(q, cleanLead(person), 'BQ-261205-TEST', null, {}, null, { design: d, link: null }).blob);
    assert.ok(noLink.includes('(Layout plan)')); assert.equal(noLink.includes('example.test'), false);
  })();
});

/* ───── the function that saves quotations, run against a folder ───── */

type Out = { status: number; body: unknown; text: string; headers: Record<string, string> };
async function api(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Out> {
  const out: Out = { status: 200, body: null, text: '', headers: {} };
  const res = {
    set statusCode(n: number) { out.status = n; },
    setHeader(k: string, v: string) { out.headers[k.toLowerCase()] = String(v); },
    status(n: number) { out.status = n; return res; },
    json(v: unknown) { out.body = v; return res; },
    end(t?: string) { out.text = t ?? ''; },
  };
  await handler({ method, url, body, headers: { 'x-forwarded-for': '10.0.0.1', host: 'planner.test', ...headers }, socket: {} } as never, res as never);
  return out;
}

test('saving a quotation: the design comes back by its id, the lead is listed only with the key', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'burosys-quotes-')), before = { ...process.env };
  delete process.env.BLOB_READ_WRITE_TOKEN; delete process.env.BLOB_STORE_ID; process.env.BUROSYS_DATA_DIR = dir; process.env.LEADS_KEY = 'a-long-test-key';
  try {
    const d = { ...design(), profile: { industry: 'legal', motive: 'growing', website: 'example.com', style: 'corporate-classic' } }, q = buildQuote(d), number = quoteNumber(new Date(2026, 11, 5));
    assert.match(number, /^BQ-261205-[A-Z0-9]{4}$/);
    const body = { number, design: { ...forSaving(d), extra: 'dropped' }, lead: { ...cleanLead(person), notes: '=HYPERLINK("http://x")' }, summary: summaryOf(q), about: aboutOf(d.profile) };
    const saved = await api('POST', '/api/quotes', body);
    assert.equal(saved.status, 200);
    const id = (saved.body as { id: string }).id; assert.match(id, /^[A-Za-z0-9_-]{22}$/);

    const got = await api('GET', `/api/quotes?id=${id}`);
    assert.equal(got.status, 200);
    const back = got.body as { number: string; design: Design & { extra?: string } };
    assert.equal(back.number, number); assert.deepEqual(back.design.items, d.items); assert.deepEqual(back.design.plan.rooms, d.plan.rooms); assert.equal(back.design.extra, undefined);
    // the saved design carries nothing about the customer: the look and the industry, but not the website
    assert.deepEqual(back.design.profile, { industry: 'legal', motive: 'growing', style: 'corporate-classic' }); assert.equal(JSON.stringify(got.body).includes('example.com'), false);
    assert.equal(JSON.stringify(got.body).includes('Asha'), false); assert.equal(JSON.stringify(got.body).includes('98765'), false);
    assert.equal((await api('GET', '/api/quotes?id=AAAAAAAAAAAAAAAAAAAAAA')).status, 404);
    assert.equal((await api('GET', '/api/quotes?id=../../etc/passwd')).status, 400);

    // details that are not complete are not saved
    assert.equal((await api('POST', '/api/quotes', { ...body, lead: { ...body.lead, phone: '12345' } })).status, 400);
    assert.equal((await api('POST', '/api/quotes', { ...body, lead: { ...body.lead, name: '' } })).status, 400);
    assert.equal((await api('POST', '/api/quotes', { ...body, design: { ...body.design, items: [{ id: 'x', sku: 'a', x: 'NaN', z: 0, r: 0, fin: {} }] } })).status, 400);
    // names every JavaScript object has would break the planner when the link is opened: refused
    for (const bad of ['constructor', '__proto__', 'toString']) {
      assert.equal((await api('POST', '/api/quotes', { ...body, design: { ...body.design, items: [{ id: 'x', sku: bad, x: 1, z: 1, r: 0, fin: {} }] } })).status, 400, bad);
      assert.equal((await api('POST', '/api/quotes', { ...body, design: { ...body.design, profile: { style: bad } } })).status, 400, bad);
    }
    assert.equal(readdirSync(path.join(dir, 'leads')).length, 1); assert.equal(readdirSync(path.join(dir, 'designs')).length, 1);

    assert.equal((await api('GET', '/api/quotes?leads=csv')).status, 401);
    assert.equal((await api('GET', '/api/quotes?leads=csv&key=wrong-key-entirely')).status, 401);
    const csv = await api('GET', '/api/quotes?leads=csv&key=a-long-test-key');
    assert.equal(csv.status, 200); assert.match(csv.headers['content-type'], /text\/csv/);
    const rows = csv.text.trim().split('\r\n'); assert.equal(rows.length, 2);
    assert.ok(rows[1].includes(number)); assert.ok(rows[1].includes('Asha Rao')); assert.ok(rows[1].includes('+91 98765 43210')); assert.ok(rows[1].includes(`https://planner.test/?d=${id}`));
    assert.ok(rows[1].includes(`"'=HYPERLINK`), 'a note that starts like a formula is written as text');
    assert.ok(rows[0].includes('Industry,Behind the move,Team size,How they work,Spaces that matter,Moving in,Website,Design style,Open the design')); assert.ok(rows[1].includes('Legal & consulting,Growing the team,,,,,example.com,Corporate Classic,https://planner.test'));
    assert.equal((await api('GET', '/api/quotes?leads=csv', undefined, { 'x-leads-key': 'a-long-test-key' })).status, 200);

    // without a key set up the list cannot be read at all
    process.env.LEADS_KEY = 'short';
    assert.equal((await api('GET', '/api/quotes?leads=csv&key=short')).status, 503);
    assert.equal((await api('DELETE', '/api/quotes')).status, 405);
  } finally { process.env = before; rmSync(dir, { recursive: true, force: true }); }
});

test('a new lead is emailed to sales when the alert is set up, and a failing email never stops the save', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'burosys-alert-')), before = { ...process.env }, realFetch = globalThis.fetch;
  delete process.env.BLOB_READ_WRITE_TOKEN; delete process.env.BLOB_STORE_ID; process.env.BUROSYS_DATA_DIR = dir;
  delete process.env.RESEND_API_KEY; delete process.env.LEADS_ALERT_TO;
  const sent: { url: string; init: RequestInit }[] = [];
  let answer: () => Promise<Response> = async () => new Response('{}', { status: 200 });
  globalThis.fetch = (async (url: string, init: RequestInit) => { sent.push({ url, init }); return answer(); }) as typeof fetch;
  const errors: string[] = [], realError = console.error; console.error = (...a: unknown[]) => { errors.push(a.join(' ')); };
  try {
    const d = { ...design(), profile: { industry: 'legal', website: 'example.com' } }, q = buildQuote(d);
    const body = () => ({ number: quoteNumber(new Date(2026, 11, 7)), design: forSaving(d), lead: { ...cleanLead(person), email: 'asha@example.com', notes: 'Call after 4' }, summary: summaryOf(q), about: aboutOf(d.profile) });
    // not set up: saved, nothing sent
    assert.equal((await api('POST', '/api/quotes', body())).status, 200); assert.equal(sent.length, 0);

    process.env.RESEND_API_KEY = 're_test_dummy'; process.env.LEADS_ALERT_TO = 'sales@burosys.test, second@burosys.test';
    const b = body(), saved = await api('POST', '/api/quotes', b);
    assert.equal(saved.status, 200); assert.equal(sent.length, 1);
    const { url, init } = sent[0], mail = JSON.parse(String(init.body));
    assert.equal(url, 'https://api.resend.com/emails'); assert.equal((init.headers as Record<string, string>).authorization, 'Bearer re_test_dummy');
    assert.deepEqual(mail.to, ['sales@burosys.test', 'second@burosys.test']); assert.equal(mail.reply_to, 'asha@example.com');
    assert.match(mail.subject, new RegExp(`^New quotation ${b.number}: `)); assert.match(mail.subject, /INR [\d,]+\)$/);
    for (const t of ['Asha Rao', '+919876543210', 'Note: Call after 4', 'Industry: Legal & consulting', 'Website: example.com', `https://planner.test/?d=${(saved.body as { id: string }).id}`]) assert.ok(mail.text.includes(t), t);

    // the email service is down or refuses: the quotation is still saved, and the logs hold no customer details
    answer = async () => new Response('no', { status: 500 });
    assert.equal((await api('POST', '/api/quotes', body())).status, 200);
    answer = async () => { throw new TypeError('network down'); };
    assert.equal((await api('POST', '/api/quotes', body())).status, 200);
    assert.equal(readdirSync(path.join(dir, 'leads')).length, 4);
    assert.equal(errors.length, 2); assert.ok(errors.every(e => !/Asha|98765|example\.com/.test(e)), errors.join(' | '));
  } finally { globalThis.fetch = realFetch; console.error = realError; process.env = before; rmSync(dir, { recursive: true, force: true }); }
});

test('the pieces in the plan: one line per product, the most used first, with every copy listed', async () => {
  const { usedPieces } = await import('../src/quote/used.ts');
  // a planning piece joins the catalogue when a design with it is opened
  (await import('../src/catalog/products.ts')).cadProduct('cad-desk-1500x750');
  const it = (id: string, sku: string, fin: Record<string, string> = {}) => ({ id, sku, x: 0, z: 0, r: 0, fin });
  const lines = usedPieces([it('a', 'flexi-linear-2'), it('c1', 'echo'), it('c2', 'echo', { seat: 'fab-teal' }), it('c3', 'echo'), it('b', 'flexi-sharing-4'), it('x', 'no-such-piece'), it('p', 'cad-desk-1500x750')]);
  // chairs in two finishes are still one line; the two workstations tie, so the catalogue's order decides
  assert.deepEqual(lines.map(l => [l.sku, l.qty]), [['echo', 3], ['flexi-sharing-4', 1], ['flexi-linear-2', 1], ['cad-desk-1500x750', 1]]);
  assert.deepEqual(lines[0].ids, ['c1', 'c2', 'c3']);
  assert.equal(lines[0].amount, 3 * lines[0].unit!); assert.equal(lines[0].seats, 3);
  // a planning piece is priced on request
  assert.equal(lines[3].unit, null); assert.equal(lines[3].amount, null);
  assert.deepEqual(usedPieces([]), []);
});

test('the pieces in the plan: the size of each piece as placed, in millimetres', async () => {
  const { usedPieces, pieceSize, NO_SIZE } = await import('../src/quote/used.ts'), { PRODUCT, PRODUCTS, cadProduct } = await import('../src/catalog/products.ts');
  for (const sku of ['cad-desk-1500x750', 'cad-table-2400x1200', 'cad-round-1000', 'cad-store-1200x450', 'cad-counter-1500x770']) assert.ok(cadProduct(sku), sku);
  const it = (id: string, sku: string) => ({ id, sku, x: 0, z: 0, r: 0, fin: {} });
  // width × depth × height, from the product placed
  assert.deepEqual(pieceSize(PRODUCT['loop-meeting']), { text: '2400 × 1200 × 750 mm', parts: 'width × depth × height' });
  assert.deepEqual(pieceSize(PRODUCT['flexi-sharing-4']), { text: '2406 × 1200 × 1171 mm', parts: 'width × depth × height' });
  // a round piece by its diameter
  assert.deepEqual(pieceSize(PRODUCT['pebble-922b']), { text: 'Ø 500 × 550 mm', parts: 'diameter × height' });
  assert.equal(pieceSize(PRODUCT['cad-round-1000'])!.text.startsWith('Ø 1000 × '), true);
  // every product we have, and every kind of planning piece, has a size: none shows "Size not available"
  const all = [...new Set([...PRODUCTS.map(p => p.sku), 'cad-desk-1500x750', 'cad-table-2400x1200', 'cad-round-1000', 'cad-store-1200x450', 'cad-counter-1500x770'])];
  const lines = usedPieces(all.map((sku, i) => it('i' + i, sku)));
  assert.equal(lines.length, all.length);
  const sizeOf = (l: { sku: string }) => pieceSize(PRODUCT[l.sku]);
  assert.deepEqual(lines.filter(l => !sizeOf(l)).map(l => l.sku), []);
  for (const l of lines) { const p = PRODUCT[l.sku], t = sizeOf(l)!.text; assert.ok(t.includes(String(Math.round(p.w * 1000))) && t.includes(String(Math.round(p.h * 1000))) && t.endsWith(' mm'), l.sku + ' ' + t); }
  // a piece switched to another product shows the new product's size
  const before = sizeOf(usedPieces([it('a', 'flexi-sharing-4')])[0])!.text, after = sizeOf(usedPieces([it('a', 'flexi-linear-2')])[0])!.text;
  assert.equal(after, '2400 × 640 × 1170 mm'); assert.notEqual(after, before);
  // a product with a size missing says so instead of showing a gap
  for (const p of [undefined, {}, { w: 1.2, d: 0.6 }, { w: 1.2, d: 0.6, h: 0 }, { w: NaN, d: 0.6, h: 0.75 }]) assert.equal(pieceSize(p), null);
  assert.equal(NO_SIZE, 'Size not available');
});
