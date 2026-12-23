import { OPENING_KINDS, uid, type Column, type Opening, type OpeningKind, type Plan, type Rect, type Room, type RoomType } from './types.ts';
import type { Footprint } from './placement.ts';
import { deriveWalls, nearestWall, solidRuns } from './walls.ts';

const GRID = 0.05;
export const snapTo = (v: number, g = GRID) => Math.round(Math.round(v / g) * g * 1000) / 1000;

const SPREAD = 0.5;
/** Pull nearly-equal coordinates onto one line so that neighbouring rooms share a wall. */
function cluster(values: number[], tol: number): (v: number) => number {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const v of sorted) {
    const g = groups[groups.length - 1];
    if (g && v - g[g.length - 1] <= tol) g.push(v); else groups.push([v]);
  }
  // a chain of edges each close to the next can run on for metres in a large plan: cut it at its widest gaps, so that
  // no edge is pulled further than the thickness of a wall. The two faces of a 0.3 m wall still meet in the middle
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]; if (g[g.length - 1] - g[0] <= SPREAD || g.length < 3) continue;
    let at = 1; for (let k = 2; k < g.length; k++) if (g[k] - g[k - 1] > g[at] - g[at - 1] + 1e-9) at = k;
    groups.splice(i, 1, g.slice(0, at), g.slice(at)); i--;
  }
  const map = new Map<number, number>();
  for (const g of groups) { const m = snapTo(g.reduce((a, b) => a + b, 0) / g.length); for (const v of g) map.set(v, m); }
  return v => map.get(v) ?? snapTo(v);
}

/**
 * The same for rooms traced from a CAD drawing. There a room's edge is exact: it is the inside face of its wall. So an
 * edge is moved only by what stands at it, never by a room far away across the plan (the plain `cluster` could move an
 * edge a quarter of a metre that way, and a counter drawn against that wall was then pushed into the counter beside it).
 *  - Two rooms that face each other across a wall (up to `WALL_MAX` thick) both come to the middle of that wall, where
 *    the wall between them is built. Furniture drawn against either face then stands clear of it.
 *  - An edge no room faces is an outer wall, or a thick one: it steps out by half the wall we build there, so that the
 *    wall's inside face is the drawn one.
 *  - Edges on one side that are a grid step or two apart, beside each other, are brought into line.
 */
const WALL_MAX = 0.35, IN_LINE = 0.1, STEP_OUT = 0.1;
function alignNear(rooms: Room[], near = 0.6): Room[] {
  const out = rooms.map(r => ({ ...r, rects: r.rects.map(q => [Math.min(q[0], q[2]), Math.min(q[1], q[3]), Math.max(q[0], q[2]), Math.max(q[1], q[3])] as Rect) }));
  for (const k of [0, 1] as const) {
    // the edges across axis k: where each stands, how far it runs along the other axis, and which side its room is on
    const E: { c: number; a0: number; a1: number; q: Rect; at: number; side: 1 | -1 }[] = [];
    for (const r of out) for (const q of r.rects) for (const at of [k, k + 2]) E.push({ c: q[at], a0: q[1 - k], a1: q[3 - k], q, at, side: at === k ? 1 : -1 });
    const pairs: [number, number, number][] = [];
    for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
      const a = E[i], b = E[j], d = Math.abs(a.c - b.c), along = Math.min(a.a1, b.a1) - Math.max(a.a0, b.a0);
      if (d > WALL_MAX + 1e-9) continue;
      // across a wall: the far edge of one room and the near edge of the next, with the wall between them
      const facing = a.side !== b.side && along > 0.2 && (a.side < 0 ? a.c <= b.c + 1e-9 : b.c <= a.c + 1e-9);
      if (facing || (d <= IN_LINE + 1e-9 && along >= -near)) pairs.push([d, i, j]);
    }
    pairs.sort((p, q) => p[0] - q[0]);
    const up = E.map((_, i) => i), lo = E.map(e => e.c), hi = E.map(e => e.c), faced = E.map(() => false);
    const find = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    for (const [, i, j] of pairs) {
      const a = find(i), b = find(j);
      if (a !== b) { const l = Math.min(lo[a], lo[b]), h = Math.max(hi[a], hi[b]); if (h - l > WALL_MAX + 1e-9) continue; up[b] = a; lo[a] = l; hi[a] = h; faced[a] ||= faced[b]; }
      if (E[i].side !== E[j].side) faced[find(i)] = true;
    }
    E.forEach((e, i) => { const g = find(i); e.q[e.at] = snapTo((lo[g] + hi[g]) / 2 - (faced[g] ? 0 : e.side * STEP_OUT)); });
  }
  return out;
}

/** a narrow strip of floor that belongs to the rectangle beside it: the few centimetres in front of a recess, along a column line */
function strip(q: Rect, all: Rect[]): boolean {
  const w = q[2] - q[0], d = q[3] - q[1], tall = d > w; if (Math.min(w, d) < 0.2 || Math.max(w, d) < 0.6) return false;
  const [n0, n1, u0, u1] = tall ? [q[0], q[2], q[1], q[3]] : [q[1], q[3], q[0], q[2]]; let best = 0;
  for (const side of [n0, n1]) {
    let shared = 0;
    for (const o of all) {
      if (o === q || o[2] - o[0] < 0.6 || o[3] - o[1] < 0.6) continue;
      const [m0, m1, v0, v1] = tall ? [o[0], o[2], o[1], o[3]] : [o[1], o[3], o[0], o[2]];
      if (Math.abs((side === n0 ? m1 : m0) - side) < 1e-6 || (m0 < side - 1e-6 && m1 > side + 1e-6)) shared += Math.max(0, Math.min(u1, v1) - Math.max(u0, v0));
    }
    best = Math.max(best, shared);
  }
  return best >= 0.8 * (u1 - u0);
}

/** Rooms traced from a CAD drawing, tidied: their edges are exact, so each is moved only by what stands at it (`alignNear`). */
export const tidyCad = (plan: Plan): Plan => regularize(plan, 0.18, false, true);

/**
 * Clean up a detected or hand-drawn plan: align edges that are within `tol` of each other,
 * snap to a 5 cm grid, drop degenerate rectangles and move the plan so it starts at (0, 0).
 */
export function regularize(plan: Plan, tol = 0.18, recentre = true, exact = false): Plan {
  const xs: number[] = [], zs: number[] = [], from = exact ? alignNear(plan.rooms) : plan.rooms;
  for (const r of plan.rooms) for (const q of r.rects) { xs.push(q[0], q[2]); zs.push(q[1], q[3]); }
  const fx = exact ? (v: number) => v : cluster(xs, tol), fz = exact ? fx : cluster(zs, tol);
  let rooms: Room[] = from.map(r => ({
    ...r,
    rects: r.rects
      .map(q => [fx(Math.min(q[0], q[2])), fz(Math.min(q[1], q[3])), fx(Math.max(q[0], q[2])), fz(Math.max(q[1], q[3]))] as Rect)
      .filter((q, i, all) => (q[2] - q[0] >= 0.6 && q[3] - q[1] >= 0.6) || strip(q, all)),
  })).filter(r => r.rects.length);
  rooms = fillGaps(resolveOverlaps(rooms), 1.5, plan.columns, exact);
  let openings = plan.openings.map(o => ({ ...o })), partitions = (plan.partitions ?? []).map(o => ({ ...o })), columns = (plan.columns ?? []).map(c => ({ ...c }));
  if (recentre && rooms.length) {
    const mx = Math.min(...rooms.flatMap(r => r.rects.map(q => q[0]))), mz = Math.min(...rooms.flatMap(r => r.rects.map(q => q[1])));
    if (Math.abs(mx) > 1e-6 || Math.abs(mz) > 1e-6) {
      rooms = rooms.map(r => ({ ...r, rects: r.rects.map(q => [snapTo(q[0] - mx), snapTo(q[1] - mz), snapTo(q[2] - mx), snapTo(q[3] - mz)] as Rect) }));
      openings = openings.map(o => ({ ...o, c: o.c - (o.hz ? mz : mx), u: o.u - (o.hz ? mx : mz) }));
      partitions = partitions.map(o => ({ ...o, c: o.c - (o.hz ? mz : mx), u: o.u - (o.hz ? mx : mz) }));
      columns = columns.map(c => ({ ...c, x: c.x - mx, z: c.z - mz }));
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
  // partitions stay on the wall they were pinned to
  for (const p of partitions) {
    const hit = nearestWall(segs.filter(s => s.hz === p.hz), p.hz ? p.u : p.c, p.hz ? p.c : p.u, 0.5);
    if (hit) (out.partitions ??= []).push({ ...p, c: hit.seg.c, u: hit.u });
  }
  // columns stand where the building has them: they move with the rooms and are not snapped to anything
  if (columns.length) out.columns = columns;
  return out;
}

/** q minus h, as up to four rectangles */
function rectMinus(q: Rect, h: Rect): Rect[] {
  if (h[0] >= q[2] - 1e-6 || h[2] <= q[0] + 1e-6 || h[1] >= q[3] - 1e-6 || h[3] <= q[1] + 1e-6) return [q];
  const o: Rect[] = [], z0 = Math.max(q[1], h[1]), z1 = Math.min(q[3], h[3]);
  if (h[1] > q[1]) o.push([q[0], q[1], q[2], h[1]]);
  if (h[3] < q[3]) o.push([q[0], h[3], q[2], q[3]]);
  if (h[0] > q[0]) o.push([q[0], z0, h[0], z1]);
  if (h[2] < q[2]) o.push([h[2], z0, q[2], z1]);
  return o;
}

/**
 * Rooms may not overlap. Where they do, corridors give way first, then larger rooms give way to
 * smaller ones (a reading error usually lets a big space spill into a small one). Slivers are dropped.
 */
export function resolveOverlaps(rooms: Room[]): Room[] {
  const area = (r: Room) => r.rects.reduce((s, q) => s + (q[2] - q[0]) * (q[3] - q[1]), 0);
  const order = [...rooms].sort((p, q) => (p.type === 'corridor' ? 1 : 0) - (q.type === 'corridor' ? 1 : 0) || area(p) - area(q));
  const kept: Room[] = [];
  for (const r of order) {
    let rects = r.rects;
    for (const k of kept) for (const h of k.rects) rects = rects.flatMap(q => rectMinus(q, h));
    rects = rects.filter(q => q[2] - q[0] >= 0.3 && q[3] - q[1] >= 0.3);
    if (rects.length) kept.push({ ...r, rects });
  }
  return rooms.map(r => kept.find(k => k.id === r.id)).filter((r): r is Room => !!r);
}

/**
 * Floor enclosed by rooms but not inside any of them (a missed corridor, or the sliver between two
 * badly read rooms). Small pieces join the neighbour they share the longest edge with; larger ones
 * become a corridor of their own. Space open to the outside (verandas, the notch of an L-shaped
 * building) is not enclosed and is left alone. With `walls`, a gap as thin as a wall is left as well.
 */
export function fillGaps(rooms: Room[], small = 1.5, columns: Column[] = [], walls = false): Room[] {
  if (rooms.length < 2) return rooms;
  const xs = [...new Set(rooms.flatMap(r => r.rects.flatMap(q => [q[0], q[2]])))].sort((a, b) => a - b);
  const zs = [...new Set(rooms.flatMap(r => r.rects.flatMap(q => [q[1], q[3]])))].sort((a, b) => a - b);
  const nx = xs.length - 1, nz = zs.length - 1;
  const owner = (i: number, j: number) => { const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2; return rooms.findIndex(r => r.rects.some(q => cx > q[0] && cx < q[2] && cz > q[1] && cz < q[3])); };
  const own: number[][] = Array.from({ length: nx }, (_, i) => Array.from({ length: nz }, (_, j) => owner(i, j)));
  // empty cells reachable from the edge of the grid are outside
  const outside = Array.from({ length: nx }, () => new Array<boolean>(nz).fill(false)), stack: [number, number][] = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) if ((i === 0 || j === 0 || i === nx - 1 || j === nz - 1) && own[i][j] < 0) { outside[i][j] = true; stack.push([i, j]); }
  const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (stack.length) { const [i, j] = stack.pop()!; for (const [di, dj] of N4) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < nx && b < nz && own[a][b] < 0 && !outside[a][b]) { outside[a][b] = true; stack.push([a, b]); } } }
  const out = rooms.map(r => ({ ...r, rects: [...r.rects] })), seen = Array.from({ length: nx }, () => new Array<boolean>(nz).fill(false));
  let corridors = rooms.filter(r => r.type === 'corridor').length;
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    if (own[i][j] >= 0 || outside[i][j] || seen[i][j]) continue;
    const cells: [number, number][] = [], q: [number, number][] = [[i, j]]; seen[i][j] = true;
    while (q.length) { const c = q.pop()!; cells.push(c); for (const [di, dj] of N4) { const a = c[0] + di, b = c[1] + dj; if (a >= 0 && b >= 0 && a < nx && b < nz && own[a][b] < 0 && !outside[a][b] && !seen[a][b]) { seen[a][b] = true; q.push([a, b]); } } }
    const rects = cells.map(([a, b]) => [xs[a], zs[b], xs[a + 1], zs[b + 1]] as Rect);
    const area = rects.reduce((s, r) => s + rectArea(r), 0);
    // (the box round a pillar in the middle of an office is part of the office, however large it was drawn)
    const pillar = area < 8 && columns.some(c => rects.some(q => c.x > q[0] && c.x < q[2] && c.z > q[1] && c.z < q[3]));
    // in a drawing read to scale, a gap under 0.6 m wide all along is a thick wall between the rooms, not floor
    if (walls && !pillar && mergeCells(rects).every(q => Math.min(q[2] - q[0], q[3] - q[1]) < 0.6)) continue;
    if (area < small || pillar) {
      const shared = new Map<number, number>();
      for (const [a, b] of cells) for (const [di, dj] of N4) { const u = a + di, v = b + dj; if (u < 0 || v < 0 || u >= nx || v >= nz) continue; const o = own[u][v]; if (o < 0) continue; shared.set(o, (shared.get(o) ?? 0) + (di ? zs[b + 1] - zs[b] : xs[a + 1] - xs[a])); }
      const best = [...shared.entries()].sort((p, q2) => q2[1] - p[1])[0];
      if (best) { out[best[0]].rects.push(...mergeCells(rects)); continue; }
    }
    if (area >= 0.6) out.push({ id: uid('r'), name: corridors++ ? `Corridor ${corridors}` : 'Corridor', type: 'corridor', rects: mergeCells(rects) });
  }
  return out;
}

const rectArea = (q: Rect) => (q[2] - q[0]) * (q[3] - q[1]);
/** join grid cells into fewer rectangles: first along rows, then stack equal rows */
function mergeCells(cells: Rect[]): Rect[] {
  const rows = new Map<string, Rect[]>();
  for (const c of cells) { const k = `${c[1]}:${c[3]}`; (rows.get(k) ?? rows.set(k, []).get(k)!).push(c); }
  const runs: Rect[] = [];
  for (const list of rows.values()) { list.sort((a, b) => a[0] - b[0]); let cur = [...list[0]] as Rect; for (const c of list.slice(1)) { if (Math.abs(c[0] - cur[2]) < 1e-9) cur[2] = c[2]; else { runs.push(cur); cur = [...c] as Rect; } } runs.push(cur); }
  runs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Rect[] = [];
  for (const r of runs) { const above = out.find(o => o[0] === r[0] && o[2] === r[2] && Math.abs(o[3] - r[1]) < 1e-9); if (above) above[3] = r[3]; else out.push([...r] as Rect); }
  return out;
}

export function scalePlan(plan: Plan, f: number): Plan {
  return {
    height: plan.height,
    rooms: plan.rooms.map(r => ({ ...r, rects: r.rects.map(q => q.map(v => v * f) as Rect) })),
    openings: plan.openings.map(o => ({ ...o, c: o.c * f, u: o.u * f, w: o.kind === 'door' || o.kind === 'glassdoor' ? o.w : o.w * f })),
    ...(plan.partitions ? { partitions: plan.partitions.map(p => ({ ...p, c: p.c * f, u: p.u * f })) } : {}),
    ...(plan.columns ? { columns: plan.columns.map(c => ({ ...c, x: c.x * f, z: c.z * f, w: c.w * f, d: c.d * f })) } : {}),
  };
}

/** What the plan reader (api/parse-plan) returns. Coordinates are 0–1000 across the image, on both axes. */
export interface DetectedPlan {
  image_width_m: number;
  scale_basis: string;
  scale_confidence: 'high' | 'medium' | 'low';
  rooms: { name: string; label_size_m?: { a: number; b: number } | null; type: RoomType; rects: { x0: number; y0: number; x1: number; y1: number }[] }[];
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
  // no recentring: the rooms must stay where they are on the uploaded drawing, which sits at (0, 0)
  return { plan: regularize({ height: 2.9, rooms, openings }, 0.18, false), widthM: W };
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

/**
 * A piece drawn hard against a wall can have its centre just outside the room's outline (the outline
 * is rectangles; the drawing is not). Move such a piece the little way in; leave the rest alone.
 */
export function keepInRooms<T extends { x: number; z: number }>(items: T[], plan: Plan, reach = 0.6): T[] {
  const rects = plan.rooms.flatMap(r => r.rects);
  if (!rects.length) return items;
  const dull = new Set(plan.rooms.filter(r => r.type === 'utility').flatMap(r => r.rects));
  return items.map(it => {
    let best: Rect | null = null, bd = Infinity;
    for (const q of rects) {
      const dx = Math.max(q[0] - it.x, 0, it.x - q[2]), dz = Math.max(q[1] - it.z, 0, it.z - q[3]), d = Math.hypot(dx, dz);
      // between a room and a shaft, the room: nobody puts a cabinet in a shaft
      if (d < bd - (d && dull.has(q) ? 0.3 : 0) || (d < bd + 0.3 && d <= reach && best && bd && dull.has(best) && !dull.has(q))) { bd = d; best = q; }
    }
    if (!best || bd === 0 || bd > reach) return it;
    const m = 0.03, cl = (v: number, a: number, b: number) => (b - a > m * 2 ? Math.min(b - m, Math.max(a + m, v)) : (a + b) / 2);
    return { ...it, x: cl(it.x, best[0], best[2]), z: cl(it.z, best[1], best[3]) };
  });
}

/**
 * A drawing traces a room to the inside face of its walls, but the 3D wall stands on the room's edge line with its own
 * thickness, so a desk drawn tight against a wall reaches a few centimetres into it. Move each such piece straight out,
 * along the wall's normal, until it stands at the wall's face; the chairs at a desk move with it. Pieces that would have
 * to move more than `reach`, or that no short move gets clear of every wall, are left as drawn.
 */
export function clearOfWalls<T extends { sku: string; x: number; z: number; r: number }>(items: T[], plan: Plan, sizeOf: (sku: string) => Footprint | null | undefined, reach = 0.4): T[] {
  const walls = deriveWalls(plan).flatMap(s => solidRuns(s).map(([a0, a1]) => ({ hz: s.hz, c: s.c, t: s.t, a0, a1 })));
  if (!walls.length) return items;
  const out = items.map(it => ({ ...it })), size = out.map(it => sizeOf(it.sku) ?? null);
  // which desk each chair belongs to: the nearest surface whose outline, grown by a seat's depth, holds the chair
  const owner = out.map((ch, i) => {
    if (!size[i]?.tuck) return -1;
    let best = -1, bd = Infinity;
    out.forEach((d, j) => {
      const f = size[j]; if (!f?.surface) return;
      const c = Math.cos(d.r), s = Math.sin(d.r), dx = ch.x - d.x, dz = ch.z - d.z, lx = c * dx - s * dz, lz = s * dx + c * dz;
      if (Math.abs(lx) > f.w / 2 + 0.15 || Math.abs(lz) > f.d / 2 + 0.9) return;
      const dist = Math.hypot(dx, dz); if (dist < bd) { bd = dist; best = j; }
    });
    return best;
  });
  const moved = out.map(() => [0, 0] as [number, number]);
  type W = (typeof walls)[number];
  // whether a footprint of half sizes ex, ez at (x, z) reaches into a wall's solid, along it and across it
  const into = (w: W, x: number, z: number, ex: number, ez: number) => {
    const [u, n, eu, en] = w.hz ? [x, z, ex, ez] : [z, x, ez, ex];
    return Math.min(u + eu, w.a1) - Math.max(u - eu, w.a0) > 0.02 && Math.min(n + en, w.c + w.t / 2) - Math.max(n - en, w.c - w.t / 2) > 0.005;
  };
  out.forEach((it, i) => {
    const f = size[i]; if (!f || f.flat || owner[i] >= 0) return;
    const c = Math.abs(Math.cos(it.r)), s = Math.abs(Math.sin(it.r)), ex = c * f.w / 2 + s * f.d / 2, ez = s * f.w / 2 + c * f.d / 2;
    const hit = walls.filter(w => into(w, it.x, it.z, ex, ez)); if (!hit.length) return;
    // every way out of each wall it reaches into, along x and along z; try them alone and together, shortest first,
    // and keep the first that clears every wall. A piece drawn across a wall, or too big for its corner, stays as drawn
    const xs = new Set([0]), zs = new Set([0]);
    for (const w of hit) {
      const [x0, x1] = w.hz ? [w.a0, w.a1] : [w.c - w.t / 2, w.c + w.t / 2], [z0, z1] = w.hz ? [w.c - w.t / 2, w.c + w.t / 2] : [w.a0, w.a1];
      for (const v of [x0 - ex - 0.005 - it.x, x1 + ex + 0.005 - it.x]) if (Math.abs(v) <= reach) xs.add(v);
      for (const v of [z0 - ez - 0.005 - it.z, z1 + ez + 0.005 - it.z]) if (Math.abs(v) <= reach) zs.add(v);
    }
    const tries = [...xs].flatMap(x => [...zs].map(z => [x, z] as [number, number])).filter(([x, z]) => x || z).sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
    const ok = tries.find(([x, z]) => !walls.some(w => into(w, it.x + x, it.z + z, ex, ez)));
    if (ok) { it.x += ok[0]; it.z += ok[1]; moved[i] = ok; }
  });
  out.forEach((ch, i) => { const j = owner[i]; if (j >= 0) { ch.x += moved[j][0]; ch.z += moved[j][1]; } });
  return out;
}
