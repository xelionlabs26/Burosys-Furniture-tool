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
  /** the desk it feeds; for a link between two floor boxes, the other box */
  item: string;
  /** a link from one floor box to the next, not a feed into a desk */
  link?: boolean;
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

/** a route along the floor in two straight legs, the longer one first; legs of no length are dropped */
function floorRoute(path: [number, number, number][]): { path: [number, number, number][]; length: number } {
  const clean = path.filter((q, i) => i === 0 || Math.hypot(q[0] - path[i - 1][0], q[1] - path[i - 1][1], q[2] - path[i - 1][2]) > 1e-3);
  let length = 0; for (let i = 1; i < clean.length; i++) length += Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1], clean[i][2] - clean[i - 1][2]);
  return { path: clean, length };
}

/**
 * The floor boxes of a room joined to each other, as floor trunking would join them: the shortest
 * network that reaches every box in the room (a minimum spanning tree, distances measured along the
 * two legs a cable takes). A room with one box has no links.
 */
export function boxLinks(d: Pick<Design, 'items' | 'plan'>): CableRun[] {
  const byRoom = new Map<string, CablePoint[]>();
  for (const p of cablePoints(d)) { const r = roomAt(d.plan.rooms, p.x, p.z)?.id ?? ''; byRoom.set(r, [...(byRoom.get(r) ?? []), p]); }
  const runs: CableRun[] = [];
  for (const pts of byRoom.values()) {
    if (pts.length < 2) continue;
    // Prim: grow the network from the first box, each time by the nearest box not yet on it
    const on = new Set([0]), best = pts.map(p => Math.abs(p.x - pts[0].x) + Math.abs(p.z - pts[0].z)), from = pts.map(() => 0);
    while (on.size < pts.length) {
      let k = -1; for (let i = 0; i < pts.length; i++) if (!on.has(i) && (k < 0 || best[i] < best[k])) k = i;
      on.add(k);
      const a = pts[from[k]], b = pts[k];
      const corner: [number, number, number] = Math.abs(b.x - a.x) >= Math.abs(b.z - a.z) ? [b.x, CABLE_Y, a.z] : [a.x, CABLE_Y, b.z];
      runs.push({ point: a.id, item: b.id, link: true, ...floorRoute([[a.x, CABLE_Y, a.z], corner, [b.x, CABLE_Y, b.z]]) });
      for (let i = 0; i < pts.length; i++) { const dd = Math.abs(pts[i].x - b.x) + Math.abs(pts[i].z - b.z); if (!on.has(i) && dd < best[i]) { best[i] = dd; from[i] = k; } }
    }
  }
  return runs;
}

export function cableRuns(d: Pick<Design, 'items' | 'plan'>): CableRun[] {
  const runs: CableRun[] = boxLinks(d);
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
