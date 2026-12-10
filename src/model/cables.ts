import { PRODUCT, cadProduct, type Product } from '../catalog/products.ts';
import { corners, obb } from './obb.ts';
import type { CablePoint, Design, Item, Room } from './types.ts';
import { roomAt } from './walls.ts';

/**
 * Where power and data reach the furniture. Nobody places the points: there is one floor box under
 * every desk or table, or under the middle of every set of desks that stand together (a row, a cluster
 * of workstations). Each piece of a set is fed from its set's box: along the floor in two straight
 * legs (as in floor trunking), then up into the desk at its middle.
 * This is a picture of the idea, not an electrical design.
 */
export interface CableRun {
  point: string;
  item: string;
  /** the route in 3D, metres: x, y (up), z */
  path: [number, number, number][];
  /** length along the floor and up into the desk */
  length: number;
}

/** cables lie just above the floor, and rise to just under a desk top */
export const CABLE_Y = 0.03;
const DESK_TOP = 0.7;
/** desks this close or closer stand together, and share one floor box */
export const SET_GAP = 0.15;

const productOf = (sku: string): Product | undefined => PRODUCT[sku] ?? cadProduct(sku) ?? undefined;
/** pieces that need power: desks, workstations and tables */
export const needsPower = (it: Item) => !!productOf(it.sku)?.surface;

interface PowerSet { point: CablePoint; items: Item[] }

/** the box round a piece's footprint, turned as it stands */
function boxOf(it: Item): [number, number, number, number] {
  const p = productOf(it.sku)!, c = corners(obb(it.x, it.z, it.r, p.w, p.d, 0));
  return [Math.min(...c.map(q => q[0])), Math.min(...c.map(q => q[1])), Math.max(...c.map(q => q[0])), Math.max(...c.map(q => q[1]))];
}
/** is the spot under the piece? */
function under(it: Item, x: number, z: number): boolean {
  const p = productOf(it.sku)!, dx = x - it.x, dz = z - it.z, c = Math.cos(it.r), s = Math.sin(it.r);
  return Math.abs(dx * c - dz * s) <= p.w / 2 + 1e-6 && Math.abs(dx * s + dz * c) <= p.d / 2 + 1e-6;
}

const memo = new WeakMap<Item[], { rooms: Room[]; sets: PowerSet[] }>();
/** desks and tables grouped into sets that stand together in one room, each with its floor box */
export function powerSets(items: Item[], rooms: Room[]): PowerSet[] {
  const hit = memo.get(items); if (hit && hit.rooms === rooms) return hit.sets;
  const desks = items.filter(needsPower), boxes = desks.map(boxOf), room = desks.map(it => roomAt(rooms, it.x, it.z)?.id ?? null);
  const up = desks.map((_, i) => i), find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])));
  for (let i = 0; i < desks.length; i++) for (let j = i + 1; j < desks.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (room[i] === room[j] && a[0] - SET_GAP <= b[2] && b[0] - SET_GAP <= a[2] && a[1] - SET_GAP <= b[3] && b[1] - SET_GAP <= a[3]) up[find(i)] = find(j);
  }
  const groups = new Map<number, number[]>();
  desks.forEach((_, i) => { const k = find(i); groups.set(k, [...(groups.get(k) ?? []), i]); });
  const sets = [...groups.values()].map((ix): PowerSet => {
    const its = ix.map(i => desks[i]);
    let x = (Math.min(...ix.map(i => boxes[i][0])) + Math.max(...ix.map(i => boxes[i][2]))) / 2, z = (Math.min(...ix.map(i => boxes[i][1])) + Math.max(...ix.map(i => boxes[i][3]))) / 2;
    // the middle of an L or a staggered set can fall in the open: then under the desk nearest to it
    if (!its.some(it => under(it, x, z))) { const n = its.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a)); x = n.x; z = n.z; }
    return { point: { id: 'p-' + its[0].id, x, z }, items: its };
  });
  memo.set(items, { rooms, sets });
  return sets;
}

/** the floor boxes of a design */
export const cablePoints = (d: Pick<Design, 'items' | 'plan'>): CablePoint[] => powerSets(d.items, d.plan.rooms).map(s => s.point);

export function cableRuns(d: Pick<Design, 'items' | 'plan'>): CableRun[] {
  const runs: CableRun[] = [];
  for (const { point: p, items } of powerSets(d.items, d.plan.rooms)) for (const it of items) {
    // two legs along the floor: the longer one first, so the runs of a set share a trunk
    const corner: [number, number, number] = Math.abs(it.x - p.x) >= Math.abs(it.z - p.z) ? [it.x, CABLE_Y, p.z] : [p.x, CABLE_Y, it.z];
    const path: [number, number, number][] = [[p.x, CABLE_Y, p.z], corner, [it.x, CABLE_Y, it.z], [it.x, Math.min(DESK_TOP, (productOf(it.sku)?.h ?? DESK_TOP) - 0.04), it.z]];
    // drop legs of no length
    const clean = path.filter((q, i) => i === 0 || Math.hypot(q[0] - path[i - 1][0], q[1] - path[i - 1][1], q[2] - path[i - 1][2]) > 1e-3);
    let length = 0; for (let i = 1; i < clean.length; i++) length += Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1], clean[i][2] - clean[i - 1][2]);
    runs.push({ point: p.id, item: it.id, path: clean, length });
  }
  return runs;
}
