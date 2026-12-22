import { obb, overlap } from './obb.ts';
import { blockedBy, type Footprint, type World } from './placement.ts';
import type { Item, Plan } from './types.ts';
import { deriveWalls, roomAt } from './walls.ts';

/*
 * Furniture read from a drawing is put where it is drawn. That is not always a place it can stand: our product can be
 * larger than the piece that was drawn, a room is traced a little smaller than it is drawn (to the walls' inner faces,
 * and a wall has thickness), and a drawing can hold furniture beside the plan. `settle` goes through the pieces once the
 * rooms are known and moves, or turns, each one that stands in a wall, outside its room or deep in another piece, to the
 * nearest spot in its own room where it stands clear. What it cannot place it hands back, for the caller to show at its
 * drawn size or leave out.
 */

/** how deep two pieces may reach into each other and still count as drawn side by side */
export const DEEP = 0.1;
/** how far a desk, table or storage unit is moved to stand clear, and a chair */
const REACH = 1.0, CHAIR_REACH = 0.45, STEP = 0.05;

export interface Settled<T> {
  /** every piece that has a room, in the order given, moved or turned where it had to be */
  items: T[];
  /** desks, tables and storage that were moved, and that were also turned a quarter turn */
  moved: number; turned: number;
  /** pieces (indexes into `items`) that fit nowhere near where they are drawn: their room is too small for them */
  stuck: number[];
  /** chairs still in a wall or another piece: there is no room for our chair where one is drawn */
  tight: number;
  /** pieces drawn outside every room, left out of `items` */
  outside: T[];
}

type Piece = { sku: string; x: number; z: number; r: number };

/**
 * `sizeOf` gives a piece's footprint. A piece whose sku starts with "cad-" is at its drawn size: it stays where the
 * drawing has it unless it is in a wall, and never gives way to another piece.
 */
export function settle<T extends Piece>(list: T[], plan: Plan, sizeOf: (sku: string) => Footprint | null | undefined): Settled<T> {
  const rooms = plan.rooms, fp = (sku: string) => sizeOf(sku) ?? undefined;
  if (!rooms.length) return { items: list, moved: 0, turned: 0, stuck: [], tight: 0, outside: [] };
  // nothing outside the rooms is kept: a detail drawn beside the plan, a piece in a part of the building we have no room for
  const outside: T[] = [], items: T[] = [];
  for (const it of list) (roomAt(rooms, it.x, it.z) || !sizeOf(it.sku) ? items : outside).push({ ...it });
  const size = items.map(it => sizeOf(it.sku) ?? null), walls = deriveWalls(plan);
  const bare: World = { plan, walls, items: [], fp };
  const as = (it: Piece) => it as unknown as Item;
  /** in a wall or a column, or reaching outside the rooms */
  const inWall = (it: Piece, x: number, z: number, r: number) => blockedBy(bare, as(it), x, z, r) !== null;
  /** deep in a piece that is already settled; a chair under a desk is not */
  const placed: number[] = [];
  const clash = (i: number, x: number, z: number, r: number, among: number[]) => {
    const f = size[i]!, o = obb(x, z, r, f.w, f.d, DEEP / 2);
    return among.some(j => {
      const g = size[j]!, b = items[j]; if (j === i || g.flat || (f.tuck && g.surface) || (f.surface && g.tuck)) return false;
      return Math.abs(b.x - x) < (f.w + f.d + g.w + g.d) / 2 && Math.abs(b.z - z) < (f.w + f.d + g.w + g.d) / 2 && overlap(o, obb(b.x, b.z, b.r, g.w, g.d, DEEP / 2));
    });
  };
  // which desk each chair belongs to: the nearest surface whose outline, grown by a seat's depth, holds the chair
  const owner = items.map((ch, i) => {
    if (!size[i]?.tuck) return -1;
    let best = -1, bd = Infinity;
    items.forEach((d, j) => {
      const f = size[j]; if (!f?.surface) return;
      const c = Math.cos(d.r), s = Math.sin(d.r), dx = ch.x - d.x, dz = ch.z - d.z, lx = c * dx - s * dz, lz = s * dx + c * dz;
      if (Math.abs(lx) > f.w / 2 + 0.15 || Math.abs(lz) > f.d / 2 + 0.9) return;
      const dist = Math.hypot(dx, dz); if (dist < bd) { bd = dist; best = j; }
    });
    return best;
  });
  const chairsOf = (i: number) => owner.flatMap((o, k) => (o === i ? [k] : []));
  // the moves to try, nearest first
  const ring = (reach: number) => {
    const out: [number, number][] = [], n = Math.round(reach / STEP);
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) if ((a || b) && Math.hypot(a, b) <= n + 1e-9) out.push([a * STEP, b * STEP]);
    return out.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
  };
  const steps = ring(REACH), chairSteps = ring(CHAIR_REACH);
  /** a chair of piece i, where it would stand with the piece moved by (dx, dz) and turned by t about its own middle */
  const carried = (i: number, k: number, dx: number, dz: number, t: number): [number, number, number] => {
    const d = items[i], ch = items[k]; if (!t) return [ch.x + dx, ch.z + dz, ch.r];
    const c = Math.cos(d.r), s = Math.sin(d.r), ox = ch.x - d.x, oz = ch.z - d.z, lx = c * ox - s * oz, lz = s * ox + c * oz, c2 = Math.cos(d.r + t), s2 = Math.sin(d.r + t);
    return [d.x + dx + c2 * lx + s2 * lz, d.z + dz - s2 * lx + c2 * lz, ch.r + t];
  };

  let moved = 0, turned = 0, tight = 0; const stuck: number[] = [];
  const leads = items.map((_, i) => i).filter(i => size[i] && !size[i]!.tuck && !size[i]!.flat);
  const exact = (i: number) => items[i].sku.startsWith('cad-'), area = (i: number) => size[i]!.w * size[i]!.d;
  // pieces at their drawn size first: they are where the drawing has them. Then our products, small ones first, so the
  // one that has grown most is the one that gives way
  const order = [...leads.filter(exact), ...leads.filter(i => !exact(i)).sort((a, b) => area(a) - area(b))];
  for (const i of order) {
    const it = items[i], home = roomAt(rooms, it.x, it.z)!, mine = chairsOf(i);
    const bad = (x: number, z: number, r: number) => inWall(it, x, z, r) || (!exact(i) && clash(i, x, z, r, placed));
    if (!bad(it.x, it.z, it.r)) { placed.push(i); continue; }
    // its chairs come with it, and none that stands clear now may end up in a wall
    const fine = mine.filter(k => !inWall(items[k], items[k].x, items[k].z, items[k].r));
    const fits = (dx: number, dz: number, t: number) => roomAt(rooms, it.x + dx, it.z + dz)?.id === home.id && !bad(it.x + dx, it.z + dz, it.r + t)
      && fine.every(k => { const [x, z, r] = carried(i, k, dx, dz, t); return !inWall(items[k], x, z, r); });
    let to: [number, number, number] | null = null;
    for (const t of [0, Math.PI / 2]) {
      if (t && fits(0, 0, t)) to = [0, 0, t];
      const s = to ?? steps.find(([dx, dz]) => fits(dx, dz, t)); if (s) { to = [s[0], s[1], t]; break; }
    }
    if (!to) { stuck.push(i); continue; }
    for (const k of mine) { const [x, z, r] = carried(i, k, to[0], to[1], to[2]); items[k] = { ...items[k], x, z, r }; }
    items[i] = { ...it, x: it.x + to[0], z: it.z + to[1], r: it.r + to[2] }; moved++; if (to[2]) turned++; placed.push(i);
  }
  // then the chairs: one in a wall, or deep in a piece that is no desk, moves the little way to a clear spot
  const seats = items.map((_, i) => i).filter(i => size[i]?.tuck), hard = placed.filter(j => !size[j]!.surface), set: number[] = [];
  for (const k of seats) {
    const ch = items[k], home = roomAt(rooms, ch.x, ch.z)!;
    const bad = (x: number, z: number) => inWall(ch, x, z, ch.r) || clash(k, x, z, ch.r, hard);
    if (bad(ch.x, ch.z)) {
      const s = chairSteps.find(([dx, dz]) => roomAt(rooms, ch.x + dx, ch.z + dz)?.id === home.id && !bad(ch.x + dx, ch.z + dz) && !clash(k, ch.x + dx, ch.z + dz, ch.r, set));
      if (s) items[k] = { ...ch, x: ch.x + s[0], z: ch.z + s[1] }; else tight++;
    }
    set.push(k);
  }
  return { items, moved, turned, stuck, tight, outside };
}
