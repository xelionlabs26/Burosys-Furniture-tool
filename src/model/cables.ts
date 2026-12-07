import { PRODUCT, cadProduct, type Product } from '../catalog/products.ts';
import { RISER_Y } from './points.ts';
import type { CablePoint, Design, Item } from './types.ts';
import { roomAt } from './walls.ts';

/**
 * How power and data would run from the cable points to the furniture that needs them: every desk and
 * table is fed from its nearest point, in the same room when the room has one. A cable runs along the
 * floor in two straight legs (as in floor trunking), then rises into the desk at its middle.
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
/** a desk further than this from every point is left unfed */
export const CABLE_REACH = 30;

const productOf = (sku: string): Product | undefined => PRODUCT[sku] ?? cadProduct(sku) ?? undefined;
/** pieces that need power: desks, workstations and tables */
export const needsPower = (it: Item) => !!productOf(it.sku)?.surface;

/** where the cable leaves a point along the floor: a wall point first drops down its stem */
function start(p: CablePoint): [number, number, number][] {
  if (!p.wall) return [[p.x, CABLE_Y, p.z]];
  const r = p.r ?? 0, x = p.x + Math.sin(r) * 0.03, z = p.z + Math.cos(r) * 0.03;
  return [[x, RISER_Y, z], [x, CABLE_Y, z]];
}

export function cableRuns(d: Design): CableRun[] {
  const points = d.points ?? []; if (!points.length) return [];
  const rooms = d.plan.rooms, roomOfPoint = new Map(points.map(p => {
    // a wall point belongs to the room it faces
    const r = p.r ?? 0, k = p.wall ? 0.15 : 0;
    return [p.id, roomAt(rooms, p.x + Math.sin(r) * k, p.z + Math.cos(r) * k)?.id ?? null];
  }));
  const runs: CableRun[] = [];
  for (const it of d.items) {
    if (!needsPower(it)) continue;
    const room = roomAt(rooms, it.x, it.z)?.id ?? null;
    const dist = (p: CablePoint) => Math.abs(p.x - it.x) + Math.abs(p.z - it.z);
    const same = points.filter(p => room && roomOfPoint.get(p.id) === room), pool = same.length ? same : points;
    const p = pool.reduce((a, b) => (dist(b) < dist(a) ? b : a));
    if (dist(p) > CABLE_REACH) continue;
    const path = start(p), [sx, , sz] = path[path.length - 1];
    // two legs along the floor: the longer one first, so runs from one point share a trunk
    const corner: [number, number, number] = Math.abs(it.x - sx) >= Math.abs(it.z - sz) ? [it.x, CABLE_Y, sz] : [sx, CABLE_Y, it.z];
    path.push(corner, [it.x, CABLE_Y, it.z], [it.x, Math.min(DESK_TOP, (productOf(it.sku)?.h ?? DESK_TOP) - 0.04), it.z]);
    // drop legs of no length
    const clean = path.filter((q, i) => i === 0 || Math.hypot(q[0] - path[i - 1][0], q[1] - path[i - 1][1], q[2] - path[i - 1][2]) > 1e-3);
    let length = 0; for (let i = 1; i < clean.length; i++) length += Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1], clean[i][2] - clean[i - 1][2]);
    runs.push({ point: p.id, item: it.id, path: clean, length });
  }
  return runs;
}
