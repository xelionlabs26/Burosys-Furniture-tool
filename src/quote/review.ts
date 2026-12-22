import { PRODUCT, cadProduct } from '../catalog/products.ts';
import type { BoqKind, Design, DrawnChoice, Seed } from '../model/types.ts';
import { BOQ_KINDS, boqSize, boqTotals } from './boq.ts';

/**
 * The lines of the review panel ("Furniture from your drawing"): for each type of drawn piece that can
 * be furnished more than one way, the ways, with seats and prices. Pure, so it is tested without React.
 */

export type ReviewSection = 'tight' | 'size' | 'fits';
export interface ReviewOption {
  choice: DrawnChoice; title: string; detail: string; seats: number; price: number | null; on: boolean;
  /** pieces priced on request in a way that is otherwise priced (the end desk of a row with an odd seat); `price` is then the rest */
  request?: number;
}
export interface ReviewLine {
  key: string; section: ReviewSection; kind: BoqKind; label: string; size: string;
  /** the drawn pieces of this type: a choice applies to all of them */
  srcs: string[]; seatsDrawn: number; options: ReviewOption[];
  /** the copies are not all furnished the same way */
  mixed: boolean;
}
export interface Review { lines: ReviewLine[]; seatsDrawn: number; seatsPlaced: number; asDrawn: number }

const sizeOf = (sku: string) => (Object.hasOwn(PRODUCT, sku) ? PRODUCT[sku] : null) ?? cadProduct(sku);
const isChair = (s: Seed) => !!sizeOf(s.sku)?.tuck;
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const people = (n: number) => plural(n, 'person', 'people');
/** what a way of furnishing costs, or null when any piece of it is priced on request */
const priceOf = (seeds: Seed[]) => seeds.reduce<number | null>((a, s) => { const p = sizeOf(s.sku)?.price; return a == null || p == null ? null : a + p; }, 0);
const mmOf = (m: number) => Math.round(m * 100) * 10;
/** "2 × FLEXI non-sharing workstation, 2 users" for the pieces other than chairs */
function named(seeds: Seed[]): string {
  const n = new Map<string, number>();
  for (const s of seeds) if (!isChair(s)) n.set(s.sku, (n.get(s.sku) ?? 0) + 1);
  return [...n].map(([sku, k]) => `${k} × ${sizeOf(sku)?.name ?? sku}`).join(' + ');
}
/** "800 mm shorter, 20 mm narrower" */
function differs(pw: number, pd: number, w: number, d: number): string {
  const part = (a: number, b: number, more: string, less: string) => { const v = mmOf(a) - mmOf(b); return Math.abs(v) < 20 ? '' : `${Math.abs(v)} mm ${v > 0 ? more : less}`; };
  return [part(pw, w, 'longer', 'shorter'), part(pd, d, 'deeper', 'narrower')].filter(Boolean).join(', ') || 'about the same size';
}

export function reviewOf(d: Design): Review {
  const boq = d.boq, alts = boq?.alts ?? {}, chosen = boq?.chosen ?? {};
  const lines: ReviewLine[] = [];
  for (const [i, l] of (boq?.lines ?? []).entries()) {
    if (l.kind === 'chair') continue;
    const srcs = (l.ids ?? []).filter(s => s && Object.hasOwn(alts, s));
    if (!srcs.length) continue;
    const a = alts[srcs[0]], seats = (list?: Seed[]) => (list ?? []).filter(isChair).length;
    const section: ReviewSection = a.flexi && a.drawn ? (seats(a.flexi) < seats(a.drawn) ? 'tight' : 'fits') : 'size';
    const drawnSeats = a.drawn ? seats(a.drawn) : l.seats;
    const now = srcs.map(s => (Object.hasOwn(chosen, s) ? chosen[s] : undefined));
    const on = (c: DrawnChoice) => now.every(x => x === c);
    const options: ReviewOption[] = [];
    if (a.drawn) {
      const main = a.drawn.find(s => !isChair(s)), what = l.kind === 'storage' || l.kind === 'counter' ? 'unit' : l.kind === 'run' || l.kind === 'cabin' || l.kind === 'desk' ? 'desk' : 'table';
      options.push({ choice: 'drawn', title: 'As drawn', seats: drawnSeats, price: priceOf(a.drawn), on: on('drawn'),
        detail: `${drawnSeats ? `${plural(drawnSeats, 'seat')} on a ` : 'A '}${main ? boqSize(l) : ''} ${what} at the drawn size. Price on request.`.replace(/\s+/g, ' ') });
    }
    if (a.flexi) {
      // a row with an odd person a side: our workstations and one end piece at the drawn size, which has no price
      const n = seats(a.flexi), fewer = drawnSeats - n, ours = a.flexi.filter(q => !q.sku.startsWith('cad-')), ends = a.flexi.length - ours.length;
      options.push({ choice: 'flexi', title: named(a.flexi), seats: n, price: priceOf(ours), on: on('flexi'), ...(ends ? { request: ends } : {}),
        detail: `${plural(n, 'seat')}.${fewer > 0 ? ` ${people(fewer)} fewer than your drawing.` : ''}${ends ? ` The end ${l.kind === 'run' ? 'desk' : 'table'} is at the drawn size, for the ${l.kind === 'run' ? 'odd seat' : 'odd seat a side'}. Its price is on request.` : ''}` });
    }
    if (a.near) {
      const main = a.near.find(s => !isChair(s)), p = main ? sizeOf(main.sku) : null, k = a.near.filter(s => !isChair(s)).length;
      if (p) options.push({ choice: 'near', title: named(a.near), seats: seats(a.near), price: priceOf(a.near), on: on('near'),
        detail: `${mmOf(p.w)} × ${mmOf(p.d)} mm${k > 1 ? ' each' : ''}, ${differs(p.w * k, p.d, l.w / 1000, l.d / 1000)} than drawn.${seats(a.near) ? ' The chairs stay where they are drawn.' : ''}` });
    }
    if (section === 'size') options.push({ choice: 'removed', title: 'Remove', detail: 'Nothing is placed here.', seats: 0, price: 0, on: on('removed') });
    lines.push({ key: `${i}`, section, kind: l.kind, label: BOQ_KINDS[l.kind], size: boqSize(l), srcs, seatsDrawn: drawnSeats, options, mixed: !options.some(o => o.on) });
  }
  const seatsPlaced = d.items.filter(i => i.src && sizeOf(i.sku)?.tuck).length;
  const asDrawn = lines.filter(l => l.section === 'tight').reduce((a, l) => a + l.srcs.filter(s => chosen[s] === 'drawn').length, 0);
  return { lines, seatsDrawn: boq ? boqTotals(boq).chairs : 0, seatsPlaced, asDrawn };
}

/** "84 seats drawn, 84 placed. 5 rows are shown at the drawn size." */
export function reviewSummary(r: Review): string {
  return `${plural(r.seatsDrawn, 'seat')} drawn, ${r.seatsPlaced} placed.${r.asDrawn ? ` ${plural(r.asDrawn, 'row is', 'rows are')} shown at the drawn size.` : ''}`;
}
