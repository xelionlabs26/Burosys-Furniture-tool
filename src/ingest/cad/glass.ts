import { deriveWalls, orphanOpenings, type WallSeg } from '../../model/walls.ts';
import { uid, type Opening, type Partition, type Plan } from '../../model/types.ts';

/** a straight line of glass on the drawing, in plan metres: it runs along x at z = c (`hz`), or along z at x = c, from a0 to a1 */
export interface GlassLine { hz: boolean; c: number; a0: number; a1: number;
  /** drawn on a layer that does not say it is glass: a window in an outer wall, never a glass partition */ plain?: boolean }

/** the stretches of [lo, hi] that the spans cover, with small breaks (mullions, frames) closed */
function covered(spans: [number, number][], lo: number, hi: number, join = 0.2): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of spans.map(([a, b]): [number, number] => [Math.max(lo, a), Math.min(hi, b)]).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1]; if (last && a <= last[1] + join) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}

/** the widest a single window is drawn; a longer stretch of glass becomes several, side by side */
const WINDOW = 2.4;

/**
 * Puts the glass a CAD drawing shows into the plan. Rooms come from the wall lines, which says where
 * a wall is but not what it is made of; the drawing's glazing, window and glass-partition layers do.
 * Glass along an outer wall becomes windows. An inner wall that is mostly glass becomes a glass
 * partition. Walls the drawing shows no glass on stay as they are.
 */
export function withGlass(plan: Plan, lines: GlassLine[]): Plan {
  if (!lines.length) return plan;
  const openings: Opening[] = [], partitions: Partition[] = [], segs = deriveWalls(plan).filter(s => s.a1 - s.a0 >= 0.6);
  const inRoom = (x: number, z: number) => plan.rooms.some(r => r.rects.some(q => x > q[0] && x < q[2] && z > q[1] && z < q[3]));
  /**
   * Is this the outside of the building? Rooms are traced to the inner faces of the walls, so two rooms
   * either side of a thick wall do not share an edge and both edges look like outer walls. A wall
   * with a room just beyond it is an inner wall.
   */
  const outer = (s: WallSeg) => s.ext && ![0.2, 0.5, 0.8].some(t => [0.35, 0.6, 0.9].some(d => { const u = s.a0 + (s.a1 - s.a0) * t, c = s.c + s.nOut * d; return s.hz ? inRoom(u, c) : inRoom(c, u); }));
  // glass is drawn inside the wall's thickness, or just off the room's edge on a thick wall
  const REACH = 0.45;
  /** the glass that belongs to a wall: within reach of it, and no other wall along the same stretch is nearer */
  const glassOn = (s: WallSeg, out: boolean): [number, number][] => {
    const spans: [number, number][] = [];
    for (const l of lines) {
      if (l.plain && !out) continue;
      const off = Math.abs(l.c - s.c); if (l.hz !== s.hz || off > REACH) continue;
      const a = Math.max(l.a0, s.a0), b = Math.min(l.a1, s.a1); if (b - a < 0.05) continue;
      if (segs.some(t => t !== s && t.hz === s.hz && Math.abs(l.c - t.c) < off - 1e-6 && Math.min(b, t.a1) - Math.max(a, t.a0) >= (b - a) / 2)) continue;
      spans.push([a, b]);
    }
    return covered(spans, s.a0, s.a1);
  };
  for (const s of segs) {
    const len = s.a1 - s.a0, out = outer(s), got = glassOn(s, out);
    if (!got.length) continue;
    if (!out) {
      const glass = got.reduce((t, [a, b]) => t + b - a, 0), doors = s.ops.filter(o => o.kind !== 'window' && o.kind !== 'glazing').reduce((t, o) => t + o.w, 0);
      // mostly glass, not counting its doorways
      if (!s.kind && glass >= Math.max(0.6, (len - doors) * 0.6)) partitions.push({ id: uid('p'), hz: s.hz, c: s.c, u: (s.a0 + s.a1) / 2, kind: 'glass', film: 'band' });
      continue;
    }
    // an outer wall: windows where the glass is, leaving what is already in the wall alone and 0.2 m of wall at each end
    const taken = s.ops.map(o => [o.s - 0.15, o.s + o.w + 0.15] as [number, number]).sort((p, q) => p[0] - q[0]);
    for (const [g0, g1] of got) {
      let a = Math.max(g0, s.a0 + 0.2); const b = Math.min(g1, s.a1 - 0.2), free: [number, number][] = [];
      for (const [d0, d1] of taken) { if (d1 <= a || d0 >= b) continue; if (d0 > a) free.push([a, d0]); a = Math.max(a, d1); }
      if (b > a) free.push([a, b]);
      for (const [f0, f1] of free) {
        const run = f1 - f0; if (run < 0.6) continue;
        const n = Math.ceil(run / WINDOW), each = run / n;
        for (let k = 0; k < n; k++) openings.push({ id: uid('o'), kind: 'window', hz: s.hz, c: s.c, u: f0 + each * (k + 0.5), w: Math.max(0.5, each - (n > 1 ? 0.12 : 0)) });
      }
    }
  }
  if (!openings.length && !partitions.length) return plan;
  const out: Plan = { ...plan, openings: [...plan.openings, ...openings], ...(partitions.length || plan.partitions ? { partitions: [...(plan.partitions ?? []), ...partitions] } : {}) };
  // a window that found no room on its wall is not kept
  const lost = new Set(orphanOpenings(out).map(o => o.id)), mine = new Set(openings.map(o => o.id));
  return lost.size ? { ...out, openings: out.openings.filter(o => !(mine.has(o.id) && lost.has(o.id))) } : out;
}
