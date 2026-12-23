import type { BoqKind, BoqLine, DrawnAlts, Seed } from '../model/types.ts';

/**
 * Placing catalogue products for furniture read from a drawing. The readers (CAD line work in
 * cad/furniture.ts, the AI picture reader in imageFurniture.ts) turn a drawing into shapes (desk and
 * table outlines, with the chairs at each side) and hand them here; this picks the closest
 * catalogue piece for each shape from its size and the people round it.
 *
 * Everything is in metres in a frame with x right and y up (a CAD drawing's own frame). Angles are
 * radians, counter-clockwise. A piece's `front` is the direction of its seat side (the product's +z).
 */

/** the part of a catalogue product the matcher needs (see Product in catalog/products.ts) */
export interface CatalogItem {
  sku: string; cat: string; w: number; d: number; h: number;
  seats?: number; slots?: [x: number, z: number, r: number][];
  tuck?: boolean; round?: boolean; generic?: boolean;
  /** where the desk top sits in the product's frame, when it is not the whole footprint: centre x, z */
  topAt?: [x: number, z: number];
}

export type PieceKind = 'run' | 'sharing' | 'cabin' | 'meeting' | 'desk' | 'round' | 'table' | 'counter' | 'storage' | 'sofa' | 'chair';
/** `src` names the drawn piece it was placed for (d0, d1, … for desks and tables; c0, c1, … for a chair at no desk) */
export interface Placed { sku: string; x: number; y: number; front: number; kind: PieceKind; src?: string }
/** what was placed for a drawn piece: our product (flexi), the drawn size (drawn), the nearest product of its kind (near), or nothing */
export type Choice = 'flexi' | 'drawn' | 'near' | 'removed';
/** every way a drawn piece can be furnished, including the one placed */
export type Alts = Partial<Record<Exclude<Choice, 'removed'>, Placed[]>>;
export interface ImportReport {
  /** chairs drawn in the layout, and how many of them were placed */
  chairsDrawn: number; chairsPlaced: number;
  /** desks, tables and storage recognised; shapes on the furniture layer nothing was placed for */
  shapes: number; skipped: number;
  /** rows where the catalogue piece seats fewer people than the drawing */
  shortRows: { drawn: number; placed: number; sku: string }[];
  /** pieces placed at their drawn size because nothing in the catalogue is close */
  planning: number;
  /** of those, rows with more seats than our workstations fit in their length: drawn tighter, or an odd number a side (all drawn seats kept) */
  tight: number;
  bySku: Record<string, number>;
  /** the bill of quantities: each type of furniture drawn, how many, and what was placed for it */
  boq: BoqLine[];
  /** every block placed on the plan and how many times, as AutoCAD's BCOUNT lists them */
  blocks: { name: string; count: number }[];
  /** for drawn pieces that can be furnished more than one way: each way, and the one placed */
  alts: Record<string, Alts>;
  chosen: Record<string, Choice>;
  /**
   * for a piece matched straight to a product: that product (`near`) and the piece at its drawn size (`drawn`). Kept apart
   * from `alts`, so the review panel does not list it, and used when our product does not fit the room it is drawn in
   */
  spare: Record<string, Alts>;
  /** decor drawn on the plan and left out on purpose: it is not furniture, so it is never placed or quoted */
  left?: { rugs: number; plants: number; decor: number };
}

export type V = [number, number];
export const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
export const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1];
export const len = (a: V) => Math.hypot(a[0], a[1]);
export const unit = (a: V): V => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
export const mm = (v: number) => Math.round(v * 100) * 10;

export interface Shape {
  c: V; w: number; d: number;
  /** unit vector along the long side, and across it */
  a: V; b: V;
  round?: boolean; fromBlock?: string;
  /** chairs on the +b side, the −b side, and the two ends */
  A: Chair[]; B: Chair[]; E: Chair[];
  note?: string; used?: boolean;
  /** two rows drawn back to back, read as one sharing desk: never a meeting table */
  pair?: boolean;
  /** four desks set in a cross, a person in each corner (CAD): `d` is the two desks back to back, and the arms across it are their returns */
  cross?: boolean;
  /** read as a sofa by a reader that knows (CAD knows a sofa by its block) */
  sofa?: boolean;
  /** a block whose name says people sit on it (a sofa, an armchair), too large to be a chair */
  lounge?: boolean;
  /** a locker or a tall unit (CAD: a box with a cross through it): listed in the bill of quantities, never placed */
  tall?: boolean;
  /** nobody sits at it and no note names it: the reader took it for a counter (a servery, a pantry or reception unit) or a table */
  role?: 'counter' | 'table';
  /** a curved counter, read as a straight one: kept at its drawn size, whoever sits at it */
  bent?: boolean;
  /** an oval or boat-shaped top: a meeting table, never a workstation */
  oval?: boolean;
  /** the way the back of a sofa or an armchair points, when it is drawn */
  back?: V;
  /** the return of an L-shaped desk: a person sitting at it sits at this desk */
  ret?: Shape;
}
export interface Chair { c: V; w: number; d: number; name: string; ex: V; ey: V; front: V; shape?: Shape; wet?: boolean;
  /** drawn in place, not a block: it has no front of its own, so it faces the desk it stands at */
  loose?: boolean;
  /** a block drawn as a box, with straight lines along its sides */
  boxy?: boolean }

/** distance from a point to a shape's outline (0 inside), and the direction towards it */
export function reach(s: Shape, p: V): { dist: number; dir: V } {
  const r = sub(p, s.c);
  if (s.round) { const l = len(r), d = Math.max(0, l - s.w / 2); return { dist: d, dir: unit([-r[0], -r[1]]) }; }
  const u = dot(r, s.a), v = dot(r, s.b), du = Math.max(0, Math.abs(u) - s.w / 2), dv = Math.max(0, Math.abs(v) - s.d / 2);
  // pushed in under the top: from the edge it is nearest to, which may be an end
  if (!du && !dv && s.w / 2 - Math.abs(u) < s.d / 2 - Math.abs(v)) return { dist: 0, dir: u >= 0 ? [-s.a[0], -s.a[1]] : s.a };
  // inside, or level with the long side: straight across; otherwise towards the nearest corner or end
  if (du === 0) return { dist: dv, dir: v >= 0 ? [-s.b[0], -s.b[1]] : s.b };
  if (dv === 0) return { dist: du, dir: u >= 0 ? [-s.a[0], -s.a[1]] : s.a };
  const q: V = [s.c[0] + s.a[0] * Math.sign(u) * s.w / 2 + s.b[0] * Math.sign(v) * s.d / 2, s.c[1] + s.a[1] * Math.sign(u) * s.w / 2 + s.b[1] * Math.sign(v) * s.d / 2];
  return { dist: Math.hypot(du, dv), dir: unit(sub(q, p)) };
}

export interface PlaceContext {
  catalog: CatalogItem[];
  /** distance from a point to the nearest wall along a direction, up to 1.2 m */
  wallGap: (p: V, dir: V) => number;
  /** a table with people on both sides that stands in a room named or used for meetings */
  isMeeting: (s: Shape) => boolean;
  /** a desk that stands in a room named or used as a cabin (a director's or manager's room) */
  isCabin?: (s: Shape) => boolean;
  /** every block placed on the plan, for the bill of quantities (CAD only) */
  blocks?: { name: string; count: number }[];
}

/** catalogue pieces for the shapes found in a drawing; `seats` are all the chairs, seated at a shape or not */
export function placeShapes(all: Shape[], seats: Chair[], ctx: PlaceContext): { placed: Placed[]; report: ImportReport } {
  const placed: Placed[] = [], report: ImportReport = { chairsDrawn: seats.length, chairsPlaced: 0, shapes: 0, skipped: 0, shortRows: [], planning: 0, tight: 0, bySku: {}, boq: [], blocks: ctx.blocks ?? [], alts: {}, chosen: {}, spare: {} };
  /** the drawn piece being placed, and what else it could be (set while placing it) */
  let cur = '', pick: Choice | null = null, other: Alts = {};
  const seed = (sku: string, c: V, front: V, kind: PieceKind): Placed => ({ sku, x: c[0], y: c[1], front: Math.atan2(front[1], front[0]), kind, src: cur });
  const put = (sku: string, c: V, front: V, kind: PieceKind) => { placed.push(seed(sku, c, front, kind)); report.bySku[sku] = (report.bySku[sku] ?? 0) + 1; };
  const { catalog, wallGap } = ctx;
  const chair = catalog.find(p => p.tuck && p.cat === 'task') ?? catalog.find(p => p.tuck);
  const done = new Set<Chair>();
  const sat = new Set<Chair>();
  const putChair = (c: V, front: V, ch: Chair) => { if (chair) { put(chair.sku, c, front, 'chair'); report.chairsPlaced++; sat.add(ch); } };
  /** keep a drawn chair where it is, squared up to the desk when it is only slightly turned */
  const keep = (ch: Chair, toward?: V) => { if (done.has(ch)) return; done.add(ch); putChair(ch.c, toward && dot(toward, ch.front) > 0.9 ? toward : ch.front, ch); };
  /** local product point (x, z) for a piece at c whose +z points along `front` */
  const at = (c: V, front: V, x: number, z: number): V => [c[0] - front[1] * x + front[0] * z, c[1] + front[0] * x + front[1] * z];
  /** seat the drawn chairs at a piece's chair places, nearest first; returns how many found a place */
  const fill = (p: CatalogItem, c: V, front: V, drawn: Chair[]): number => {
    // a slot's chair faces the product's +z turned by the slot's rotation
    const slots = (p.slots ?? []).map(([x, z, r]) => ({ c: at(c, front, x, z), dir: at([0, 0], front, Math.sin(r), Math.cos(r)), free: true }));
    let n = 0;
    for (const ch of drawn) {
      if (done.has(ch)) continue;
      let best = -1, bd = Infinity; slots.forEach((s, i) => { const d = len(sub(s.c, ch.c)); if (s.free && d < bd) { bd = d; best = i; } });
      if (best < 0 || bd > 1.6) continue;
      slots[best].free = false; done.add(ch); putChair(slots[best].c, slots[best].dir, ch); n++;
    }
    return n;
  };
  const sized = (kind: string, s: Shape, extra = '') => `cad-${kind}-${mm(s.w)}x${mm(s.d)}${extra}`;
  const generic = (kind: string, s: Shape, extra = '') => { report.planning++; return sized(kind, s, extra); };
  /* the choice not taken, worked out without placing it */
  /** a drawn chair kept where it is, as `keep` would place it */
  const kept = (ch: Chair, toward?: V): Placed => seed(chair?.sku ?? '', ch.c, toward && dot(toward, ch.front) > 0.9 ? toward : ch.front, 'chair');
  /** k of a workstation along the shape, with a person at every place */
  const modules = (p: CatalogItem, k: number, s: Shape, front: V, kind: PieceKind): Placed[] => {
    const out: Placed[] = [];
    for (let i = 0; i < k; i++) {
      const c: V = [s.c[0] + s.a[0] * (i - (k - 1) / 2) * p.w, s.c[1] + s.a[1] * (i - (k - 1) / 2) * p.w];
      out.push(seed(p.sku, c, front, kind));
      if (chair) for (const [x, z, r] of p.slots ?? []) out.push(seed(chair.sku, at(c, front, x, z), at([0, 0], front, Math.sin(r), Math.cos(r)), 'chair'));
    }
    return out;
  };
  /** the catalogue product closest in size to a piece shown at its drawn size, in its place, with the drawn chairs */
  const nearOf = (kind: BoqKind, s: Shape, main: Placed, chairs: Placed[]): Placed[] | null => {
    const list = kind === 'cabin' ? catalog.filter(q => q.cat === 'desks') : kind === 'meeting' || kind === 'table' ? catalog.filter(q => q.cat === 'tables' && !q.round)
      : kind === 'round' ? catalog.filter(q => q.cat === 'tables' && q.round) : kind === 'storage' ? catalog.filter(q => q.cat === 'storage') : [];
    const p = list.sort((x, y) => Math.abs(x.w - s.w) + Math.abs(x.d - s.d) - Math.abs(y.w - s.w) - Math.abs(y.d - s.d))[0];
    if (!p || !chair && chairs.length) return null;
    const front: V = [Math.cos(main.front), Math.sin(main.front)], [tx, tz] = p.topAt ?? [0, 0], c0 = at([main.x, main.y], front, -tx, -tz);
    // storage: as many units as fit along the drawn length
    const k = kind === 'storage' ? Math.max(1, Math.floor((s.w + 0.12) / p.w)) : 1, along: V = s.round ? [1, 0] : s.a;
    return [...Array.from({ length: k }, (_, i) => ({ ...main, sku: p.sku, x: c0[0] + along[0] * (i - (k - 1) / 2) * p.w, y: c0[1] + along[1] * (i - (k - 1) / 2) * p.w })), ...chairs];
  };
  const neg = (v: V): V => [-v[0], -v[1]];
  /**
   * A row with an odd person a side, at our spacing or wider (five a side on 6 m; Nitish, 22 Dec): our workstations
   * for the pairs, from one end, and one end piece at the drawn size, priced on request, for the people left over.
   * Every drawn seat is kept. `sides` are the people along each long side, `per` how many one workstation seats a side.
   * False when the row is drawn tighter than that: then it stays at the drawn size (the 7 Dec rule).
   */
  const mixed = (p: CatalogItem, k: number, per: number, s: Shape, front: V, sides: Chair[][], kind: 'run' | 'sharing'): boolean => {
    // a workstation at its stated length (FLEXI is 2400 mm for two; its model measures 2406), and the end piece what is
    // left of the row's length as the bill of quantities states it: 6000 − 2 × 2400 = 1200 mm
    const N = Math.round(p.w * 20) / 20, rem = (mm(s.w) - mm(k * N)) / 1000, over = Math.max(...sides.map(l => l.length - k * per));
    if (k < 1 || over < 1 || rem + 0.05 < over * 1.0) return false;
    const plan = kind === 'run' ? 'desk' : 'table', along = (ch: Chair) => dot(sub(ch.c, s.c), s.a), pt = (x: number): V => [s.c[0] + s.a[0] * x, s.c[1] + s.a[1] * x];
    const toward = (i: number): V | undefined => kind === 'run' ? neg(front) : undefined;
    other.drawn = [seed(sized(plan, s), s.c, front, 'desk'), ...sides.flatMap((l, i) => l.map(ch => kept(ch, toward(i))))]; pick = 'flexi';
    const cs = Array.from({ length: k }, (_, i) => pt(-s.w / 2 + N * (i + 0.5)));
    for (const c of cs) put(p.sku, c, front, kind);
    put(generic(plan, { ...s, w: rem }), pt(s.w / 2 - rem / 2), front, 'desk');
    // the people nearest the first end sit at our workstations, the rest stay at the end piece, moved onto it if need be
    const lo = s.w / 2 - rem + Math.min(0.35, rem / 2), hi = s.w / 2 - Math.min(0.35, rem / 2);
    let got = 0, n = 0;
    sides.forEach((l, i) => {
      const row = [...l].sort((x, y) => along(x) - along(y)), ours = row.slice(0, k * per); n += row.length;
      for (const c of cs) got += fill(p, c, front, ours);
      ours.forEach(ch => done.add(ch));
      for (const ch of row.slice(k * per)) {
        const x = along(ch), to = Math.min(hi, Math.max(lo, x)), t = toward(i);
        done.add(ch); putChair([ch.c[0] + s.a[0] * (to - x), ch.c[1] + s.a[1] * (to - x)], t && dot(t, ch.front) > 0.9 ? t : ch.front, ch); got++;
      }
    });
    if (got < n) report.shortRows.push({ drawn: n, placed: got, sku: p.sku });
    return true;
  };

  /** place what one drawn shape stands for; returns what it was read as */
  const one = (s: Shape): BoqKind => {
    const from = placed.length;
    const nA = s.A.length, nB = s.B.length, nE = s.E.length, n = nA + nB + nE;
    if (s.tall) return 'tall';
    if (s.bent) {
      // a curved reception counter: its front is away from the person behind it, or from the wall
      const at = n ? s.A.length >= s.B.length : wallGap(s.c, s.b) <= wallGap(s.c, neg(s.b));
      put(generic('counter', s), s.c, at ? neg(s.b) : s.b, 'counter'); [...s.A, ...s.B, ...s.E].forEach(ch => keep(ch)); report.shapes++; return 'counter';
    }
    if (s.round) {
      if (!n && s.w > 1.6) { report.skipped++; return 'other'; }
      const p = catalog.find(q => q.round && Math.abs(q.w - s.w) <= 0.15);
      put(p ? p.sku : `cad-round-${mm(s.w)}`, s.c, [0, -1], 'round'); if (!p) report.planning++;
      report.shapes++; s.A.forEach(ch => keep(ch)); return 'round';
    }
    if (!n && s.cross) {
      // drawn without its chairs: the desk alone, no chair is made up
      const p = catalog.filter(q => q.cat === 'workstations' && q.slots?.length === 4 && q.slots.some(t => t[1] < 0) && Math.abs(q.d - s.d) <= 0.35)[0];
      put(p ? p.sku : generic('table', s), s.c, s.b, p ? 'sharing' : 'desk'); report.shapes++; return 'sharing';
    }
    if (!n) {
      if (s.note) {
        const full = /full\s*h|tall|f\.?\s*h\.?\b/i.test(s.note), back = wallGap(s.c, s.b) <= wallGap(s.c, neg(s.b)) ? s.b : neg(s.b), front = neg(back);
        const opts = catalog.filter(p => p.cat === 'storage' && (full ? p.h >= 1.8 : p.h < 1.8 && p.w >= 0.6) && Math.abs(p.d - s.d) <= 0.2).sort((p, q) => q.w - p.w);
        const p = opts.find(q => q.w <= s.w + 0.12);
        if (p) { const k = Math.floor((s.w + 0.12) / p.w); for (let i = 0; i < k; i++) put(p.sku, [s.c[0] + s.a[0] * (i - (k - 1) / 2) * p.w, s.c[1] + s.a[1] * (i - (k - 1) / 2) * p.w], front, 'storage'); }
        else put(generic('store', s, full ? '-full' : '-low'), s.c, front, 'storage');
        report.shapes++;
      } else if ((s.lounge || s.sofa) && s.w >= 0.7 && s.w < 1.3 && s.d >= 0.6) {
        // an armchair: its back is to the nearest wall; in the open it faces the nearest table
        const p = catalog.filter(q => q.cat === 'lounge' && q.seats === 1).sort((x, y) => Math.abs(x.w - s.w) - Math.abs(y.w - s.w))[0];
        if (!p || Math.abs(p.w - s.w) > 0.4) { report.skipped++; return 'other'; }
        const dirs: V[] = [s.b, neg(s.b), s.a, neg(s.a)], gaps = dirs.map(v => wallGap(s.c, v)), k = gaps.indexOf(Math.min(...gaps));
        let front = neg(s.back ?? dirs[k]);
        if (!s.back && gaps[k] >= 1.19) {
          const t = all.filter(o => o !== s && !o.lounge && len(sub(o.c, s.c)) <= 3).sort((x, y) => len(sub(x.c, s.c)) - len(sub(y.c, s.c)))[0];
          if (t) { const v = sub(t.c, s.c); front = [...dirs].sort((x, y) => dot(y, v) - dot(x, v))[0]; }
        }
        put(p.sku, s.c, front, 'sofa'); report.shapes++; return 'sofa';
      } else if ((s.fromBlock || s.sofa) && s.w >= 1.3 && s.w <= 2.7 && s.d >= (s.sofa ? 0.5 : 0.7) && s.d <= 1.15) {
        const p = catalog.filter(q => q.cat === 'lounge' && (q.seats ?? 0) >= 2).sort((x, y) => Math.abs(x.w - s.w) - Math.abs(y.w - s.w))[0];
        const back = s.back ?? (wallGap(s.c, s.b) <= wallGap(s.c, neg(s.b)) ? s.b : neg(s.b));
        if (p && Math.abs(p.w - s.w) <= 0.4) { put(p.sku, s.c, neg(back), 'sofa'); report.shapes++; return 'sofa'; }
        report.skipped++; return 'sofa';
      } else if (s.role === 'counter') {
        // a servery, pantry or reception unit: at its drawn size, its back to the wall behind it
        const back = wallGap(s.c, s.b) <= wallGap(s.c, neg(s.b)) ? s.b : neg(s.b);
        put(generic('counter', s), s.c, neg(back), 'counter'); report.shapes++; return 'counter';
      } else if (s.role === 'table') {
        // a table drawn with no chairs: beside a sofa or an armchair, the centre table we make when it is close in size; else at its drawn size
        const sofas = all.some(o => o !== s && (o.lounge || o.sofa) && len(sub(o.c, s.c)) <= 2.5);
        const p = !sofas ? null : catalog.filter(q => q.cat === 'lounge' && !q.seats && !q.round).sort((x, y) => Math.abs(x.w - s.w) + Math.abs(x.d - s.d) - Math.abs(y.w - s.w) - Math.abs(y.d - s.d))[0];
        if (p && Math.abs(p.w - s.w) <= 0.25 && Math.abs(p.d - s.d) <= 0.2) put(p.sku, s.c, s.b, 'table'); else put(generic('table', s), s.c, s.b, 'table');
        report.shapes++; return 'table';
      } else report.skipped++;
      return s.note ? 'storage' : 'other';
    }
    report.shapes++;
    const both = nA > 0 && nB > 0;
    // the seat side: where the single chair sits at a cabin table, else the side with more chairs
    const sideA = both && (nA === 1) !== (nB === 1) ? nA === 1 : nA >= nB, front: V = sideA ? s.b : neg(s.b);
    const mine = sideA ? s.A : s.B, theirs = sideA ? s.B : s.A;
    // a cabin table: one person at it, with or without visitors across. In a room that is a cabin, any single-person desk is one,
    // however deep it is drawn; elsewhere it is a desk with one person on one side and people on the other
    const meeting0 = !s.pair && (nE > 0 || (both && !!s.oval) || (both && s.d >= 0.9 && (s.d > 1.35 || ctx.isMeeting(s))));
    const inCabin = !s.pair && !meeting0 && n <= 5 && !!ctx.isCabin?.(s) && s.w >= 1.0 && s.w <= 2.8 && s.d >= 0.5 && s.d <= 1.5 && (n === 1 || (both && Math.min(nA, nB) === 1));
    // one person a side at a table shorter than a desk is a table for two, not a cabin table
    const cabinTable = inCabin || (!meeting0 && both && Math.min(nA, nB) === 1 && s.d <= 1.0 && (n > 2 || s.w >= 1.15));
    const cabin = (): BoqKind => {
      // the closest cabin table in the catalogue; a cabin desk can be a good deal longer or shorter than ours
      const p = catalog.filter(q => q.cat === 'desks').sort((x, y) => Math.abs(x.w - s.w) - Math.abs(y.w - s.w))[0];
      if (p && Math.abs(p.w - s.w) <= (inCabin ? 0.8 : 0.6)) {
        const [tx, tz] = p.topAt ?? [0, 0], c = at(s.c, front, -tx, -tz);
        put(p.sku, c, front, 'cabin'); fill(p, c, front, mine); mine.forEach(ch => done.add(ch));
      } else { put(generic('desk', s), s.c, front, 'cabin'); mine.forEach(ch => keep(ch, neg(front))); }
      theirs.forEach(ch => keep(ch, front)); s.E.forEach(ch => keep(ch));
      return 'cabin';
    };
    if (inCabin) return cabin();
    if (!both && !nE && s.d <= 0.95) {
      // a row of people along one side
      const opts = catalog.filter(p => p.cat === 'workstations' && p.slots?.length && p.slots.every(q => q[1] > 0));
      let best: { p: CatalogItem; k: number; score: number } | null = null;
      // FLEXI is 1200 × 600 mm per user (Burosys's sheet). A row drawn tighter than our modules seat it keeps every drawn
      // seat on a desk at its drawn size, priced on request, so the count of people matches the drawing
      for (const p of opts) { const per = p.slots!.length, k = Math.min(Math.ceil(n / per), Math.max(Math.floor((s.w + 0.45) / p.w), n >= per && p.w - s.w <= 0.9 ? 1 : 0)); if (k < 1) continue; const score = Math.abs(k * per - n) * 10 + Math.abs(k * p.w - s.w); if (!best || score < best.score) best = { p, k, score }; }
      if (best && best.k * best.p.slots!.length < n && mixed(best.p, best.k, best.p.slots!.length, s, front, [mine], 'run')) return 'run';
      if (best && best.k * best.p.slots!.length < n) { other.flexi = modules(best.p, best.k, s, front, 'run'); pick = 'drawn'; best = null; report.tight++; }
      else if (best) { other.drawn = [seed(sized('desk', s), s.c, front, 'desk'), ...mine.map(ch => kept(ch, neg(front)))]; pick = 'flexi'; }
      if (best) {
        let got = 0;
        for (let i = 0; i < best.k; i++) { const c: V = [s.c[0] + s.a[0] * (i - (best.k - 1) / 2) * best.p.w, s.c[1] + s.a[1] * (i - (best.k - 1) / 2) * best.p.w]; put(best.p.sku, c, front, 'run'); }
        for (let i = 0; i < best.k; i++) { const c: V = [s.c[0] + s.a[0] * (i - (best.k - 1) / 2) * best.p.w, s.c[1] + s.a[1] * (i - (best.k - 1) / 2) * best.p.w]; got += fill(best.p, c, front, mine); }
        mine.forEach(ch => done.add(ch));
        if (got < n) report.shortRows.push({ drawn: n, placed: got, sku: best.p.sku });
      } else { put(generic('desk', s), s.c, front, 'desk'); mine.forEach(ch => keep(ch, neg(front))); }
      return 'run';
    }
    // a meeting table is one shape with people at its ends, or wide, or in a room named for meetings
    const meeting = meeting0;
    if (both && s.d >= 1.0 && !meeting) {
      // two rows facing each other across a shared desk
      const opts = catalog.filter(p => p.cat === 'workstations' && p.slots?.some(q => q[1] > 0) && p.slots.some(q => q[1] < 0) && Math.abs(p.d - s.d) <= 0.35);
      const p = opts[0], per = p ? p.slots!.length / 2 : 1, k = p ? Math.min(Math.ceil(Math.max(nA, nB) / per), Math.max(Math.floor((s.w + 0.45) / p.w), Math.max(nA, nB) >= per && p.w - s.w <= 0.9 ? 1 : 0)) : 0;
      const fits = !!p && k >= 1 && k * per >= Math.max(nA, nB);
      if (p && k >= 1 && !fits && mixed(p, k, per, s, front, [s.A, s.B], 'sharing')) return 'sharing';
      if (p && k >= 1 && !fits) { report.tight++; other.flexi = modules(p, k, s, front, 'sharing'); pick = 'drawn'; }
      if (fits) { other.drawn = [seed(sized('table', s), s.c, front, 'desk'), ...[...s.A, ...s.B].map(ch => kept(ch))]; pick = 'flexi'; }
      if (fits) {
        let got = 0; const cs: V[] = [];
        for (let i = 0; i < k; i++) { const c: V = [s.c[0] + s.a[0] * (i - (k - 1) / 2) * p.w, s.c[1] + s.a[1] * (i - (k - 1) / 2) * p.w]; cs.push(c); put(p.sku, c, front, 'sharing'); }
        for (const c of cs) got += fill(p, c, front, [...s.A, ...s.B]);
        [...s.A, ...s.B].forEach(ch => done.add(ch));
        if (got < n) report.shortRows.push({ drawn: n, placed: got, sku: p.sku });
      } else { put(generic('table', s), s.c, front, 'desk'); [...s.A, ...s.B].forEach(ch => keep(ch)); }
      return 'sharing';
    }
    if (cabinTable) return cabin();
    // a table with people round it
    const p = catalog.filter(q => q.cat === 'tables' && !q.round).sort((x, y) => Math.abs(x.w - s.w) + Math.abs(x.d - s.d) - Math.abs(y.w - s.w) - Math.abs(y.d - s.d))[0];
    if (p && Math.abs(p.w - s.w) <= 0.4 && Math.abs(p.d - s.d) <= 0.3) {
      put(p.sku, s.c, front, 'meeting'); const got = fill(p, s.c, front, [...s.A, ...s.B, ...s.E]); [...s.A, ...s.B, ...s.E].forEach(ch => done.add(ch));
      if (got < n) report.shortRows.push({ drawn: n, placed: got, sku: p.sku });
    } else { put(generic('table', s), s.c, front, 'meeting'); s.A.forEach(ch => keep(ch, neg(s.b))); s.B.forEach(ch => keep(ch, s.b)); s.E.forEach(ch => keep(ch)); }
    return 'meeting';
  };
  const lines = new Map<string, BoqLine>(), srcOf = new Map<Chair, string>();
  all.forEach((s, i) => {
    const from = placed.length, planning = report.planning, drawn = [...s.A, ...s.B, ...s.E];
    cur = `d${i}`; pick = null; other = {}; for (const ch of drawn) srcOf.set(ch, cur);
    const seated = new Set(sat);
    const kind = one(s), made = placed.slice(from), skus = made.filter(p => p.kind !== 'chair').map(p => p.sku);
    // a piece at its drawn size can also be the nearest product of its kind, or nothing
    if (!pick && report.planning > planning) pick = 'drawn';
    if (pick) {
      const main = made.find(p => p.kind !== 'chair');
      if (pick === 'drawn' && !other.flexi && main) { const near = nearOf(kind, s, main, made.filter(p => p.kind === 'chair')); if (near) other.near = near; }
      report.alts[cur] = { ...other, [pick]: made }; report.chosen[cur] = pick;
    } else if (skus.length && skus.every(k => !k.startsWith('cad-'))) {
      // matched straight to a product: how the piece would stand at its drawn size, with its chairs where they are drawn
      const main = made.find(p => p.kind !== 'chair')!, tall = (catalog.find(q => q.sku === main.sku)?.h ?? 0) >= 1.8;
      const sku = kind === 'round' ? `cad-round-${mm(s.w)}` : kind === 'storage' ? sized('store', s, tall ? '-full' : '-low') : kind === 'cabin' || kind === 'run' || kind === 'desk' ? sized('desk', s)
        : kind === 'meeting' || kind === 'sharing' || kind === 'table' ? sized('table', s) : kind === 'counter' ? sized('counter', s) : '';
      if (sku) report.spare[cur] = { near: made, drawn: [{ ...main, sku, x: s.c[0], y: s.c[1] }, ...drawn.filter(ch => sat.has(ch) && !seated.has(ch)).map(ch => kept(ch))] };
    }
    const fit: BoqLine['fit'] = !skus.length ? 'none' : report.planning > planning ? 'drawn' : 'match', w = mm(s.w), d = mm(s.round ? s.w : s.d);
    // one line per type: same reading, size, block, people and products
    const key = [kind, w, d, s.fromBlock ?? '', drawn.length, [...new Set(skus)].sort().join('+')].join('|');
    const l = lines.get(key) ?? lines.set(key, { kind, w, d, ...(s.fromBlock ? { block: s.fromBlock } : {}), qty: 0, seats: drawn.length, placed: {}, fit, at: [], ids: [] }).get(key)!;
    l.qty++; l.at!.push([s.c[0], s.c[1]]); l.ids!.push(cur); for (const k of skus) l.placed[k] = (l.placed[k] ?? 0) + 1;
    const left = drawn.filter(ch => !sat.has(ch)).length; if (left) l.unseated = (l.unseated ?? 0) + left;
  });
  // chairs with no desk: waiting areas, training rows
  seats.filter(ch => !ch.shape).forEach((ch, i) => { cur = `c${i}`; srcOf.set(ch, cur); keep(ch); });
  const byBlock = new Map<string, Chair[]>();
  for (const ch of seats) (byBlock.get(ch.name) ?? byBlock.set(ch.name, []).get(ch.name)!).push(ch);
  for (const [name, list] of byBlock) {
    const n = list.filter(ch => sat.has(ch)).length;
    lines.set('chair|' + name, { kind: 'chair', w: mm(list[0].w), d: mm(list[0].d), ...(name ? { block: name } : {}), qty: list.length, seats: 1, placed: chair && n ? { [chair.sku]: n } : {}, fit: n ? 'match' : 'none', at: list.map(ch => [ch.c[0], ch.c[1]]), ids: list.map(ch => srcOf.get(ch) ?? '') });
  }
  const ORDER: BoqKind[] = ['run', 'sharing', 'cabin', 'desk', 'meeting', 'round', 'table', 'counter', 'storage', 'sofa', 'chair', 'tall', 'other'];
  report.boq = [...lines.values()].sort((p, q) => ORDER.indexOf(p.kind) - ORDER.indexOf(q.kind) || q.qty - p.qty || q.w - p.w);
  return { placed, report };
}

/** every choice in plan coordinates, through the reader's own conversion of a placed piece */
export function altsIn(alts: Record<string, Alts>, conv: (p: Placed) => Seed): Record<string, DrawnAlts> {
  const out: Record<string, DrawnAlts> = {};
  for (const [src, a] of Object.entries(alts)) {
    const o: DrawnAlts = {};
    for (const k of ['flexi', 'drawn', 'near'] as const) if (a[k]) o[k] = a[k]!.map(conv);
    out[src] = o;
  }
  return out;
}
