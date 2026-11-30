import { OPENING_KINDS, uid, type Opening, type OpeningKind, type Plan, type Rect, type Room, type RoomType } from './types.ts';
import { deriveWalls, nearestWall } from './walls.ts';

const GRID = 0.05;
export const snapTo = (v: number, g = GRID) => Math.round(Math.round(v / g) * g * 1000) / 1000;

/** Pull nearly-equal coordinates onto one line so that neighbouring rooms share a wall. */
function cluster(values: number[], tol: number): (v: number) => number {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const v of sorted) {
    const g = groups[groups.length - 1];
    if (g && v - g[g.length - 1] <= tol) g.push(v); else groups.push([v]);
  }
  const map = new Map<number, number>();
  for (const g of groups) { const m = snapTo(g.reduce((a, b) => a + b, 0) / g.length); for (const v of g) map.set(v, m); }
  return v => map.get(v) ?? snapTo(v);
}

/**
 * Clean up a detected or hand-drawn plan: align edges that are within `tol` of each other,
 * snap to a 5 cm grid, drop degenerate rectangles and move the plan so it starts at (0, 0).
 */
export function regularize(plan: Plan, tol = 0.18, recentre = true): Plan {
  const xs: number[] = [], zs: number[] = [];
  for (const r of plan.rooms) for (const q of r.rects) { xs.push(q[0], q[2]); zs.push(q[1], q[3]); }
  const fx = cluster(xs, tol), fz = cluster(zs, tol);
  let rooms: Room[] = plan.rooms.map(r => ({
    ...r,
    rects: r.rects
      .map(q => [fx(Math.min(q[0], q[2])), fz(Math.min(q[1], q[3])), fx(Math.max(q[0], q[2])), fz(Math.max(q[1], q[3]))] as Rect)
      .filter(q => q[2] - q[0] >= 0.6 && q[3] - q[1] >= 0.6),
  })).filter(r => r.rects.length);
  let openings = plan.openings.map(o => ({ ...o }));
  if (recentre && rooms.length) {
    const mx = Math.min(...rooms.flatMap(r => r.rects.map(q => q[0]))), mz = Math.min(...rooms.flatMap(r => r.rects.map(q => q[1])));
    if (Math.abs(mx) > 1e-6 || Math.abs(mz) > 1e-6) {
      rooms = rooms.map(r => ({ ...r, rects: r.rects.map(q => [snapTo(q[0] - mx), snapTo(q[1] - mz), snapTo(q[2] - mx), snapTo(q[3] - mz)] as Rect) }));
      openings = openings.map(o => ({ ...o, c: o.c - (o.hz ? mz : mx), u: o.u - (o.hz ? mx : mz) }));
    }
  }
  const out: Plan = { height: plan.height, rooms, openings: [] };
  // re-seat every opening on the nearest wall of the cleaned plan
  const segs = deriveWalls(out);
  for (const o of openings) {
    const x = o.hz ? o.u : o.c, z = o.hz ? o.c : o.u;
    const hit = nearestWall(segs.filter(s => s.hz === o.hz), x, z, 0.8) ?? nearestWall(segs, x, z, 0.5);
    if (!hit) continue;
    out.openings.push({ ...o, hz: hit.seg.hz, c: hit.seg.c, u: snapTo(hit.u), w: snapTo(Math.max(0.6, o.w)) });
  }
  return out;
}

export function scalePlan(plan: Plan, f: number): Plan {
  return {
    height: plan.height,
    rooms: plan.rooms.map(r => ({ ...r, rects: r.rects.map(q => q.map(v => v * f) as Rect) })),
    openings: plan.openings.map(o => ({ ...o, c: o.c * f, u: o.u * f, w: o.kind === 'door' || o.kind === 'glassdoor' ? o.w : o.w * f })),
  };
}

/** What the plan reader (api/parse-plan) returns. Coordinates are 0–1000 across the image, on both axes. */
export interface DetectedPlan {
  image_width_m: number;
  scale_basis: string;
  scale_confidence: 'high' | 'medium' | 'low';
  rooms: { name: string; type: RoomType; rects: { x0: number; y0: number; x1: number; y1: number }[] }[];
  openings: { kind: OpeningKind; x: number; y: number; width: number; orientation: 'horizontal' | 'vertical' }[];
  notes: string;
}

/** Convert the reader's image-space answer to a metric plan. `widthM` overrides the model's own scale (used for DXF). */
export function detectedToPlan(d: DetectedPlan, imgW: number, imgH: number, widthM?: number): { plan: Plan; widthM: number } {
  const W = widthM && widthM > 0 ? widthM : Math.min(400, Math.max(3, d.image_width_m || 20));
  const H = W * imgH / imgW;
  const X = (v: number) => (v / 1000) * W, Z = (v: number) => (v / 1000) * H;
  const rooms: Room[] = d.rooms.map(r => ({
    id: uid('r'), name: r.name.slice(0, 40) || 'Room', type: r.type,
    rects: r.rects.map(q => [X(q.x0), Z(q.y0), X(q.x1), Z(q.y1)] as Rect),
  }));
  const openings: Opening[] = d.openings.map(o => {
    const hz = o.orientation === 'horizontal';
    const w = (o.width / 1000) * (hz ? W : H);
    const def = OPENING_KINDS[o.kind].width;
    return { id: uid('o'), kind: o.kind, hz, c: hz ? Z(o.y) : X(o.x), u: hz ? X(o.x) : Z(o.y), w: w > 0.5 && w < 12 ? w : def };
  });
  return { plan: regularize({ height: 2.9, rooms, openings }), widthM: W };
}

/** A ready-made office used for the "try a sample" path and as a visual reference. */
export function samplePlan(): Plan {
  const rooms: Room[] = [
    { id: 'rec', name: 'Reception', type: 'reception', rects: [[0, 0, 6, 4.5]] },
    { id: 'open', name: 'Open office', type: 'open', rects: [[6, 0, 20, 8.5]] },
    { id: 'conf', name: 'Conference room', type: 'conference', rects: [[0, 4.5, 6, 9.5]] },
    { id: 'cab1', name: 'Director cabin', type: 'cabin', rects: [[0, 9.5, 4.5, 14]] },
    { id: 'meet', name: 'Meeting room', type: 'meeting', rects: [[4.5, 9.5, 8.5, 14]] },
    { id: 'corr', name: 'Corridor', type: 'corridor', rects: [[6, 8.5, 20, 9.5], [8.5, 9.5, 10, 14]] },
    { id: 'lounge', name: 'Breakout lounge', type: 'lounge', rects: [[10, 9.5, 15.5, 14]] },
    { id: 'pantry', name: 'Pantry', type: 'pantry', rects: [[15.5, 9.5, 20, 14]] },
  ];
  const o = (kind: OpeningKind, hz: boolean, c: number, u: number, w: number): Opening => ({ id: uid('o'), kind, hz, c, u, w });
  const openings: Opening[] = [
    o('glassdoor', true, 0, 3, 1.6),
    o('window', true, 0, 9, 2.2), o('window', true, 0, 13, 2.2), o('window', true, 0, 17, 2.2),
    o('window', false, 20, 2.5, 2.2), o('window', false, 20, 6, 2.2), o('window', false, 20, 11.8, 2.2),
    o('window', false, 0, 7, 2.4), o('window', false, 0, 11.8, 2),
    o('glazing', false, 6, 2.2, 3), o('door', true, 4.5, 4.9, 0.9),
    o('glazing', false, 6, 7, 2.2),
    o('door', false, 6, 8.95, 0.9),
    o('door', true, 9.5, 5.4, 0.9), o('glazing', true, 9.5, 7.2, 1.6),
    o('door', false, 4.5, 10.3, 0.9), o('door', false, 8.5, 10.6, 0.9),
    o('glazing', true, 9.5, 12.8, 3.6), o('door', false, 10, 13, 0.9), o('door', true, 9.5, 16.4, 0.9),
    o('window', true, 14, 12.7, 2.4), o('window', true, 14, 2.2, 2), o('window', true, 14, 6.5, 2),
  ];
  return { height: 2.9, rooms, openings };
}
