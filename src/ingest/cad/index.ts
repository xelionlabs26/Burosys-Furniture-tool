import { parseDxf, type CadModel, type Pt } from './dxf.ts';
import type { DrawnAlts, Opening, Plan, Rect, Room } from '../../model/types.ts';
import { altsIn, type Placed } from '../place.ts';
import { apply, blockBox, boxOf, declaredUnit, flatten, type Box, type Flat } from './geom.ts';
import { roomsFromCad, type DoorHint } from './rooms.ts';
import { findFurniture, type CatalogItem, type ImportReport } from './furniture.ts';
import { findPlans, type PlanArea } from './plans.ts';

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
  let plans = findPlans(flat.leaves, 0.5 / unit, 5 / unit);
  if (!plans.length && flat.leaves.length) {
    const xs = flat.leaves.flatMap(l => l.pts.map(p => p[0])).sort((a, b) => a - b), ys = flat.leaves.flatMap(l => l.pts.map(p => p[1])).sort((a, b) => a - b);
    const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))))];
    plans = [{ x0: q(xs, 0.005), y0: q(ys, 0.005), x1: q(xs, 0.995), y1: q(ys, 0.995), leaves: flat.leaves.length }];
  }
  return { model, flat, unit, unitFrom, plans };
}

export interface Stroke { pts: Pt[]; closed: boolean; walls: boolean }
/** the line work of one plan, for drawing; `walls` is false for furniture, plants, text and the like */
export function strokesOf(cad: CadDrawing, area: Box): Stroke[] {
  const m = Math.max(area.x1 - area.x0, area.y1 - area.y0) * 0.01, out: Stroke[] = [];
  for (const l of cad.flat.leaves) {
    const b = boxOf(l.pts);
    if (b.x1 < area.x0 - m || b.x0 > area.x1 + m || b.y1 < area.y0 - m || b.y0 > area.y1 + m) continue;
    out.push({ pts: l.pts, closed: l.closed, walls: !NOT_WALLS.test(l.layer) });
  }
  return out;
}

/** a piece of furniture on the plan: metres, x right, z down, r as in Item */
export interface FurnitureDraft { sku: string; x: number; z: number; r: number; src?: string }
/** `alts`: the ways each drawn piece can be furnished, in plan coordinates (the review panel) */
export interface CadFurniture { items: FurnitureDraft[]; report: ImportReport; alts: Record<string, DrawnAlts> }
export interface PlanLabel { text: string; x: number; z: number }

/**
 * Furniture and room labels of one plan, in plan coordinates.
 * `toPlan` maps a drawing point (in drawing units) to plan metres.
 */
export function readPlanContents(cad: CadDrawing, area: Box, catalog: CatalogItem[], toPlan: (x: number, y: number) => [number, number]): { furniture: CadFurniture; labels: PlanLabel[] } {
  const { placed, report } = findFurniture(cad.model, cad.flat, area, cad.unit, catalog);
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
  return { furniture: { items, report, alts: altsIn(report.alts, conv) }, labels };
}

const DOOR = /door|^d-?\d{3,4}$|^dr-?\d/i;
/** the hinge of a swing arc from three points on it */
function centreOf(a: Pt, b: Pt, c: Pt): Pt | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1])); if (Math.abs(d) < 1e-9) return null;
  const a2 = a[0] * a[0] + a[1] * a[1], b2 = b[0] * b[0] + b[1] * b[1], c2 = c[0] * c[0] + c[1] * c[1];
  return [(a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d];
}

/**
 * Rooms and doors read from the CAD line work itself (no AI), as an unregularised plan in plan
 * coordinates; null when the drawing's walls do not enclose rooms well enough to trust.
 */
export function readRooms(cad: CadDrawing, area: Box, toPlan: (x: number, y: number) => [number, number], furniture?: FurnitureDraft[]): Plan | null {
  const u = cad.unit, m = Math.max(area.x1 - area.x0, area.y1 - area.y0) * 0.01;
  const near = (p: Pt) => p[0] >= area.x0 - m && p[0] <= area.x1 + m && p[1] >= area.y0 - m && p[1] <= area.y1 + m;
  const doorRef = cad.flat.refs.map(r => DOOR.test(r.name) || /door/i.test(r.layer));
  const walls: Pt[][] = [], arcs = new Map<number, { c: Pt; p0: Pt; p1: Pt; r: number }[]>();
  for (const l of cad.flat.leaves) {
    if (!near(l.pts[0]) || NOT_WALLS.test(l.layer)) continue;
    const isDoor = l.ref >= 0 && doorRef[l.ref];
    if (l.src.type === 'ARC' && (isDoor || l.ref < 0)) {
      // a door swing: a quarter circle the width of a door
      const p0 = l.pts[0], p1 = l.pts[l.pts.length - 1], c = centreOf(p0, l.pts[l.pts.length >> 1], p1);
      const r = c ? Math.hypot(p0[0] - c[0], p0[1] - c[1]) * u : 0, chord = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * u, sweep = r ? 2 * Math.asin(Math.min(1, chord / (2 * r))) : 0;
      if (c && r >= 0.5 && r <= 1.4 && sweep > 0.85 && sweep < 1.8) { const k = isDoor ? l.ref : -1 - arcs.size; (arcs.get(k) ?? arcs.set(k, []).get(k)!).push({ c, p0, p1, r }); continue; }
    }
    if (isDoor) continue;
    walls.push(l.pts);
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
  const found = roomsFromCad(walls, doors, area, u);
  if (!found.rooms.length) return null;
  let shafts = 0;
  const rooms: Room[] = found.rooms.map((rects, i) => ({
    id: `r${Date.now().toString(36)}${i}`, name: found.service[i] ? (shafts++ ? `Service area ${shafts}` : 'Service area') : `Room ${i + 1}`, type: found.service[i] ? 'utility' : 'open',
    rects: rects.map(b => { const [x0, z1] = toPlan(b.x0, b.y0), [x1, z0] = toPlan(b.x1, b.y1); return [x0, z0, x1, z1] as Rect; }),
  }));
  const openings: Opening[] = found.openings.map((o, i) => { const [x, z] = toPlan(o.x, o.y); return { id: `o${Date.now().toString(36)}${i}`, kind: o.glass ? 'glassdoor' : 'door', hz: o.hz, c: o.hz ? z : x, u: o.hz ? x : z, w: Math.min(2.4, Math.max(0.6, o.w * u)) }; });
  // trust it only when the rooms cover a fair part of the drawing and hold the furniture drawn in it
  const total = rooms.reduce((a, r) => a + r.rects.reduce((s, q) => s + (q[2] - q[0]) * (q[3] - q[1]), 0), 0), whole = (area.x1 - area.x0) * (area.y1 - area.y0) * u * u;
  if (total < whole * 0.2) return null;
  if (furniture?.length) { const inside = furniture.filter(f => rooms.some(r => r.rects.some(q => f.x > q[0] && f.x < q[2] && f.z > q[1] && f.z < q[3]))).length; if (inside < furniture.length * 0.7) return null; }
  return { height: 2.9, rooms, openings };
}
