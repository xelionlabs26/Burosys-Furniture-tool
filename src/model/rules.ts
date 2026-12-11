import { columnBox, corners, obb, polyDistance, wallBox, type Pt } from './obb.ts';
import type { Footprint, World } from './placement.ts';
import type { Item } from './types.ts';
import { columnsOf, solidRuns, type WallSeg } from './walls.ts';

/**
 * Space-planning rules: the clearances an office planner keeps behind seats, between rows that sit
 * back to back, in front of doors and between pieces. Values are in metres. They are planning
 * guidance agreed with Burosys (docs/roadmap/clearance-rules.md), not a building-code check.
 */
export type RuleId = 'seat-wall' | 'seat-piece' | 'back-to-back' | 'door' | 'seat-door' | 'aisle';
export const RULES = {
  /** from the desk edge a person sits at to a wall, or to another piece, behind them: 3′6″ */
  seatToWall: 1.07,
  /** between the desk edges of two rows that sit back to back: 6′ */
  backToBack: 1.83,
  /** clear depth in front of a door, on each side that has a room: 4′ (never less than the door leaf) */
  doorDepth: 1.22,
  /** a seat should stay this far along the wall from the edge of a door: 3′ */
  seatBesideDoor: 0.9,
  /** the space a chair and the person in it take behind a desk edge */
  chairSpace: 0.75,
  /** the narrowest gap between two pieces that still works as a walkway: 3′ */
  minGap: 0.9,
  /** a gap narrower than this is not a walkway at all, just a gap */
  noWalk: 0.4,
  /** the main route from the entrance to every room (not checked yet) */
  mainAisle: 1.2,
  /** categories whose seats the seat rules protect */
  appliesTo: ['workstations', 'desks', 'tables'] as string[],
  severity: { 'seat-wall': 'block', 'seat-piece': 'block', 'back-to-back': 'block', door: 'block', 'seat-door': 'warn', aisle: 'warn' } as Record<RuleId, 'block' | 'warn'>,
};

/** A side of a desk or table where people sit, in the piece's own frame: an edge and the way the person's back points. */
export interface SeatSide { a: Pt; b: Pt; n: Pt }

export interface Violation {
  rule: RuleId;
  severity: 'block' | 'warn';
  /** the piece the rule protects, or the piece that breaks it */
  itemId: string;
  otherId?: string;
  openingId?: string;
  /** the building column that is in the way, when it is a column and not a wall or a piece */
  columnId?: string;
  /** metres: the clearance there is, and the clearance asked for */
  measured: number;
  required: number;
  /** where to point at on the floor */
  at: Pt;
  /** the same problem keeps the same key while pieces move, so it can be ignored once */
  key: string;
  /** how far the piece being placed would have to move to keep the rule, when one straight move does it */
  push?: Pt;
}

/** "1.07 m (3′6″)" */
export function fmtLen(m: number): string {
  const inches = Math.round(m / 0.0254), ft = Math.floor(inches / 12), inch = inches % 12;
  return `${m.toFixed(2)} m (${ft}′${inch ? `${inch}″` : ''})`;
}

/** what to tell the user about a broken rule, in one or two short sentences */
export function explain(v: Violation): string {
  const need = fmtLen(v.required), have = fmtLen(v.measured);
  switch (v.rule) {
    case 'seat-wall': return `Leave ${need} behind a seat. This one is ${have} from the ${v.columnId ? 'column' : 'wall'}.`;
    case 'seat-piece': return `Leave ${need} behind a seat. Here there is ${have} to the next piece.`;
    case 'back-to-back': return `Back-to-back desks need ${need} between them. These are ${have} apart.`;
    case 'door': return `Keep ${need} clear in front of doors.`;
    case 'seat-door': return 'Check: this seat is right beside a door.';
    case 'aisle': return v.columnId ? `Check: the walkway past the column is ${have}; ${need} is the usual minimum.` : `Check: the walkway here is ${have}; ${need} is the usual minimum.`;
  }
}
/** a few words for a list */
export const RULE_TITLES: Record<RuleId, string> = {
  'seat-wall': 'Seat too close to a wall or column', 'seat-piece': 'Seat too close to the next piece', 'back-to-back': 'Back-to-back rows too close',
  door: 'Too close to a door', 'seat-door': 'Seat beside a door', aisle: 'Narrow walkway',
};

const sideCache = new WeakMap<Footprint, SeatSide[]>();
/**
 * Where people sit at a piece. Worked out from its chair places: a chair facing the piece from
 * outside one of its edges makes that whole edge a seat side. A piece whose chair sits inside its
 * outline (an L-shaped cabin table) says where its seat edge is with `seatSides`.
 */
export function seatSidesOf(f: Footprint): SeatSide[] {
  const hit = sideCache.get(f); if (hit) return hit;
  let out: SeatSide[] = [];
  if (f.cat && RULES.appliesTo.includes(f.cat) && !f.round) {
    if (f.seatSides) out = f.seatSides;
    else if (f.slots?.length) {
      const hw = f.w / 2, hd = f.d / 2, groups = new Map<string, { n: Pt; slots: [number, number, number][] }>();
      for (const s of f.slots) {
        // a chair faces (sin r, cos r); the person's back points the other way
        const fx = Math.sin(s[2]), fz = Math.cos(s[2]), n: Pt = Math.abs(fx) > Math.abs(fz) ? [fx > 0 ? -1 : 1, 0] : [0, fz > 0 ? -1 : 1], k = n.join();
        (groups.get(k) ?? groups.set(k, { n, slots: [] }).get(k)!).slots.push(s);
      }
      for (const { n, slots } of groups.values()) {
        const edge = n[0] ? hw : hd;
        if (slots.every(s => s[0] * n[0] + s[1] * n[1] >= edge - 0.01)) {
          out.push(n[0] ? { a: [n[0] * hw, -hd], b: [n[0] * hw, hd], n } : { a: [-hw, n[1] * hd], b: [hw, n[1] * hd], n });
        } else for (const s of slots) {
          // no edge to go by: the desk edge is taken to be 0.2 m in front of the chair, 0.7 m wide
          const cx = s[0] - n[0] * 0.2, cz = s[1] - n[1] * 0.2;
          out.push(n[0] ? { a: [cx, cz - 0.35], b: [cx, cz + 0.35], n } : { a: [cx - 0.35, cz], b: [cx + 0.35, cz], n });
        }
      }
    }
  }
  sideCache.set(f, out); return out;
}

interface Side { a: Pt; b: Pt; n: Pt; mid: Pt; zone: Pt[]; chair: Pt[]; back: Pt[]; edge: Pt[]; box: Box }
interface Piece { id: string; x: number; z: number; solid: boolean; chair: boolean; poly: Pt[]; tight: Pt[]; sides: Side[]; half: number }
interface Door { id: string; zone: Pt[]; swing: Pt[]; entry: Pt[]; box: Box; seg: Pt[]; n: Pt; face: Pt; depth: number }
/** a column of the building; `free` when it stands clear of every wall, so people walk past it on all sides */
interface Pillar { id: string; x: number; z: number; poly: Pt[]; box: Box; half: number; free: boolean }
interface Scene { walls: WallSeg[]; plan: World['plan']; pieces: Piece[]; wallPolys: Pt[][]; wallBoxes: Box[]; doors: Door[]; pillars: Pillar[]; before: Map<string, Map<string, number>>; all?: Violation[] }

const EPS = 0.005, SIDE_WALL = 0.15;
type Box = [x0: number, z0: number, x1: number, z1: number];
const boxOf = (p: Pt[]): Box => [Math.min(...p.map(q => q[0])), Math.min(...p.map(q => q[1])), Math.max(...p.map(q => q[0])), Math.max(...p.map(q => q[1]))];
const apart = (a: Box, b: Box) => a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1];
const add = (p: Pt, n: Pt, k: number): Pt => [p[0] + n[0] * k, p[1] + n[1] * k];

function pieceOf(f: Footprint, id: string, x: number, z: number, r: number): Piece {
  const c = Math.cos(r), s = Math.sin(r), at = (p: Pt): Pt => [x + c * p[0] + s * p[1], z - s * p[0] + c * p[1]], dir = (p: Pt): Pt => [c * p[0] + s * p[1], -s * p[0] + c * p[1]];
  const sides = f.flat || f.tuck ? [] : seatSidesOf(f).map(sd => {
    const a = at(sd.a), b = at(sd.b), n = dir(sd.n), len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    // zones stop a hair short of their edges, so a wall or piece that only touches a zone is not in it
    const a2 = add(a, t, 0.02), b2 = add(b, t, -0.02), box = (d: number): Pt[] => [a2, b2, add(b2, n, d - EPS), add(a2, n, d - EPS)];
    const zone = box(RULES.seatToWall);
    // for walls the zone is narrower still: a wall that runs alongside the seat, at the end of the desk, is not behind it
    const k = Math.min(SIDE_WALL, len / 4), a3 = add(a, t, k), b3 = add(b, t, -k), back = [a3, b3, add(b3, n, RULES.seatToWall - EPS), add(a3, n, RULES.seatToWall - EPS)];
    return { a, b, n, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Pt, zone, chair: box(RULES.chairSpace), back, edge: [a3, b3], box: boxOf(zone) };
  });
  return { id, x, z, solid: !f.flat, chair: !!f.tuck, poly: corners(obb(x, z, r, f.w, f.d, 0)), tight: corners(obb(x, z, r, f.w, f.d, 0.02)), sides, half: Math.hypot(f.w, f.d) / 2 };
}

const scenes = new WeakMap<Item[], Scene>();
function sceneOf(w: World): Scene {
  let sc = scenes.get(w.items);
  if (sc && sc.walls === w.walls && sc.plan === w.plan) return sc;
  const pieces: Piece[] = [];
  for (const it of w.items) { const f = w.fp(it.sku); if (f) pieces.push(pieceOf(f, it.id, it.x, it.z, it.r)); }
  const wallPolys: Pt[][] = [], doors: Door[] = [];
  for (const s of w.walls) {
    for (const [a0, a1] of solidRuns(s)) wallPolys.push(corners(wallBox(s, a0, a1)));
    for (const op of s.ops) {
      if (op.kind !== 'door' && op.kind !== 'glassdoor') continue;
      // an opening over 1.5 m is a pair of doors; the clear depth is never less than one leaf, so the swing stays free
      const leaf = op.w <= 1.5 ? op.w : op.w / 2, depth = Math.max(RULES.doorDepth, leaf);
      for (const sign of [1, -1]) {
        if (!s.rooms[sign > 0 ? 0 : 1]) continue;
        // the clear space is as wide as the door itself: a margin beside it as well left no room for a cabin
        // table in a 3 × 3 m cabin with its door in a corner (client's drawing, 8 Dec)
        const f0 = s.c + (sign * s.t) / 2, f1 = f0 + sign * depth, u0 = op.s, u1 = op.s + op.w, e = RULES.seatBesideDoor;
        const P = (u: number, v: number): Pt => (s.hz ? [u, v] : [v, u]);
        const box = (a: number, b: number, to = f1): Pt[] => [P(a, f0), P(b, f0), P(b, to - sign * EPS), P(a, to - sign * EPS)];
        doors.push({ id: op.id, zone: box(u0 + 0.02, u1 - 0.02), swing: box(op.s + 0.02, op.s + op.w - 0.02, f0 + sign * leaf), entry: box(u0 - e, u1 + e), box: boxOf(box(u0 - e, u1 + e)), seg: [P(op.s, f0), P(op.s + op.w, f0)], n: s.hz ? [0, sign] : [sign, 0], face: P(op.s + op.w / 2, f0), depth });
      }
    }
  }
  // the building's columns: behind a seat one counts as a wall does, and a piece can pinch a walkway against one
  const wallBoxes = wallPolys.map(boxOf);
  const pillars = columnsOf(w.plan).map((c): Pillar => {
    const poly = corners(columnBox(c)), box = boxOf(poly), k = RULES.noWalk, near: Box = [box[0] - k, box[1] - k, box[2] + k, box[3] + k];
    return { id: c.id, x: c.x, z: c.z, poly, box, half: Math.hypot(c.w, c.d) / 2, free: !wallPolys.some((wp, i) => !apart(near, wallBoxes[i]) && polyDistance(poly, wp) < k) };
  });
  sc = { walls: w.walls, plan: w.plan, pieces, wallPolys, wallBoxes, doors, pillars, before: new Map() };
  scenes.set(w.items, sc); return sc;
}

const hit = (a: Pt[], b: Pt[]) => polyDistance(a, b) < 1e-6;
const mk = (rule: RuleId, key: string, itemId: string, measured: number, required: number, at: Pt, more: Partial<Violation> = {}): Violation =>
  ({ rule, severity: RULES.severity[rule], key, itemId, measured: Math.max(0, measured), required, at, ...more });

/** the part of a convex shape where f ≥ 0 */
function clip(poly: Pt[], f: (p: Pt) => number): Pt[] {
  const out: Pt[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if (fp >= 0 !== fq >= 0) { const k = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); }
  });
  return out;
}
/**
 * How far behind a seat a wall stands, measured straight out from the desk edge; null when the
 * wall is not behind the seat at all but runs past the end of the desk (or through it).
 */
function behind(sd: Side, wall: Pt[]): number | null {
  const [a, b] = sd.edge, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  // the wall in the seat's own frame: u along the desk edge, v out behind the seat
  let w: Pt[] = wall.map(q => [(q[0] - a[0]) * t[0] + (q[1] - a[1]) * t[1], (q[0] - a[0]) * sd.n[0] + (q[1] - a[1]) * sd.n[1]]);
  w = clip(clip(w, q => q[0]), q => len - q[0]);
  if (w.length < 3) return null;
  const v = Math.min(...w.map(q => q[1]));
  return v < -0.05 ? null : Math.max(0, v);
}

/** rules a piece can break on its own: against walls and doors */
function solo(sc: Scene, p: Piece, out: Violation[]) {
  const behindSeat = new Set<string>();
  p.sides.forEach((sd, i) => {
    for (let k = 0; k < sc.wallPolys.length; k++) {
      const wp = sc.wallPolys[k];
      if (apart(sd.box, sc.wallBoxes[k]) || !hit(sd.back, wp)) continue;
      const m = behind(sd, wp);
      if (m != null && m < RULES.seatToWall - EPS) out.push(mk('seat-wall', `seat-wall:${p.id}:${i}`, p.id, m, RULES.seatToWall, add(sd.mid, sd.n, m / 2), { push: add([0, 0], sd.n, -(RULES.seatToWall - m)) }));
    }
    // a column behind the seat is in the way just as a wall is
    for (const c of sc.pillars) {
      if (apart(sd.box, c.box) || !hit(sd.back, c.poly)) continue;
      const m = behind(sd, c.poly);
      if (m != null && m < RULES.seatToWall - EPS) { behindSeat.add(c.id); out.push(mk('seat-wall', `seat-wall:${p.id}:${i}`, p.id, m, RULES.seatToWall, add(sd.mid, sd.n, m / 2), { columnId: c.id, push: add([0, 0], sd.n, -(RULES.seatToWall - m)) })); }
    }
  });
  if (!p.solid) return;
  const blocked = new Set<string>(), body = boxOf(p.poly);
  // a gap between a piece and a free-standing column that people would try to walk through, but is too narrow
  // (a column on a wall is part of the wall: the rules do not measure walkways along walls)
  if (!p.chair) for (const c of sc.pillars) {
    if (!c.free || behindSeat.has(c.id)) continue;
    const cut = p.half + c.half + RULES.minGap;
    if (Math.abs(p.x - c.x) > cut || Math.abs(p.z - c.z) > cut) continue;
    const gap = polyDistance(p.poly, c.poly);
    if (gap >= RULES.noWalk && gap < RULES.minGap - EPS) out.push(mk('aisle', `aisle:${p.id}:${c.id}`, p.id, gap, RULES.minGap, [(p.x + c.x) / 2, (p.z + c.z) / 2], { columnId: c.id }));
  }
  for (const d of sc.doors) {
    // a chair is easy to move: it is in the way only where the door itself swings
    if (apart(body, d.box) || !hit(p.tight, p.chair ? d.swing : d.zone)) continue;
    // how far into the clear space the piece reaches, measured out from the wall
    const reach = Math.min(...p.poly.map(c => (c[0] - d.face[0]) * d.n[0] + (c[1] - d.face[1]) * d.n[1]));
    blocked.add(d.id);
    out.push(mk('door', `door:${p.id}:${d.id}`, p.id, polyDistance(p.poly, d.seg), d.depth, d.face, { openingId: d.id, push: add([0, 0], d.n, d.depth - Math.max(0, reach)) }));
  }
  for (const sd of p.sides) for (const d of sc.doors) {
    if (blocked.has(d.id) || apart(sd.box, d.box) || !hit(sd.chair, d.entry)) continue;
    out.push(mk('seat-door', `seat-door:${p.id}:${d.id}`, p.id, polyDistance(sd.chair, d.seg), RULES.seatBesideDoor, sd.mid, { openingId: d.id }));
  }
}

/** rules between two pieces; `p` is the one being placed when there is one */
function pair(p: Piece, q: Piece, out: Violation[]) {
  if (!p.solid || !q.solid || p.chair || q.chair) return;
  const cut = p.half + q.half + RULES.backToBack + 0.05;
  if (Math.abs(p.x - q.x) > cut || Math.abs(p.z - q.z) > cut) return;
  const ids = p.id < q.id ? `${p.id}:${q.id}` : `${q.id}:${p.id}`, n0 = out.length;
  // two rows whose seat sides face each other: the people sit back to back
  for (const sa of p.sides) for (const sb of q.sides) {
    if (sa.n[0] * sb.n[0] + sa.n[1] * sb.n[1] > -0.98) continue;
    const gap = (sb.mid[0] - sa.mid[0]) * sa.n[0] + (sb.mid[1] - sa.mid[1]) * sa.n[1];
    if (gap <= 0 || gap >= RULES.backToBack - EPS) continue;
    const len = Math.hypot(sa.b[0] - sa.a[0], sa.b[1] - sa.a[1]) || 1, t: Pt = [(sa.b[0] - sa.a[0]) / len, (sa.b[1] - sa.a[1]) / len];
    const u = (c: Pt) => (c[0] - sa.a[0]) * t[0] + (c[1] - sa.a[1]) * t[1], u0 = Math.min(u(sb.a), u(sb.b)), u1 = Math.max(u(sb.a), u(sb.b));
    if (Math.min(len, u1) - Math.max(0, u0) <= 0.1) continue;
    out.push(mk('back-to-back', `back-to-back:${ids}`, p.id, gap, RULES.backToBack, [(sa.mid[0] + sb.mid[0]) / 2, (sa.mid[1] + sb.mid[1]) / 2], { otherId: q.id, push: add([0, 0], sa.n, -(RULES.backToBack - gap)) }));
  }
  if (out.length > n0) return;
  // a piece standing in the space behind someone's seat
  for (const [o, i, mine] of [[p, q, true], [q, p, false]] as const) for (const sd of o.sides) {
    if (!hit(sd.zone, i.tight)) continue;
    const m = polyDistance([sd.a, sd.b], i.poly);
    if (m < RULES.seatToWall - EPS) out.push(mk('seat-piece', `seat-piece:${o.id}:${i.id}`, o.id, m, RULES.seatToWall, add(sd.mid, sd.n, m / 2), { otherId: i.id, push: add([0, 0], sd.n, (mine ? -1 : 1) * (RULES.seatToWall - m)) }));
  }
  if (out.length > n0) return;
  const gap = polyDistance(p.poly, q.poly);
  if (gap >= RULES.noWalk && gap < RULES.minGap - EPS) out.push(mk('aisle', `aisle:${ids}`, p.id, gap, RULES.minGap, [(p.x + q.x) / 2, (p.z + q.z) / 2], { otherId: q.id }));
}

/** one entry per problem: the worst measurement wins, blocking rules first */
function tidy(list: Violation[]): Violation[] {
  const by = new Map<string, Violation>();
  for (const v of list) { const o = by.get(v.key); if (!o || v.measured < o.measured) by.set(v.key, v); }
  return [...by.values()].sort((a, b) => (a.severity === b.severity ? a.measured / a.required - b.measured / b.required : a.severity === 'block' ? -1 : 1));
}

/** every broken rule in the design */
export function checkDesign(w: World): Violation[] {
  const sc = sceneOf(w);
  if (sc.all) return sc.all;
  const out: Violation[] = [];
  for (let i = 0; i < sc.pieces.length; i++) { solo(sc, sc.pieces[i], out); for (let j = i + 1; j < sc.pieces.length; j++) pair(sc.pieces[i], sc.pieces[j], out); }
  return (sc.all = tidy(out));
}

/** the rules that would be broken with this piece at (x, z, r): its own seats, other pieces' seats it would crowd, doors */
export function checkPlacement(w: World, it: Pick<Item, 'id' | 'sku'>, x: number, z: number, r: number): Violation[] {
  const f = w.fp(it.sku); if (!f) return [];
  const sc = sceneOf(w), p = pieceOf(f, it.id, x, z, r), out: Violation[] = [];
  solo(sc, p, out);
  for (const q of sc.pieces) if (q.id !== it.id) pair(p, q, out);
  return tidy(out);
}

/**
 * The blocking rules this move would newly break. A piece that already breaks a rule where it stands
 * (an imported layout) may still be moved, as long as the move does not make that worse.
 */
export function newRuleBreaks(w: World, it: Pick<Item, 'id' | 'sku'>, x: number, z: number, r: number): Violation[] {
  const now = checkPlacement(w, it, x, z, r).filter(v => v.severity === 'block');
  if (!now.length) return now;
  const cur = w.items.find(i => i.id === it.id); if (!cur) return now;
  const sc = sceneOf(w);
  let was = sc.before.get(cur.id);
  if (!was) { was = new Map(checkPlacement(w, cur, cur.x, cur.z, cur.r).filter(v => v.severity === 'block').map(v => [v.key, v.measured])); sc.before.set(cur.id, was); }
  return now.filter(v => { const m = was!.get(v.key); return m === undefined || v.measured < m - 0.01; });
}

/** floor areas to show while a piece is placed or moved: the space behind its seats, and the clear space at doors */
export interface Zones { seats: Pt[][]; doors: Pt[][] }
export function zonesFor(w: World, it: Pick<Item, 'id' | 'sku'> | null, x = 0, z = 0, r = 0): Zones {
  const sc = sceneOf(w), f = it && w.fp(it.sku);
  return { seats: f && it ? pieceOf(f, it.id, x, z, r).sides.map(s => s.zone) : [], doors: sc.doors.map(d => d.zone) };
}

/** the layout-check list: every broken rule except the ones the user chose to ignore */
export function openChecks(w: World, ignored: string[] | undefined): Violation[] {
  const all = checkDesign(w);
  return ignored?.length ? all.filter(v => !ignored.includes(v.key)) : all;
}
