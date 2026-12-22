import { parseDxf, type CadModel, type Pt } from './dxf.ts';
import type { Column, DrawnAlts, Opening, Plan, Rect, Room } from '../../model/types.ts';
import { altsIn, type Placed } from '../place.ts';
import { apply, blockBox, boxOf, declaredUnit, flatten, type Box, type Flat } from './geom.ts';
import { roomsFromCad, type DoorHint } from './rooms.ts';
import { findFurniture, type CatalogItem, type ImportReport } from './furniture.ts';
import { findPlans, type PlanArea } from './plans.ts';
import { classOf, CONTENT, isColumn, isGlass, NEVER_WALL, wetKind, type CadClass, type Classes } from './classify.ts';
import type { GlassLine } from './glass.ts';

export type { CatalogItem, ImportReport } from './furniture.ts';
export type { PlanArea } from './plans.ts';

export interface CadDrawing {
  model: CadModel;
  flat: Flat;
  /** metres per drawing unit, and where that came from */
  unit: number;
  unitFrom: 'insunits' | 'lunits' | 'guess';
  /** the floor plans found in the file, the one with most line work first */
  plans: PlanArea[];
  /** what each leaf and each block reference is (see `classify`); worked out once */
  cls?: Classes;
}
export type { Classes } from './classify.ts';

/**
 * Whether the drawing's scale can be relied on. It says its units; or, when it does not, the guess (millimetres,
 * centimetres or metres, by the width of the line work) is borne out by what is drawn: chairs the size of chairs, or
 * doors the width of doors. At ten times the size, or a tenth, neither would have been found.
 */
export const scaleSure = (cad: Pick<CadDrawing, 'unitFrom'>, chairs: number, doors: number): boolean => cad.unitFrom !== 'guess' || chairs >= 3 || doors >= 3;

/**
 * What every line and every block of the drawing is. A block's name says most ("WC", "bc chairs"),
 * as long as the block is the size of an object: a block the size of a floor is a drawing in itself
 * and its lines go by their own layers. Then the line's layer; then the layer the block stands on.
 */
export function classify(cad: CadDrawing): Classes {
  if (cad.cls) return cad.cls;
  const { leaves, refs } = cad.flat, u = cad.unit;
  const box = refs.map(() => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }));
  for (const l of leaves) if (l.ref >= 0) { const b = box[l.ref]; for (const p of l.pts) { if (p[0] < b.x0) b.x0 = p[0]; if (p[0] > b.x1) b.x1 = p[0]; if (p[1] < b.y0) b.y0 = p[1]; if (p[1] > b.y1) b.y1 = p[1]; } }
  const named = refs.map((r, i): CadClass => {
    const b = box[i]; if (!(Math.max(b.x1 - b.x0, b.y1 - b.y0) * u <= 8)) return 'unknown';
    for (const n of [r.name, ...[...r.path].reverse()]) {
      const c = classOf(n); if (c === 'unknown') continue;
      // "Glazed 1200" on the door layer is a door, "glass top" on a furniture layer is furniture
      const onLayer = classOf(r.layer); return c === 'wall' && onLayer !== 'unknown' ? onLayer : c;
    }
    return 'unknown';
  });
  // a block whose name says nothing is what most of its lines are drawn as: a WC drawn on the sanitary
  // layer and placed on the furniture layer is a WC
  const own = refs.map(() => new Map<string, number>()), lines = refs.map(() => 0);
  for (const l of leaves) if (l.ref >= 0) { lines[l.ref]++; if (named[l.ref] === 'unknown' && l.layer !== refs[l.ref].layer) own[l.ref].set(l.layer, (own[l.ref].get(l.layer) ?? 0) + 1); }
  const refLayer = refs.map((r, i) => {
    const by = new Map<CadClass, [number, string]>();
    for (const [layer, n] of own[i]) { const c = classOf(layer); if (c === 'unknown') continue; const e = by.get(c) ?? by.set(c, [0, layer]).get(c)!; e[0] += n; }
    const top = [...by].sort((a, b) => b[1][0] - a[1][0])[0];
    return top && top[1][0] >= lines[i] * 0.6 ? top[1][1] : r.layer;
  });
  const ref = refs.map((_, i) => named[i] !== 'unknown' ? named[i] : classOf(refLayer[i]));
  const leaf = leaves.map(l => { if (l.ref >= 0 && named[l.ref] !== 'unknown') return named[l.ref]; const c = classOf(l.layer); return c !== 'unknown' || l.ref < 0 ? c : ref[l.ref]; });
  return (cad.cls = { leaf, ref, refLayer });
}

const HATCH = /hatch|patt/i;
/** layers left out of the picture the plan reader gets: it should see walls and doors, not desks */
const NOT_WALLS = /furn|fur[-_ ]|chair|seat|desk|table|workst|sofa|plant|tree|text|txt|anno|dim|clng|ceil|grid|beam|sleeve|light|elec|hvac|cassette/i;

/** `src` is a DXF, as text or as the bytes of the file (text or binary DXF) */
export function openCad(src: string | Uint8Array): CadDrawing {
  const model = parseDxf(src), flat = flatten(model);
  flat.leaves = flat.leaves.filter(l => !HATCH.test(l.layer) && l.pts.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1])));
  const declared = declaredUnit(model);
  let unit = declared?.m ?? 1, unitFrom: CadDrawing['unitFrom'] = declared?.from ?? 'guess';
  if (!declared && flat.leaves.length) {
    // no units in the file: judge by the width of the bulk of the line work (millimetres, centimetres or metres)
    const xs = flat.leaves.map(l => l.pts[0][0]).sort((a, b) => a - b), q = (p: number) => xs[Math.min(xs.length - 1, Math.round(p * (xs.length - 1)))], bw = q(0.98) - q(0.02);
    unit = bw > 2000 ? 0.001 : bw > 200 ? 0.01 : 1;
  }
  const cad: CadDrawing = { model, flat, unit, unitFrom, plans: [] }, cls = classify(cad);
  // A plan is where the building is: its walls, doors, furniture and fittings. Sheet frames, title
  // blocks, legends and construction lines join sheets together and are left out when the drawing
  // names enough of its layers for us to tell
  const content = flat.leaves.filter((_, i) => CONTENT.has(cls.leaf[i])), named = content.length >= 200 && cls.leaf.filter(c => c === 'wall').length >= 50;
  let plans = findPlans(named ? content : flat.leaves, 0.5 / unit, 5 / unit);
  if (named && !plans.length) plans = findPlans(flat.leaves, 0.5 / unit, 5 / unit);
  // how much furniture each plan holds: the furnished layout of a set of sheets is the one to open
  for (const a of plans) a.furniture = 0;
  flat.leaves.forEach((l, i) => { if (cls.leaf[i] !== 'furniture' && cls.leaf[i] !== 'seat') return; const p = l.pts[0]; for (const a of plans) if (p[0] >= a.x0 && p[0] <= a.x1 && p[1] >= a.y0 && p[1] <= a.y1) { a.furniture!++; break; } });
  if (!plans.length && flat.leaves.length) {
    const xs = flat.leaves.flatMap(l => l.pts.map(p => p[0])).sort((a, b) => a - b), ys = flat.leaves.flatMap(l => l.pts.map(p => p[1])).sort((a, b) => a - b);
    const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))))];
    plans = [{ x0: q(xs, 0.005), y0: q(ys, 0.005), x1: q(xs, 0.995), y1: q(ys, 0.995), leaves: flat.leaves.length }];
  }
  cad.plans = plans;
  return cad;
}

/**
 * The plans to offer the customer, six at most, in reading order (top row first, left to right).
 * When the file holds furnished layouts they are the ones offered: its other sheets of the same floor
 * (electrical, ceiling, air-conditioning) are not plans to furnish. A bare plan of another size stays.
 */
export function plansToOffer(plans: PlanArea[]): PlanArea[] {
  const most = Math.max(0, ...plans.map(p => p.furniture ?? 0)), furnished = plans.filter(p => (p.furniture ?? 0) >= Math.max(40, most * 0.15));
  const same = (a: PlanArea, b: PlanArea) => Math.abs((a.x1 - a.x0) - (b.x1 - b.x0)) <= 0.1 * (b.x1 - b.x0) && Math.abs((a.y1 - a.y0) - (b.y1 - b.y0)) <= 0.1 * (b.y1 - b.y0);
  const pool = furnished.length ? [...furnished, ...plans.filter(p => !furnished.includes(p) && !furnished.some(f => same(p, f)))] : plans;
  return pool.slice(0, 6).sort((a, b) => { const ay = (a.y0 + a.y1) / 2, by = (b.y0 + b.y1) / 2; return Math.abs(ay - by) > Math.min(a.y1 - a.y0, b.y1 - b.y0) / 2 ? by - ay : a.x0 - b.x0; });
}

export interface Stroke { pts: Pt[]; closed: boolean; walls: boolean }
/** the line work of one plan, for drawing; `walls` is false for furniture, plants, text and the like */
export function strokesOf(cad: CadDrawing, area: Box): Stroke[] {
  const m = Math.max(area.x1 - area.x0, area.y1 - area.y0) * 0.01, out: Stroke[] = [], cls = classify(cad);
  for (let i = 0; i < cad.flat.leaves.length; i++) {
    const l = cad.flat.leaves[i], b = boxOf(l.pts);
    if (b.x1 < area.x0 - m || b.x0 > area.x1 + m || b.y1 < area.y0 - m || b.y0 > area.y1 + m) continue;
    const c = cls.leaf[i]; out.push({ pts: l.pts, closed: l.closed, walls: c === 'wall' || c === 'door' || (c === 'unknown' && !NOT_WALLS.test(l.layer)) });
  }
  return out;
}

/** a piece of furniture on the plan: metres, x right, z down, r as in Item */
export interface FurnitureDraft { sku: string; x: number; z: number; r: number; src?: string }
/** `alts`: the ways each drawn piece can be furnished, in plan coordinates (the review panel) */
/** `spare`: for a piece matched straight to a product, that product and the piece at its drawn size (see `ImportReport.spare`) */
export interface CadFurniture { items: FurnitureDraft[]; report: ImportReport; alts: Record<string, DrawnAlts>; spare?: Record<string, DrawnAlts> }
/**
 * Where everything drawn as furniture stands, placed or not (lockers are listed and left out), in plan metres:
 * what the room reader needs to know that a room is in use.
 */
export const drawnAt = (f: CadFurniture): { x: number; z: number }[] => [...f.items, ...f.report.boq.filter(l => l.kind === 'tall').flatMap(l => (l.at ?? []).map(([x, z]) => ({ x, z })))];
export interface PlanLabel { text: string; x: number; z: number }

/**
 * Furniture and room labels of one plan, in plan coordinates.
 * `toPlan` maps a drawing point (in drawing units) to plan metres.
 */
export function readPlanContents(cad: CadDrawing, area: Box, catalog: CatalogItem[], toPlan: (x: number, y: number) => [number, number]): { furniture: CadFurniture; labels: PlanLabel[] } {
  const { placed, report } = findFurniture(cad.model, cad.flat, area, cad.unit, catalog, classify(cad));
  // the bill of quantities keeps where each drawn piece stands, in plan metres, for the count per room
  const cm = (v: number) => Math.round(v * 100) / 100;
  for (const l of report.boq) if (l.at) l.at = l.at.map(([x, y]) => { const [px, pz] = toPlan(x / cad.unit, y / cad.unit); return [cm(px), cm(pz)]; });
  const conv = (p: Placed) => {
    const [x, z] = toPlan(p.x / cad.unit, p.y / cad.unit);
    // the drawing's y runs up and the plan's z runs down; a product's front (+z) at drawing angle a is r = a + 90°
    const r = p.front + Math.PI / 2;
    return { sku: p.sku, x, z, r: Math.atan2(Math.sin(r), Math.cos(r)) };
  };
  const items = placed.map(p => ({ ...conv(p), ...(p.src ? { src: p.src } : {}) }));
  const labels = cad.flat.texts
    .filter(t => t.at[0] >= area.x0 && t.at[0] <= area.x1 && t.at[1] >= area.y0 && t.at[1] <= area.y1 && /[a-z]{3}/i.test(t.text) && !NOT_WALLS.test(t.layer.replace(/text|txt|anno/gi, '')))
    .map(t => { const [x, z] = toPlan(t.at[0], t.at[1]); return { text: t.text, x, z }; });
  return { furniture: { items, report, alts: altsIn(report.alts, conv), spare: altsIn(report.spare, conv) }, labels };
}

const DOOR = /door|^d-?\d{3,4}$|^dr-?\d/i;
/** layers that say stairs */
const STAIRS = /strs|stair|\bsteps?\b/i;
/** the hinge of a swing arc from three points on it */
function centreOf(a: Pt, b: Pt, c: Pt): Pt | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1])); if (Math.abs(d) < 1e-9) return null;
  const a2 = a[0] * a[0] + a[1] * a[1], b2 = b[0] * b[0] + b[1] * b[1], c2 = c[0] * c[0] + c[1] * c[1];
  return [(a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d];
}

const pathLen = (p: Pt[]) => { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return s; };

/**
 * Of the lines on layers whose names say nothing, those that are walls: drawn with a thickness (a
 * second line runs beside it, 5 to 30 cm away) and joined, end to end, to a wall we know. A desk on
 * layer 0, a sheet frame or a diagonal across the drawing is none of that.
 */
export function wallLike(maybe: Pt[][], walls: Pt[][], u: number): Pt[][] {
  if (!maybe.length || !walls.length) return [];
  const cell = 0.05 / u, key = (x: number, y: number) => Math.floor(x / cell) * 2097152 + Math.floor(y / cell);
  const draw = (set: Map<number, number>, a: Pt, b: Pt, id: number) => { const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell * 0.5))); for (let s = 0; s <= n; s++) set.set(key(a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n), id); };
  const solid = new Map<number, number>(), loose = new Map<number, number>();
  for (const w of walls) for (let i = 0; i < w.length - 1; i++) draw(solid, w[i], w[i + 1], -1);
  const segs: { a: Pt; b: Pt; path: number }[] = [];
  maybe.forEach((p, k) => { for (let i = 0; i < p.length - 1; i++) if (Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) * u >= 0.3) segs.push({ a: p[i], b: p[i + 1], path: k }); });
  segs.forEach((s, i) => draw(loose, s.a, s.b, i));
  // a partner line beside it, on one side, at two of three points along it
  const paired = segs.map((s, i) => {
    const l = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), nx = -(s.b[1] - s.a[1]) / l, ny = (s.b[0] - s.a[0]) / l;
    for (const sgn of [1, -1]) {
      let hits = 0;
      for (const f of [0.25, 0.5, 0.75]) {
        const x = s.a[0] + (s.b[0] - s.a[0]) * f, y = s.a[1] + (s.b[1] - s.a[1]) * f;
        for (let d = 2; d <= 6; d++) {
          const k = key(x + nx * d * cell * sgn, y + ny * d * cell * sgn), o = loose.get(k);
          // the partner runs the same way: a line crossing at right angles is not one
          const beside = o !== undefined && o !== i && Math.abs((segs[o].b[0] - segs[o].a[0]) * nx + (segs[o].b[1] - segs[o].a[1]) * ny) < 0.2 * Math.hypot(segs[o].b[0] - segs[o].a[0], segs[o].b[1] - segs[o].a[1]);
          if (solid.has(k) || beside) { hits++; break; }
        }
      }
      if (hits >= 2) return true;
    }
    return false;
  });
  // joined to a known wall, directly or through other such lines
  const touches = (p: Pt, set: Map<number, number>, self: number): number[] => { const out: number[] = []; for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) { const v = set.get(key(p[0] + dx * cell, p[1] + dy * cell)); if (v !== undefined && v !== self) out.push(v); } return out; };
  const ok = new Uint8Array(segs.length), queue: number[] = [];
  segs.forEach((s, i) => { if (paired[i] && (touches(s.a, solid, i).length || touches(s.b, solid, i).length)) { ok[i] = 1; queue.push(i); } });
  // the other way round: a line that ends on an accepted one
  const ends = new Map<number, number[]>();
  segs.forEach((s, i) => { if (!paired[i]) return; for (const p of [s.a, s.b]) for (const o of touches(p, loose, i)) (ends.get(o) ?? ends.set(o, []).get(o)!).push(i); });
  while (queue.length) {
    const i = queue.pop()!, s = segs[i];
    for (const o of [...touches(s.a, loose, i), ...touches(s.b, loose, i), ...(ends.get(i) ?? [])]) if (paired[o] && !ok[o]) { ok[o] = 1; queue.push(o); }
  }
  return segs.filter((_, i) => ok[i]).map(s => [s.a, s.b]);
}

/**
 * Rooms and doors read from the CAD line work itself (no AI), as an unregularised plan in plan
 * coordinates; null when the drawing's walls do not enclose rooms well enough to trust.
 */
export function readRooms(cad: CadDrawing, area: Box, toPlan: (x: number, y: number) => [number, number], furniture?: { x: number; z: number }[], shell = false): Plan | null {
  const u = cad.unit, m = Math.max(area.x1 - area.x0, area.y1 - area.y0) * 0.01;
  const near = (p: Pt) => p[0] >= area.x0 - m && p[0] <= area.x1 + m && p[1] >= area.y0 - m && p[1] <= area.y1 + m;
  const cls = classify(cad), { leaves } = cad.flat;
  const doorRef = cad.flat.refs.map((r, i) => cls.ref[i] === 'door' || DOOR.test(r.name));
  const walls: Pt[][] = [], maybe: Pt[][] = [], loose: Box[] = [], arcs = new Map<number, { c: Pt; p0: Pt; p1: Pt; r: number }[]>();
  for (let n = 0; n < leaves.length; n++) {
    const l = leaves[n], c = cls.leaf[n];
    if (!near(l.pts[0])) continue;
    const isDoor = l.ref >= 0 && doorRef[l.ref];
    if (l.src.type === 'ARC' && (isDoor || c === 'door' || (l.ref < 0 && !NEVER_WALL.has(c)))) {
      // a door swing: a quarter circle the width of a door
      const p0 = l.pts[0], p1 = l.pts[l.pts.length - 1], c = centreOf(p0, l.pts[l.pts.length >> 1], p1);
      const r = c ? Math.hypot(p0[0] - c[0], p0[1] - c[1]) * u : 0, chord = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * u, sweep = r ? 2 * Math.asin(Math.min(1, chord / (2 * r))) : 0;
      if (c && r >= 0.5 && r <= 1.4 && sweep > 0.85 && sweep < 1.8) { const k = isDoor ? l.ref : -1 - arcs.size; (arcs.get(k) ?? arcs.set(k, []).get(k)!).push({ c, p0, p1, r }); continue; }
    }
    // only what the drawing says is wall makes a room: furniture, fittings, finishes and notes never do
    if (c === 'door' && l.ref < 0) loose.push(boxOf(l.pts));
    if (isDoor || NEVER_WALL.has(c)) continue;
    if (c === 'wall') walls.push(l.pts); else if (!NOT_WALLS.test(l.layer)) maybe.push(l.pts);
  }
  // lines on a layer whose name says nothing: all of them when the drawing names no walls at all,
  // otherwise only those drawn like a wall and joined to one
  const known = walls.reduce((s, w) => s + pathLen(w), 0) * u;
  walls.push(...(known < 20 ? maybe : wallLike(maybe, walls, u)));
  if (shell) {
    // a fit-out drawing with no building round it: a boundary round everything drawn stands in for the outer walls
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }, g = 0.12 / u;
    const take = (p: Pt) => { if (!near(p)) return; if (p[0] < b.x0) b.x0 = p[0]; if (p[0] > b.x1) b.x1 = p[0]; if (p[1] < b.y0) b.y0 = p[1]; if (p[1] > b.y1) b.y1 = p[1]; };
    for (const w of walls) w.forEach(take);
    leaves.forEach((l, n) => { const c = cls.leaf[n]; if (c === 'door' || c === 'furniture' || c === 'seat') l.pts.forEach(take); });
    if (!(b.x1 > b.x0 && b.y1 > b.y0)) return null;
    walls.push([[b.x0 - g, b.y0 - g], [b.x1 + g, b.y0 - g], [b.x1 + g, b.y1 + g], [b.x0 - g, b.y1 + g], [b.x0 - g, b.y0 - g]]);
  }
  const doors: DoorHint[] = [], boxes = new Map<string, Box | null>();
  cad.flat.refs.forEach((r, i) => {
    if (!doorRef[i]) return;
    const glass = /glass|glaz/i.test(r.name) || /glass|glaz/i.test(r.layer), list = arcs.get(i);
    if (list?.length) {
      // one swing per leaf: arcs round the same hinge are one leaf drawn with thickness
      const leafs: typeof list = [];
      for (const a of [...list].sort((x, y) => y.r - x.r)) if (!leafs.some(b => Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) * u < 0.12)) leafs.push(a);
      for (const a of leafs) doors.push({ box: null, arc: a, glass });
    } else {
      const b = blockBox(cad.model, r.name, boxes); if (!b) return;
      const box = ([[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]] as Pt[]).map(p => apply(r.xf, p));
      if (near(box[0])) doors.push({ box, arc: null, glass });
    }
  });
  for (const [k, list] of arcs) if (k < 0) for (const a of list) doors.push({ box: null, arc: a, glass: false });
  // a door drawn as plain lines on a door layer (a sliding door, a leaf shown shut): the lines that
  // touch are one door, and its box closes the opening, unless a swing already stands there
  {
    const g = 0.12 / u, of = loose.map((_, i) => i), top = (i: number): number => of[i] === i ? i : (of[i] = top(of[i]));
    const order = loose.map((_, i) => i).sort((a, b) => loose[a].x0 - loose[b].x0);
    for (let a = 0; a < order.length; a++) for (let b = a + 1; b < order.length; b++) {
      const p = loose[order[a]], q = loose[order[b]]; if (q.x0 > p.x1 + g) break;
      if (q.y0 <= p.y1 + g && q.y1 >= p.y0 - g) of[top(order[a])] = top(order[b]);
    }
    const groups = new Map<number, Box>();
    loose.forEach((b, i) => { const k = top(i), e = groups.get(k); if (!e) groups.set(k, { ...b }); else { e.x0 = Math.min(e.x0, b.x0); e.y0 = Math.min(e.y0, b.y0); e.x1 = Math.max(e.x1, b.x1); e.y1 = Math.max(e.y1, b.y1); } });
    const swings = doors.filter(d => d.arc).map(d => d.arc!.c);
    for (const b of groups.values()) {
      const w = (b.x1 - b.x0) * u, h = (b.y1 - b.y0) * u;
      if (Math.max(w, h) < 0.55 || Math.max(w, h) > 2.6 || Math.min(w, h) > 1.4) continue;
      if (swings.some(c => c[0] >= b.x0 - g * 2 && c[0] <= b.x1 + g * 2 && c[1] >= b.y0 - g * 2 && c[1] <= b.y1 + g * 2)) continue;
      doors.push({ box: [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]], arc: null, glass: false });
    }
  }
  // with a boundary of our own, the strip outside it must be wide enough to be seen as the outside
  const found = roomsFromCad(walls, doors, shell ? { x0: area.x0 - 2 / u, y0: area.y0 - 2 / u, x1: area.x1 + 2 / u, y1: area.y1 + 2 / u } : area, u);
  if (!found.rooms.length) return null;
  let shafts = 0;
  const rooms: Room[] = found.rooms.map((rects, i) => ({
    id: `r${Date.now().toString(36)}${i}`, name: found.service[i] ? (shafts++ ? `Service area ${shafts}` : 'Service area') : `Room ${i + 1}`, type: found.service[i] ? 'utility' : 'open',
    rects: rects.map(b => { const [x0, z1] = toPlan(b.x0, b.y0), [x1, z0] = toPlan(b.x1, b.y1); return [x0, z0, x1, z1] as Rect; }),
  }));
  const openings: Opening[] = found.openings.map((o, i) => { const [x, z] = toPlan(o.x, o.y); return { id: `o${Date.now().toString(36)}${i}`, kind: o.open ? 'open' : o.glass ? 'glassdoor' : 'door', hz: o.hz, c: o.hz ? z : x, u: o.hz ? x : z, w: Math.min(2.4, Math.max(0.6, o.w * u)) }; });
  // trust it only when the rooms cover a fair part of the drawing and hold the furniture drawn in it
  const total = rooms.reduce((a, r) => a + r.rects.reduce((s, q) => s + (q[2] - q[0]) * (q[3] - q[1]), 0), 0), whole = (area.x1 - area.x0) * (area.y1 - area.y0) * u * u;
  if (total < whole * 0.2) return null;
  if (furniture?.length) { const inside = furniture.filter(f => rooms.some(r => r.rects.some(q => f.x > q[0] && f.x < q[2] && f.z > q[1] && f.z < q[3]))).length; if (inside < furniture.length * 0.7) return null; }

  /* what the rooms are, told from what stands in them */
  const size = (r: Room) => r.rects.reduce((s, q) => s + (q[2] - q[0]) * (q[3] - q[1]), 0);
  const roomAt = (x: number, z: number) => rooms.findIndex(r => r.rects.some(q => x > q[0] && x < q[2] && z > q[1] && z < q[3]));
  // toilets and pantries by their fittings: a WC, a urinal or a basin; a sink or a fridge
  const fit = rooms.map(() => ({ toilet: 0, pantry: 0, loose: { toilet: 0, pantry: 0 } }));
  {
    const kinds = cad.flat.refs.map((r, i) => {
      const k = wetKind(r.name) ?? (classOf(r.name) === 'unknown' ? wetKind(cls.refLayer?.[i] ?? r.layer) : null);
      return k && (cls.ref[i] === 'fixture' || cls.ref[i] === 'equipment' || wetKind(r.name)) ? k : null;
    });
    const box = new Map<number, Box>();
    leaves.forEach((l, n) => {
      if (l.ref < 0) {
        // a fitting drawn straight onto a plumbing layer: a curve (a basin, a bowl) says more than a straight line
        const k = cls.leaf[n] === 'fixture' ? wetKind(l.layer) : null;
        if (k && near(l.pts[0])) { const b = boxOf(l.pts), [x, z] = toPlan((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2), at = roomAt(x, z); if (at >= 0) fit[at].loose[k] += l.src.type !== 'LINE' && l.pts.length >= 8 ? 4 : 1; }
        return;
      }
      if (!kinds[l.ref]) return;
      const b = box.get(l.ref) ?? box.set(l.ref, { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }).get(l.ref)!;
      for (const p of l.pts) { if (p[0] < b.x0) b.x0 = p[0]; if (p[0] > b.x1) b.x1 = p[0]; if (p[1] < b.y0) b.y0 = p[1]; if (p[1] > b.y1) b.y1 = p[1]; }
    });
    for (const [i, b] of box) {
      if (Math.max(b.x1 - b.x0, b.y1 - b.y0) * u > 3) continue;
      const [x, z] = toPlan((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2), at = roomAt(x, z); if (at >= 0) fit[at][kinds[i]!]++;
    }
  }
  const count = { Toilet: 0, Pantry: 0, Stairs: 0, Shaft: 0 };
  const call = (r: Room, name: keyof typeof count, type: Room['type']) => { r.name = count[name]++ ? `${name} ${count[name]}` : name; r.type = type; };
  // how many pieces of furniture stand in each room
  const pieces = rooms.map(() => 0);
  for (const f of furniture ?? []) { const at = roomAt(f.x, f.z); if (at >= 0) pieces[at]++; }
  rooms.forEach((r, i) => {
    if (found.service[i]) return;
    const f = fit[i], t = f.toilet + (f.loose.toilet >= 4 ? 1 : 0), p = f.pantry + (f.loose.pantry >= 4 ? 1 : 0), m2 = size(r);
    // a room people sit in is never a toilet: a floor drain or a socket on a plumbing layer does not make it one
    if (t && t >= p && pieces[i] < 3 && (m2 <= 45 || t >= m2 / 12)) call(r, 'Toilet', 'utility');
    else if (p && m2 <= 90) call(r, 'Pantry', 'pantry');
  });
  // stairs and shafts, by how they are drawn: a flight of treads, or a box with a cross through it
  {
    const cand = rooms.map((r, i) => !found.service[i] && r.type === 'open' && !pieces[i] && size(r) <= 60);
    const treads = rooms.map(() => [[], []] as { c: number; a0: number; a1: number }[][]), diag = rooms.map(() => [] as [number, number, number, number][]);
    if (cand.some(Boolean)) leaves.forEach((l, n) => {
      const c = cls.leaf[n], named = STAIRS.test(l.layer);
      // treads are drawn on all sorts of layers; floor patterns, ceilings and furniture are not treads
      if (!near(l.pts[0]) || (!named && c !== 'note' && c !== 'unknown' && c !== 'finish' && c !== 'wall')) return;
      const pts = l.closed ? [...l.pts, l.pts[0]] : l.pts;
      for (let k = 0; k < pts.length - 1; k++) {
        const [x0, z0] = toPlan(pts[k][0], pts[k][1]), [x1, z1] = toPlan(pts[k + 1][0], pts[k + 1][1]), dx = Math.abs(x1 - x0), dz = Math.abs(z1 - z0), len = Math.hypot(dx, dz);
        if (len < 0.7) continue;
        const at = roomAt((x0 + x1) / 2, (z0 + z1) / 2); if (at < 0 || !cand[at]) continue;
        if (Math.min(dx, dz) > 0.5) diag[at].push([x0, z0, x1, z1]);
        else if (len <= 2.6 && Math.min(dx, dz) < 0.03 && (named || c === 'note' || c === 'unknown')) treads[at][dx > dz ? 0 : 1].push(dx > dz ? { c: (z0 + z1) / 2, a0: Math.min(x0, x1), a1: Math.max(x0, x1) } : { c: (x0 + x1) / 2, a0: Math.min(z0, z1), a1: Math.max(z0, z1) });
      }
    });
    rooms.forEach((r, i) => {
      if (!cand[i]) return;
      // a flight: eight or more lines side by side, a step apart (0.2 to 0.4 m), all the same distance
      const flight = treads[i].some(list => {
        // two flights side by side put two lines on each level: a level is every line at one distance
        const levels: { c: number; spans: [number, number][] }[] = [];
        for (const t of [...list].sort((a, b) => a.c - b.c)) { const last = levels[levels.length - 1]; if (last && t.c - last.c < 0.05) last.spans.push([t.a0, t.a1]); else levels.push({ c: t.c, spans: [[t.a0, t.a1]] }); }
        let run = 1, step = 0;
        for (let k = 1; k < levels.length; k++) {
          const gap = levels[k].c - levels[k - 1].c, lap = levels[k].spans.some(p => levels[k - 1].spans.some(q => Math.min(p[1], q[1]) - Math.max(p[0], q[0]) >= 0.5));
          if (gap >= 0.2 && gap <= 0.4 && lap && (run === 1 || Math.abs(gap - step) <= 0.04)) { if (run === 1) step = gap; if (++run >= 8) return true; } else run = 1;
        }
        return false;
      });
      if (flight && size(r) >= 4) { call(r, 'Stairs', 'utility'); return; }
      // a cross: two lines from corner to corner of a small room
      if (size(r) > 15) return;
      const x0 = Math.min(...r.rects.map(q => q[0])), x1 = Math.max(...r.rects.map(q => q[2])), z0 = Math.min(...r.rects.map(q => q[1])), z1 = Math.max(...r.rects.map(q => q[3])), across = Math.hypot(x1 - x0, z1 - z0);
      const long = diag[i].filter(d => Math.hypot(d[2] - d[0], d[3] - d[1]) >= across * 0.6);
      if (long.some(d => (d[2] - d[0]) * (d[3] - d[1]) > 0) && long.some(d => (d[2] - d[0]) * (d[3] - d[1]) < 0)) call(r, 'Shaft', 'utility');
    });
  }
  /** does this opening sit on an edge of the room? */
  const onEdge = (r: Room) => (o: Opening) => r.rects.some(q => o.hz
    ? (Math.abs(o.c - q[1]) <= 0.25 || Math.abs(o.c - q[3]) <= 0.25) && o.u >= q[0] - 0.1 && o.u <= q[2] + 0.1
    : (Math.abs(o.c - q[0]) <= 0.25 || Math.abs(o.c - q[2]) <= 0.25) && o.u >= q[1] - 0.1 && o.u <= q[3] + 0.1);
  // a space under 1.5 m² that nothing names and no door opens onto is a duct, a riser or a cupboard: not a room to furnish
  rooms.forEach((r, i) => { if (!found.service[i] && r.type === 'open' && !pieces[i] && size(r) < 1.5 && !openings.some(onEdge(r))) { r.name = shafts++ ? `Service area ${shafts}` : 'Service area'; r.type = 'utility'; } });
  // a closed box nobody can walk into, with nothing in it, is a shaft or a duct: the drawing has doors, and this has none
  if (openings.length >= 3) rooms.forEach((r, i) => {
    if (found.service[i] || r.type !== 'open' || size(r) > 30 || furniture?.some(f => roomAt(f.x, f.z) === i)) return;
    if (openings.some(onEdge(r))) return;
    r.name = shafts++ ? `Service area ${shafts}` : 'Service area'; r.type = 'utility';
  });
  const columns = readColumns(cad, area, toPlan).filter(c => rooms.some(r => r.rects.some(q => c.x + c.w / 2 > q[0] - 0.3 && c.x - c.w / 2 < q[2] + 0.3 && c.z + c.d / 2 > q[1] - 0.3 && c.z - c.d / 2 < q[3] + 0.3)));
  return { height: 2.9, rooms, openings, ...(columns.length ? { columns } : {}) };
}

/**
 * The building's columns: what is drawn on a column layer (or as a column block), each outline with
 * the lines that touch it as one pillar. A casing drawn round a steel section is part of the same
 * pillar. Something longer than 1.6 m on such a layer is a wall, and the rooms already have it.
 */
export function readColumns(cad: CadDrawing, area: Box, toPlan: (x: number, y: number) => [number, number]): Column[] {
  const u = cad.unit, m = Math.max(area.x1 - area.x0, area.y1 - area.y0) * 0.01, boxes: Box[] = [];
  cad.flat.leaves.forEach(l => {
    if (!isColumn(l.layer) && !(l.ref >= 0 && isColumn(cad.flat.refs[l.ref].name))) return;
    const b = boxOf(l.pts); if (b.x1 < area.x0 - m || b.x0 > area.x1 + m || b.y1 < area.y0 - m || b.y0 > area.y1 + m) return;
    if (Math.max(b.x1 - b.x0, b.y1 - b.y0) * u <= 1.6) boxes.push(b);
  });
  // boxes that touch are one column
  const g = 0.04 / u, of = boxes.map((_, i) => i), top = (i: number): number => of[i] === i ? i : (of[i] = top(of[i]));
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a].x0 - boxes[b].x0);
  for (let a = 0; a < order.length; a++) for (let b = a + 1; b < order.length; b++) {
    const p = boxes[order[a]], q = boxes[order[b]]; if (q.x0 > p.x1 + g) break;
    if (q.y0 <= p.y1 + g && q.y1 >= p.y0 - g) of[top(order[a])] = top(order[b]);
  }
  const groups = new Map<number, Box>();
  boxes.forEach((b, i) => { const k = top(i), e = groups.get(k); if (!e) groups.set(k, { ...b }); else { e.x0 = Math.min(e.x0, b.x0); e.y0 = Math.min(e.y0, b.y0); e.x1 = Math.max(e.x1, b.x1); e.y1 = Math.max(e.y1, b.y1); } });
  const out: Column[] = [], cm = (v: number) => Math.round(v * 100) / 100;
  for (const b of groups.values()) {
    const w = (b.x1 - b.x0) * u, d = (b.y1 - b.y0) * u; if (Math.min(w, d) < 0.15 || Math.max(w, d) > 1.6) continue;
    const [x0, z1] = toPlan(b.x0, b.y0), [x1, z0] = toPlan(b.x1, b.y1);
    out.push({ id: `c${out.length}`, x: cm((x0 + x1) / 2), z: cm((z0 + z1) / 2), w: cm(x1 - x0), d: cm(z1 - z0) });
  }
  return out;
}

/** The glass drawn in the walls of one plan (glazing, windows, glass partitions), as straight lines in plan metres. See `withGlass`. */
export function readGlass(cad: CadDrawing, area: Box, toPlan: (x: number, y: number) => [number, number]): GlassLine[] {
  const m = Math.max(area.x1 - area.x0, area.y1 - area.y0) * 0.01, cls = classify(cad), out: GlassLine[] = [];
  cad.flat.leaves.forEach((l, n) => {
    if (cls.leaf[n] !== 'wall' || !(isGlass(l.layer) || (l.ref >= 0 && isGlass(cad.flat.refs[l.ref].name)))) return;
    const p = l.pts[0]; if (p[0] < area.x0 - m || p[0] > area.x1 + m || p[1] < area.y0 - m || p[1] > area.y1 + m) return;
    const pts = l.closed ? [...l.pts, l.pts[0]] : l.pts;
    for (let k = 0; k < pts.length - 1; k++) {
      const [x0, z0] = toPlan(pts[k][0], pts[k][1]), [x1, z1] = toPlan(pts[k + 1][0], pts[k + 1][1]), dx = Math.abs(x1 - x0), dz = Math.abs(z1 - z0);
      // along the plan's axes, like the walls it sits in; shorter than 0.25 m is a frame or a mullion
      if (Math.max(dx, dz) < 0.25 || Math.min(dx, dz) > 0.04) continue;
      out.push(dx > dz ? { hz: true, c: (z0 + z1) / 2, a0: Math.min(x0, x1), a1: Math.max(x0, x1) } : { hz: false, c: (x0 + x1) / 2, a0: Math.min(z0, z1), a1: Math.max(z0, z1) });
    }
  });
  return out;
}

/**
 * The rooms of a plan. A fit-out drawing often shows only the partitions, with no building round
 * them: then nothing is enclosed, and the rooms are read again inside a boundary drawn round the
 * line work (`shell`), which the customer is told about.
 */
export function readRoomsOrShell(cad: CadDrawing, area: Box, toPlan: (x: number, y: number) => [number, number], furniture?: { x: number; z: number }[]): { plan: Plan; shell: boolean } | null {
  const plan = readRooms(cad, area, toPlan, furniture);
  if (plan) return { plan, shell: false };
  const boxed = readRooms(cad, area, toPlan, furniture, true);
  // only when the partitions do divide it: one big room says nothing the customer could not draw faster
  return boxed && boxed.rooms.length >= 2 ? { plan: boxed, shell: true } : null;
}
