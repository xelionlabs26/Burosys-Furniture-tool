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
