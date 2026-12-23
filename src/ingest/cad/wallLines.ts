import type { Pt } from './dxf.ts';

/**
 * Which lines on layers whose names say nothing are walls. All distances are real ones (metres), so the
 * answer does not depend on where the drawing sits.
 */
interface Seg { a: Pt; b: Pt; len: number; ux: number; uy: number; path: number }

/** segments by the square metres they pass through */
class Index {
  private cells = new Map<number, number[]>();
  readonly segs: Seg[];
  private readonly size: number;
  constructor(segs: Seg[], u: number) { this.segs = segs; this.size = 1 / u; segs.forEach((s, i) => { const n = Math.ceil(s.len / (this.size * 0.5)) + 1, seen = new Set<number>(); for (let k = 0; k <= n; k++) { const c = this.key(s.a[0] + ((s.b[0] - s.a[0]) * k) / n, s.a[1] + ((s.b[1] - s.a[1]) * k) / n); if (!seen.has(c)) { seen.add(c); (this.cells.get(c) ?? this.cells.set(c, []).get(c)!).push(i); } } }); }
  private key(x: number, y: number) { return Math.floor(x / this.size) * 2097152 + Math.floor(y / this.size); }
  /** every segment that passes within about a metre of this one */
  near(s: Seg, r = 1): number[] {
    const out = new Set<number>(), n = Math.ceil(s.len / this.size) + 1;
    for (let k = 0; k <= n; k++) { const x = s.a[0] + ((s.b[0] - s.a[0]) * k) / n, y = s.a[1] + ((s.b[1] - s.a[1]) * k) / n; for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (const q of this.cells.get(this.key(x + i * this.size, y + j * this.size)) ?? []) out.add(q); }
    return [...out];
  }
}

const segsOf = (paths: Pt[][], u: number, least: number): Seg[] => {
  const out: Seg[] = [];
  paths.forEach((p, k) => { for (let i = 0; i < p.length - 1; i++) { const len = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]); if (len * u >= least) out.push({ a: p[i], b: p[i + 1], len, ux: (p[i + 1][0] - p[i][0]) / len, uy: (p[i + 1][1] - p[i][1]) / len, path: k }); } });
  return out;
};

/** how far `o` runs beside `s`: its distance to the left (signed) and the stretch of `s` it covers, or null when it is not parallel */
function beside(s: Seg, o: Seg): { d: number; t0: number; t1: number } | null {
  if (Math.abs(s.ux * o.uy - s.uy * o.ux) > 0.03) return null;
  const at = (p: Pt) => (p[0] - s.a[0]) * s.ux + (p[1] - s.a[1]) * s.uy, off = (p: Pt) => (p[1] - s.a[1]) * s.ux - (p[0] - s.a[0]) * s.uy;
  const p = at(o.a), q = at(o.b), t0 = Math.max(0, Math.min(p, q)), t1 = Math.min(s.len, Math.max(p, q));
  return { d: (off(o.a) + off(o.b)) / 2, t0, t1 };
}
const covered = (spans: [number, number][]) => { let n = 0, end = -Infinity; for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) { if (b <= end) continue; n += b - Math.max(a, end); end = b; } return n; };

/** a closed outline the size of a piece of furniture: a desk, a table, a cupboard */
const pieceSized = (p: Pt[], u: number) => {
  const a = p[0], z = p[p.length - 1]; if (p.length < 4 || Math.hypot(a[0] - z[0], a[1] - z[1]) * u > 0.01) return false;
  let w = 0, d = Infinity;
  // across the direction of each side, so an outline drawn turned measures the same
  for (let i = 0; i < p.length - 1; i++) {
    const l = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]); if (l * u < 0.05) continue;
    const ux = (p[i + 1][0] - p[i][0]) / l, uy = (p[i + 1][1] - p[i][1]) / l; let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const q of p) { const s = q[0] * ux + q[1] * uy, t = -q[0] * uy + q[1] * ux; if (s < s0) s0 = s; if (s > s1) s1 = s; if (t < t0) t0 = t; if (t > t1) t1 = t; }
    const m = Math.min(s1 - s0, t1 - t0) * u; if (m < d) { d = m; w = Math.max(s1 - s0, t1 - t0) * u; }
  }
  return d >= 0.38 && d <= 1.7 && w <= 4;
};

/** lines that are plainly not walls: outlines of furniture, and floor boards, tiles and treads (many lines, all the same step apart) */
function notWall(paths: Pt[][], u: number): { keep: Pt[][] } {
  const rest = paths.filter(p => !pieceSized(p, u)), segs = segsOf(rest, u, 0.3), ix = new Index(segs, u), bad = new Set<number>();
  segs.forEach((s, i) => {
    const off = [0];
    for (const o of ix.near(s, 3)) { if (o === i) continue; const b = beside(s, segs[o]); if (b && Math.abs(b.d) * u <= 2.6 && (b.t1 - b.t0 >= 0.5 * s.len || (b.t1 - b.t0) * u >= 1)) off.push(b.d * u); }
    if (off.length < 4) return;
    const levels = off.sort((a, b) => a - b).filter((v, k) => !k || v - off[k - 1] > 0.01);
    // five in a row, all the same step apart, with this line one of them; four when they are as far apart as tiles
    for (const step of new Set(levels.map(Math.abs).filter(v => v > 0.04 && v <= 1).map(v => Math.round(v * 200) / 200))) {
      let run = 1; for (const dir of [1, -1]) for (let k = 1; k <= 5 && levels.some(v => Math.abs(v - dir * k * step) <= 0.012); k++) run++;
      if (run >= (step >= 0.25 ? 4 : 5)) { bad.add(i); break; }
    }
  });
  if (!bad.size) return { keep: rest };
  const lost = new Map<number, Set<Seg>>(); for (const i of bad) (lost.get(segs[i].path) ?? lost.set(segs[i].path, new Set()).get(segs[i].path)!).add(segs[i]);
  const keep: Pt[][] = [];
  rest.forEach((p, k) => { const l = lost.get(k); if (!l) { keep.push(p); return; } const gone = [...l]; for (let i = 0; i < p.length - 1; i++) if (!gone.some(s => s.a === p[i] && s.b === p[i + 1])) keep.push([p[i], p[i + 1]]); });
  return { keep };
}

/**
 * Of the lines on layers whose names say nothing, those that are walls: drawn with a thickness (a second
 * line runs beside it, 4 to 36 cm away) and joined, end to end or across a doorway, to a wall we know. A
 * desk on layer 0, a sheet frame, a floor pattern or a diagonal across the drawing is none of that.
 */
export function wallLike(maybe: Pt[][], walls: Pt[][], u: number): Pt[][] {
  if (!maybe.length || !walls.length) return [];
  const loose = segsOf(notWall(maybe, u).keep, u, 0.03), solid = segsOf(walls, u, 0.03), all = [...loose, ...solid], ix = new Index(all, u), n = loose.length;
  const about = loose.map(s => ix.near(s));
  // a wall that has both its faces already: a line that runs along it a hand's breadth or more away is a dimension, a skirting or a tile
  const two = new Map<number, number>(), otherFace = (k: number, away: number) => {
    const key = k * 2 + (away > 0 ? 1 : 0), got = two.get(key); if (got !== undefined) return got;
    const w = all[k], side: [number, number][] = [];
    for (const o of ix.near(w)) { if (o === k || o < n) continue; const b = beside(w, all[o]); if (b && b.t1 > b.t0 && Math.sign(b.d) !== Math.sign(away) && Math.abs(b.d) * u >= 0.04 && Math.abs(b.d) * u <= 0.36) side.push([b.t0, b.t1]); }
    const f = covered(side) / w.len; two.set(key, f); return f;
  };
  const paired = loose.map((s, i) => {
    if (s.len * u < 0.3) return false;
    const side: [number, number][][] = [[], []];
    for (const o of about[i]) { if (o === i || all[o].len * u < 0.1) continue; const b = beside(s, all[o]); if (!b || b.t1 <= b.t0) continue; const d = Math.abs(b.d) * u; if (d >= 0.04 && d <= 0.36 && !(o >= n && d >= 0.12 && otherFace(o, beside(all[o], s)?.d ?? 0) >= 0.45)) side[b.d > 0 ? 0 : 1].push([b.t0, b.t1]); }
    return side.some(x => covered(x) >= 0.45 * s.len);
  });
  /** the end of one meets the other, or they are one wall with a doorway in it */
  const dist = (p: Pt, s: Seg) => { const t = Math.max(0, Math.min(s.len, (p[0] - s.a[0]) * s.ux + (p[1] - s.a[1]) * s.uy)); return Math.hypot(p[0] - s.a[0] - s.ux * t, p[1] - s.a[1] - s.uy * t) * u; };
  const joined = (s: Seg, o: Seg) => {
    if (dist(s.a, o) <= 0.1 || dist(s.b, o) <= 0.1 || dist(o.a, s) <= 0.1 || dist(o.b, s) <= 0.1) return true;
    const b = beside(s, o); if (!b || Math.abs(b.d) * u > 0.03) return false;
    return Math.min(Math.hypot(s.a[0] - o.a[0], s.a[1] - o.a[1]), Math.hypot(s.a[0] - o.b[0], s.a[1] - o.b[1]), Math.hypot(s.b[0] - o.a[0], s.b[1] - o.a[1]), Math.hypot(s.b[0] - o.b[0], s.b[1] - o.b[1])) * u <= 1;
  };
  const ok = new Uint8Array(n), queue: number[] = [];
  for (let i = 0; i < n; i++) if (paired[i] && about[i].some(o => o >= n && joined(loose[i], all[o]))) { ok[i] = 1; queue.push(i); }
  while (queue.length) { const i = queue.pop()!; for (const o of about[i]) if (o < n && paired[o] && !ok[o] && joined(loose[i], loose[o])) { ok[o] = 1; queue.push(o); } }
  // the short line that closes the end of a wall at a doorway
  const out = loose.filter((_, i) => ok[i]);
  loose.forEach((s, i) => {
    if (ok[i] || s.len * u > 0.4) return;
    const meets = (p: Pt) => about[i].some(o => (o >= n || ok[o]) && Math.min(Math.hypot(p[0] - all[o].a[0], p[1] - all[o].a[1]), Math.hypot(p[0] - all[o].b[0], p[1] - all[o].b[1])) * u <= 0.02);
    if (meets(s.a) && meets(s.b)) out.push(s);
  });
  return out.map(s => [s.a, s.b]);
}

/** in a drawing that names no walls: every line but those that are plainly something else */
export const perhapsWalls = (maybe: Pt[][], u: number): Pt[][] => notWall(maybe, u).keep;
