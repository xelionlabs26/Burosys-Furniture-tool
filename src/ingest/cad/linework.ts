import type { Pt } from './dxf.ts';
import type { Leaf } from './geom.ts';
import { dot, len, sub, unit, type V } from '../place.ts';

/**
 * Shapes out of bare line work, in metres: what a desk, a table or a chair looks like when it is not a
 * block and not one closed outline. Many drawings are exploded (every desk four lines, every chair a
 * handful of lines and arcs), and many blocks are drawn that way inside.
 */

/** [x0, y0, x1, y1] in the frame at hand */
export type Rc = [number, number, number, number];
/** one piece of line work, in metres in the frame at hand; `of` are the lines it was put together from */
export interface Bit { pts: V[]; shut: boolean; curved: boolean; circle: boolean; bx: Rc; of: Leaf[] }

const boxV = (pts: V[]): Rc => { const b: Rc = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of pts) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); } return b; };
/** drawn with a curve: an arc, a circle, a spline, or a polyline with a bulge or many short edges */
export const curved = (l: Leaf) => l.src.type === 'ARC' || l.src.type === 'CIRCLE' || l.src.type === 'ELLIPSE' || l.src.type === 'SPLINE' || (l.src.type === 'POLY' && (!!l.src.bulge || l.pts.length >= 8));
/** the points of an outline without repeats */
export const tidy = (pts: V[]): V[] => { const out: V[] = []; for (const q of pts) if (!out.length || len(sub(q, out[out.length - 1])) > 0.005) out.push(q); return out; };

export function bitOf(l: Leaf, map: (p: Pt) => V): Bit {
  const pts = tidy(l.pts.map(map)), n = pts.length;
  // drawn round and on over its own first edge: closed, and a little more
  if (!l.closed && n > 4 && len(sub(pts[0], pts[n - 2])) <= 0.005) { const a = sub(pts[1], pts[0]), b = sub(pts[n - 1], pts[0]); if (len(b) <= len(a) + 0.005 && dot(unit(a), unit(b)) > 0.999) pts.pop(); }
  const ends = pts.length > 2 && len(sub(pts[0], pts[pts.length - 1])) <= 0.005;
  if (ends) pts.pop();
  return { pts, shut: l.closed || ends, curved: curved(l), circle: l.src.type === 'CIRCLE', bx: boxV(pts), of: [l] };
}

const areaOf = (pts: V[]) => { let a = 0; for (let k = 0; k < pts.length; k++) { const p = pts[k], q = pts[(k + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
const insideOf = (pts: V[], x: number, y: number) => { let c = false; for (let k = 0, j = pts.length - 1; k < pts.length; j = k++) { const p = pts[k], q = pts[j]; if ((p[1] > y) !== (q[1] > y) && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) c = !c; } return c; };
const convex = (pts: V[]) => { let s = 0; for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length], c = pts[(k + 2) % pts.length], e = sub(b, a), f = sub(c, b), x = e[0] * f[1] - e[1] * f[0]; if (Math.abs(x) < 1e-4 * len(e) * len(f) + 1e-9) continue; if (s && Math.sign(x) !== s) return false; s = Math.sign(x); } return true; };

/**
 * A closed outline that is not a plain rectangle, given in a frame it is square to: a table with
 * rounded or cut corners is its box, and so is an oval or a boat-shaped one (`oval`); an L-shaped desk is
 * its deeper arm (`main`) with the other arm as its return (`ret`). Null for anything else.
 */
export function outlineOf(pts: V[]): { main: Rc; ret?: Rc; oval?: boolean } | null {
  const [x0, y0, x1, y1] = boxV(pts), W = x1 - x0, H = y1 - y0;
  if (Math.min(W, H) < 0.3 || Math.max(W, H) < 0.6 || Math.max(W, H) > (Math.min(W, H) <= 2.6 ? 14 : 6)) return null;
  const area = Math.abs(areaOf(pts));
  if (area >= 0.9 * W * H) return { main: [x0, y0, x1, y1] };
  if (area >= 0.74 * W * H && pts.length >= 5 && convex(pts)) return { main: [x0, y0, x1, y1], oval: true };
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const filled = (q: Rc) => { for (let i = 0; i < 9; i++) for (let j = 0; j < 5; j++) if (!insideOf(pts, q[0] + 0.02 + ((q[2] - q[0] - 0.04) * i) / 8, q[1] + 0.02 + ((q[3] - q[1] - 0.04) * j) / 4)) return false; return true; };
  // the deepest strip along each side of the box that is all desk
  const arms: Rc[] = [], cuts = (v: number[]) => [...new Set(v.map(t => Math.round(t * 200) / 200))];
  for (const side of [0, 1, 2, 3]) {
    let best: Rc | null = null, deep = 0;
    for (const v of cuts(side < 2 ? ys : xs)) {
      const t = side === 0 ? v - y0 : side === 1 ? y1 - v : side === 2 ? v - x0 : x1 - v;
      if (t < 0.3 || t <= deep || t > (side < 2 ? H : W) - 0.2) continue;
      const q: Rc = side === 0 ? [x0, y0, x1, v] : side === 1 ? [x0, v, x1, y1] : side === 2 ? [x0, y0, v, y1] : [v, y0, x1, y1];
      if (filled(q)) { best = q; deep = t; }
    }
    if (best) arms.push(best);
  }
  if (!arms.length) return null;
  const depth = (q: Rc) => Math.min(q[2] - q[0], q[3] - q[1]), length = (q: Rc) => Math.max(q[2] - q[0], q[3] - q[1]);
  arms.sort((p, q) => depth(q) - depth(p) || length(q) - length(p));
  return { main: arms[0], ...(arms[1] ? { ret: arms[1] } : {}) };
}

/**
 * The arms of an outline that is no box and no L: three desks at 120° to each other are one Y-shaped top.
 * An arm is the desk between two level edges, 0.4 to 1.0 m apart. Two arms or more, else none.
 */
export function armsOf(pts: V[]): { c: V; w: number; d: number; a: V; b: V }[] {
  const out: { c: V; w: number; d: number; a: V; b: V }[] = [], n = pts.length; if (n < 6 || n > 40) return out;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const p = pts[i], q = pts[(i + 1) % n], r = pts[j], s = pts[(j + 1) % n], e = sub(q, p), f = sub(s, r); if (len(e) < 0.55 || len(f) < 0.55) continue;
    const a = unit(e), b: V = [-a[1], a[0]]; if (dot(a, unit(f)) > -0.999) continue;
    const across = dot(sub(r, p), b), lo = Math.max(0, Math.min(dot(sub(r, p), a), dot(sub(s, p), a))), hi = Math.min(len(e), Math.max(dot(sub(r, p), a), dot(sub(s, p), a)));
    if (Math.abs(across) < 0.4 || Math.abs(across) > 1.0 || hi - lo < 0.55 || hi - lo < Math.abs(across)) continue;
    const c: V = [p[0] + a[0] * (lo + hi) / 2 + b[0] * across / 2, p[1] + a[1] * (lo + hi) / 2 + b[1] * across / 2]; if (!insideOf(pts, c[0], c[1])) continue;
    out.push({ c, w: hi - lo, d: Math.abs(across), a, b });
  }
  return out.length >= 2 ? out : [];
}

/**
 * Four desks set in a cross, each person in a corner of it, turned 45° (a "cubicle" of four). However it is drawn,
 * closed or open, with or without its screens, each desk has one inner corner: two level edges at a right angle, met
 * straight or by a short slant or curve. Four of them that open outwards round one middle are one cluster. It is read
 * as the desk through its middle, two people a side; the two other arms are the desks' returns.
 * L-shaped desks in a row have such corners too, but there each person faces the desk squarely: in a cross every chair
 * stands on the diagonal of its corner. Drawn with no chairs at all, a cross stands by itself.
 */
export interface Cross { c: V; a: V; b: V; w: number; d: number; reach: number }
export function crossesOf(lines: { pts: V[]; shut: boolean }[], chairs: V[]): Cross[] {
  const at: { p: V; a: V; b: V; m: number; n: number }[] = [];
  for (const { pts, shut } of lines) {
    const n = pts.length; if (n < 3 || n > 60) continue;
    const edge = (k: number): [V, V] | null => { if (!shut && (k < 0 || k >= n - 1)) return null; return [pts[(k + n) % n], pts[(k + 1) % n]]; };
    for (let i = 0; i < (shut ? n : n - 1); i++) {
      const e = edge(i)!, m = len(sub(e[1], e[0])); if (m < 0.33 || m > 1.3) continue;
      let way = 0;
      for (let j = i + 1; j < i + Math.min(n, 24); j++) {
        const f = edge(j); if (!f) break;
        const o = len(sub(f[1], f[0])), a = unit(sub(e[0], e[1])), b = unit(sub(f[1], f[0]));
        const slant = Math.abs(dot(a, b)) > 0.03 && Math.abs(dot(a, b)) < 0.997;
        if (o < 0.33 || (slant && o <= 0.5)) { way += o; if (way > 0.6) break; continue; }
        if (len(sub(f[0], e[1])) <= 0.55 && Math.abs(dot(a, b)) < 0.03 && o <= 1.3) {
          // where the two edges would meet
          const back = Math.abs(dot(sub(f[0], e[1]), a)), p: V = [e[1][0] - a[0] * back, e[1][1] - a[1] * back];
          // the corner opens away from the desk: the corner of a plain rectangle opens into it
          if (len(sub(f[0], p)) <= 0.4 && Math.abs(dot(sub(f[0], p), a)) < 0.02 && !((shut || n > 4) && insideOf(pts, p[0] + (a[0] + b[0]) * 0.28, p[1] + (a[1] + b[1]) * 0.28))) at.push({ p, a, b, m: m + back, n: o + len(sub(f[0], p)) });
        }
        break;
      }
    }
  }
  const out: Cross[] = [], used = new Set<number>();
  const same = (u: V, v: V) => dot(u, v) > 0.999;
  // a large drawing has thousands of corners: each looks only at those within 2 m of it
  const grid = new Map<string, number[]>(), cell = (v: number) => Math.floor(v / 2);
  at.forEach((t, n) => { const k = `${cell(t.p[0])},${cell(t.p[1])}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(n); });
  const close = (p: V) => { const l: number[] = []; for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) l.push(...(grid.get(`${cell(p[0]) + x},${cell(p[1]) + y}`) ?? [])); return l; };
  for (let i = 0; i < at.length; i++) {
    if (used.has(i)) continue;
    const q = at[i], by = close(q.p), find = (dx: V, side: V, stay: V) => { let best = -1, bd = Infinity; for (const j of by) { if (j === i || used.has(j)) continue; const t = at[j], r = sub(t.p, q.p), x = -dot(r, dx); if (x < 0.75 || x > 1.8 || Math.abs(dot(r, stay)) > 0.05 || !((same(t.a, side) && same(t.b, stay)) || (same(t.b, side) && same(t.a, stay)))) continue; if (x < bd) { bd = x; best = j; } } return best; };
    const nA: V = [-q.a[0], -q.a[1]], nB: V = [-q.b[0], -q.b[1]], j = find(q.a, nA, q.b), k = find(q.b, nB, q.a); if (j < 0 || k < 0) continue;
    const far: V = [at[j].p[0] + at[k].p[0] - q.p[0], at[j].p[1] + at[k].p[1] - q.p[1]], l = by.find(n => { const t = at[n]; return !used.has(n) && len(sub(t.p, far)) < 0.06 && ((same(t.a, nA) && same(t.b, nB)) || (same(t.b, nA) && same(t.a, nB))); }); if (l === undefined) continue;
    const w = len(sub(at[j].p, q.p)), d = len(sub(at[k].p, q.p)), c: V = [(q.p[0] + far[0]) / 2, (q.p[1] + far[1]) / 2], along = w + 2 * q.m, up = d + 2 * q.n;
    if (Math.max(along, up) > 4.2 || Math.min(along, up) < 2 || Math.abs(along - up) > 0.1) continue;
    // who sits in each of the four corners
    const sat = [i, j, k, l].map(n => chairs.flatMap(ch => { const r = sub(ch, at[n].p), x = dot(r, at[n].a), y = dot(r, at[n].b); return x > 0 && y > 0 && x < at[n].m + 0.2 && y < at[n].n + 0.2 ? [Math.abs(x - y)] : []; })), some = sat.flat();
    if (some.length && sat.some(q => q.length !== 1 || q[0] > 0.12)) continue;
    // and nothing carries on from its arms
    if (by.some(n => { const r = sub(at[n].p, c), x = Math.abs(dot(r, q.a)), y = Math.abs(dot(r, q.b)); return Math.max(x - along / 2, y - up / 2) > 0.02 && Math.max(x - along / 2, y - up / 2) < 0.5; })) continue;
    [i, j, k, l].forEach(n => used.add(n)); for (const n of by) if (len(sub(at[n].p, c)) < Math.max(along, up) / 2) used.add(n);
    // the longer way is the desk; its depth is the two desks back to back
    out.push(along >= up ? { c, a: q.a, b: q.b, w: along, d, reach: up / 2 } : { c, a: q.b, b: [-q.a[0], -q.a[1]], w: up, d: w, reach: along / 2 });
  }
  return out;
}

/**
 * A curved counter: an outline that keeps one depth along a bend. It is read as a straight one, as long as the
 * bend is from end to end and standing in its middle.
 */
export function bandOf(pts: V[]): { c: V; w: number; d: number; a: V; b: V } | null {
  let round = 0, ax = 0, ay = 0, s2 = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length], k = p[0] * q[1] - q[0] * p[1]; round += len(sub(q, p)); s2 += k; ax += (p[0] + q[0]) * k; ay += (p[1] + q[1]) * k; }
  const area = Math.abs(s2) / 2, root = (round / 2) ** 2 - 4 * area; if (area < 0.6 || root <= 0) return null;
  const long = (round / 2 + Math.sqrt(root)) / 2, deep = area / long; if (deep < 0.35 || deep > 1.1 || long < 1.4 || long > 9 || long < deep * 2) return null;
  // a bend has the same shape seen from its middle: along the chord it is longest
  let a: V = [1, 0], far = 0; for (const p of pts) for (const q of pts) { const v = sub(q, p), m = len(v); if (m > far) { far = m; a = unit(v); } }
  const c: V = [ax / (3 * s2), ay / (3 * s2)];
  return far >= long * 0.6 ? { c, w: far, d: deep, a, b: [-a[1], a[0]] } : null;
}

/** desks drawn as four single lines: two level lines over the same stretch, closed by an upright one at each end */
export function lineRects(bits: Bit[]): Bit[] {
  const T = 0.012, hs: { q: Rc; b: Bit }[] = [], vs: { q: Rc; b: Bit }[] = [], out: Bit[] = [];
  for (const b of bits) {
    if (b.shut || b.pts.length < 2) continue;
    for (let k = 0; k < b.pts.length - 1; k++) {
      const p = b.pts[k], q = b.pts[k + 1];
      if (Math.abs(p[1] - q[1]) <= 0.006 && Math.abs(p[0] - q[0]) >= 0.25) hs.push({ q: [Math.min(p[0], q[0]), (p[1] + q[1]) / 2, Math.max(p[0], q[0]), 0], b });
      else if (Math.abs(p[0] - q[0]) <= 0.006 && Math.abs(p[1] - q[1]) >= 0.25) vs.push({ q: [(p[0] + q[0]) / 2, Math.min(p[1], q[1]), 0, Math.max(p[1], q[1])], b });
    }
  }
  vs.sort((a, b) => a.q[0] - b.q[0]); hs.sort((a, b) => a.q[0] - b.q[0] || a.q[1] - b.q[1]);
  const first = (x: number) => { let lo = 0, hi = vs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (vs[m].q[0] < x) lo = m + 1; else hi = m; } return lo; };
  const upright = (x: number, y0: number, y1: number) => { for (let k = first(x - T); k < vs.length && vs[k].q[0] <= x + T; k++) if (vs[k].q[1] <= y0 + T && vs[k].q[3] >= y1 - T) return vs[k].b; return null; };
  for (let i = 0; i < hs.length; i++) {
    const lo = hs[i].q; let best = -1;
    // the next level line above it over the same stretch: two desks front to back are two rectangles, not three
    for (let j = i + 1; j < hs.length && hs[j].q[0] <= lo[0] + T; j++) best = nearer(j, best);
    for (let j = i - 1; j >= 0 && hs[j].q[0] >= lo[0] - T; j--) best = nearer(j, best);
    function nearer(j: number, b: number) { const q = hs[j].q; return Math.abs(q[2] - lo[2]) <= T && q[1] - lo[1] >= 0.25 && (b < 0 || q[1] < hs[b].q[1]) ? j : b; }
    if (best < 0) continue;
    const hi = hs[best].q, l = upright(lo[0], lo[1], hi[1]), r = l && upright(lo[2], lo[1], hi[1]); if (!l || !r) continue;
    const bx: Rc = [lo[0], lo[1], lo[2], hi[1]];
    out.push({ pts: [[bx[0], bx[1]], [bx[2], bx[1]], [bx[2], bx[3]], [bx[0], bx[3]]], shut: true, curved: false, circle: false, bx, of: [hs[i].b, hs[best].b, l, r].flatMap(b => b.of) });
  }
  return out;
}

/** open lines and arcs that run end to end and close, with nothing else joining on the way: one outline each */
export function loopsOf(bits: Bit[]): Bit[] {
  const key = (p: V) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`, at = new Map<string, number[]>(), list = bits.filter(b => !b.shut && b.pts.length >= 2);
  // ends within 5 mm meet, wherever the 1 cm grid falls
  const near = (p: V) => { const out = new Set<number>(), x = Math.round(p[0] * 100), y = Math.round(p[1] * 100); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const k of at.get(`${x + i},${y + j}`) ?? []) { const b = list[k >> 1].pts, e = k & 1 ? b[b.length - 1] : b[0]; if (len(sub(e, p)) <= 0.006) out.add(k); } return [...out]; };
  list.forEach((b, i) => { for (const [e, p] of [[0, b.pts[0]], [1, b.pts[b.pts.length - 1]]] as [number, V][]) { const k = key(p); (at.get(k) ?? at.set(k, []).get(k)!).push(i * 2 + e); } });
  const used = new Set<number>(), out: Bit[] = [];
  for (let i = 0; i < list.length; i++) {
    if (used.has(i)) continue;
    const run = [i], pts: V[] = [...list[i].pts]; let end = i * 2 + 1, ok = false;
    while (run.length <= 40) {
      const p = pts[pts.length - 1], meet = near(p); if (meet.length !== 2) break;
      const next = meet.find(k => k !== end); if (next === undefined) break;
      if (next >> 1 === i) { ok = run.length > 1; break; }
      if (run.includes(next >> 1)) break;
      const q = list[next >> 1].pts; pts.push(...(next & 1 ? [...q].reverse() : q).slice(1)); run.push(next >> 1); end = next ^ 1;
    }
    if (!ok) continue;
    run.forEach(k => used.add(k)); const t = tidy(pts); if (len(sub(t[0], t[t.length - 1])) <= 0.006) t.pop();
    out.push({ pts: t, shut: true, curved: run.some(k => list[k].curved), circle: false, bx: boxV(t), of: run.flatMap(k => list[k].of) });
  }
  return out;
}

export interface SeatSet { bx: Rc; of: Leaf[]; sure: boolean; curve: boolean }
/**
 * Chairs drawn in place: line work that keeps together, is the size of a chair and stands off the desks (`tops`
 * says how far a point is from the nearest desk, 0 on it, and how deep in it). With a curve in it, or a seat with
 * something more than its outline, it is a chair (`sure`); a bare rectangle may be one.
 */
export function seatSets(bits: Bit[], tops: (c: V) => { off: number; deep: number }): SeatSet[] {
  const size = (b: Rc) => [Math.min(b[2] - b[0], b[3] - b[1]), Math.max(b[2] - b[0], b[3] - b[1])], mid = (b: Rc): V => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  const list = bits.filter(b => { const [d, w] = size(b.bx); return w <= 1.0 && !(b.shut && d >= 0.66) && tops(mid(b.bx)).deep <= 0.05; }).sort((p, q) => p.bx[0] - q.bx[0]);
  const up = list.map((_, k) => k), head = (k: number): number => { while (up[k] !== k) k = up[k] = up[up[k]]; return k; }, G = 0.03;
  for (let p = 0; p < list.length; p++) for (let q = p + 1; q < list.length && list[q].bx[0] <= list[p].bx[2] + G; q++) if (list[p].bx[1] <= list[q].bx[3] + G && list[q].bx[1] <= list[p].bx[3] + G) up[head(p)] = head(q);
  const sets = new Map<number, Bit[]>(); list.forEach((b, k) => { const h = head(k); (sets.get(h) ?? sets.set(h, []).get(h)!).push(b); });
  const out: SeatSet[] = [];
  for (const g of sets.values()) {
    const bx = boxV(g.flatMap(b => [[b.bx[0], b.bx[1]], [b.bx[2], b.bx[3]]] as V[])), [d, w] = size(bx); if (d < 0.35 || w > 0.85) continue;
    const t = tops(mid(bx)); if (t.deep > 0.05 || t.off > 0.62) continue;
    const seat = g.some(b => b.shut && size(b.bx)[0] >= 0.33 && size(b.bx)[1] <= 0.66), curve = g.some(b => b.curved);
    if (!seat && !curve) continue;
    out.push({ bx, of: g.flatMap(b => b.of), sure: curve || g.length > 1, curve });
  }
  return out;
}

/**
 * The back of a sofa or an armchair drawn with rounded corners: inside its outline a line runs along the back, and
 * the arms and the cushions stand on it. The unit vector towards the back, or null when it is not drawn as one.
 */
export function sofaBack(s: { c: V; w: number; d: number; a: V; b: V }, inside: Bit[]): V | null {
  const segs = inside.filter(b => !b.shut && !b.curved && b.pts.length >= 2).flatMap(b => b.pts.slice(1).map((q, k) => [b.pts[k], q] as [V, V]));
  for (const [dir, half, side] of [[s.b, s.d / 2, s.a], [[-s.b[0], -s.b[1]], s.d / 2, s.a], [s.a, s.w / 2, s.b], [[-s.a[0], -s.a[1]], s.w / 2, s.b]] as [V, number, V][]) {
    const long = side === s.a ? s.w : s.d;
    const back = segs.find(([p, q]) => { const e = sub(q, p); if (Math.abs(dot(e, dir)) > 0.02 || len(e) < 0.5 * long) return false; const h = half - dot(sub(p, s.c), dir); return h >= 0.08 && h <= 0.32; });
    if (!back) continue;
    const line = dot(sub(back[0], s.c), dir), arms = segs.filter(([p, q]) => { const e = sub(q, p); return Math.abs(dot(e, side)) <= 0.02 && len(e) >= 0.3 && Math.max(dot(sub(p, s.c), dir), dot(sub(q, s.c), dir)) <= line + 0.03; });
    if (arms.length >= 2) return dir;
  }
  return null;
}
