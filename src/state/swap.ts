import { PRODUCT, PRODUCTS, type Product } from '../catalog/products.ts';
import { finishAt } from '../catalog/styles.ts';
import { blockedBy, freeSpotNear, type World } from '../model/placement.ts';
import { newRuleBreaks, type Violation } from '../model/rules.ts';
import { uid, type Design, type Item } from '../model/types.ts';
import { roomAt } from '../model/walls.ts';

/** the products a piece can be switched to from its card: the others of its kind in the catalogue */
export function swapsFor(sku: string): Product[] {
  const p = PRODUCT[sku]; if (!p) return [];
  return PRODUCTS.filter(q => q.cat === p.cat && q.sku !== sku && !q.hidden && !q.generic);
}

/** where each place at a piece is on the floor: [x, z, facing] */
function seats(p: Product, it: Pick<Item, 'x' | 'z' | 'r'>): [number, number, number][] {
  const c = Math.cos(it.r), s = Math.sin(it.r);
  return (p.slots ?? []).map(([lx, lz, lr]) => [it.x + c * lx + s * lz, it.z - s * lx + c * lz, it.r + lr]);
}

export interface Swapped { design: Design; chairs: number; breaks: Violation[] }

/**
 * The piece `id` as product `sku`, where it stands and turned the same way, in one step.
 * Finishes it had and the new product comes in are kept; the rest follow the look.
 * Chairs that stood at its places are put at the new product's places instead.
 * A piece that backs onto a wall keeps its back where it was. When the new size does not fit there,
 * it takes the nearest free spot within a metre. Null when there is none.
 * `world(d, rules)` is the design as the placement code sees it.
 */
export function swapPiece(d: Design, id: string, sku: string, world: (d: Design, rules: boolean) => World, checks = true): Swapped | null {
  const it = d.items.find(i => i.id === id), was = it && PRODUCT[it.sku], p = PRODUCT[sku];
  if (!it || !was || !p || it.sku === sku) return null;
  // the chairs at the old piece's places
  const at = seats(was, it), mine = new Set<string>(), kinds: string[] = [];
  for (const o of d.items) {
    const q = PRODUCT[o.sku]; if (!q?.tuck || o.id === id) continue;
    if (at.some(([x, z]) => Math.hypot(o.x - x, o.z - z) < 0.3)) { mine.add(o.id); kinds.push(o.sku); }
  }
  const rest = d.items.filter(o => o.id !== id && !mine.has(o.id));
  // a piece against a wall keeps its back on the wall: its middle moves by half the change in depth
  const k = p.wall && was.wall ? (p.d - was.d) / 2 : 0;
  let x = it.x + Math.sin(it.r) * k, z = it.z + Math.cos(it.r) * k;
  const w = world({ ...d, items: rest }, false), probe = { id, sku };
  if (blockedBy(w, probe, x, z, it.r)) {
    const spot = freeSpotNear(w, probe, x, z, it.r, []);
    if (!spot || Math.hypot(spot.x - x, spot.z - z) > 1) return null;
    x = spot.x; z = spot.z;
  }
  const keep = Object.fromEntries(Object.entries(it.fin).filter(([role, f]) => Object.hasOwn(p.roles, role) && p.roles[role].options.includes(f)));
  const piece: Item = { ...it, sku, x, z, fin: { ...finishAt(d, p, x, z), ...keep } };
  // seat the same chairs (the kind most used there) at the new places
  const chairSku = kinds.sort((a, b) => kinds.filter(c => c === b).length - kinds.filter(c => c === a).length)[0];
  const chairs: Item[] = [];
  if (chairSku) for (const [cx, cz, cr] of seats(p, piece)) {
    const cand = { id: uid('f'), sku: chairSku };
    if (blockedBy(world({ ...d, items: [...rest, piece, ...chairs] }, false), cand, cx, cz, cr)) continue;
    const old = d.items.find(o => mine.has(o.id) && o.sku === chairSku);
    chairs.push({ ...cand, x: cx, z: cz, r: cr, fin: old ? { ...old.fin } : finishAt(d, PRODUCT[chairSku], cx, cz) });
  }
  const items = [...d.items.filter(o => !mine.has(o.id)).map(o => o.id === id ? piece : o), ...chairs];
  const breaks = checks ? newRuleBreaks(world({ ...d, items: items.filter(o => o.id !== id) }, true), piece, x, z, piece.r) : [];
  return { design: { ...d, items }, chairs: chairs.length, breaks };
}

/** the ids of every copy of `sku`, in the whole office or in one room (by where each piece's middle stands) */
export function copiesOf(d: Design, sku: string, roomId?: string | null): string[] {
  return d.items.filter(i => i.sku === sku && (!roomId || roomAt(d.plan.rooms, i.x, i.z)?.id === roomId)).map(i => i.id);
}

export interface SwappedAll { design: Design; changed: number; skipped: string[]; chairs: number }

/**
 * Every copy of `sku` (in the whole office, or in room `roomId`) as product `to`, in one step: each as `swapPiece`
 * switches it, so finishes, a wall piece's back and the chairs at it are kept the same way. A copy with no room for the
 * new product within a metre stays as it was and is listed in `skipped` (client call, 14 Dec: "64 workstations with
 * straight legs, the customer picks angular legs").
 */
export function swapEvery(d: Design, sku: string, to: string, world: (d: Design, rules: boolean) => World, roomId?: string | null): SwappedAll {
  let design = d, changed = 0, chairs = 0; const skipped: string[] = [];
  for (const id of copiesOf(d, sku, roomId)) {
    const r = swapPiece(design, id, to, world, false);
    if (!r) { skipped.push(id); continue; }
    design = r.design; changed++; chairs += r.chairs;
  }
  return { design, changed, skipped, chairs };
}
