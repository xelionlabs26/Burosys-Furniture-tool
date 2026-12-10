import type { Box, Leaf } from './geom.ts';
import type { Pt } from './dxf.ts';

export interface PlanArea extends Box {
  leaves: number;
  /** lines of furniture and chairs drawn in it */
  furniture?: number;
}

/**
 * Find the floor plans in a drawing. One file often holds several plans side by side, plus stray
 * line work far away, so the drawing's extents say nothing. Line work is drawn onto a coarse grid;
 * each connected patch that is big enough is a plan. Islands inside a plan (furniture) join it.
 * `cell` is in drawing units (about half a metre); `min` is the smallest plan side.
 */
export function findPlans(leaves: Leaf[], cell: number, min: number): PlanArea[] {
  if (!leaves.length) return [];
  const key = (i: number, j: number) => i * 1048576 + j;
  const grid = new Map<number, number>();
  const mark = (x: number, y: number) => { if (!(Math.abs(x) < cell * 5e5 && Math.abs(y) < cell * 5e5)) return; const k = key(Math.floor(x / cell) + 524288, Math.floor(y / cell) + 524288); if (!grid.has(k)) grid.set(k, -1); };
  for (const l of leaves) {
    for (let i = 0; i < l.pts.length - 1; i++) {
      const a = l.pts[i], b = l.pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!Number.isFinite(len)) continue;
      // a line longer than a whole building is a stray (a construction line or a leader gone wrong)
      if (len > cell * 400) continue;
      const n = Math.max(1, Math.ceil(len / (cell * 0.5)));
      for (let s = 0; s <= n; s++) mark(a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n);
    }
  }
  // connected patches, 8 neighbours
  const comps: { x0: number; y0: number; x1: number; y1: number; cells: number }[] = [];
  for (const [k0, v] of grid) {
    if (v >= 0) continue;
    const id = comps.length, c = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, cells: 0 }, stack = [k0]; grid.set(k0, id);
    while (stack.length) {
      const k = stack.pop()!, i = Math.floor(k / 1048576), j = k % 1048576;
      c.cells++; if (i < c.x0) c.x0 = i; if (i > c.x1) c.x1 = i; if (j < c.y0) c.y0 = j; if (j > c.y1) c.y1 = j;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) { if (!di && !dj) continue; const q = key(i + di, j + dj); if (grid.get(q) === -1) { grid.set(q, id); stack.push(q); } }
    }
    comps.push(c);
  }
  const toBox = (c: (typeof comps)[number]): Box => ({ x0: (c.x0 - 524288) * cell, y0: (c.y0 - 524288) * cell, x1: (c.x1 - 524288 + 1) * cell, y1: (c.y1 - 524288 + 1) * cell });
  let boxes = comps.map(c => ({ ...toBox(c), cells: c.cells })).sort((a, b) => b.cells - a.cells);
  // a patch that lies inside a bigger one belongs to it
  const big: (Box & { cells: number })[] = [];
  for (const b of boxes) {
    const host = big.find(h => { const ox = Math.min(b.x1, h.x1) - Math.max(b.x0, h.x0), oy = Math.min(b.y1, h.y1) - Math.max(b.y0, h.y0); return ox > 0 && oy > 0 && ox * oy >= 0.7 * (b.x1 - b.x0) * (b.y1 - b.y0); });
    if (host) { host.cells += b.cells; continue; }
    big.push(b);
  }
  boxes = big.filter(b => b.x1 - b.x0 >= min && b.y1 - b.y0 >= min && b.cells >= 40);
  const inside = (b: Box, p: Pt) => p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1;
  const out: PlanArea[] = boxes.map(b => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, leaves: 0 }));
  for (const l of leaves) { const p = l.pts[0]; for (const o of out) if (inside(o, p)) { o.leaves++; break; } }
  // tighten each box to the line work it holds
  for (const o of out) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of leaves) { if (!inside(o, l.pts[0])) continue; for (const p of l.pts) { if (!inside(o, p)) continue; if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; } }
    if (x0 < x1 && y0 < y1) { o.x0 = x0; o.y0 = y0; o.x1 = x1; o.y1 = y1; }
  }
  return out.filter(o => o.leaves >= 20).sort((a, b) => b.leaves - a.leaves);
}
