import { cablePoints } from '../model/cables.ts';
import type { jsPDF } from 'jspdf';
import { PRODUCT } from '../catalog/products.ts';
import { corners, obb, type Pt } from '../model/obb.ts';
import { ROOM_TYPES, type Design, type Rect } from '../model/types.ts';
import { columnsOf, deriveWalls } from '../model/walls.ts';

/**
 * The furnished plan as a flat drawing: floors, furniture, walls with their doors and windows, cable
 * points and room names. It is a list of plain shapes in metres (x right, z down), so the same list
 * can be painted into the quotation PDF at any size, and tested without a PDF.
 */
export type RGB = [number, number, number];
export type Shape =
  | { k: 'poly'; pts: Pt[]; fill?: RGB; stroke?: RGB; lw?: number }
  | { k: 'line'; pts: Pt[]; stroke: RGB; lw: number }
  | { k: 'circle'; c: Pt; r: number; fill?: RGB; stroke?: RGB; lw?: number }
  /** a room name: drawn only where it fits in `maxW` metres */
  | { k: 'text'; at: Pt; text: string; maxW: number };
export interface PlanDrawing { box: { x0: number; z0: number; x1: number; z1: number }; shapes: Shape[] }

const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const tint = (c: RGB, white: number): RGB => [0, 1, 2].map(i => Math.round(c[i] + (255 - c[i]) * white)) as RGB;
const WALL: RGB = [38, 38, 38], GYPSUM: RGB = [125, 125, 125], GLASS: RGB = [86, 150, 178], DOOR: RGB = [176, 96, 44], WINDOW: RGB = [62, 122, 186], POINT: RGB = [208, 40, 40];
const rect = (x0: number, z0: number, x1: number, z1: number): Pt[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

export function planDrawing(d: Design, opts: { names?: boolean } = {}): PlanDrawing {
  const shapes: Shape[] = [], plan = d.plan;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const r of plan.rooms) for (const q of r.rects) { x0 = Math.min(x0, q[0]); z0 = Math.min(z0, q[1]); x1 = Math.max(x1, q[2]); z1 = Math.max(z1, q[3]); }
  if (!Number.isFinite(x0)) return { box: { x0: 0, z0: 0, x1: 1, z1: 1 }, shapes };

  // floors, tinted by what the room is
  for (const r of plan.rooms) { const fill = tint(hex(ROOM_TYPES[r.type].hue), 0.84); for (const q of r.rects) shapes.push({ k: 'poly', pts: rect(q[0], q[1], q[2], q[3]), fill }); }

  // furniture: rugs, then chairs, then everything else, so a chair pushed under a desk is half hidden as in life
  const pieces = d.items.flatMap(it => { const p = PRODUCT[it.sku]; return p ? [{ it, p }] : []; });
  const order = (p: (typeof pieces)[number]['p']) => ((p as { flat?: boolean }).flat ? 0 : p.tuck ? 1 : 2);
  for (const { it, p } of [...pieces].sort((a, b) => order(a.p) - order(b.p))) {
    const flat = (p as { flat?: boolean }).flat;
    const style = flat ? { stroke: [170, 170, 170] as RGB, lw: 0.1 } : p.tuck ? { fill: [226, 226, 226] as RGB, stroke: [95, 95, 95] as RGB, lw: 0.1 } : { fill: (p.surface ? [255, 255, 255] : [242, 240, 236]) as RGB, stroke: [45, 45, 45] as RGB, lw: 0.15 };
    if (p.round) shapes.push({ k: 'circle', c: [it.x, it.z], r: p.w / 2, ...style });
    else shapes.push({ k: 'poly', pts: corners(obb(it.x, it.z, it.r, p.w, p.d, 0)), ...style });
  }

  // the building's columns, over any furniture drawn across them; the drawing makes room for one that stands just outside a wall
  for (const c of columnsOf(plan)) {
    const a = c.x - c.w / 2, b = c.z - c.d / 2, e = c.x + c.w / 2, f = c.z + c.d / 2;
    shapes.push({ k: 'poly', pts: rect(a, b, e, f), fill: WALL }); x0 = Math.min(x0, a); z0 = Math.min(z0, b); x1 = Math.max(x1, e); z1 = Math.max(z1, f);
  }

  // walls, cut where a door, window or open side is
  for (const s of deriveWalls(plan)) {
    const t = s.kind ? Math.min(s.t, 0.06) : s.t, col = s.kind === 'glass' ? GLASS : s.kind === 'gypsum' ? GYPSUM : WALL, cap = s.kind ? 0 : s.t / 2;
    const run = (a: number, b: number, half: number): Pt[] => (s.hz ? rect(a, s.c - half, b, s.c + half) : rect(s.c - half, a, s.c + half, b));
    let from = s.a0 - cap;
    for (const o of s.ops) { if (o.s > from) shapes.push({ k: 'poly', pts: run(from, o.s, t / 2), fill: col }); from = o.s + o.w; }
    if (s.a1 + cap > from) shapes.push({ k: 'poly', pts: run(from, s.a1 + cap, t / 2), fill: col });
    for (const o of s.ops) {
      const at = (u: number, off: number): Pt => (s.hz ? [u, s.c + off] : [s.c + off, u]);
      if (o.kind === 'door' || o.kind === 'glassdoor') {
        // the leaf stands open at a right angle; the swing side is not stored, so it is drawn to the same side as in the plan editor
        const arc: Pt[] = []; for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI / 2; arc.push(at(o.s + o.w * Math.cos(a), o.w * Math.sin(a))); }
        shapes.push({ k: 'line', pts: [at(o.s, 0), at(o.s, o.w)], stroke: o.kind === 'glassdoor' ? GLASS : DOOR, lw: 0.2 });
        shapes.push({ k: 'line', pts: arc, stroke: o.kind === 'glassdoor' ? GLASS : DOOR, lw: 0.1 });
      } else if (o.kind === 'window' || o.kind === 'glazing') {
        shapes.push({ k: 'poly', pts: run(o.s, o.s + o.w, s.t / 2), fill: [255, 255, 255], stroke: WINDOW, lw: 0.1 });
        shapes.push({ k: 'line', pts: [at(o.s, 0), at(o.s + o.w, 0)], stroke: WINDOW, lw: 0.15 });
      }
    }
  }

  for (const p of cablePoints(d)) shapes.push({ k: 'circle', c: [p.x, p.z], r: 0.11, fill: POINT });

  if (opts.names) for (const r of plan.rooms) {
    if (!r.name.trim()) continue;
    const q = r.rects.reduce<Rect>((a, b) => ((b[2] - b[0]) * (b[3] - b[1]) > (a[2] - a[0]) * (a[3] - a[1]) ? b : a), r.rects[0]);
    shapes.push({ k: 'text', at: [(q[0] + q[2]) / 2, (q[1] + q[3]) / 2], text: r.name.trim(), maxW: (q[2] - q[0]) * 0.92 });
  }
  const m = 0.25;   // room for the outer wall and a door standing open
  return { box: { x0: x0 - m, z0: z0 - m, x1: x1 + m, z1: z1 + m }, shapes };
}

/** how a drawing sits in a box on the page: millimetres per metre, and where its top left corner lands */
export function fitPlan(box: PlanDrawing['box'], x: number, y: number, w: number, h: number): { k: number; ox: number; oy: number; w: number; h: number } {
  const bw = box.x1 - box.x0, bh = box.z1 - box.z0, k = Math.min(w / bw, h / bh);
  return { k, ox: x + (w - bw * k) / 2 - box.x0 * k, oy: y + (h - bh * k) / 2 - box.z0 * k, w: bw * k, h: bh * k };
}

/** paint a plan drawing into the box (x, y, w, h) of a PDF page, in millimetres; returns how it was fitted */
export function paintPlan(doc: jsPDF, dr: PlanDrawing, x: number, y: number, w: number, h: number) {
  const f = fitPlan(dr.box, x, y, w, h), X = (p: Pt) => f.ox + p[0] * f.k, Y = (p: Pt) => f.oy + p[1] * f.k;
  const path = (pts: Pt[], style: string | null, closed: boolean) => doc.lines(pts.slice(1).map((p, i) => [X(p) - X(pts[i]), Y(p) - Y(pts[i])]), X(pts[0]), Y(pts[0]), [1, 1], style, closed);
  const mode = (s: { fill?: RGB; stroke?: RGB; lw?: number }) => {
    if (s.fill) doc.setFillColor(s.fill[0], s.fill[1], s.fill[2]);
    if (s.stroke) { doc.setDrawColor(s.stroke[0], s.stroke[1], s.stroke[2]); doc.setLineWidth(s.lw ?? 0.1); }
    return s.fill && s.stroke ? 'FD' : s.fill ? 'F' : 'S';
  };
  doc.setLineJoin('round'); doc.setLineCap('round');
  for (const s of dr.shapes) {
    if (s.k === 'poly') path(s.pts, mode(s), true);
    else if (s.k === 'line') { doc.setDrawColor(s.stroke[0], s.stroke[1], s.stroke[2]); doc.setLineWidth(s.lw); path(s.pts, 'S', false); }
    else if (s.k === 'circle') doc.circle(X(s.c), Y(s.c), Math.max(s.r * f.k, 0.35), mode(s));
    else {
      // a name is set as large as its room allows, up to 7 pt, and left out when it would be too small to read
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
      const size = Math.min(7, (7 * s.maxW * f.k) / Math.max(doc.getTextWidth(s.text), 0.1));
      if (size < 4) continue;
      // on a white plate, so the name reads over furniture
      doc.setFontSize(size); const tw = doc.getTextWidth(s.text), th = size * 0.3528;
      doc.setFillColor(255, 255, 255); doc.roundedRect(X(s.at) - tw / 2 - 0.7, Y(s.at) - th / 2 - 0.5, tw + 1.4, th + 1, 0.6, 0.6, 'F');
      doc.setTextColor(45); doc.text(s.text, X(s.at), Y(s.at), { align: 'center', baseline: 'middle' });
    }
  }
  doc.setLineJoin('miter'); doc.setLineCap('butt'); doc.setLineWidth(0.2);
  return f;
}

/** a scale bar of a round length (1, 2, 5, 10 … m) about 25 mm long, with its left end at (x, y) */
export function scaleBar(doc: jsPDF, x: number, y: number, mmPerM: number, label: (m: number) => string) {
  const m = [0.5, 1, 2, 5, 10, 20, 50].reduce((a, b) => (Math.abs(b * mmPerM - 25) < Math.abs(a * mmPerM - 25) ? b : a)), len = m * mmPerM;
  doc.setDrawColor(60); doc.setLineWidth(0.25); doc.line(x, y, x + len, y); doc.line(x, y - 1, x, y + 1); doc.line(x + len, y - 1, x + len, y + 1); doc.line(x + len / 2, y - 0.6, x + len / 2, y + 0.6);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(90); doc.text(label(m), x + len + 2, y, { baseline: 'middle' });
  doc.setLineWidth(0.2);
}
