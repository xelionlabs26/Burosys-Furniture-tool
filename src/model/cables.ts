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

/** a stop on the floor network: a floor box, or a doorway between two rooms that cables pass through */
interface Stop {
  id: string; x: number; z: number; rooms: string[];
  /** a doorway is crossed straight through its wall: along x for a wall that runs along z, along z for one along x */
  cross?: 'x' | 'z';
}

/** the doorways (doors and open sides) between two rooms, as stops */
function doorways(plan: Design['plan']): Stop[] {
  const out: Stop[] = [];
  for (const o of plan.openings) {
    if (o.kind !== 'door' && o.kind !== 'open') continue;
    const x = o.hz ? o.u : o.c, z = o.hz ? o.c : o.u;
    // the room on each side; in a thick wall the nearest room can be well past the wall's centre line
    const side = (k: number) => { for (const e of [0.25, 0.4, 0.6, 0.8]) { const r = roomAt(plan.rooms, o.hz ? x : x + k * e, o.hz ? z + k * e : z); if (r) return r; } return null; };
    const a = side(-1), b = side(1);
    if (a && b && a.id !== b.id) out.push({ id: 'door-' + o.id, x, z, rooms: [a.id, b.id], cross: o.hz ? 'z' : 'x' });
  }
  return out;
}

/** two stops in one room joined on the floor in straight legs; a doorway is left or reached straight through its wall */
function link(a: Stop, b: Stop): CableRun {
  const y = CABLE_Y, at = (x: number, z: number): [number, number, number] => [x, y, z];
  let mid: [number, number, number][];
  if (a.cross && b.cross && a.cross === b.cross) {
    // two doorways in walls that run the same way: out of one, across, and into the other
    const m = a.cross === 'z' ? (a.z + b.z) / 2 : (a.x + b.x) / 2;
    mid = a.cross === 'z' ? [at(a.x, m), at(b.x, m)] : [at(m, a.z), at(m, b.z)];
  } else {
    // which leg comes first: a doorway's leg crosses its wall; otherwise the longer leg first, as before
    const first: 'x' | 'z' = a.cross ? a.cross : b.cross ? (b.cross === 'x' ? 'z' : 'x') : Math.abs(b.x - a.x) >= Math.abs(b.z - a.z) ? 'x' : 'z';
    mid = [first === 'x' ? at(b.x, a.z) : at(a.x, b.z)];
  }
  return { point: a.id, item: b.id, link: true, ...floorRoute([at(a.x, a.z), ...mid, at(b.x, b.z)]) };
}

const linkMemo = new WeakMap<Item[], { plan: Design['plan']; runs: CableRun[] }>();
/**
 * The floor boxes joined into one network, as floor trunking would join them: in a room, the boxes are
 * linked by the shortest network that reaches them all; from room to room the trunk passes through the
 * doorways, so a room is fed through its door. The network grows from one box, each time by the box
 * nearest to it along the floor (a box in another room is reached through doorways only), and a doorway
 * it passes through stays on it, so the next room fed through that door shares the trunk.
 * Rooms that no doorway reaches get their own network. Distances are measured along the legs a cable takes.
 */
export function boxLinks(d: Pick<Design, 'items' | 'plan'>): CableRun[] {
  const hit = linkMemo.get(d.items); if (hit && hit.plan === d.plan) return hit.runs;
  const boxes: Stop[] = cablePoints(d).map(p => ({ id: p.id, x: p.x, z: p.z, rooms: [roomAt(d.plan.rooms, p.x, p.z)?.id ?? ''] }));
  const stops = [...boxes, ...doorways(d.plan)], n = stops.length, nb = boxes.length;
  // the stops in each room: a stop is joined straight to every other stop of a room it is in
  const inRoom = new Map<string, number[]>();
  stops.forEach((s, i) => { for (const r of s.rooms) inRoom.set(r, [...(inRoom.get(r) ?? []), i]); });
  const far = (i: number, j: number) => Math.abs(stops[i].x - stops[j].x) + Math.abs(stops[i].z - stops[j].z);
  const onNet = new Array<boolean>(n).fill(false), runs: CableRun[] = [];
  let left = nb;
  while (left > 0) {
    // from everything on the network, the nearest box not yet on it (Dijkstra from many starts)
    const dist = new Array<number>(n).fill(Infinity), prev = new Array<number>(n).fill(-1), seen = new Array<boolean>(n).fill(false);
    for (let i = 0; i < n; i++) if (onNet[i]) dist[i] = 0;
    let target = -1;
    for (;;) {
      let k = -1; for (let i = 0; i < n; i++) if (!seen[i] && dist[i] < Infinity && (k < 0 || dist[i] < dist[k])) k = i;
      if (k < 0) break;
      seen[k] = true;
      if (k < nb && !onNet[k]) { target = k; break; }
      for (const r of stops[k].rooms) for (const j of inRoom.get(r)!) if (!seen[j] && dist[k] + far(k, j) < dist[j]) { dist[j] = dist[k] + far(k, j); prev[j] = k; }
    }
    // nothing reachable: a new network starts at the next box
    if (target < 0) { const k = onNet.findIndex((on, i) => i < nb && !on); onNet[k] = true; left--; continue; }
    const path = [target]; while (prev[path[0]] >= 0 && !onNet[path[0]]) path.unshift(prev[path[0]]);
    for (let i = 1; i < path.length; i++) runs.push(link(stops[path[i - 1]], stops[path[i]]));
    for (const i of path) onNet[i] = true;
    left--;
  }
  linkMemo.set(d.items, { plan: d.plan, runs });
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
