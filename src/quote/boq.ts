import { cadProduct } from '../catalog/products.ts';
import type { BoqKind, BoqLine, DrawingBoq, Item, Room } from '../model/types.ts';
import { roomAt } from '../model/walls.ts';

/** what each kind of line is called on screen and in the CSV */
export const BOQ_KINDS: Record<BoqKind, string> = {
  run: 'Workstation row, people on one side',
  sharing: 'Workstation, people on both sides',
  cabin: 'Cabin table',
  desk: 'Desk',
  meeting: 'Meeting table',
  round: 'Round table',
  table: 'Table, no chairs drawn',
  counter: 'Counter or unit, no chairs drawn',
  storage: 'Storage',
  sofa: 'Sofa or armchair',
  tall: 'Locker or tall unit',
  chair: 'Chair',
  other: 'Shape with no chairs or note',
};

export const boqSize = (l: BoqLine) => l.kind === 'round' ? `Ø ${l.w} mm` : `${l.w} × ${l.d} mm`;

/** the products placed for a line, in plain words */
export function boqPlaced(l: BoqLine): string {
  const parts = Object.entries(l.placed).map(([sku, n]) => { const p = cadProduct(sku); return `${n} × ${p ? p.name : sku}`; });
  if (!parts.length) return l.kind === 'other' || l.kind === 'tall' ? 'Not placed' : 'Nothing placed';
  return parts.join(', ');
}
export const boqNote = (l: BoqLine) =>
  l.fit === 'drawn' && (l.kind === 'run' || l.kind === 'sharing') && Object.keys(l.placed).some(k => !k.startsWith('cad-')) ? 'Our workstations, and one end piece at the drawn size for the odd seat. Burosys will suggest the closest model for it.'
  : l.fit === 'drawn' ? 'Shown at the drawn size. Burosys will suggest the closest model.'
  : l.kind === 'tall' ? 'Left out on purpose: lockers and tall units are not placed or quoted.'
  : l.fit === 'none' ? (l.kind === 'chair' ? 'No place found for these chairs.' : 'Check this one in the drawing.')
  : l.kind === 'chair' && l.qty > (Object.values(l.placed)[0] ?? 0) ? `${l.qty - (Object.values(l.placed)[0] ?? 0)} did not fit at our current workstation sizes.`
  : l.unseated ? `Our sizes seat ${l.unseated} fewer ${l.unseated === 1 ? 'person' : 'people'} here than the drawing.` : '';

export interface BoqTotals { pieces: number; chairs: number; seatsPlaced: number; unknown: number; products: { sku: string; name: string; qty: number; onRequest: boolean }[] }

/**
 * The drawing as opened, with what is placed for each drawn piece now: after a choice in the review
 * panel, or a piece deleted by hand. Kind, size, quantity and seats never change. A design from before
 * pieces knew their drawn piece (Item.src) keeps the counts made when it was opened.
 */
export function boqNow(b: DrawingBoq, items: Item[]): DrawingBoq {
  if (!items.some(i => i.src) || !b.lines.some(l => l.ids?.length)) return b;
  const tuck = (sku: string) => !!cadProduct(sku)?.tuck;
  const pieces = new Map<string, string[]>(), chairs = new Map<string, number>();
  for (const i of items) if (i.src) { if (tuck(i.sku)) chairs.set(i.src, (chairs.get(i.src) ?? 0) + 1); else (pieces.get(i.src) ?? pieces.set(i.src, []).get(i.src)!).push(i.sku); }
  const chairSku = items.find(i => i.src && tuck(i.sku))?.sku;
  const lines = b.lines.map((l): BoqLine => {
    if (!l.ids?.length) return l;
    if (l.kind === 'chair') {
      // the chairs at a desk now go to the chair types drawn there, in order, up to the number drawn
      let n = 0;
      for (const src of l.ids) { const left = chairs.get(src) ?? 0; if (left > 0) { n++; chairs.set(src, left - 1); } }
      return { ...l, placed: n && chairSku ? { [chairSku]: n } : {}, fit: n ? 'match' : 'none' };
    }
    const placed: Record<string, number> = {};
    for (const src of l.ids) for (const sku of pieces.get(src) ?? []) placed[sku] = (placed[sku] ?? 0) + 1;
    const skus = Object.keys(placed), seated = l.ids.reduce((a, src) => a + Math.min(l.seats, items.filter(i => i.src === src && tuck(i.sku)).length), 0);
    const { unseated: _, ...rest } = l, short = l.seats * l.qty - seated;
    return { ...rest, placed, fit: !skus.length ? 'none' : skus.some(s => s.startsWith('cad-')) ? 'drawn' : 'match', ...(short > 0 ? { unseated: short } : {}) };
  });
  return { ...b, lines };
}

/** the counts people ask for first: pieces, chairs, and how many of each product */
export function boqTotals(b: DrawingBoq): BoqTotals {
  const bySku = new Map<string, number>();
  let pieces = 0, chairs = 0, seatsPlaced = 0, unknown = 0;
  for (const l of b.lines) {
    if (l.kind === 'chair') { chairs += l.qty; seatsPlaced += Object.values(l.placed).reduce((a, n) => a + n, 0); }
    else if (l.kind === 'other') unknown += l.qty;
    else if (l.kind === 'tall') continue; // drawn, and left out on purpose
    else pieces += l.qty;
    for (const [sku, n] of Object.entries(l.placed)) bySku.set(sku, (bySku.get(sku) ?? 0) + n);
  }
  const products = [...bySku].map(([sku, qty]) => { const p = cadProduct(sku); return { sku, name: p?.name ?? sku, qty, onRequest: !p || p.price == null }; });
  return { pieces, chairs, seatsPlaced, unknown, products };
}

export interface BoqRoom { room: string; lines: { kind: BoqKind; label: string; size: string; w: number; d: number; block?: string; qty: number }[]; total: number }
export const OUTSIDE = 'Not in a room';

/**
 * What is drawn in each room: every drawn piece is counted in the room it stands in today (rooms can be
 * renamed or redrawn in the 2D editor). Rooms in plan order, then pieces outside every room. Empty when
 * the drawing was opened before the planner kept where each piece stands.
 */
export function boqByRoom(b: DrawingBoq, rooms: Room[]): BoqRoom[] {
  if (!b.lines.some(l => l.at?.length)) return [];
  const by = new Map<string, Map<BoqLine, number>>();
  for (const l of b.lines) for (const [x, z] of l.at ?? []) {
    const name = roomAt(rooms, x, z)?.name ?? OUTSIDE, m = by.get(name) ?? by.set(name, new Map()).get(name)!;
    m.set(l, (m.get(l) ?? 0) + 1);
  }
  const order = [...new Set([...rooms.map(r => r.name), OUTSIDE])];
  return order.filter(n => by.has(n)).map(room => {
    const lines = [...by.get(room)!].map(([l, qty]) => ({ kind: l.kind, label: BOQ_KINDS[l.kind], size: boqSize(l), w: l.w, d: l.d, ...(l.block ? { block: l.block } : {}), qty }));
    return { room, lines, total: lines.reduce((a, l) => a + l.qty, 0) };
  });
}

const cell = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** the bill of quantities as a CSV file that opens in Excel (the leading mark tells Excel it is UTF-8) */
export function boqCsv(b: DrawingBoq, rooms: Room[] = []): string {
  const rows: (string | number)[][] = [
    ['Bill of quantities from the drawing', b.file],
    [],
    ['Item', 'CAD block', 'Width (mm)', 'Depth (mm)', 'Quantity', 'Seats at each', 'Burosys product placed', 'Note'],
    ...b.lines.map(l => [BOQ_KINDS[l.kind], l.block ?? '', l.w, l.kind === 'round' ? '' : l.d, l.qty, l.kind === 'chair' ? '' : l.seats, boqPlaced(l), boqNote(l)]),
    [],
    ['Burosys products placed', '', '', '', 'Quantity', '', '', 'Note'],
    ...boqTotals(b).products.map(p => [p.name, '', '', '', p.qty, '', '', p.onRequest ? 'Price on request' : '']),
  ];
  const per = boqByRoom(b, rooms);
  if (per.length) rows.push([], ['By room', 'CAD block', 'Width (mm)', 'Depth (mm)', 'Quantity'], ...per.flatMap(r => r.lines.map(l => [`${r.room}: ${l.label}`, l.block ?? '', l.w, l.kind === 'round' ? '' : l.d, l.qty])));
  if (b.blocks.length) rows.push([], ['Blocks placed on the plan (as BCOUNT in AutoCAD counts them)', '', '', '', 'Quantity'], ...b.blocks.map(k => [k.name, '', '', '', k.count]));
  return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
