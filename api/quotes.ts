import { get, list, put } from '@vercel/blob';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

/**
 * Saved quotations: the design behind a quotation and the customer's details (the lead).
 *
 *   POST /api/quotes                       { number, design, lead, summary }  →  { id }
 *   GET  /api/quotes?id=<id>               →  { number, created, design }     (the QR code on the PDF opens this)
 *   GET  /api/quotes?leads=csv&key=<key>   →  every lead as a CSV file        (for the Burosys sales team)
 *
 * Everything is kept in a private Vercel Blob store: `designs/<id>.json` and `leads/<day>-<number>-<x>.json`.
 * The saved design holds no personal details, so the link in the QR code gives none away; leads can
 * only be read with LEADS_KEY. In development (`npm run dev`) the files go to the folder `.data/`.
 *
 * Each new lead is also emailed to the sales team when RESEND_API_KEY and LEADS_ALERT_TO are set
 * (LEADS_ALERT_FROM: a sender on a domain verified in Resend). A failed email never stops the save.
 *
 * This file imports nothing of our own on purpose: a Vercel function is built by itself.
 */
const blob = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const localDir = () => process.env.BUROSYS_DATA_DIR || (process.env.VERCEL ? '' : '.data');
class NotSetUp extends Error {}

async function putJson(name: string, data: unknown): Promise<void> {
  const text = JSON.stringify(data);
  if (blob()) { await put(name, text, { access: 'private', contentType: 'application/json', addRandomSuffix: false }); return; }
  const dir = localDir(); if (!dir) throw new NotSetUp();
  await mkdir(path.dirname(path.join(dir, name)), { recursive: true }); await writeFile(path.join(dir, name), text, { flag: 'wx' });
}
async function getJson(name: string): Promise<unknown> {
  if (blob()) { const r = await get(name, { access: 'private' }); return r?.stream ? JSON.parse(await new Response(r.stream).text()) : null; }
  const dir = localDir(); if (!dir) throw new NotSetUp();
  try { return JSON.parse(await readFile(path.join(dir, name), 'utf8')); } catch (e) { if ((e as { code?: string }).code === 'ENOENT') return null; throw e; }
}
async function listNames(prefix: string): Promise<string[]> {
  if (blob()) {
    const out: string[] = []; let cursor: string | undefined;
    do { const page = await list({ prefix, cursor, limit: 1000 }); out.push(...page.blobs.map(b => b.pathname)); cursor = page.hasMore ? page.cursor : undefined; } while (cursor);
    return out;
  }
  const dir = localDir(); if (!dir) throw new NotSetUp();
  try { return (await readdir(path.join(dir, prefix))).map(f => prefix + f); } catch (e) { if ((e as { code?: string }).code === 'ENOENT') return []; throw e; }
}

/* ───── what may be saved ───── */

const N = z.number().finite().min(-1e5).max(1e5), S = (max: number) => z.string().max(max);
// ids, product codes and finish names are used as keys by the planner: a name every JavaScript object has ("constructor", "__proto__") is refused
const K = (max: number) => z.string().min(1).max(max).refine(k => !(k in Object.prototype), 'not a name the planner uses'), Id = K(60);
const Design = z.object({
  plan: z.object({
    height: z.number().min(2).max(8),
    rooms: z.array(z.object({ id: Id, name: S(60), type: z.enum(['open', 'cabin', 'meeting', 'conference', 'reception', 'lounge', 'pantry', 'utility', 'corridor']), rects: z.array(z.tuple([N, N, N, N])).min(1).max(60) })).min(1).max(400),
    openings: z.array(z.object({ id: Id, kind: z.enum(['door', 'glassdoor', 'window', 'glazing', 'open']), hz: z.boolean(), c: N, u: N, w: N })).max(2000),
    partitions: z.array(z.object({ id: Id, hz: z.boolean(), c: N, u: N, kind: z.enum(['glass', 'gypsum']), film: z.enum(['band', 'frost', 'clear']).optional(), top: z.number().finite().min(0.6).max(6).optional() })).max(1000).optional(),
    // the building's columns (x, z: the middle; w, d: the sides); the planner brings the sides into range when it opens the design
    columns: z.array(z.object({ id: Id, x: N, z: N, w: z.number().finite().min(0.01).max(20), d: z.number().finite().min(0.01).max(20) })).max(2000).optional(),
  }),
  items: z.array(z.object({ id: Id, sku: K(60), x: N, z: N, r: N, fin: z.record(K(40), K(40)) })).max(4000),
  floors: z.record(K(60), K(40)),
  wallFinish: K(40),
  light: z.enum(['morning', 'noon', 'evening', 'night']),
  ignoredChecks: z.array(S(200)).max(4000).optional(),
  points: z.array(z.object({ id: Id, x: N, z: N, wall: z.boolean().optional(), r: N.optional() })).max(1000).optional(),
  // the look and the answers that chose it; the website is not kept here (the link to a design is not secret)
  profile: z.object({ industry: K(40).optional(), motive: K(40).optional(), style: K(40).optional() }).optional(),
});
/** an Indian mobile number, or any number written with its country code */
const PHONE = /^(\+91[6-9]\d{9}|\+(?!91)\d{8,15})$/;
const Lead = z.object({
  name: z.string().trim().min(2).max(80), company: z.string().trim().min(2).max(120), city: z.string().trim().min(2).max(80),
  phone: z.string().regex(PHONE), email: z.union([z.literal(''), z.string().trim().max(120).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)]),
  notes: z.string().trim().max(600), offers: z.boolean(),
});
const Summary = z.object({
  total: z.number().min(0).max(1e12), seats: z.number().int().min(0).max(1e5), pieces: z.number().int().min(0).max(1e5), area: z.number().min(0).max(1e6), onRequest: z.number().int().min(0).max(1e5),
  lines: z.array(z.object({ name: S(120), qty: z.number().int().min(1).max(1e5) })).max(300),
});
/** what the customer said about their team, in words: industry, what is behind the move, team size, how they work, the spaces that matter, when they move, website, the look chosen */
const About = z.object({ industry: S(60).optional(), motive: S(60).optional(), size: S(30).optional(), work: S(60).optional(), spaces: S(200).optional(), when: S(40).optional(), website: S(120).optional(), look: S(60).optional() });
const ABOUT: [keyof z.infer<typeof About>, string][] = [['industry', 'Industry'], ['motive', 'Behind the move'], ['size', 'Team size'], ['work', 'How they work'], ['spaces', 'Spaces that matter'], ['when', 'Moving in'], ['website', 'Website'], ['look', 'Design style']];
const Body = z.object({ number: z.string().regex(/^BQ-\d{6}-[A-Z0-9]{4}$/), design: Design, lead: Lead, summary: Summary, about: About.optional() });

// one browser saves a handful of quotations in an hour, not hundreds (per server instance: a first line of defence only)
const hits = new Map<string, number[]>();
function limited(ip: string, max = 30, windowMs = 3600_000): boolean {
  const now = Date.now(), recent = (hits.get(ip) ?? []).filter(t => now - t < windowMs);
  recent.push(now); hits.set(ip, recent); if (hits.size > 5000) hits.clear();
  return recent.length > max;
}

const sameKey = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
/** one CSV cell: quoted when needed, and never starting a formula in Excel */
const cell = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number' && !PHONE_OUT.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** a phone number with spaces in it, so Excel keeps it as text and does not turn it into a number */
const PHONE_OUT = /^\+\d{2} [\d ]+$/;
const phoneOut = (p: unknown) => { const s = String(p ?? ''); return s.startsWith('+91') && s.length === 13 ? `+91 ${s.slice(3, 8)} ${s.slice(8)}` : /^\+\d+$/.test(s) ? `${s.slice(0, 3)} ${s.slice(3)}` : s; };
/** the time in India, as people there will read the list */
const istTime = (iso: unknown) => { const t = Date.parse(String(iso ?? '')); return Number.isFinite(t) ? new Date(t + 5.5 * 3600_000).toISOString().replace('T', ' ').slice(0, 16) : ''; };

const siteOf = (req: VercelRequest) => `https://${req.headers['x-forwarded-host'] ?? req.headers.host ?? 'burosys-furniture-tool.vercel.app'}`;
const inr = (n: number) => `INR ${Math.round(n).toLocaleString('en-IN')}`;
/**
 * Tell the sales team about a new lead by email, through Resend's HTTP API. Off until it is set up; it
 * waits at most 5 s and never throws. Nothing about the lead is written to the logs, only the status.
 */
async function alertSales(lead: z.infer<typeof Lead>, s: z.infer<typeof Summary>, about: z.infer<typeof About> | undefined, number: string, link: string): Promise<'sent' | 'off' | 'failed'> {
  const key = process.env.RESEND_API_KEY, to = (process.env.LEADS_ALERT_TO ?? '').split(',').map(t => t.trim()).filter(Boolean);
  if (!key || !to.length) return 'off';
  const text = [
    `A customer has downloaded quotation ${number} from the Burosys Space Planner.`, '',
    `Name: ${lead.name}`, `Company: ${lead.company}`, `City: ${lead.city}`, `Phone: ${lead.phone}`, ...(lead.email ? [`Email: ${lead.email}`] : []),
    `Offers by email or phone: ${lead.offers ? 'yes' : 'no'}`, ...(lead.notes ? ['', `Note: ${lead.notes}`] : []), '',
    `Total before GST: ${inr(s.total)}${s.onRequest ? ` (+ ${s.onRequest} item${s.onRequest === 1 ? '' : 's'} on request)` : ''}`,
    `${s.seats} seats, ${s.pieces} pieces, ${Math.round(s.area)} sq m`,
    ...s.lines.slice(0, 30).map(l => `  ${l.qty} × ${l.name}`), ...(s.lines.length > 30 ? [`  and ${s.lines.length - 30} more`] : []),
    ...(about && Object.values(about).some(Boolean) ? ['', ...ABOUT.flatMap(([k, name]) => (about[k] ? [`${name}: ${about[k]}`] : []))] : []),
    '', `Open the design: ${link}`,
  ].join('\n');
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: process.env.LEADS_ALERT_FROM || 'Burosys Planner <onboarding@resend.dev>', to, subject: `New quotation ${number}: ${lead.company}, ${lead.city} (${inr(s.total)})`, text, ...(lead.email ? { reply_to: lead.email } : {}) }),
    });
    if (r.ok) return 'sent';
    console.error(`lead alert: email service answered ${r.status}`); return 'failed';
  } catch (e) { console.error(`lead alert: ${(e as Error).name}`); return 'failed'; }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('x-robots-tag', 'noindex'); res.setHeader('cache-control', 'no-store');
  const url = new URL(req.url ?? '/', 'http://localhost'), q = url.searchParams;
  try {
    if (req.method === 'POST') {
      const ip = String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'unknown').split(',')[0].trim();
      if (limited(ip)) return res.status(429).json({ error: 'Too many quotations in a short time. Please try again later.' });
      if (JSON.stringify(req.body ?? {}).length > 600_000) return res.status(413).json({ error: 'This design is too large to save.' });
      const body = Body.safeParse(req.body);
      if (!body.success) return res.status(400).json({ error: 'The quotation could not be saved: some details are missing or not valid.' });
      const { number, design, lead, summary, about } = body.data, id = randomBytes(16).toString('base64url'), created = new Date().toISOString();
      await putJson(`designs/${id}.json`, { v: 1, id, number, created, design });
      await putJson(`leads/${created.slice(0, 10)}-${number}-${randomBytes(3).toString('hex')}.json`, { v: 1, created, number, id, ...lead, ...summary, about: about ?? {} });
      await alertSales(lead, summary, about, number, `${siteOf(req)}/?d=${id}`);
      return res.status(200).json({ id });
    }
    if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET or POST.' });

    if (q.get('leads')) {
      const key = process.env.LEADS_KEY ?? '', given = String(req.headers['x-leads-key'] ?? q.get('key') ?? '');
      if (key.length < 12) return res.status(503).json({ error: 'The leads list is not set up (LEADS_KEY is missing or shorter than 12 characters).' });
      if (!given || !sameKey(given, key)) return res.status(401).json({ error: 'Wrong key.' });
      const names = (await listNames('leads/')).filter(n => n.endsWith('.json')).sort().reverse().slice(0, 5000), leads: Record<string, unknown>[] = [];
      for (let i = 0; i < names.length; i += 25) leads.push(...(await Promise.all(names.slice(i, i + 25).map(n => getJson(n).catch(() => null)))).filter((l): l is Record<string, unknown> => !!l && typeof l === 'object'));
      const site = siteOf(req);
      const rows = [['Date (India time)', 'Quotation', 'Name', 'Company', 'City', 'Phone', 'Email', 'May send offers', 'Total incl. GST (INR)', 'Seats', 'Pieces', 'Floor area (sq m)', 'Pieces on request', 'Items', 'Note', ...ABOUT.map(([, name]) => name), 'Open the design'],
        ...leads.map(l => [istTime(l.created), l.number, l.name, l.company, l.city, phoneOut(l.phone), l.email, l.offers ? 'Yes' : 'No', l.total, l.seats, l.pieces, typeof l.area === 'number' ? Math.round(l.area) : '', l.onRequest,
          Array.isArray(l.lines) ? (l.lines as { name: string; qty: number }[]).map(x => `${x.qty} × ${x.name}`).join('; ') : '', l.notes,
          ...(a => ABOUT.map(([k]) => a[k]))((l.about ?? {}) as Record<string, unknown>), l.id ? `${site}/?d=${l.id}` : ''])];
      res.setHeader('content-type', 'text/csv; charset=utf-8'); res.setHeader('content-disposition', `attachment; filename="burosys-leads-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.statusCode = 200; res.end('﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'); return;
    }

    const id = q.get('id') ?? '';
    if (!/^[A-Za-z0-9_-]{22}$/.test(id)) return res.status(400).json({ error: 'This link is not complete.' });
    const saved = await getJson(`designs/${id}.json`) as { number?: string; created?: string; design?: unknown } | null;
    if (!saved?.design) return res.status(404).json({ error: 'This saved design was not found.' });
    return res.status(200).json({ number: saved.number, created: saved.created, design: saved.design });
  } catch (e) {
    if (e instanceof NotSetUp) return res.status(503).json({ error: 'Saving designs is not set up yet.' });
    console.error(e); return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
}
