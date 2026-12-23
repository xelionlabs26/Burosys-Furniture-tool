import type { Column } from './types.ts';
import type { WallSeg } from './walls.ts';

/** An oriented rectangle on the floor: centre, half sizes, and the cosine and sine of its turn. */
export interface OBB { x: number; z: number; hw: number; hd: number; c: number; s: number }
export type Pt = [x: number, z: number];

export const obb = (x: number, z: number, r: number, w: number, d: number, pad = 0.02): OBB =>
  ({ x, z, hw: Math.max(0.01, w / 2 - pad), hd: Math.max(0.01, d / 2 - pad), c: Math.cos(r), s: Math.sin(r) });

export const corners = (o: OBB): Pt[] =>
  ([[1, 1], [1, -1], [-1, -1], [-1, 1]] as const).map(([i, j]) => [o.x + o.c * o.hw * i + o.s * o.hd * j, o.z - o.s * o.hw * i + o.c * o.hd * j]);

/** separating-axis test for two oriented rectangles */
export function overlap(a: OBB, b: OBB): boolean {
  // too far apart to touch, whichever way they are turned: nearly every pair, and by far the cheapest test
  const dx = a.x - b.x, dz = a.z - b.z, far = Math.hypot(a.hw, a.hd) + Math.hypot(b.hw, b.hd);
  if (dx * dx + dz * dz > far * far) return false;
  const ca = corners(a), cb = corners(b);
  for (const o of [a, b]) for (const ax of [[o.c, -o.s], [o.s, o.c]]) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const p of ca) { const d = p[0] * ax[0] + p[1] * ax[1]; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const p of cb) { const d = p[0] * ax[0] + p[1] * ax[1]; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    if (a1 <= b0 || b1 <= a0) return false;
  }
  return true;
}

/** the solid part of a wall between a0 and a1 along it, as a rectangle */
export const wallBox = (s: WallSeg, a0: number, a1: number): OBB => {
  const len = a1 - a0, mid = (a0 + a1) / 2;
  return s.hz ? { x: mid, z: s.c, hw: len / 2, hd: s.t / 2, c: 1, s: 0 } : { x: s.c, z: mid, hw: s.t / 2, hd: len / 2, c: 1, s: 0 };
};

/** a column of the building, as a rectangle */
export const columnBox = (c: Column): OBB => ({ x: c.x, z: c.z, hw: c.w / 2, hd: c.d / 2, c: 1, s: 0 });

const segPoint = (p: Pt, a: Pt, b: Pt): number => {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz, t = l2 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
};
const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const segsCross = (a: Pt, b: Pt, c: Pt, d: Pt) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
const inside = (p: Pt, poly: Pt[]) => { let s = 0; for (let i = 0; i < poly.length; i++) { const k = cross(poly[i], poly[(i + 1) % poly.length], p); if (k === 0) continue; if (s && Math.sign(k) !== s) return false; s = Math.sign(k); } return poly.length > 2; };

/**
 * Shortest distance between two convex shapes given by their corners in order; 0 when they touch or
 * overlap. A shape with two corners is a line segment.
 */
export function polyDistance(a: Pt[], b: Pt[]): number {
  if (inside(a[0], b) || inside(b[0], a)) return 0;
  let best = Infinity;
  const na = a.length === 2 ? 1 : a.length, nb = b.length === 2 ? 1 : b.length;
  for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) {
    const p = a[i], q = a[(i + 1) % a.length], u = b[j], v = b[(j + 1) % b.length];
    if (segsCross(p, q, u, v)) return 0;
    best = Math.min(best, segPoint(p, u, v), segPoint(q, u, v), segPoint(u, p, q), segPoint(v, p, q));
  }
  return best;
}
