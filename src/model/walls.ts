import { uid, type Column, type GlassFilm, type Opening, type OpeningKind, type Partition, type Plan, type Rect, type Room, type WallKind } from './types.ts';

export interface WallOp { id: string; kind: OpeningKind; s: number; w: number }

export interface WallSeg {
  id: string;
  hz: boolean;
  c: number;
  a0: number;
  a1: number;
  /** true when only one side has a room */
  ext: boolean;
  /** for exterior walls: +1 if outside is the +side (greater z for hz, greater x otherwise), −1 if the −side */
  nOut: -1 | 0 | 1;
  /** room id on the +side and on the −side */
  rooms: [string | null, string | null];
  t: number;
  /** openings on this segment, s = start position along the wall (absolute coordinate) */
  ops: WallOp[];
  /** set when the wall is built as a partition (`part` is the partition's id) */
  kind?: WallKind;
  film?: GlassFilm;
  /** a partition that stops below the ceiling: its height */
  top?: number;
  part?: string;
}

export const EXT_T = 0.2;
export const INT_T = 0.1;
const R = (v: number) => Math.round(v * 1000) / 1000;

export function roomAt(rooms: Room[], x: number, z: number): Room | null {
  for (const r of rooms) for (const q of r.rects) if (x > q[0] && x < q[2] && z > q[1] && z < q[3]) return r;
  return null;
}

export function planBounds(plan: Plan): { x0: number; z0: number; x1: number; z1: number; empty: boolean } {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const r of plan.rooms) for (const q of r.rects) {
    x0 = Math.min(x0, q[0]); z0 = Math.min(z0, q[1]); x1 = Math.max(x1, q[2]); z1 = Math.max(z1, q[3]);
  }
  if (x0 > x1) return { x0: 0, z0: 0, x1: 12, z1: 8, empty: true };
  return { x0, z0, x1, z1, empty: false };
}

/** a column this close to a room still belongs to it: one in an outer wall, or just outside it */
const COLUMN_REACH = 0.3;
const columnCache = new WeakMap<Plan, Column[]>();
/**
 * The columns that stand in the plan as it is now: in a room, or within 0.3 m of one. A column whose room was
 * deleted stays in `plan.columns` (the room may be drawn again) but is not shown and blocks nothing.
 * One drawn twice in the same place counts once.
 */
export function columnsOf(plan: Plan): Column[] {
  let out = columnCache.get(plan);
  if (!out) {
    const rects = plan.rooms.flatMap(r => r.rects), e = COLUMN_REACH, seen = new Set<string>();
    out = (plan.columns ?? []).filter(c => {
      if (!rects.some(q => c.x + c.w / 2 > q[0] - e && c.x - c.w / 2 < q[2] + e && c.z + c.d / 2 > q[1] - e && c.z - c.d / 2 < q[3] + e)) return false;
      const k = [c.x, c.z, c.w, c.d].map(v => Math.round(v * 100)).join();
      return !seen.has(k) && !!seen.add(k);
    });
    columnCache.set(plan, out);
  }
  return out;
}

export const rectArea = (q: Rect) => (q[2] - q[0]) * (q[3] - q[1]);
export const roomArea = (r: Room) => r.rects.reduce((a, q) => a + rectArea(q), 0);
export const planArea = (p: Plan) => p.rooms.reduce((a, r) => a + roomArea(r), 0);

/**
 * Walls are derived from the rooms, never stored: every rectangle edge becomes a wall
 * unless the same room lies on both sides of it. A wall is split wherever the pair of
 * neighbouring rooms changes, and it is exterior when one side has no room.
 */
export function deriveWalls(plan: Plan): WallSeg[] {
  const lines = new Map<string, { hz: boolean; c: number; iv: [number, number][] }>();
  const add = (hz: boolean, c: number, a: number, b: number) => {
    const k = (hz ? 'h' : 'v') + R(c);
    let l = lines.get(k);
    if (!l) { l = { hz, c: R(c), iv: [] }; lines.set(k, l); }
    l.iv.push([R(Math.min(a, b)), R(Math.max(a, b))]);
  };
  for (const r of plan.rooms) for (const q of r.rects) {
    add(true, q[1], q[0], q[2]); add(true, q[3], q[0], q[2]);
    add(false, q[0], q[1], q[3]); add(false, q[2], q[1], q[3]);
  }
  const segs: WallSeg[] = [];
  const E = 0.02;
  for (const L of lines.values()) {
    const pts = [...new Set(L.iv.flat())].sort((a, b) => a - b);
    let cur: WallSeg | null = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const a0 = pts[i], a1 = pts[i + 1];
      if (a1 - a0 < 0.01) continue;
      const m = (a0 + a1) / 2;
      if (!L.iv.some(([a, b]) => m > a && m < b)) { cur = null; continue; }
      const rp = L.hz ? roomAt(plan.rooms, m, L.c + E) : roomAt(plan.rooms, L.c + E, m);
      const rn = L.hz ? roomAt(plan.rooms, m, L.c - E) : roomAt(plan.rooms, L.c - E, m);
      if ((rp && rn && rp.id === rn.id) || (!rp && !rn)) { cur = null; continue; }
      const pid = rp ? rp.id : null, nid = rn ? rn.id : null;
      if (cur && cur.rooms[0] === pid && cur.rooms[1] === nid && Math.abs(cur.a1 - a0) < 1e-6) { cur.a1 = a1; continue; }
      const ext = !(rp && rn);
      cur = { id: '', hz: L.hz, c: L.c, a0, a1, ext, nOut: !rp ? 1 : !rn ? -1 : 0, rooms: [pid, nid], t: ext ? EXT_T : INT_T, ops: [] };
      segs.push(cur);
    }
  }
  for (const s of segs) {
    s.id = `${s.hz ? 'h' : 'v'}${s.c}:${s.a0}`;
    const len = s.a1 - s.a0;
    for (const o of plan.openings) {
      if (o.hz !== s.hz || Math.abs(o.c - s.c) > 0.08 || o.u <= s.a0 || o.u >= s.a1) continue;
      // an open side may run the full length of the wall; a door or window keeps 0.2 m of wall each side,
      // and on a short wall (a toilet cubicle) gives up half of that before it gets narrower
      const margin = o.kind === 'open' ? 0 : Math.min(0.2, Math.max(0.1, (len - o.w) / 2));
      const w = Math.min(o.w, len - margin * 2);
      if (w < 0.4) continue;
      const start = Math.min(Math.max(o.u - w / 2, s.a0 + margin), s.a1 - w - margin);
      s.ops.push({ id: o.id, kind: o.kind, s: start, w });
    }
    s.ops.sort((a, b) => a.s - b.s);
    // drop overlaps: the earlier opening wins
    s.ops = s.ops.filter((o, i, arr) => i === 0 || o.s >= arr[i - 1].s + arr[i - 1].w + 0.05);
    const p = plan.partitions?.find(q => onWall(q, s));
    if (p) { s.kind = p.kind; s.part = p.id; if (p.kind === 'glass') s.film = p.film ?? 'band'; if (p.top != null && p.top < plan.height - 0.01) s.top = p.top; }
  }
  return segs;
}
const onWall = (p: Partition, s: WallSeg) => p.hz === s.hz && Math.abs(p.c - s.c) < 0.08 && p.u > s.a0 && p.u < s.a1;

/** Partitions that no longer sit on any wall (after rooms were moved) */
export function orphanPartitions(plan: Plan, segs = deriveWalls(plan)): Partition[] {
  const used = new Set(segs.map(s => s.part));
  return (plan.partitions ?? []).filter(p => !used.has(p.id));
}

/** The plan with one wall built as a partition, or back as a plain wall (`kind` null). `top`: where it stops (null: at the ceiling; left out: as it was). */
export function withWallKind(plan: Plan, seg: WallSeg, kind: WallKind | null, film?: GlassFilm, top?: number | null): Plan {
  const rest = (plan.partitions ?? []).filter(p => !onWall(p, seg));
  if (!kind) return { ...plan, partitions: rest };
  const p: Partition = { id: `p${seg.id}`, hz: seg.hz, c: seg.c, u: R((seg.a0 + seg.a1) / 2), kind };
  if (kind === 'glass') p.film = film ?? seg.film ?? 'band';
  const t = top === undefined ? seg.top : top ?? undefined;
  if (t != null && t < plan.height - 0.01) p.top = t;
  return { ...plan, partitions: [...rest, p] };
}

/** an opening that sits on this wall */
const opOnWall = (o: Opening, s: WallSeg) => o.hz === s.hz && Math.abs(o.c - s.c) < 0.08 && o.u > s.a0 && o.u < s.a1;

/** a wall with nothing built along it: it was removed (open-plan) */
export const isGone = (s: WallSeg) => solidRuns(s).length === 0;

/**
 * The plan with one wall removed: it becomes an open side as long as the wall, so nothing is built there.
 * Its doors, windows and partition go with it. Any wall can go, outer walls too.
 */
export function withoutWall(plan: Plan, seg: WallSeg): Plan {
  const open: Opening = { id: uid('o'), kind: 'open', hz: seg.hz, c: seg.c, u: R((seg.a0 + seg.a1) / 2), w: R(seg.a1 - seg.a0) };
  const partitions = (plan.partitions ?? []).filter(p => !onWall(p, seg));
  const out: Plan = { ...plan, openings: [...plan.openings.filter(o => !opOnWall(o, seg)), open], partitions };
  if (!partitions.length) delete out.partitions;
  return out;
}

/** Openings that no longer sit on any wall (after rooms were moved) */
export function orphanOpenings(plan: Plan, segs = deriveWalls(plan)): Opening[] {
  const used = new Set(segs.flatMap(s => s.ops.map(o => o.id)));
  return plan.openings.filter(o => !used.has(o.id));
}

/** nearest wall to a point, for dropping openings in the 2D editor */
export function nearestWall(segs: WallSeg[], x: number, z: number, maxDist = 0.6): { seg: WallSeg; u: number; dist: number } | null {
  let best: { seg: WallSeg; u: number; dist: number } | null = null;
  for (const s of segs) {
    const along = s.hz ? x : z, across = s.hz ? z : x;
    if (along < s.a0 || along > s.a1) continue;
    const d = Math.abs(across - s.c);
    if (d <= maxDist && (!best || d < best.dist)) best = { seg: s, u: along, dist: d };
  }
  return best;
}

/** the stretches of a wall that are built, i.e. without its open sides */
export function solidRuns(s: WallSeg): [number, number][] {
  const out: [number, number][] = []; let cur = s.a0;
  for (const o of s.ops) if (o.kind === 'open') { if (o.s - cur > 0.01) out.push([cur, o.s]); cur = o.s + o.w; }
  if (s.a1 - cur > 0.01) out.push([cur, s.a1]);
  return out;
}
