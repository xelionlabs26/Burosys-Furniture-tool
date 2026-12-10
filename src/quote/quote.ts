import { cablePoints } from '../model/cables.ts';
import { FINISHES } from '../catalog/finishes.ts';
import { PRODUCT } from '../catalog/products.ts';
import { GLASS_FILMS, WALL_KINDS, type Design } from '../model/types.ts';
import { deriveWalls, planArea } from '../model/walls.ts';

export const GST_RATE = 0.18;
export const SALES_EMAIL = 'hello@burosys.com';

export interface QuoteLine { key: string; sku: string; name: string; finish: string; fin: Record<string, string>; qty: number; unit: number | null; amount: number | null; note?: string; lead?: string; generic?: boolean }
/** work that is measured, not counted: partitions, by the running metre. Always priced on request. */
export interface ExtraLine { key: string; name: string; finish: string; qtyText: string; note: string }
export interface Quote { lines: QuoteLine[]; extras: ExtraLine[]; subtotal: number; gst: number; total: number; onRequest: number; pieces: number; seats: number; area: number; points: number }

/** partitions on the plan, added up by kind: running length along the wall, doors included */
export function partitionLines(d: Design): ExtraLine[] {
  const runs = new Map<string, { name: string; finish: string; run: number; h: number }>();
  for (const s of deriveWalls(d.plan)) {
    if (!s.kind) continue;
    const film = s.film ?? 'band', finish = s.kind === 'glass' ? `Black aluminium frame · ${film === 'clear' ? 'Clear glass' : `${GLASS_FILMS[film]} film`}` : 'Painted';
    const h = s.top ?? d.plan.height, key = `${s.kind}|${finish}|${h.toFixed(2)}`;
    const l = runs.get(key) ?? { name: WALL_KINDS[s.kind].label, finish: s.top ? `${finish} · stops at ${h.toFixed(1)} m` : finish, run: 0, h };
    l.run += s.a1 - s.a0; runs.set(key, l);
  }
  return [...runs].sort((a, b) => a[0].localeCompare(b[0])).map(([key, l]) => ({ key, name: l.name, finish: l.finish, qtyText: `${l.run.toFixed(1)} m`, note: `${l.run.toFixed(1)} m run × ${l.h.toFixed(1)} m high = ${(l.run * l.h).toFixed(1)} sq m (${(l.run * l.h * 10.764).toFixed(0)} sq ft), doors included` }));
}

export function buildQuote(d: Design): Quote {
  const map = new Map<string, QuoteLine>();
  let seats = 0;
  for (const it of d.items) {
    const p = PRODUCT[it.sku]; if (!p) continue;
    if (p.tuck || p.cat === 'lounge' || p.sku === 'phone-booth') seats += p.seats ?? 0;
    const finish = Object.entries(p.roles).map(([k, r]) => `${r.label}: ${FINISHES[it.fin[k] ?? r.def]?.name ?? '—'}`).join(' · ');
    const key = `${it.sku}|${finish}`;
    const l = map.get(key) ?? { key, sku: p.sku, name: p.name, finish, fin: Object.fromEntries(Object.entries(p.roles).map(([k, r]) => [k, it.fin[k] ?? r.def])), qty: 0, unit: p.price, amount: p.price == null ? null : 0, note: p.note, lead: p.lead, generic: p.generic };
    l.qty++; if (l.unit != null) l.amount = l.unit * l.qty; map.set(key, l);
  }
  const order = Object.keys(PRODUCT);
  const lines = [...map.values()].sort((a, b) => order.indexOf(a.sku) - order.indexOf(b.sku));
  const subtotal = lines.reduce((s, l) => s + (l.amount ?? 0), 0), gst = Math.round(subtotal * GST_RATE);
  return { lines, extras: partitionLines(d), points: cablePoints(d).length, subtotal, gst, total: subtotal + gst, onRequest: lines.filter(l => l.unit == null).reduce((s, l) => s + l.qty, 0), pieces: d.items.length, seats, area: planArea(d.plan) };
}

const grouped = (n: number) => Math.round(n).toLocaleString('en-IN');
export const inr = (n: number) => `₹${grouped(n)}`;
/** the standard PDF fonts have no ₹ glyph, so documents spell the currency out */
export const inrPlain = (n: number) => grouped(n);
export const quoteNumber = (d = new Date()) => `BQ-${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0')}`;

/** the person a quotation is for; `offers` is their yes to marketing messages (never assumed) */
export interface Customer { name: string; company: string; email: string; phone: string; city: string; notes: string; offers?: boolean }
