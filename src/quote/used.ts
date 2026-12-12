import { PRODUCT } from '../catalog/products.ts';
import type { Item } from '../model/types.ts';

/** one product used in the plan: how many, what they cost, and where each one stands */
export interface UsedLine {
  sku: string; name: string; qty: number;
  /** price of one, null when it is priced on request */
  unit: number | null;
  amount: number | null;
  /** people it seats, all copies together (0 for pieces nobody sits at) */
  seats: number;
  /** the placed pieces, in the order they were placed */
  ids: string[];
}

/** a piece's size in words: the numbers, and what each one is */
export interface PieceSize { text: string; parts: string }

/**
 * The size of a product as it stands in the plan, in millimetres (the unit Burosys sizes its furniture in):
 * "2400 × 1200 × 750 mm", width × depth × height; a round piece by its diameter. Null when a size is missing.
 * Read it when it is shown, not ahead of time: a product's height is set from its 3D model once that has loaded.
 */
export function pieceSize(p: { w?: number; d?: number; h?: number; round?: boolean } | undefined): PieceSize | null {
  const mm = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * 1000) : null);
  const w = mm(p?.w), d = mm(p?.d), h = mm(p?.h);
  if (w == null || d == null || h == null) return null;
  return p!.round ? { text: `Ø ${w} × ${h} mm`, parts: 'diameter × height' } : { text: `${w} × ${d} × ${h} mm`, parts: 'width × depth × height' };
}
/** shown when a product has no size in the data */
export const NO_SIZE = 'Size not available';

/**
 * The furniture in the plan, one line per product whatever its finish: the most used first,
 * then in catalogue order. Pieces we no longer know are left out, as in the quotation.
 */
export function usedPieces(items: Item[]): UsedLine[] {
  const by = new Map<string, UsedLine>();
  for (const it of items) {
    const p = PRODUCT[it.sku]; if (!p) continue;
    const l = by.get(it.sku) ?? { sku: it.sku, name: p.name, qty: 0, unit: p.price, amount: p.price == null ? null : 0, seats: 0, ids: [] };
    l.qty++; l.ids.push(it.id); if (l.unit != null) l.amount = l.unit * l.qty;
    if (p.tuck || p.cat === 'lounge' || p.sku === 'phone-booth') l.seats += p.seats ?? 0;
    by.set(it.sku, l);
  }
  const order = Object.keys(PRODUCT);
  return [...by.values()].sort((a, b) => b.qty - a.qty || order.indexOf(a.sku) - order.indexOf(b.sku));
}
