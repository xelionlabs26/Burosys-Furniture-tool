import type { CadModel, Pt } from './dxf.ts';
import { apply, blockBox, insertXfs, type Box, type Flat } from './geom.ts';
import type { BoqKind, BoqLine } from '../../model/types.ts';

/**
 * Furniture from a CAD layout. Architects draw chairs as blocks, but desks, tables and storage are
 * very often plain rectangles on a furniture layer. So: read both, let the chairs say what each
 * shape is and where people sit, then pick the closest catalogue piece.
 *
 * Everything here is in metres in the drawing's own frame (x right, y up). Angles are radians,
 * counter-clockwise. A piece's `front` is the direction of its seat side (the product's +z).
 */

/** the part of a catalogue product the matcher needs (see Product in catalog/products.ts) */
export interface CatalogItem {
  sku: string; cat: string; w: number; d: number; h: number;
  seats?: number; slots?: [x: number, z: number, r: number][];
  tuck?: boolean; round?: boolean; generic?: boolean;
  /** where the desk top sits in the product's frame, when it is not the whole footprint: centre x, z */
  topAt?: [x: number, z: number];
}

export type PieceKind = 'run' | 'sharing' | 'cabin' | 'meeting' | 'desk' | 'round' | 'storage' | 'sofa' | 'chair';
export interface Placed { sku: string; x: number; y: number; front: number; kind: PieceKind }
export interface ImportReport {
  /** chairs drawn in the layout, and how many of them were placed */
  chairsDrawn: number; chairsPlaced: number;
  /** desks, tables and storage recognised; shapes on the furniture layer nothing was placed for */
  shapes: number; skipped: number;
  /** rows where the catalogue piece seats fewer people than the drawing */
  shortRows: { drawn: number; placed: number; sku: string }[];
  /** pieces placed at their drawn size because nothing in the catalogue is close */
  planning: number;
  /** of those, rows drawn with people closer together than our workstations seat them (all drawn seats kept) */
  tight: number;
  bySku: Record<string, number>;
  /** the bill of quantities: each type of furniture drawn, how many, and what was placed for it */
  boq: BoqLine[];
  /** every block placed on the plan and how many times, as AutoCAD's BCOUNT lists them */
  blocks: { name: string; count: number }[];
}

/**
 * Block references placed directly on the plan, counted by name: what BCOUNT gives for the same area.
 * Blocks inside other blocks are not counted, and neither are dimension, hatch and table blocks.
 */
export function blockCounts(model: CadModel, area: Box): { name: string; count: number }[] {
  const n = new Map<string, number>(), boxes = new Map<string, Box | null>();
  for (const e of model.entities) {
    if (e.type !== 'INSERT' || /^\*[DXT]/i.test(e.name!)) continue;
    const l = model.layers.get(e.layer); if (l && (l.frozen || l.off)) continue;
    const b = model.blocks.get(e.name!); if (!b || b.xref) continue;
    // a block is on the plan when the middle of its line work is: its insertion point can be far from what it draws
    const bx = blockBox(model, b.name, boxes), mid: Pt = bx ? [(bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2] : b.base;
    for (const m of insertXfs(e, b.base)) { const p = apply(m, mid); if (p[0] >= area.x0 && p[0] <= area.x1 && p[1] >= area.y0 && p[1] <= area.y1) n.set(e.name!, (n.get(e.name!) ?? 0) + 1); }
  }
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const FURN = /furn|fur[-_ ]|chair|seat|desk|table|workst|sofa/i;
const NOT_SHAPE = /text|txt|patt|hatch|dim|anno/i;
const NOT_FURN = /door|window|glaz|tree|plant|shaft|trap|sanit|toilet|\bwc\b|basin|sink|urinal|lift|stair|column|north|title/i;
const WET = /wash|toilet|w\.?c\.?\b|lavat|bath|rest\s*room/i;
const STORE = /storage|cabinet|credenza|locker|shel[fv]|rack|cupboard|wardrobe/i;
const NOT_FLOOR = /overhead|hanging|above|loft/i;
const MEET = /conf|meet|board|discuss|huddle|collab/i;

type V = [number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1];
const len = (a: V) => Math.hypot(a[0], a[1]);
const unit = (a: V): V => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const mm = (v: number) => Math.round(v * 100) * 10;

interface Shape {
  c: V; w: number; d: number;
  /** unit vector along the long side, and across it */
  a: V; b: V;
  round?: boolean; fromBlock?: string;
  /** chairs on the +b side, the −b side, and the two ends */
  A: Chair[]; B: Chair[]; E: Chair[];
  note?: string; used?: boolean;
}
interface Chair { c: V; w: number; d: number; name: string; ex: V; ey: V; front: V; shape?: Shape; wet?: boolean }

/** distance from a point to a shape's outline (0 inside), and the direction towards it */
function reach(s: Shape, p: V): { dist: number; dir: V } {
  const r = sub(p, s.c);
  if (s.round) { const l = len(r), d = Math.max(0, l - s.w / 2); return { dist: d, dir: unit([-r[0], -r[1]]) }; }
  const u = dot(r, s.a), v = dot(r, s.b), du = Math.max(0, Math.abs(u) - s.w / 2), dv = Math.max(0, Math.abs(v) - s.d / 2);
  // inside, or level with the long side: straight across; otherwise towards the nearest corner or end
  if (du === 0) return { dist: dv, dir: v >= 0 ? [-s.b[0], -s.b[1]] : s.b };
  if (dv === 0) return { dist: du, dir: u >= 0 ? [-s.a[0], -s.a[1]] : s.a };
  const q: V = [s.c[0] + s.a[0] * Math.sign(u) * s.w / 2 + s.b[0] * Math.sign(v) * s.d / 2, s.c[1] + s.a[1] * Math.sign(u) * s.w / 2 + s.b[1] * Math.sign(v) * s.d / 2];
  return { dist: Math.hypot(du, dv), dir: unit(sub(q, p)) };
}

export function findFurniture(model: CadModel, flat: Flat, area: Box, u: number, catalog: CatalogItem[]): { placed: Placed[]; report: ImportReport } {
  const inArea = (p: Pt) => p[0] >= area.x0 && p[0] <= area.x1 && p[1] >= area.y0 && p[1] <= area.y1;
  const M = (p: Pt): V => [p[0] * u, p[1] * u];
  const labels = flat.texts.filter(t => inArea(t.at) && /[a-z]{3}/i.test(t.text)).map(t => ({ text: t.text, at: M(t.at), layer: t.layer }));
  // room names, as opposed to notes about a piece of furniture
  const rooms = labels.filter(l => !FURN.test(l.layer) && !STORE.test(l.text));
  /** does the room label nearest to p (within reach) match? */
  const nearLabel = (p: V, within: number, test: RegExp) => { let text = '', bd = within; for (const l of rooms) { const d = len(sub(l.at, p)); if (d <= bd) { bd = d; text = l.text; } } return test.test(text); };

  /* 1. block references: chairs, and furniture drawn as a block */
  const chairs: Chair[] = [], shapes: Shape[] = [], boxes = new Map<string, Box | null>();
  for (const r of flat.refs) {
    if (NOT_FURN.test(r.name) || NOT_FURN.test(r.layer) || r.name.startsWith('*D')) continue;
    if (!(FURN.test(r.layer) || /chair|seat|sofa|desk|table|workst|stool|couch/i.test(r.name))) continue;
    const bx = blockBox(model, r.name, boxes); if (!bx) continue;
    const cw = apply(r.xf, [(bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2]); if (!inArea(cw)) continue;
    const sx = Math.hypot(r.xf[0], r.xf[1]), sy = Math.hypot(r.xf[2], r.xf[3]);
    const w = (bx.x1 - bx.x0) * sx * u, d = (bx.y1 - bx.y0) * sy * u, ex: V = [r.xf[0] / sx, r.xf[1] / sx], ey: V = [r.xf[2] / sy, r.xf[3] / sy];
    if (Math.min(w, d) >= 0.35 && Math.max(w, d) <= 1.0) chairs.push({ c: M(cw), w, d, name: r.name, ex, ey, front: ey });
    else if (Math.max(w, d) > 1.0 && Math.min(w, d) >= 0.3) shapes.push(w >= d ? { c: M(cw), w, d, a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [] } : { c: M(cw), w: d, d: w, a: ey, b: [-ex[0], -ex[1]], fromBlock: r.name, A: [], B: [], E: [] });
  }

  /* 2. loose rectangles and circles on furniture layers */
  for (const l of flat.leaves) {
    if (l.ref >= 0 || !FURN.test(l.layer) || NOT_SHAPE.test(l.layer) || !inArea(l.pts[0])) continue;
    if (l.src.type === 'CIRCLE') { const r = l.src.r! * u; if (r >= 0.2 && r <= 1.3) shapes.push({ c: M(l.src.at!), w: r * 2, d: r * 2, a: [1, 0], b: [0, 1], round: true, A: [], B: [], E: [] }); continue; }
    if (l.src.type !== 'POLY' || l.src.bulge) continue;
    const pts: V[] = []; for (const p of l.pts) { const q = M(p); if (!pts.length || len(sub(q, pts[pts.length - 1])) > 0.005) pts.push(q); }
    if (pts.length > 1 && len(sub(pts[0], pts[pts.length - 1])) <= 0.005) pts.pop(); else if (!l.closed) continue;
    if (pts.length !== 4) continue;
    const e0 = sub(pts[1], pts[0]), e1 = sub(pts[2], pts[1]), e2 = sub(pts[3], pts[2]), l0 = len(e0), l1 = len(e1);
    if (l0 < 0.02 || l1 < 0.02 || Math.abs(dot(e0, e1)) > 0.02 * l0 * l1 || Math.abs(len(e2) - l0) > 0.02) continue;
    const c: V = [(pts[0][0] + pts[2][0]) / 2, (pts[0][1] + pts[2][1]) / 2], long = l0 >= l1;
    const a = unit(long ? e0 : e1); shapes.push({ c, w: Math.max(l0, l1), d: Math.min(l0, l1), a, b: [-a[1], a[0]], A: [], B: [], E: [] });
  }
  // accessories (monitors, keyboards), oversized outlines and duplicates go
  let rects = shapes.filter(s => s.d >= 0.25 && s.w <= 14 && s.d <= 2.6);
  rects = rects.filter((s, i) => !rects.some((o, j) => j < i && !!o.round === !!s.round && len(sub(o.c, s.c)) < 0.03 && Math.abs(o.w - s.w) < 0.03 && Math.abs(o.d - s.d) < 0.03));
  const within = (s: Shape, o: Shape) => o !== s && o.w * o.d > s.w * s.d * 1.15 && [[1, 1], [1, -1], [-1, 1], [-1, -1]].every(([i, j]) => { const p: V = [s.c[0] + s.a[0] * i * s.w / 2 + s.b[0] * j * s.d / 2, s.c[1] + s.a[1] * i * s.w / 2 + s.b[1] * j * s.d / 2]; return reach(o, p).dist < 0.02; });
  rects = rects.filter(s => !rects.some(o => !o.round && within(s, o)) && !(s.round && rects.some(o => o.round && o.w > s.w && len(sub(o.c, s.c)) < 0.05)));

  /* 3. which way a chair block faces: its instances vote with the desk each one is nearest to */
  const votes = new Map<string, number[]>();
  for (const ch of chairs) {
    let best: { dist: number; dir: V } | null = null;
    for (const s of rects) { const r = reach(s, ch.c); if (r.dist <= 0.8 && (!best || r.dist < best.dist)) best = r; }
    if (!best) continue;
    const px = dot(best.dir, ch.ex), py = dot(best.dir, ch.ey), k = Math.abs(px) >= Math.abs(py) ? (px >= 0 ? 0 : 2) : (py >= 0 ? 1 : 3);
    const v = votes.get(ch.name) ?? votes.set(ch.name, [0, 0, 0, 0]).get(ch.name)!; v[k]++;
  }
  for (const ch of chairs) {
    // without a vote, a chair is taken to face along its longer side: the seat is deeper than wide with a person drawn in it
    const v = votes.get(ch.name), k = v ? v.indexOf(Math.max(...v)) : ch.d >= ch.w ? 1 : 0;
    ch.front = k === 0 ? ch.ex : k === 1 ? ch.ey : k === 2 ? [-ch.ex[0], -ch.ex[1]] : [-ch.ey[0], -ch.ey[1]];
    ch.wet = nearLabel(ch.c, 2.2, WET);
  }
  // a chair-sized block that mostly sits in washrooms is a fitting, not a chair
  const wetShare = new Map<string, [number, number]>();
  for (const ch of chairs) { const w = wetShare.get(ch.name) ?? wetShare.set(ch.name, [0, 0]).get(ch.name)!; w[0] += ch.wet ? 1 : 0; w[1]++; }
  const seats = chairs.filter(ch => { const w = wetShare.get(ch.name)!; return w[0] / w[1] < 0.5; });

  /* 4. desks drawn as two rows back to back become one shape */
  const merged: Shape[] = [], gone = new Set<Shape>();
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const p = rects[i], q = rects[j];
    if (p.round || q.round || gone.has(p) || gone.has(q) || p.d > 0.95 || q.d > 0.95 || Math.abs(dot(p.a, q.b)) > 0.035) continue;
    const r = sub(q.c, p.c), across = Math.abs(dot(r, p.b)), along = dot(r, p.a);
    const lo = Math.max(-p.w / 2, along - q.w / 2), hi = Math.min(p.w / 2, along + q.w / 2);
    if (Math.abs(across - (p.d + q.d) / 2) > 0.08 || hi - lo < 0.8 * Math.min(p.w, q.w)) continue;
    const u0 = Math.min(-p.w / 2, along - q.w / 2), u1 = Math.max(p.w / 2, along + q.w / 2), side = Math.sign(dot(r, p.b)) || 1;
    const off = side * ((p.d + q.d) / 2 - p.d / 2);
    merged.push({ c: [p.c[0] + p.a[0] * (u0 + u1) / 2 + p.b[0] * off, p.c[1] + p.a[1] * (u0 + u1) / 2 + p.b[1] * off], w: u1 - u0, d: p.d + q.d, a: p.a, b: p.b, A: [], B: [], E: [] });
    gone.add(p); gone.add(q);
  }
  const pairOf = new Map<Shape, [Shape, Shape]>();
  { let k = 0; const g = [...gone]; for (const m of merged) { pairOf.set(m, [g[k], g[k + 1]]); k += 2; } }
  let all = [...rects.filter(s => !gone.has(s)), ...merged];

  /* 5. seat every chair at the nearest edge it faces */
  const seat = (list: Shape[]) => {
    for (const s of list) { s.A = []; s.B = []; s.E = []; }
    for (const ch of seats) {
      let best: Shape | null = null, bd = Infinity;
      for (const s of list) { const r = reach(s, ch.c); if (r.dist > 0.85 || dot(r.dir, ch.front) < 0.64) continue; if (r.dist < bd) { bd = r.dist; best = s; } }
      ch.shape = best ?? undefined; if (!best) continue;
      if (best.round) { best.A.push(ch); continue; }
      const fb = dot(ch.front, best.b), fa = dot(ch.front, best.a);
      if (Math.abs(fb) >= Math.abs(fa)) (fb < 0 ? best.A : best.B).push(ch); else best.E.push(ch);
    }
  };
  seat(all);
  // a merged pair nobody sits at on both sides was not a sharing desk after all: split it again
  const split = merged.filter(m => !(m.A.length && m.B.length));
  if (split.length) { all = [...all.filter(s => !split.includes(s)), ...split.flatMap(m => pairOf.get(m)!)]; seat(all); }

  /* 6. notes name storage */
  const wallSegs: [V, V][] = [];
  const wallGap = (p: V, dir: V, max = 1.2): number => {
    if (!wallSegs.length) for (const l of flat.leaves) { if (l.ref >= 0 || FURN.test(l.layer) || !inArea(l.pts[0])) continue; for (let i = 0; i < l.pts.length - 1; i++) wallSegs.push([M(l.pts[i]), M(l.pts[i + 1])]); }
    // shortest ray hit from p along dir
    let best = max;
    for (const [a, b] of wallSegs) {
      const e = sub(b, a), den = dir[0] * e[1] - dir[1] * e[0]; if (Math.abs(den) < 1e-9) continue;
      const ap = sub(a, p), t = (ap[0] * e[1] - ap[1] * e[0]) / den, s = (ap[0] * dir[1] - ap[1] * dir[0]) / den;
      if (t >= 0 && t < best && s >= 0 && s <= 1) best = t;
    }
    return best;
  };
  for (const l of labels) {
    if (!STORE.test(l.text) || NOT_FLOOR.test(l.text)) continue;
    let best: Shape | null = null, bd = 1.0;
    for (const s of all) { if (s.round || s.note || s.A.length + s.B.length + s.E.length || s.d > 0.75 || s.w < 0.6) continue; const d = reach(s, l.at).dist; if (d < bd) { bd = d; best = s; } }
    if (best) best.note = l.text;
  }

  /* 7. shapes to catalogue pieces */
  const placed: Placed[] = [], report: ImportReport = { chairsDrawn: seats.length, chairsPlaced: 0, shapes: 0, skipped: 0, shortRows: [], planning: 0, tight: 0, bySku: {}, boq: [], blocks: blockCounts(model, area) };
  const put = (sku: string, c: V, front: V, kind: PieceKind) => { placed.push({ sku, x: c[0], y: c[1], front: Math.atan2(front[1], front[0]), kind }); report.bySku[sku] = (report.bySku[sku] ?? 0) + 1; };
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
  const generic = (kind: string, s: Shape, extra = '') => { report.planning++; return `cad-${kind}-${mm(s.w)}x${mm(s.d)}${extra}`; };
  const neg = (v: V): V => [-v[0], -v[1]];

  /** place what one drawn shape stands for; returns what it was read as */
  const one = (s: Shape): BoqKind => {
    const from = placed.length;
    const nA = s.A.length, nB = s.B.length, nE = s.E.length, n = nA + nB + nE;
    if (s.round) {
      if (!n && s.w > 1.6) { report.skipped++; return 'other'; }
      const p = catalog.find(q => q.round && Math.abs(q.w - s.w) <= 0.15);
      put(p ? p.sku : `cad-round-${mm(s.w)}`, s.c, [0, -1], 'round'); if (!p) report.planning++;
      report.shapes++; s.A.forEach(ch => keep(ch)); return 'round';
    }
    if (!n) {
      if (s.note) {
        const full = /full\s*h|tall|f\.?\s*h\.?\b/i.test(s.note), back = wallGap(s.c, s.b) <= wallGap(s.c, neg(s.b)) ? s.b : neg(s.b), front = neg(back);
        const opts = catalog.filter(p => p.cat === 'storage' && (full ? p.h >= 1.8 : p.h < 1.8 && p.w >= 0.6) && Math.abs(p.d - s.d) <= 0.2).sort((p, q) => q.w - p.w);
        const p = opts.find(q => q.w <= s.w + 0.12);
        if (p) { const k = Math.floor((s.w + 0.12) / p.w); for (let i = 0; i < k; i++) put(p.sku, [s.c[0] + s.a[0] * (i - (k - 1) / 2) * p.w, s.c[1] + s.a[1] * (i - (k - 1) / 2) * p.w], front, 'storage'); }
        else put(generic('store', s, full ? '-full' : '-low'), s.c, front, 'storage');
        report.shapes++;
      } else if (s.fromBlock && s.w >= 1.3 && s.w <= 2.7 && s.d >= 0.7 && s.d <= 1.15) {
        const p = catalog.filter(q => q.cat === 'lounge' && (q.seats ?? 0) >= 2).sort((x, y) => Math.abs(x.w - s.w) - Math.abs(y.w - s.w))[0];
        const back = wallGap(s.c, s.b) <= wallGap(s.c, neg(s.b)) ? s.b : neg(s.b);
        if (p && Math.abs(p.w - s.w) <= 0.4) { put(p.sku, s.c, neg(back), 'sofa'); report.shapes++; } else report.skipped++;
      } else report.skipped++;
      return s.note ? 'storage' : placed.length > from ? 'sofa' : 'other';
    }
    report.shapes++;
    const both = nA > 0 && nB > 0;
    // the seat side: where the single chair sits at a cabin table, else the side with more chairs
    const sideA = both && (nA === 1) !== (nB === 1) ? nA === 1 : nA >= nB, front: V = sideA ? s.b : neg(s.b);
    const mine = sideA ? s.A : s.B, theirs = sideA ? s.B : s.A;
    if (!both && !nE && s.d <= 0.95) {
      // a row of people along one side
      const opts = catalog.filter(p => p.cat === 'workstations' && p.slots?.length && p.slots.every(q => q[1] > 0));
      let best: { p: CatalogItem; k: number; score: number } | null = null;
      // FLEXI is 1200 × 600 mm per user (Burosys's sheet). A row drawn tighter than our modules seat it keeps every drawn
      // seat on a desk at its drawn size, priced on request, so the count of people matches the drawing
      for (const p of opts) { const per = p.slots!.length, k = Math.min(Math.ceil(n / per), Math.max(Math.floor((s.w + 0.45) / p.w), n >= per ? 1 : 0)); if (k < 1) continue; const score = Math.abs(k * per - n) * 10 + Math.abs(k * p.w - s.w); if (!best || score < best.score) best = { p, k, score }; }
      if (best && best.k * best.p.slots!.length < n) { best = null; report.tight++; }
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
    const meeting = !pairOf.has(s) && (nE > 0 || (both && s.d >= 0.9 && (s.d > 1.35 || nearLabel(s.c, 3.5, MEET))));
    if (both && s.d >= 1.0 && !meeting) {
      // two rows facing each other across a shared desk
      const opts = catalog.filter(p => p.cat === 'workstations' && p.slots?.some(q => q[1] > 0) && p.slots.some(q => q[1] < 0) && Math.abs(p.d - s.d) <= 0.35);
      const p = opts[0], per = p ? p.slots!.length / 2 : 1, k = p ? Math.min(Math.ceil(Math.max(nA, nB) / per), Math.max(Math.floor((s.w + 0.45) / p.w), Math.max(nA, nB) >= per ? 1 : 0)) : 0;
      const fits = !!p && k >= 1 && k * per >= Math.max(nA, nB);
      if (p && k >= 1 && !fits) report.tight++;
      if (fits) {
        let got = 0; const cs: V[] = [];
        for (let i = 0; i < k; i++) { const c: V = [s.c[0] + s.a[0] * (i - (k - 1) / 2) * p.w, s.c[1] + s.a[1] * (i - (k - 1) / 2) * p.w]; cs.push(c); put(p.sku, c, front, 'sharing'); }
        for (const c of cs) got += fill(p, c, front, [...s.A, ...s.B]);
        [...s.A, ...s.B].forEach(ch => done.add(ch));
        if (got < n) report.shortRows.push({ drawn: n, placed: got, sku: p.sku });
      } else { put(generic('table', s), s.c, front, 'desk'); [...s.A, ...s.B].forEach(ch => keep(ch)); }
      return 'sharing';
    }
    if (!meeting && both && Math.min(nA, nB) === 1 && s.d <= 1.0) {
      // one person on one side, visitors on the other: a cabin table
      const p = catalog.filter(q => q.cat === 'desks').sort((x, y) => Math.abs(x.w - s.w) - Math.abs(y.w - s.w))[0];
      if (p && Math.abs(p.w - s.w) <= 0.4) {
        const [tx, tz] = p.topAt ?? [0, 0], c = at(s.c, front, -tx, -tz);
        put(p.sku, c, front, 'cabin'); fill(p, c, front, mine); mine.forEach(ch => done.add(ch));
      } else { put(generic('desk', s), s.c, front, 'cabin'); mine.forEach(ch => keep(ch, neg(front))); }
      theirs.forEach(ch => keep(ch, front)); s.E.forEach(ch => keep(ch));
      return 'cabin';
    }
    // a table with people round it
    const p = catalog.filter(q => q.cat === 'tables' && !q.round).sort((x, y) => Math.abs(x.w - s.w) + Math.abs(x.d - s.d) - Math.abs(y.w - s.w) - Math.abs(y.d - s.d))[0];
    if (p && Math.abs(p.w - s.w) <= 0.4 && Math.abs(p.d - s.d) <= 0.3) {
      put(p.sku, s.c, front, 'meeting'); const got = fill(p, s.c, front, [...s.A, ...s.B, ...s.E]); [...s.A, ...s.B, ...s.E].forEach(ch => done.add(ch));
      if (got < n) report.shortRows.push({ drawn: n, placed: got, sku: p.sku });
    } else { put(generic('table', s), s.c, front, 'meeting'); s.A.forEach(ch => keep(ch, neg(s.b))); s.B.forEach(ch => keep(ch, s.b)); s.E.forEach(ch => keep(ch)); }
    return 'meeting';
  };
  const lines = new Map<string, BoqLine>();
  for (const s of all) {
    const from = placed.length, planning = report.planning, drawn = [...s.A, ...s.B, ...s.E];
    const kind = one(s), skus = placed.slice(from).filter(p => p.kind !== 'chair').map(p => p.sku);
    const fit: BoqLine['fit'] = !skus.length ? 'none' : report.planning > planning ? 'drawn' : 'match', w = mm(s.w), d = mm(s.round ? s.w : s.d);
    // one line per type: same reading, size, block, people and products
    const key = [kind, w, d, s.fromBlock ?? '', drawn.length, [...new Set(skus)].sort().join('+')].join('|');
    const l = lines.get(key) ?? lines.set(key, { kind, w, d, ...(s.fromBlock ? { block: s.fromBlock } : {}), qty: 0, seats: drawn.length, placed: {}, fit, at: [] }).get(key)!;
    l.qty++; l.at!.push([s.c[0], s.c[1]]); for (const k of skus) l.placed[k] = (l.placed[k] ?? 0) + 1;
    const left = drawn.filter(ch => !sat.has(ch)).length; if (left) l.unseated = (l.unseated ?? 0) + left;
  }
  // chairs with no desk: waiting areas, training rows
  for (const ch of seats) if (!ch.shape) keep(ch);
  const byBlock = new Map<string, Chair[]>();
  for (const ch of seats) (byBlock.get(ch.name) ?? byBlock.set(ch.name, []).get(ch.name)!).push(ch);
  for (const [name, list] of byBlock) {
    const n = list.filter(ch => sat.has(ch)).length;
    lines.set('chair|' + name, { kind: 'chair', w: mm(list[0].w), d: mm(list[0].d), block: name, qty: list.length, seats: 1, placed: chair && n ? { [chair.sku]: n } : {}, fit: n ? 'match' : 'none', at: list.map(ch => [ch.c[0], ch.c[1]]) });
  }
  const ORDER: BoqKind[] = ['run', 'sharing', 'cabin', 'desk', 'meeting', 'round', 'storage', 'sofa', 'chair', 'other'];
  report.boq = [...lines.values()].sort((p, q) => ORDER.indexOf(p.kind) - ORDER.indexOf(q.kind) || q.qty - p.qty || q.w - p.w);
  return { placed, report };
}
