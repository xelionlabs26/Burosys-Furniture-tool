import { INDUSTRY, MOTIVE, MOVE_TIME, SPACE, STYLE, TEAM_SIZE, WORK_STYLE } from '../catalog/styles.ts';
import type { Design, Profile } from '../model/types.ts';
import type { Customer, Quote } from './quote.ts';

/**
 * Saved quotations (the browser's side of `api/quotes.ts`). When a quotation is downloaded, the design
 * and the customer's details are saved with Burosys. The answer is a short id; the link made from it
 * is printed on the PDF as a QR code and opens the same design again in the planner.
 */
const ID = /^[A-Za-z0-9_-]{22}$/;
export const savedLink = (id: string, origin: string = location.origin) => `${origin}/?d=${id}`;
/** the id of a saved design in a page address (`?d=…`), or null */
export const savedId = (search: string): string | null => { const id = new URLSearchParams(search).get('d'); return id && ID.test(id) ? id : null; };

/**
 * The design as it is saved: without the bill of quantities of the customer's own drawing, which stays in
 * their browser, and without their website. Anyone with the link can open this copy, so it says nothing about who made it.
 */
export function forSaving(d: Design): Omit<Design, 'boq' | 'furnished' | 'nextOff'> {
  const { boq: _boq, furnished: _furnished, nextOff: _off, profile, ...rest } = d, kept = profile && { industry: profile.industry, motive: profile.motive, style: profile.style };
  return kept && Object.values(kept).some(Boolean) ? { ...rest, profile: JSON.parse(JSON.stringify(kept)) as Profile } : rest;
}
/** what the visitor told us about their team, in words, for the list of leads */
export function aboutOf(p: Profile | undefined): { industry?: string; motive?: string; size?: string; work?: string; spaces?: string; when?: string; website?: string; look?: string } {
  const label = (t: Record<string, { label: string }>, id: string | undefined) => (id && Object.hasOwn(t, id) ? t[id].label : undefined);
  const spaces = (p?.spaces ?? []).map(id => label(SPACE, id)).filter(Boolean).join(', ');
  return JSON.parse(JSON.stringify({
    industry: label(INDUSTRY, p?.industry), motive: label(MOTIVE, p?.motive), size: label(TEAM_SIZE, p?.size), work: label(WORK_STYLE, p?.work),
    spaces: spaces || undefined, when: label(MOVE_TIME, p?.when), website: p?.website || undefined, look: p?.style ? STYLE[p.style]?.name : undefined,
  }));
}
/** the quotation in a few numbers, for the list of leads */
export const summaryOf = (q: Quote) => ({ total: q.total, seats: q.seats, pieces: q.pieces, area: Math.round(q.area * 10) / 10, onRequest: q.onRequest, lines: q.lines.slice(0, 300).map(l => ({ name: l.name.slice(0, 120), qty: l.qty })) });

async function call(url: string, init: RequestInit, ms: number): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms);
  try { const r = await fetch(url, { ...init, signal: stop.signal }); return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) }; }
  finally { clearTimeout(timer); }
}

/** save the design and the customer's details; the id of the saved design, or null when it could not be saved (the PDF is then made without a QR code) */
export async function saveQuote(number: string, design: Design, lead: Customer, quote: Quote): Promise<string | null> {
  try {
    const r = await call('/api/quotes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ number, design: forSaving(design), lead, summary: summaryOf(quote), about: aboutOf(design.profile) }) }, 12_000);
    return r.ok && typeof r.data.id === 'string' && ID.test(r.data.id) ? r.data.id : null;
  } catch { return null; }
}

export type Opened = { ok: true; design: Design; number: string } | { ok: false; error: string };
/** fetch a saved design by its id */
export async function fetchSaved(id: string): Promise<Opened> {
  try {
    const r = await call(`/api/quotes?id=${encodeURIComponent(id)}`, {}, 15_000), d = r.data.design as Design | undefined;
    if (r.ok && d && Array.isArray(d.plan?.rooms) && d.plan.rooms.length && Array.isArray(d.items)) return { ok: true, design: d, number: String(r.data.number ?? '') };
    return { ok: false, error: r.status === 404 || r.status === 400 ? 'This saved design was not found. The link may be incomplete.' : 'The saved design could not be opened just now. Please try again in a moment.' };
  } catch { return { ok: false, error: 'The saved design could not be opened. Check your internet connection and try again.' }; }
}
