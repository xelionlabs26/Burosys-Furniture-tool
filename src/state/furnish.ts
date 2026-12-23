import { PRODUCT, PRODUCTS, type Product } from '../catalog/products.ts';
import { STYLE, styleFinish, type Style } from '../catalog/styles.ts';
import { blockedBy, type World } from '../model/placement.ts';
import { checkDesign, checkPlacement } from '../model/rules.ts';
import { uid, type Design, type Item, type Rect, type Room } from '../model/types.ts';
import { rectArea, roomAt } from '../model/walls.ts';

/**
 * "Furnish this office for me" (client call, 14 Dec): every empty room furnished in a design style, by our own
 * planning rules. No AI places or prices anything: rows of workstations in open offices, a cabin table facing the
 * door with visitor chairs and storage in cabins, the largest meeting table that fits in meeting rooms, a sofa and a
 * centre table in receptions and lounges. Service rooms, corridors, toilets and pantries (until the catalogue has café
 * tables) stay empty. Every piece is checked as it is placed, and the result is checked again as a whole: what this
 * adds never shows in the Layout check. A room that already has furniture is left as it is.
 */

/** how a design style lays out the open office */
export interface StyleLayout {
  /** sharing desks (people face each other across the desk) or linear ones (everyone faces the same way) */
  desk: 'sharing' | 'linear';
  /** desks end to end in one cluster, before a walkway */
  cluster: number;
  /** extra space between rows, on top of the planning guidance, in metres */
  space: number;
}

export interface Furnished {
  design: Design;
  /** rooms furnished, by name */
  rooms: string[];
  /** people seated at workstations and cabin tables */
  seats: number;
  /** with a team size: how many the open office would seat with no limit (to say "48 fit; your team is 51–100") */
  room?: number;
  /** what was placed, by product */
  bySku: Record<string, number>;
  /** the pieces placed, and the rooms they stand in, by id */
  ids: string[]; roomIds: string[];
}

type WorldOf = (d: Design, rules: boolean) => World;
type Pt = [number, number];
/** pieces further apart than this (metres, each way) cannot clash or crowd each other's seats */
const NEAR = 6;

/** a point in a piece's own frame, on the floor (front is +z) */
const toWorld = (x: number, z: number, r: number, lx: number, lz: number): Pt => [x + Math.cos(r) * lx + Math.sin(r) * lz, z - Math.sin(r) * lx + Math.cos(r) * lz];
/** the turn that points a piece's front (+z) along (dx, dz) */
const facing = (dx: number, dz: number) => Math.atan2(dx, dz);

/** the largest number a team-size answer allows ("26-50" → 50); none for "100+" */
export function teamCap(size: string | undefined): { min: number; max: number } | null {
  const m = size?.match(/^(\d+)-(\d+)$/);
  return m ? { min: +m[1], max: +m[2] } : null;
}

/** the doorways of a room: the middle of each door or open side on its outline */
function doorsOf(d: Design, room: Room): Pt[] {
  const out: Pt[] = [];
  for (const o of d.plan.openings) {
    if (o.kind === 'window') continue;
    const p: Pt = o.hz ? [o.u, o.c] : [o.c, o.u];
    if (room.rects.some(q => p[0] >= q[0] - 0.15 && p[0] <= q[2] + 0.15 && p[1] >= q[1] - 0.15 && p[1] <= q[3] + 0.15)) out.push(p);
  }
  return out;
}

/** Placing pieces one at a time into a design, each checked by every planning rule before it stays. */
class Placer {
  d: Design;
  added: Item[] = [];
  private base: World; private style: Style; private roomIndex: number;
  constructor(d: Design, world: WorldOf, style: Style, roomIndex: number) { this.d = d; this.base = world(d, false); this.style = style; this.roomIndex = roomIndex; }
  /**
   * The piece fits there: clear of walls, columns and other pieces, and breaking no planning rule, its own or another's.
   * Only pieces within a few metres can touch either, so only they are looked at: a 500-seat floor stays quick.
   */
  fits(sku: string, x: number, z: number, r: number): boolean {
    const probe = { id: '_new', sku }, near = this.d.items.filter(i => Math.abs(i.x - x) < NEAR && Math.abs(i.z - z) < NEAR);
    // walls too: the doors on them are what the door rules need, so the same few metres are enough
    const walls = this.base.walls.filter(s => s.hz ? Math.abs(s.c - z) < NEAR && s.a0 < x + NEAR && s.a1 > x - NEAR : Math.abs(s.c - x) < NEAR && s.a0 < z + NEAR && s.a1 > z - NEAR);
    const w: World = { plan: this.d.plan, walls, items: near, fp: this.base.fp, rules: false };
    if (blockedBy(w, probe, x, z, r)) return false;
    return PRODUCT[sku]?.tuck ? true : checkPlacement({ ...w, rules: true }, probe, x, z, r).length === 0;
  }
  put(sku: string, x: number, z: number, r: number): Item {
    const p = PRODUCT[sku], it: Item = { id: uid('f'), sku, x: +x.toFixed(3), z: +z.toFixed(3), r: +r.toFixed(4), fin: styleFinish(p, this.style, this.roomIndex) };
    this.d = { ...this.d, items: [...this.d.items, it] }; this.added.push(it); return it;
  }
  /** a chair at each of the piece's places that has room for one */
  seat(it: Item, chair: Product): number {
    const p = PRODUCT[it.sku]; let n = 0;
    for (const [lx, lz, lr] of p.slots ?? []) {
      const [cx, cz] = toWorld(it.x, it.z, it.r, lx, lz);
      if (this.fits(chair.sku, cx, cz, it.r + lr)) { this.put(chair.sku, cx, cz, it.r + lr); n++; }
    }
    return n;
  }
  remove(ids: Set<string>) { this.d = { ...this.d, items: this.d.items.filter(i => !ids.has(i.id)) }; this.added = this.added.filter(i => !ids.has(i.id)); }
}

/** spots along the inside of each edge of a rectangle, for a piece whose back goes against that edge */
function wallSpots(q: Rect, p: Product, step = 0.2): { x: number; z: number; r: number }[] {
  const out: { x: number; z: number; r: number }[] = [], off = p.d / 2 + 0.12, half = p.w / 2 + 0.1;
  for (let u = q[0] + half; u <= q[2] - half + 1e-6; u += step) { out.push({ x: u, z: q[1] + off, r: 0 }, { x: u, z: q[3] - off, r: Math.PI }); }
  for (let u = q[1] + half; u <= q[3] - half + 1e-6; u += step) { out.push({ x: q[0] + off, z: u, r: Math.PI / 2 }, { x: q[2] - off, z: u, r: -Math.PI / 2 }); }
  return out;
}
/** spots on a grid over a rectangle, in four turns */
function gridSpots(q: Rect, step = 0.15): { x: number; z: number; r: number }[] {
  const out: { x: number; z: number; r: number }[] = [];
  for (let x = q[0] + step / 2; x < q[2]; x += step) for (let z = q[1] + step / 2; z < q[3]; z += step) for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) out.push({ x, z, r });
  return out;
}
const biggest = (room: Room): Rect => room.rects.reduce((a, c) => rectArea(c) > rectArea(a) ? c : a);
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** how far a spot is from the nearest doorway (far from every door when the room has none) */
const fromDoor = (doors: Pt[], p: Pt) => doors.length ? Math.min(...doors.map(o => dist(o, p))) : 0;

/** the products a style uses, from whatever is in the catalogue */
function pick(catalog: Product[]) {
  const of = (cat: string) => catalog.filter(p => p.cat === cat && !p.hidden && !p.generic);
  const both = (p: Product) => !!p.slots?.some(s => s[1] > 0) && !!p.slots?.some(s => s[1] < 0);
  const ws = of('workstations').filter(p => p.slots?.length);
  return {
    sharing: ws.find(both), linear: ws.find(p => !both(p)),
    cabin: of('desks')[0], tables: of('tables').filter(p => !p.round && p.slots?.length).sort((a, b) => b.w * b.d - a.w * a.d),
    chair: of('task').find(p => p.tuck), boss: of('exec').find(p => p.tuck),
    sofa: of('lounge').find(p => (p.seats ?? 0) >= 2), armchair: of('lounge').find(p => p.seats === 1),
    centre: of('lounge').filter(p => !p.seats && !p.round).sort((a, b) => b.w * b.d - a.w * a.d)[0],
    storage: of('storage').filter(p => p.wall && p.h <= 1.5).sort((a, b) => b.w - a.w)[0],
  };
}
type Kit = ReturnType<typeof pick>;

/** rows of workstations over one rectangle, turned one way; returns the desks placed, nearest the room's middle first when capped */
function rows(pl: Placer, q: Rect, kit: Kit, lay: StyleLayout, along: 'x' | 'z', cap: number): number {
  const p = lay.desk === 'linear' ? kit.linear ?? kit.sharing : kit.sharing ?? kit.linear, chair = kit.chair;
  if (!p || !chair) return 0;
  const sharing = p === kit.sharing, perDesk = p.slots!.length;
  // across the rows: clear space behind every seat, back to back between sharing rows; linear rows all face one way
  const [u0, u1, v0, v1] = along === 'x' ? [q[0], q[2], q[1], q[3]] : [q[1], q[3], q[0], q[2]];
  const lead = sharing ? 1.07 + 0.05 : 0.15, pitch = p.d + (sharing ? 1.83 + 0.05 : 1.07 + 0.05) + lay.space;
  const first = v0 + 0.1 + lead + p.d / 2, last = v1 - 0.1 - 1.07 - 0.05 - p.d / 2;
  if (last < first - 1e-6) return 0;
  const nRows = Math.floor((last - first) / pitch) + 1, spareV = (last - first) - (nRows - 1) * pitch;
  // along a row: clusters of desks end to end, a walkway between clusters and at both ends
  const end = 1.2, gap = 1.5 + lay.space, len = u1 - u0 - 2 * end - 0.2;
  if (len < p.w) return 0;
  const k = Math.max(1, lay.cluster), clusterLen = k * p.w;
  let nCl = Math.max(1, Math.floor((len + gap) / (clusterLen + gap)));
  const lens: number[] = Array.from({ length: nCl }, () => k);
  // the length left over takes a shorter cluster when one desk or more fits
  const rest = len - nCl * clusterLen - (nCl - 1) * gap;
  if (rest >= gap + p.w) lens.push(Math.min(k, Math.floor((rest - gap) / p.w))); else if (nCl === 1 && len < clusterLen) lens[0] = Math.floor(len / p.w);
  nCl = lens.length;
  const used = lens.reduce((a, n) => a + n * p.w, 0) + (nCl - 1) * gap, start = u0 + 0.1 + end + (len - used) / 2;
  let placed = 0;
  // the rows nearest the middle of the room first, so a team smaller than the room sits together
  const order = Array.from({ length: nRows }, (_, i) => i).sort((a, b) => Math.abs(a - (nRows - 1) / 2) - Math.abs(b - (nRows - 1) / 2) || a - b);
  for (const i of order) {
    const v = first + spareV / 2 + i * pitch;
    // a linear row faces +v (its people sit on the +v side), its back to the row before it or the wall
    const r = along === 'x' ? 0 : Math.PI / 2;
    let u = start;
    for (const n of lens) {
      for (let j = 0; j < n; j++) {
        if (placed + perDesk > cap) return placed;
        const c = u + (j + 0.5) * p.w, [x, z] = along === 'x' ? [c, v] : [v, c];
        if (pl.fits(p.sku, x, z, r)) { const it = pl.put(p.sku, x, z, r); placed += pl.seat(it, chair); }
      }
      u += n * p.w + gap;
    }
  }
  return placed;
}

function openOffice(pl: Placer, room: Room, kit: Kit, lay: StyleLayout, cap: number): number {
  let seats = 0;
  for (const q of [...room.rects].sort((a, b) => rectArea(b) - rectArea(a))) {
    if (seats >= cap) break;
    // both ways round, with the style's desks; the one that seats more stays. A space too shallow for the style's
    // desks (sharing rows need about 3.6 m) takes the other kind
    const before = pl.d, n0 = pl.added.length;
    let best = { n: 0, d: before, added: [] as Item[] }, own = 0;
    for (const desk of [lay.desk, lay.desk === 'sharing' ? 'linear' : 'sharing'] as const) {
      for (const along of ['x', 'z'] as const) {
        pl.d = before; pl.added = pl.added.slice(0, n0);
        const n = rows(pl, q, kit, { ...lay, desk }, along, cap - seats);
        // the style's own desks stay unless the other kind seats half as many again
        if (desk === lay.desk ? n > best.n : n > Math.max(best.n, own * 1.5)) best = { n, d: pl.d, added: pl.added.slice(n0) };
      }
      own = best.n;
    }
    pl.d = best.d; pl.added = [...pl.added.slice(0, n0), ...best.added]; seats += best.n;
  }
  return seats;
}

function cabin(pl: Placer, room: Room, doors: Pt[], kit: Kit): number {
  const t = kit.cabin, chair = kit.boss ?? kit.chair; if (!t || !chair) return 0;
  const q = biggest(room), mid: Pt = [(q[0] + q[2]) / 2, (q[1] + q[3]) / 2];
  // the person sits facing the door (their back, the table's +z side, away from it), the table well inside the room
  let best: { x: number; z: number; r: number; s: number } | null = null;
  for (const s of gridSpots(q, 0.1)) {
    const door = doors[0] ?? [q[0], q[1]];
    const back = toWorld(0, 0, s.r, 0, 1), away = [s.x - door[0], s.z - door[1]], n = Math.hypot(away[0], away[1]) || 1;
    const score = (back[0] * away[0] + back[1] * away[1]) / n * 2 + fromDoor(doors, [s.x, s.z]) * 0.5 - dist([s.x, s.z], mid) * 0.3;
    if (best && score <= best.s) continue;
    if (pl.fits(t.sku, s.x, s.z, s.r)) best = { ...s, s: score };
  }
  if (!best) return 0;
  const it = pl.put(t.sku, best.x, best.z, best.r);
  const seated = pl.seat(it, chair);
  // two visitor chairs across the table, facing the person
  if (kit.chair) for (const lx of [-0.4, 0.4]) {
    const [cx, cz] = toWorld(it.x, it.z, it.r, lx, -t.d / 2 - 0.35);
    if (pl.fits(kit.chair.sku, cx, cz, it.r)) pl.put(kit.chair.sku, cx, cz, it.r);
  }
  // low storage against a wall, as far from the door as it goes
  if (kit.storage) {
    const s = wallSpots(q, kit.storage).filter(w => pl.fits(kit.storage!.sku, w.x, w.z, w.r)).sort((a, b) => fromDoor(doors, [b.x, b.z]) - fromDoor(doors, [a.x, a.z]))[0];
    if (s) pl.put(kit.storage.sku, s.x, s.z, s.r);
  }
  return seated;
}

function meeting(pl: Placer, room: Room, kit: Kit): void {
  const chair = kit.chair; if (!chair) return;
  const q = biggest(room), mid: Pt = [(q[0] + q[2]) / 2, (q[1] + q[3]) / 2], r = q[2] - q[0] >= q[3] - q[1] ? 0 : Math.PI / 2;
  // the largest table that fits with every chair, in the middle of the room, along its length
  for (const t of kit.tables) {
    const spots = gridSpots(q, 0.1).filter(s => s.r === r).sort((a, b) => dist([a.x, a.z], mid) - dist([b.x, b.z], mid)).slice(0, 60);
    for (const s of spots) {
      if (!pl.fits(t.sku, s.x, s.z, s.r)) continue;
      const save = pl.d, saveAdded = pl.added.length, it = pl.put(t.sku, s.x, s.z, s.r);
      if (pl.seat(it, chair) === t.slots!.length) return;
      pl.d = save; pl.added = pl.added.slice(0, saveAdded);
    }
  }
}

function lounge(pl: Placer, room: Room, doors: Pt[], kit: Kit): void {
  const q = biggest(room), sofa = kit.sofa; if (!sofa) return;
  // the sofa against the wall farthest from the door, facing into the room
  const s = wallSpots(q, sofa).filter(w => pl.fits(sofa.sku, w.x, w.z, w.r)).sort((a, b) => fromDoor(doors, [b.x, b.z]) - fromDoor(doors, [a.x, a.z]))[0];
  if (!s) return;
  const it = pl.put(sofa.sku, s.x, s.z, s.r);
  // a centre table in front of it, then an armchair on each side of the table when there is room
  if (kit.centre) {
    const [tx, tz] = toWorld(it.x, it.z, it.r, 0, sofa.d / 2 + 0.45 + kit.centre.d / 2);
    if (pl.fits(kit.centre.sku, tx, tz, it.r)) {
      pl.put(kit.centre.sku, tx, tz, it.r);
      if (kit.armchair) for (const side of [-1, 1]) {
        const [ax, az] = toWorld(tx, tz, it.r, side * (kit.centre.w / 2 + 0.35 + kit.armchair.d / 2), 0), ar = it.r - side * Math.PI / 2;
        if (pl.fits(kit.armchair.sku, ax, az, ar)) pl.put(kit.armchair.sku, ax, az, ar);
      }
    }
  }
}

/**
 * Every empty room of the design furnished in style `styleId`, as one new design. `cap` stops the open-office rows
 * at a team size (seats at workstations and cabin tables). `again` are rooms to furnish though a piece stands in them:
 * the new furniture goes round it. Pure: the design passed in is not changed.
 */
export function furnishOffice(d0: Design, styleId: string, world: WorldOf, opts: { cap?: number; catalog?: Product[]; again?: string[] } = {}): Furnished {
  const style = Object.hasOwn(STYLE, styleId) ? STYLE[styleId] : Object.values(STYLE)[0], lay = layoutOf(style.id), kit = pick(opts.catalog ?? PRODUCTS);
  const free = new Set(emptyRooms(d0).map(r => r.id)), again = new Set(opts.again ?? []);
  const empty = d0.plan.rooms.filter(r => free.has(r.id) || (again.has(r.id) && FURNISHED.has(r.type)));
  let d = d0, seats = 0; const rooms: string[] = [], all: Item[] = [];
  const run = (room: Room, fn: (pl: Placer) => number | void) => {
    const pl = new Placer(d, world, style, d.plan.rooms.indexOf(room)), n = fn(pl) ?? 0;
    if (pl.added.length) { d = pl.d; all.push(...pl.added); rooms.push(room.name); seats += n; }
  };
  // cabins first (one person each), then the open office up to the team size, then the rooms everyone shares
  for (const room of empty) if (room.type === 'cabin') run(room, pl => cabin(pl, room, doorsOf(d, room), kit));
  const cap = opts.cap ?? Infinity, inCabins = seats;
  let roomFor = inCabins;
  const open = empty.filter(r => r.type === 'open').sort((a, b) => b.rects.reduce((s, q) => s + rectArea(q), 0) - a.rects.reduce((s, q) => s + rectArea(q), 0));
  if (Number.isFinite(cap)) {
    // how many the open office would seat with no cap, to say so when the team is larger
    let probe = d; for (const room of open) { const pl = new Placer(probe, world, style, 0); roomFor += openOffice(pl, room, kit, lay, Infinity); probe = pl.d; }
  }
  for (const room of open) run(room, pl => openOffice(pl, room, kit, lay, Math.max(0, cap - seats)));
  for (const room of empty) {
    if (room.type === 'meeting' || room.type === 'conference') run(room, pl => meeting(pl, room, kit));
    else if (room.type === 'reception' || room.type === 'lounge') run(room, pl => lounge(pl, room, doorsOf(d, room), kit));
  }
  // the whole checked once more: a piece the Layout check would still name goes, with the chairs at it
  for (let pass = 0; pass < 3; pass++) {
    const mine = new Set(all.map(i => i.id)), bad = new Set<string>();
    for (const v of checkDesign(world(d, true))) { if (mine.has(v.itemId)) bad.add(v.itemId); else if (v.otherId && mine.has(v.otherId)) bad.add(v.otherId); }
    if (!bad.size) break;
    for (const id of [...bad]) { const it = d.items.find(i => i.id === id)!, p = PRODUCT[it.sku]; for (const [lx, lz] of p.slots ?? []) { const [cx, cz] = toWorld(it.x, it.z, it.r, lx, lz); for (const c of all) if (PRODUCT[c.sku]?.tuck && dist([c.x, c.z], [cx, cz]) < 0.05) bad.add(c.id); } }
    d = { ...d, items: d.items.filter(i => !bad.has(i.id)) };
    for (let i = all.length - 1; i >= 0; i--) if (bad.has(all[i].id)) all.splice(i, 1);
  }
  const bySku: Record<string, number> = {};
  for (const i of all) bySku[i.sku] = (bySku[i.sku] ?? 0) + 1;
  // people seated: chairs at workstations and cabin tables (visitors and meeting chairs are not desks)
  const desks = new Set(all.filter(i => ['workstations', 'desks'].includes(PRODUCT[i.sku]?.cat)).map(i => i.id));
  seats = 0;
  for (const it of all) if (desks.has(it.id)) for (const [lx, lz] of PRODUCT[it.sku].slots ?? []) { const [cx, cz] = toWorld(it.x, it.z, it.r, lx, lz); if (all.some(c => PRODUCT[c.sku]?.tuck && dist([c.x, c.z], [cx, cz]) < 0.05)) seats++; }
  const named = [...new Set(rooms)].filter(n => all.some(i => roomAt(d.plan.rooms, i.x, i.z)?.name === n));
  const roomIds = [...new Set(all.map(i => roomAt(d.plan.rooms, i.x, i.z)?.id).filter((q): q is string => !!q))];
  return { design: { ...d, profile: { ...d.profile, style: style.id } }, rooms: named, seats, ...(Number.isFinite(cap) ? { room: roomFor } : {}), bySku, ids: all.map(i => i.id), roomIds };
}

/**
 * The design without what "Furnish this office for me" placed (`Design.furnished`), ready to be furnished again. Pieces
 * the customer added stay where they are. A chair standing at a desk that goes, goes with it, whoever put it there.
 */
export function takeBack(d: Design): Design {
  if (!d.furnished) return d;
  const mine = new Set(d.furnished.ids), { furnished: _was, ...rest } = d, seats: Pt[] = [];
  for (const it of d.items) if (mine.has(it.id)) for (const [lx, lz] of PRODUCT[it.sku]?.slots ?? []) seats.push(toWorld(it.x, it.z, it.r, lx, lz));
  return { ...rest, items: d.items.filter(i => !mine.has(i.id) && !(PRODUCT[i.sku]?.tuck && seats.some(s => dist(s, [i.x, i.z]) < 0.3))) };
}

/**
 * The office furnished in a style, with the note of what was placed kept in `Design.furnished`. When it was furnished
 * before, that furniture is taken back first and the same rooms are done again. Null when there is nothing to furnish.
 */
export function furnishAgain(d0: Design, styleId: string, world: WorldOf, catalog?: Product[]): Design | null {
  const before = d0.furnished, size = d0.profile?.size, team = teamCap(size);
  const r = furnishOffice(takeBack(d0), styleId, world, { again: before?.rooms, catalog, ...(team ? { cap: team.max } : {}) });
  if (!r.ids.length) return null;
  const nextOff = d0.nextOff?.filter(s => s !== 'after' && s !== 'empty');
  return { ...r.design, nextOff: nextOff?.length ? nextOff : undefined, furnished: { style: styleId, ids: r.ids, rooms: r.roomIds, seats: r.seats, ...(team ? { size, room: r.room } : {}) } };
}

/** how each design style lays out the open office */
export const LAYOUTS: Record<string, StyleLayout> = {
  'warm-minimal': { desk: 'sharing', cluster: 2, space: 0.3 },
  'corporate-classic': { desk: 'linear', cluster: 3, space: 0.2 },
  'tech-bold': { desk: 'sharing', cluster: 4, space: 0 },
  'creative-colour': { desk: 'sharing', cluster: 3, space: 0.4 },
  'calm-care': { desk: 'sharing', cluster: 2, space: 0.6 },
  'industrial': { desk: 'sharing', cluster: 3, space: 0 },
};
export const layoutOf = (id: string): StyleLayout => (Object.hasOwn(LAYOUTS, id) ? LAYOUTS[id] : LAYOUTS['warm-minimal']);

/** room types this furnishes; the rest (pantries, toilets, stores, corridors) stay empty */
const FURNISHED = new Set(['open', 'cabin', 'meeting', 'conference', 'reception', 'lounge']);
/** the rooms "Furnish this office for me" would furnish: of a kind it knows, with no furniture in them */
export function emptyRooms(d: Design): Room[] {
  const taken = new Set(d.items.map(i => roomAt(d.plan.rooms, i.x, i.z)?.id));
  return d.plan.rooms.filter(r => FURNISHED.has(r.type) && !taken.has(r.id));
}

/** a style's open office in a few words, for the style picker */
export function layoutLine(id: string): string {
  const l = layoutOf(id);
  const rows = l.space >= 0.4 ? 'wide walkways' : l.space > 0 ? 'easy walkways' : 'close rows';
  return `${l.desk === 'sharing' ? 'Sharing desks' : 'Desks facing one way'} in groups of ${l.cluster}, ${rows}`;
}
