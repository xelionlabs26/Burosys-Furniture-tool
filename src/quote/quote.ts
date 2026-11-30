import { FINISHES } from '../catalog/finishes.ts';
import { PRODUCT } from '../catalog/products.ts';
import type { Design } from '../model/types.ts';
import { planArea } from '../model/walls.ts';

export const GST_RATE = 0.18;
export const SALES_EMAIL = 'hello@burosys.com';

export interface QuoteLine { key: string; sku: string; name: string; finish: string; fin: Record<string, string>; qty: number; unit: number | null; amount: number | null; note?: string; lead?: string; generic?: boolean }
export interface Quote { lines: QuoteLine[]; subtotal: number; gst: number; total: number; onRequest: number; pieces: number; seats: number; area: number }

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
  return { lines, subtotal, gst, total: subtotal + gst, onRequest: lines.filter(l => l.unit == null).reduce((s, l) => s + l.qty, 0), pieces: d.items.length, seats, area: planArea(d.plan) };
}

const grouped = (n: number) => Math.round(n).toLocaleString('en-IN');
export const inr = (n: number) => `₹${grouped(n)}`;
/** the standard PDF fonts have no ₹ glyph, so documents spell the currency out */
export const inrPlain = (n: number) => grouped(n);
export const quoteNumber = (d = new Date()) => `BQ-${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

export interface Customer { name: string; company: string; email: string; phone: string; city: string; notes: string }
