import { columnBox, corners, obb, overlap, wallBox } from './obb.ts';
import { newRuleBreaks, type SeatSide } from './rules.ts';
import type { Item, Plan } from './types.ts';
import { columnsOf, roomAt, solidRuns, type WallSeg } from './walls.ts';

export interface Footprint {
  w: number; d: number; wall?: boolean; tuck?: boolean; surface?: boolean; flat?: boolean;
  /** what the planning rules need to know about a piece: where people sit at it */
  cat?: string; round?: boolean; slots?: [x: number, z: number, r: number][]; seatSides?: SeatSide[];
}
export type FootprintOf = (sku: string) => Footprint | undefined;

export interface World {
  plan: Plan; walls: WallSeg[]; items: Item[]; fp: FootprintOf;
  /** apply the planning rules (clearances behind seats, at doors) when placing and moving */
  rules?: boolean;
}

/** Chairs may slide under desks and tables; rugs and other flat pieces block nothing. */
const passes = (a: Footprint, b: Footprint) => a.flat || b.flat || (a.tuck && b.surface) || (a.surface && b.tuck);

/**
 * Whether a piece at (x, z, r) would stand in one of the building's columns. A column stops furniture as a wall does.
 * (The planning guidance has its own say about columns: one behind a seat, or one that pinches a walkway; see rules.ts.)
 */
export function inColumn(plan: Plan, f: Footprint | undefined, x: number, z: number, r: number): boolean {
  if (!f || f.flat) return false;
  const cols = columnsOf(plan); if (!cols.length) return false;
  const o = obb(x, z, r, f.w, f.d), reach = Math.hypot(f.w, f.d) / 2;
  return cols.some(c => Math.abs(c.x - x) < reach + c.w / 2 && Math.abs(c.z - z) < reach + c.d / 2 && overlap(o, columnBox(c)));
}

/** Why a piece cannot stand at (x, z, r), or null when it can. A column counts as a wall. */
export function blockedBy(w: World, it: Pick<Item, 'id' | 'sku'>, x: number, z: number, r: number): 'outside' | 'wall' | 'item' | 'rule' | null {
  const f = w.fp(it.sku);
  if (!f) return null;
  const o = obb(x, z, r, f.w, f.d);
  if (!roomAt(w.plan.rooms, x, z) && !onSharedEdge(w.plan, x, z)) return 'outside';
  for (const p of corners(obb(x, z, r, f.w, f.d, 0.06))) if (!roomAt(w.plan.rooms, p[0], p[1]) && !onSharedEdge(w.plan, p[0], p[1])) return 'outside';
  if (!f.flat) for (const s of w.walls) for (const [a0, a1] of solidRuns(s)) {
    if (overlap(o, wallBox(s, a0, a1))) return 'wall';
  }
  if (inColumn(w.plan, f, x, z, r)) return 'wall';
  for (const other of w.items) {
    if (other.id === it.id) continue;
    const g = w.fp(other.sku);
    if (!g || passes(f, g)) continue;
    if (overlap(o, obb(other.x, other.z, other.r, g.w, g.d))) return 'item';
  }
  if (w.rules && newRuleBreaks(w, it, x, z, r).length) return 'rule';
  return null;
}

// a corner exactly on the line between two rects of the plan is still "inside"
function onSharedEdge(plan: Plan, x: number, z: number): boolean {
  const e = 0.03;
  return [[e, 0], [-e, 0], [0, e], [0, -e], [e, e], [-e, -e], [e, -e], [-e, e]].some(([dx, dz]) => !!roomAt(plan.rooms, x + dx, z + dz));
}

export interface Snap { x: number; z: number; r: number; wall?: WallSeg; guide?: { hz: boolean; c: number } }

/**
 * Where a piece should land for a pointer position: on the 5 cm grid, flush against a wall
 * for pieces that back onto walls, and edge-to-edge with a neighbour so modular pieces click together.
 */
export function snapTarget(w: World, it: Pick<Item, 'id' | 'sku'>, x: number, z: number, r: number, opt: { walls: boolean; items: boolean }): Snap {
  const f = w.fp(it.sku);
  const g = 0.05;
  let out: Snap = { x: Math.round(x / g) * g, z: Math.round(z / g) * g, r };
  if (!f) return out;
  if (opt.walls && f.wall) {
    let best: { dist: number; s: WallSeg; n: number; face: number } | null = null;
    for (const s of w.walls) for (const n of [1, -1]) {
      if (!s.rooms[n > 0 ? 0 : 1]) continue;
      const face = s.c + n * s.t / 2, dist = ((s.hz ? z : x) - face) * n, al = s.hz ? x : z;
      if (dist < 0 || dist > f.d / 2 + 0.45 || al < s.a0 || al > s.a1 || s.ops.some(op => op.kind === 'open' && al > op.s && al < op.s + op.w)) continue;
      if (!best || dist < best.dist) best = { dist, s, n, face };
    }
    if (best) {
      const p = best.face + best.n * (f.d / 2 + 0.02);
      const rr = best.s.hz ? (best.n > 0 ? 0 : Math.PI) : (best.n > 0 ? Math.PI / 2 : -Math.PI / 2);
      out = best.s.hz ? { x: out.x, z: p, r: rr, wall: best.s } : { x: p, z: out.z, r: rr, wall: best.s };
    }
  }
  if (opt.items && !f.flat) {
    const quarter = (a: number) => Math.abs(Math.sin(2 * a)) < 0.02;
    if (quarter(out.r)) {
      const ext = (a: number, ww: number, dd: number) => Math.abs(Math.cos(a)) > 0.5 ? [ww / 2, dd / 2] : [dd / 2, ww / 2];
      const [hx, hz] = ext(out.r, f.w, f.d);
      let bx: { v: number; d: number } | null = null, bz: { v: number; d: number } | null = null;
      for (const o of w.items) {
        if (o.id === it.id) continue;
        const q = w.fp(o.sku);
        if (!q || q.flat || !quarter(o.r)) continue;
        const [ox, oz] = ext(o.r, q.w, q.d);
        const nearX = Math.abs(out.x - o.x) < hx + ox + 0.3, nearZ = Math.abs(out.z - o.z) < hz + oz + 0.3;
        if (nearZ) for (const v of [o.x - ox - hx, o.x + ox + hx, o.x - ox + hx, o.x + ox - hx, o.x]) { const d = Math.abs(v - out.x); if (d < 0.12 && (!bx || d < bx.d)) bx = { v, d }; }
        if (nearX) for (const v of [o.z - oz - hz, o.z + oz + hz, o.z - oz + hz, o.z + oz - hz, o.z]) { const d = Math.abs(v - out.z); if (d < 0.12 && (!bz || d < bz.d)) bz = { v, d }; }
      }
      if (bx && !(out.wall && !out.wall.hz)) out.x = bx.v;
      if (bz && !(out.wall && out.wall.hz)) out.z = bz.v;
    }
  }
  return out;
}

/** Try the target, then sliding along one axis only, so a dragged piece glides along obstacles. */
export function resolveMove(w: World, it: Item, t: Snap): { x: number; z: number; r: number } | null {
  const why = blockedBy(w, it, t.x, t.z, t.r);
  if (!why) return t;
  // stopped by a planning rule a little short of the limit: settle exactly on the limit
  if (why === 'rule') { const n = ruleNudge(w, it, t.x, t.z, t.r); if (n) return { ...n, r: t.r }; }
  if (!blockedBy(w, it, t.x, it.z, it.r)) return { x: t.x, z: it.z, r: it.r };
  if (!blockedBy(w, it, it.x, t.z, it.r)) return { x: it.x, z: t.z, r: it.r };
  return null;
}

/** First free spot near (x, z) on a widening ring; used by Copy. */
export function freeSpotNear(w: World, it: Pick<Item, 'id' | 'sku'>, x: number, z: number, r: number, prefer: [number, number][]): { x: number; z: number } | null {
  for (const [dx, dz] of prefer) if (!blockedBy(w, it, x + dx, z + dz, r)) return { x: x + dx, z: z + dz };
  for (let ring = 1; ring <= 30; ring++) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, px = x + Math.cos(a) * ring * 0.3, pz = z + Math.sin(a) * ring * 0.3;
    if (!blockedBy(w, it, px, pz, r)) return { x: Math.round(px / 0.05) * 0.05, z: Math.round(pz / 0.05) * 0.05 };
  }
  return null;
}

/**
 * A spot that breaks a planning rule by a little (under 0.3 m): the nearest spot that keeps it, so a
 * piece "clicks" to the right distance from a wall, a door or the row behind it. Null when there is none.
 */
export function ruleNudge(w: World, it: Pick<Item, 'id' | 'sku'>, x: number, z: number, r: number): { x: number; z: number } | null {
  let px = x, pz = z;
  for (let pass = 0; pass < 2; pass++) {
    const breaks = newRuleBreaks(w, it, px, pz, r);
    if (!breaks.length) break;
    let dx = 0, dz = 0;
    for (const v of breaks) { if (!v.push) return null; if (Math.abs(v.push[0]) > Math.abs(dx)) dx = v.push[0]; if (Math.abs(v.push[1]) > Math.abs(dz)) dz = v.push[1]; }
    px += dx; pz += dz;
    if (Math.hypot(px - x, pz - z) > 0.3) return null;
  }
  return blockedBy(w, it, px, pz, r) ? null : { x: px, z: pz };
}
