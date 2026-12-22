import type { CadModel, Pt } from './dxf.ts';
import { apply, blockBox, insertXfs, type Box, type Flat, type Leaf, type Xf } from './geom.ts';
import { classOf, plainName, type Classes } from './classify.ts';
import { dot, len, placeShapes, reach, sub, unit, type CatalogItem, type Chair, type ImportReport, type Placed, type Shape, type V } from '../place.ts';

/**
 * Furniture from a CAD layout. Architects draw chairs as blocks, but desks, tables and storage are
 * very often plain rectangles on a furniture layer. So: read both, let the chairs say what each
 * shape is and where people sit, then pick the closest catalogue piece.
 *
 * Everything here is in metres in the drawing's own frame (x right, y up). Angles are radians,
 * counter-clockwise. A piece's `front` is the direction of its seat side (the product's +z).
 */

export type { CatalogItem, ImportReport, PieceKind, Placed } from '../place.ts';

/**
 * Block references placed directly on the plan, counted by name: what BCOUNT gives for the same area.
 * Blocks inside other blocks are not counted, and neither are dimension, hatch and table blocks.
 */
export function blockCounts(model: CadModel, area: Box): { name: string; count: number }[] {
  const n = new Map<string, number>(), boxes = new Map<string, Box | null>();
  for (const e of model.entities) {
    if (e.type !== 'INSERT' || /^\*[DXT]/i.test(e.name!)) continue;
    const l = model.layers.get(e.layer); if (l && (l.frozen || l.off)) continue;
    const b = model.blocks.get(e.name!); if (!b || b.xref) continue;
    // a block is on the plan when the middle of its line work is: its insertion point can be far from what it draws
    const bx = blockBox(model, b.name, boxes), mid: Pt = bx ? [(bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2] : b.base;
    for (const m of insertXfs(e, b.base)) { const p = apply(m, mid); if (p[0] >= area.x0 && p[0] <= area.x1 && p[1] >= area.y0 && p[1] <= area.y1) n.set(e.name!, (n.get(e.name!) ?? 0) + 1); }
  }
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const FURN = /furn|fur[-_ ]|chair|seat|desk|table|workst|sofa/i;
const NOT_SHAPE = /text|txt|patt|hatch|dim|anno/i;
const NOT_FURN = /door|window|glaz|tree|plant|shaft|trap|sanit|toilet|\bwc\b|basin|sink|urinal|lift|stair|column|north|title/i;
const WET = /wash|toilet|w\.?c\.?\b|lavat|bath|rest\s*room/i;
const STORE = /storage|cabinet|credenza|locker|shel[fv]|rack|cupboard|wardrobe/i;
const NOT_FLOOR = /overhead|hanging|above|loft/i;
const MEET = /conf|meet|board|discuss|huddle|collab/i;
const LOUNGE = /sofa|seater|couch|settee|lounge|arm ?chair/;
const CABIN = /cabin|chamber|director|manager|\bmd\b|\bceo\b|\bcfo\b|\bhod\b|\bvp\b|president|partner|principal/i;

/** [x0, y0, x1, y1] in the frame at hand */
type Rc = [number, number, number, number];
/** drawn with a curve: an arc, a circle, a spline, or a polyline with a bulge or many short edges */
const curved = (l: Leaf) => l.src.type === 'ARC' || l.src.type === 'CIRCLE' || l.src.type === 'ELLIPSE' || l.src.type === 'SPLINE' || (l.src.type === 'POLY' && (!!l.src.bulge || l.pts.length >= 8));
/** the points of an outline without repeats */
const tidy = (pts: V[]): V[] => { const out: V[] = []; for (const q of pts) if (!out.length || len(sub(q, out[out.length - 1])) > 0.005) out.push(q); return out; };

/**
 * A closed outline that is not a plain rectangle, given in a frame it is square to: a table with
 * rounded or cut corners is its box; an L-shaped desk is its deeper arm (`main`) with the other arm
 * as its return (`ret`). Null for anything else.
 */
export function outlineOf(pts: V[]): { main: Rc; ret?: Rc } | null {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), W = x1 - x0, H = y1 - y0;
  if (Math.min(W, H) < 0.3 || Math.max(W, H) < 0.6 || Math.max(W, H) > 6) return null;
  let area = 0; for (let k = 0; k < pts.length; k++) { const p = pts[k], q = pts[(k + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }
  area = Math.abs(area) / 2;
  if (area >= 0.9 * W * H) return { main: [x0, y0, x1, y1] };
  const inside = (x: number, y: number) => { let c = false; for (let k = 0, j = pts.length - 1; k < pts.length; j = k++) { const p = pts[k], q = pts[j]; if ((p[1] > y) !== (q[1] > y) && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) c = !c; } return c; };
  const filled = (q: Rc) => { for (let i = 0; i < 9; i++) for (let j = 0; j < 5; j++) if (!inside(q[0] + 0.02 + ((q[2] - q[0] - 0.04) * i) / 8, q[1] + 0.02 + ((q[3] - q[1] - 0.04) * j) / 4)) return false; return true; };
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

export function findFurniture(model: CadModel, flat: Flat, area: Box, u: number, catalog: CatalogItem[], cls: Classes): { placed: Placed[]; report: ImportReport } {
  const inArea = (p: Pt) => p[0] >= area.x0 && p[0] <= area.x1 && p[1] >= area.y0 && p[1] <= area.y1;
  const M = (p: Pt): V => [p[0] * u, p[1] * u];
  const labels = flat.texts.filter(t => inArea(t.at) && /[a-z]{3}/i.test(t.text)).map(t => ({ text: t.text, at: M(t.at), layer: t.layer }));
  // room names, as opposed to notes about a piece of furniture
  const rooms = labels.filter(l => !FURN.test(l.layer) && !STORE.test(l.text));
  /** does the room label nearest to p (within reach) match? */
  const nearLabel = (p: V, within: number, test: RegExp) => { let text = '', bd = within; for (const l of rooms) { const d = len(sub(l.at, p)); if (d <= bd) { bd = d; text = l.text; } } return test.test(text); };

  /* 1. block references: chairs, and furniture drawn as a block */
  const chairs: Chair[] = [], shapes: Shape[] = [], boxes = new Map<string, Box | null>(), left = { rugs: 0, plants: 0, decor: 0 };
  /** shapes drawn as plain outlines: only these can turn out to be a rug */
  const plain = new Set<Shape>();
  /** chair-sized blocks that do not say what they are and are drawn with straight lines only */
  const weak: Chair[] = [];
  /** chair-sized blocks drawn as a box with a cross through it: tall units (lockers, cupboards), never chairs and never placed */
  const tall: Shape[] = [];
  /** a box with both of its diagonals drawn, and no curve: the drawing sign for a full-height unit */
  const crossed = (list: Leaf[], f: { cw: Pt; w: number; d: number; ex: V; ey: V }) => {
    const c = M(f.cw), corner = (p: Pt): [number, number] | null => { const r = sub(M(p), c), i = dot(r, f.ex) / (f.w / 2), j = dot(r, f.ey) / (f.d / 2); return Math.abs(Math.abs(i) - 1) <= 0.08 && Math.abs(Math.abs(j) - 1) <= 0.08 ? [Math.sign(i), Math.sign(j)] : null; };
    let up = false, down = false;
    for (const l of list) {
      if (l.pts.length !== 2) continue;
      const p = corner(l.pts[0]), q = corner(l.pts[1]); if (!p || !q || p[0] !== -q[0] || p[1] !== -q[1]) continue;
      if (p[0] * p[1] > 0) up = true; else down = true;
    }
    return up && down;
  };
  const of = new Map<number, Leaf[]>();
  for (const l of flat.leaves) if (l.ref >= 0) (of.get(l.ref) ?? of.set(l.ref, []).get(l.ref)!).push(l);
  const subs = flat.subs ?? [];
  const frame = (xf: Xf, bx: Box) => {
    const sx = Math.hypot(xf[0], xf[1]) || 1, sy = Math.hypot(xf[2], xf[3]) || 1;
    return { cw: apply(xf, [(bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2]), w: (bx.x1 - bx.x0) * sx * u, d: (bx.y1 - bx.y0) * sy * u, ex: [xf[0] / sx, xf[1] / sx] as V, ey: [xf[2] / sy, xf[3] / sy] as V };
  };
  type Frame = ReturnType<typeof frame>;
  const chairSized = (w: number, d: number) => Math.min(w, d) >= 0.35 && Math.max(w, d) <= 1.0;
  /** a block named as a table, desk or cabinet: never a chair, however small or curved */
  const TABLE_NAME = /table|\btbl\b|\bdesk|workst|work ?station|counter|console|cabinet|pedestal|storage/;
  /** a chair by its name or its layer, or by how it is drawn: chairs are drawn with curves, pedestals and tags are not */
  const saysSeat = (name: string, layer: string) => { const c = classOf(name); return c === 'seat' || (c === 'unknown' && classOf(layer) === 'seat'); };
  const decorOf = (name: string) => { const n = plainName(name); return /plant|tree|palm/.test(n) ? 'plants' : /\brugs?\b|carpet|\bmat\b/.test(n) ? 'rugs' : 'decor'; };

  /**
   * A block that holds a desk and the chairs at it (a "workstation" block, a discussion table with its
   * chairs): the chairs, and the desk as a shape. Null when the block holds no chair: then it is one piece.
   */
  const opened = (i: number, r: { name: string }, f: Frame): { chairs: Chair[]; shapes: Shape[] } | null => {
    const inner: Chair[] = [], rest: Leaf[] = [], parts = new Map<number, Leaf[]>();
    for (const l of of.get(i) ?? []) if (l.sub !== undefined) (parts.get(l.sub) ?? parts.set(l.sub, []).get(l.sub)!).push(l); else rest.push(l);
    for (const [k, list] of parts) {
      const sb = subs[k], bx = sb && blockBox(model, sb.name, boxes), g = bx ? frame(sb.xf, bx) : null;
      if (g && chairSized(g.w, g.d) && (saysSeat(sb.name, sb.layer) || list.some(curved))) inner.push({ c: M(g.cw), w: g.w, d: g.d, name: sb.name, ex: g.ex, ey: g.ey, front: g.ey });
      else rest.push(...list);
    }
    // the block's own frame, in metres
    const L = (p: Pt): V => { const q = M(p); return [dot(q, f.ex), dot(q, f.ey)]; }, back = (v: V): V => [f.ex[0] * v[0] + f.ey[0] * v[1], f.ex[1] * v[0] + f.ey[1] * v[1]];
    const boxL = (l: Leaf): Rc => { const b: Rc = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of l.pts) { const q = L(p); b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); } return b; };
    // curved line work that keeps together and is the size of a chair is a chair drawn into the block
    const cur = rest.filter(l => curved(l) && !(l.src.type === 'CIRCLE' && l.src.r! * u >= 0.3)), cb = cur.map(boxL), top = cur.map((_, k) => k), root = (k: number): number => top[k] === k ? k : (top[k] = root(top[k]));
    for (let p = 0; p < cur.length; p++) for (let q = p + 1; q < cur.length; q++) if (cb[p][0] <= cb[q][2] + 0.06 && cb[q][0] <= cb[p][2] + 0.06 && cb[p][1] <= cb[q][3] + 0.06 && cb[q][1] <= cb[p][3] + 0.06) top[root(p)] = root(q);
    const groups = new Map<number, Rc>(), member = new Set<Leaf>();
    cur.forEach((_, k) => { const t = root(k), g = groups.get(t); if (!g) groups.set(t, [...cb[k]] as Rc); else { g[0] = Math.min(g[0], cb[k][0]); g[1] = Math.min(g[1], cb[k][1]); g[2] = Math.max(g[2], cb[k][2]); g[3] = Math.max(g[3], cb[k][3]); } });
    for (const [t, g] of groups) {
      if (!chairSized(g[2] - g[0], g[3] - g[1])) continue;
      inner.push({ c: back([(g[0] + g[2]) / 2, (g[1] + g[3]) / 2]), w: g[2] - g[0], d: g[3] - g[1], name: `${r.name} (seat)`, ex: f.ex, ey: f.ey, front: f.ey });
      cur.forEach((l, k) => { if (root(k) === t) member.add(l); });
    }
    // what is left is the desk: closed rectangles, rectangles made of single lines, L shapes, circles
    let line = rest.filter(l => !member.has(l));
    const rcs: Rc[] = [], rounds: Shape[] = [], hs: Rc[] = [], vs: Rc[] = [];
    let ret: Rc | null = null;
    for (const l of line) {
      if (l.src.type === 'CIRCLE') { const rad = l.src.r! * u; if (rad >= 0.3 && rad <= 1.3) rounds.push({ c: (() => { const q = boxL(l); return back([(q[0] + q[2]) / 2, (q[1] + q[3]) / 2]); })(), w: rad * 2, d: rad * 2, a: [1, 0], b: [0, 1], round: true, fromBlock: r.name, A: [], B: [], E: [] }); continue; }
      const pts = tidy(l.pts.map(L)), shut = l.closed || (pts.length > 2 && len(sub(pts[0], pts[pts.length - 1])) <= 0.005);
      if (shut && pts.length > 1 && len(sub(pts[0], pts[pts.length - 1])) <= 0.005) pts.pop();
      if (shut && pts.length >= 4) { const o = outlineOf(pts); if (o) { rcs.push(o.main); if (o.ret && !ret) ret = o.ret; continue; } }
      for (let k = 0; k < pts.length - 1 + (shut ? 1 : 0); k++) {
        const p = pts[k], q = pts[(k + 1) % pts.length];
        if (Math.abs(p[1] - q[1]) <= 0.006 && Math.abs(p[0] - q[0]) >= 0.25) hs.push([Math.min(p[0], q[0]), (p[1] + q[1]) / 2, Math.max(p[0], q[0]), 0]);
        else if (Math.abs(p[0] - q[0]) <= 0.006 && Math.abs(p[1] - q[1]) >= 0.25) vs.push([(p[0] + q[0]) / 2, Math.min(p[1], q[1]), 0, Math.max(p[1], q[1])]);
      }
    }
    // two level lines over the same stretch, closed by an upright line at each end
    const upright = (x: number, y0: number, y1: number) => vs.some(v => Math.abs(v[0] - x) <= 0.012 && v[1] <= y0 + 0.012 && v[3] >= y1 - 0.012);
    for (let p = 0; p < hs.length && hs.length <= 60; p++) for (let q = 0; q < hs.length; q++) {
      const lo = hs[p], hi = hs[q];
      if (hi[1] - lo[1] < 0.25 || Math.abs(lo[0] - hi[0]) > 0.012 || Math.abs(lo[2] - hi[2]) > 0.012) continue;
      if (upright(lo[0], lo[1], hi[1]) && upright(lo[2], lo[1], hi[1])) rcs.push([lo[0], lo[1], lo[2], hi[1]]);
    }
    const mk = (q: Rc): Shape => {
      const c = back([(q[0] + q[2]) / 2, (q[1] + q[3]) / 2]), wx = q[2] - q[0], wy = q[3] - q[1];
      return wx >= wy ? { c, w: wx, d: wy, a: f.ex, b: f.ey, fromBlock: r.name, A: [], B: [], E: [] } : { c, w: wy, d: wx, a: f.ey, b: [-f.ex[0], -f.ex[1]], fromBlock: r.name, A: [], B: [], E: [] };
    };
    const big = rcs.filter(q => Math.min(q[2] - q[0], q[3] - q[1]) >= 0.25 && Math.max(q[2] - q[0], q[3] - q[1]) >= 0.6);
    /*
     * A chair drawn with no curve to tell it by: its rounded back and arms are dozens of short straight lines
     * (what AutoCAD leaves of a curve when a block is exploded or brought in from another program). Short and
     * slanting line work that keeps together, is the size of a chair and stands off the desk is a chair.
     * A keyboard or a screen drawn on the desk is not, and neither is a pedestal: its sides are long and square.
     */
    if (classOf(r.name) !== 'seat' && !LOUNGE.test(plainName(r.name))) {
      const slant = (p: V, q: V) => { const dx = Math.abs(p[0] - q[0]), dy = Math.abs(p[1] - q[1]); return Math.min(dx, dy) > Math.max(dx, dy) * 0.09; };
      const bits = line.map(l => {
        if (l.src.type === 'CIRCLE' || l.pts.length < 2) return null;
        const pts = l.pts.map(L), bx = boxL(l); if (Math.max(bx[2] - bx[0], bx[3] - bx[1]) > 1.0) return null;
        let n = 0, off = curved(l) ? 1 : 0;
        if (!curved(l)) for (let k = 0; k < pts.length - 1 + (l.closed ? 1 : 0); k++) { const p = pts[k], q = pts[(k + 1) % pts.length], s = slant(p, q); if (!s && len(sub(p, q)) >= 0.25) return null; n++; if (s) off++; }
        return { l, bx, n: Math.max(n, 1), off };
      }).filter(Boolean as unknown as <T>(x: T | null) => x is T).sort((p, q) => p.bx[0] - q.bx[0]);
      const up = bits.map((_, k) => k), head = (k: number): number => up[k] === k ? k : (up[k] = head(up[k]));
      for (let p = 0; p < bits.length; p++) for (let q = p + 1; q < bits.length && bits[q].bx[0] <= bits[p].bx[2] + 0.06; q++) if (bits[p].bx[1] <= bits[q].bx[3] + 0.06 && bits[q].bx[1] <= bits[p].bx[3] + 0.06) up[head(p)] = head(q);
      const sets = new Map<number, { g: Rc; n: number; off: number }>();
      bits.forEach((b, k) => { const t = head(k), g = sets.get(t); if (!g) sets.set(t, { g: [...b.bx] as Rc, n: b.n, off: b.off }); else { g.g[0] = Math.min(g.g[0], b.bx[0]); g.g[1] = Math.min(g.g[1], b.bx[1]); g.g[2] = Math.max(g.g[2], b.bx[2]); g.g[3] = Math.max(g.g[3], b.bx[3]); g.n += b.n; g.off += b.off; } });
      for (const [t, { g, n, off }] of sets) {
        const c: V = [(g[0] + g[2]) / 2, (g[1] + g[3]) / 2];
        if (n < 8 || off < 4 || !chairSized(g[2] - g[0], g[3] - g[1]) || big.some(q => c[0] > q[0] + 0.05 && c[0] < q[2] - 0.05 && c[1] > q[1] + 0.05 && c[1] < q[3] - 0.05)) continue;
        inner.push({ c: back(c), w: g[2] - g[0], d: g[3] - g[1], name: `${r.name} (seat)`, ex: f.ex, ey: f.ey, front: f.ey });
        bits.forEach((b, k) => { if (head(k) === t) member.add(b.l); });
      }
      line = line.filter(l => !member.has(l));
    }
    if (!inner.length) return null;
    if (!big.length) {
      if (rounds.length) return { chairs: inner, shapes: rounds };
      // a table drawn some other way: the outline of everything that is not a chair
      const all: Rc = [Infinity, Infinity, -Infinity, -Infinity];
      for (const l of line) { const q = boxL(l); all[0] = Math.min(all[0], q[0]); all[1] = Math.min(all[1], q[1]); all[2] = Math.max(all[2], q[2]); all[3] = Math.max(all[3], q[3]); }
      return { chairs: inner, shapes: Math.min(all[2] - all[0], all[3] - all[1]) >= 0.3 && Math.max(all[2] - all[0], all[3] - all[1]) >= 0.6 ? [mk(all)] : [] };
    }
    // the desk is the rectangle the chairs stand at; one that joins it is its return, one inside it a drawer
    const away = (q: Rc, c: V) => Math.hypot(Math.max(q[0] - c[0], 0, c[0] - q[2]), Math.max(q[1] - c[1], 0, c[1] - q[3]));
    const local = inner.map(ch => [dot(ch.c, f.ex), dot(ch.c, f.ey)] as V), size = (q: Rc) => (q[2] - q[0]) * (q[3] - q[1]);
    const score = (q: Rc) => local.reduce((a, c) => a + away(q, c), 0);
    const main = [...big].sort((p, q) => score(p) - score(q) || size(q) - size(p))[0], out = [mk(main)];
    for (const q of big) {
      if (q === main) continue;
      const within = q[0] >= main[0] - 0.02 && q[1] >= main[1] - 0.02 && q[2] <= main[2] + 0.02 && q[3] <= main[3] + 0.02;
      const same = Math.abs(q[0] - main[0]) + Math.abs(q[1] - main[1]) + Math.abs(q[2] - main[2]) + Math.abs(q[3] - main[3]) < 0.05;
      const joins = q[0] <= main[2] + 0.05 && main[0] <= q[2] + 0.05 && q[1] <= main[3] + 0.05 && main[1] <= q[3] + 0.05;
      if (within || same) continue;
      if (joins) { if (!ret || size(q) > size(ret)) ret = q; } else out.push(mk(q));
    }
    if (ret) out[0].ret = mk(ret);
    return { chairs: inner, shapes: [...out, ...rounds] };
  };

  flat.refs.forEach((r, i) => {
    const c = cls.ref[i];
    if (r.name.startsWith('*D') || (c !== 'furniture' && c !== 'seat' && c !== 'decor')) return;
    const bx = blockBox(model, r.name, boxes); if (!bx) return;
    const f = frame(r.xf, bx); if (!inArea(f.cw)) return;
    // rugs, plants and artwork are never furniture: counted, so the customer can be told, and left out
    if (c === 'decor') { left[decorOf(classOf(r.name) === 'decor' ? r.name : r.layer)]++; return; }
    if (NOT_FURN.test(r.name) || NOT_FURN.test(r.layer)) return;
    const { w, d, ex, ey } = f;
    if (chairSized(w, d) && TABLE_NAME.test(plainName(r.name)) && classOf(r.name) !== 'seat') {
      // a small table, desk or cabinet the size of a chair: its name says what it is, whatever curves it is drawn with
      // (a 900 mm round café table is a circle; it was read as a chair, stress test 21 Dec)
      const round = Math.abs(w - d) <= 0.05 && (of.get(i) ?? []).some(l => l.src.type === 'CIRCLE');
      const m = Math.max(w, d);
      shapes.push(round ? { c: M(f.cw), w: m, d: m, a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [], round: true }
        : w >= d ? { c: M(f.cw), w, d, a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [] } : { c: M(f.cw), w: d, d: w, a: ey, b: [-ex[0], -ex[1]], fromBlock: r.name, A: [], B: [], E: [] });
    } else if (chairSized(w, d)) {
      const ch: Chair = { c: M(f.cw), w, d, name: r.name, ex, ey, front: ey };
      if (c === 'seat' || saysSeat(r.name, r.layer) || (of.get(i) ?? []).some(curved)) chairs.push(ch);
      else if (crossed(of.get(i) ?? [], f)) tall.push(w >= d ? { c: M(f.cw), w, d, a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [], tall: true } : { c: M(f.cw), w: d, d: w, a: ey, b: [-ex[0], -ex[1]], fromBlock: r.name, A: [], B: [], E: [], tall: true });
      else weak.push(ch);
    } else if (Math.max(w, d) > 1.0 && Math.min(w, d) >= 0.3) {
      const parts = opened(i, r, f);
      if (parts) { chairs.push(...parts.chairs); shapes.push(...parts.shapes); }
      else {
        // a block too large to be a chair whose name says people sit on it: a sofa or an armchair
        const lounge = classOf(r.name) === 'seat' || LOUNGE.test(plainName(r.name)) ? { lounge: true } : {};
        shapes.push(w >= d ? { c: M(f.cw), w, d, a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [], ...lounge } : { c: M(f.cw), w: d, d: w, a: ey, b: [-ex[0], -ex[1]], fromBlock: r.name, A: [], B: [], E: [], ...lounge });
      }
    }
  });

  /* 2. loose rectangles, L shapes and circles on furniture layers */
  flat.leaves.forEach((l, n) => {
    const c = cls.leaf[n];
    if (l.ref >= 0 || (c !== 'furniture' && c !== 'seat' && c !== 'decor') || NOT_SHAPE.test(l.layer) || !inArea(l.pts[0])) return;
    if (c === 'decor') {
      // a closed outline on a rug or carpet layer is one rug
      if (l.closed && decorOf(l.layer) === 'rugs') { const xs = l.pts.map(p => p[0]), ys = l.pts.map(p => p[1]); if ((Math.max(...xs) - Math.min(...xs)) * u >= 0.8 && (Math.max(...ys) - Math.min(...ys)) * u >= 0.8) left.rugs++; }
      return;
    }
    if (l.src.type === 'CIRCLE') { const r = l.src.r! * u; if (r >= 0.2 && r <= 1.3) { const s: Shape = { c: M(l.src.at!), w: r * 2, d: r * 2, a: [1, 0], b: [0, 1], round: true, A: [], B: [], E: [] }; shapes.push(s); plain.add(s); } return; }
    if (l.src.type !== 'POLY') return;
    const pts = tidy(l.pts.map(M));
    if (pts.length > 1 && len(sub(pts[0], pts[pts.length - 1])) <= 0.005) pts.pop(); else if (!l.closed) return;
    if (pts.length === 4 && !l.src.bulge) {
      const e0 = sub(pts[1], pts[0]), e1 = sub(pts[2], pts[1]), e2 = sub(pts[3], pts[2]), l0 = len(e0), l1 = len(e1);
      if (l0 < 0.02 || l1 < 0.02 || Math.abs(dot(e0, e1)) > 0.02 * l0 * l1 || Math.abs(len(e2) - l0) > 0.02) return;
      const c: V = [(pts[0][0] + pts[2][0]) / 2, (pts[0][1] + pts[2][1]) / 2], long = l0 >= l1;
      const a = unit(long ? e0 : e1), s: Shape = { c, w: Math.max(l0, l1), d: Math.min(l0, l1), a, b: [-a[1], a[0]], A: [], B: [], E: [] };
      shapes.push(s); plain.add(s); return;
    }
    if (pts.length < 5 || pts.length > 80) return;
    // an L-shaped desk, or a table with rounded corners: read in the frame of its longest edge
    let a: V = [1, 0], best = 0;
    for (let k = 0; k < pts.length; k++) { const e = sub(pts[(k + 1) % pts.length], pts[k]), n = len(e); if (n > best) { best = n; a = unit(e); } }
    const b: V = [-a[1], a[0]], o = outlineOf(pts.map(p => [dot(p, a), dot(p, b)] as V)); if (!o) return;
    const mk = (q: Rc): Shape => {
      const cx = (q[0] + q[2]) / 2, cy = (q[1] + q[3]) / 2, c: V = [a[0] * cx + b[0] * cy, a[1] * cx + b[1] * cy], wx = q[2] - q[0], wy = q[3] - q[1];
      return wx >= wy ? { c, w: wx, d: wy, a, b, A: [], B: [], E: [] } : { c, w: wy, d: wx, a: b, b: [-a[0], -a[1]], A: [], B: [], E: [] };
    };
    const s = mk(o.main); if (o.ret) s.ret = mk(o.ret);
    shapes.push(s);
  });
  // accessories (monitors, keyboards), oversized outlines and duplicates go
  let rects = shapes.filter(s => s.d >= 0.25 && s.w <= 14 && s.d <= 2.6);
  rects = rects.filter((s, i) => !rects.some((o, j) => j < i && !!o.round === !!s.round && len(sub(o.c, s.c)) < 0.03 && Math.abs(o.w - s.w) < 0.03 && Math.abs(o.d - s.d) < 0.03));
  // a block that does not say it is a chair and is drawn with straight lines: a chair unless it mostly stands inside desks (a pedestal)
  {
    const deep = (ch: Chair) => rects.some(s => { if (s.round) return false; const r = sub(ch.c, s.c); return Math.abs(dot(r, s.a)) <= s.w / 2 - 0.18 && Math.abs(dot(r, s.b)) <= s.d / 2 - 0.18; });
    const share = new Map<string, [number, number]>();
    for (const ch of weak) { const v = share.get(ch.name) ?? share.set(ch.name, [0, 0]).get(ch.name)!; v[0] += deep(ch) ? 1 : 0; v[1]++; }
    for (const ch of weak) { const v = share.get(ch.name)!; if (v[0] * 2 < v[1]) chairs.push(ch); }
  }
  // an outline with a chair standing wholly on it is a rug or a floor pattern, not a table: nobody sits in the middle of a table
  {
    const on = (s: Shape, ch: Chair) => { const r = sub(ch.c, s.c), m = Math.max(ch.w, ch.d) / 2; return s.round ? len(r) <= s.w / 2 - m : Math.abs(dot(r, s.a)) <= s.w / 2 - m && Math.abs(dot(r, s.b)) <= s.d / 2 - m; };
    const rugs = new Set(rects.filter(s => plain.has(s) && chairs.some(ch => on(s, ch))));
    // an outline too deep to be a table was never placed; with a chair on it, it is a rug too
    const wide = shapes.filter(s => plain.has(s) && s.d > 2.6 && s.w <= 14 && chairs.some(ch => on(s, ch))).length;
    left.rugs += rugs.size + wide; rects = rects.filter(s => !rugs.has(s));
  }
  const within = (s: Shape, o: Shape) => o !== s && o.w * o.d > s.w * s.d * 1.15 && [[1, 1], [1, -1], [-1, 1], [-1, -1]].every(([i, j]) => { const p: V = [s.c[0] + s.a[0] * i * s.w / 2 + s.b[0] * j * s.d / 2, s.c[1] + s.a[1] * i * s.w / 2 + s.b[1] * j * s.d / 2]; return reach(o, p).dist < 0.02; });
  rects = rects.filter(s => !rects.some(o => !o.round && within(s, o)) && !(s.round && rects.some(o => o.round && o.w > s.w && len(sub(o.c, s.c)) < 0.05)));

  /* 3. which way a chair block faces: its instances vote with the desk each one is nearest to.
     One of eight ways in the block's own frame: some chair blocks are drawn turned 45° inside the block */
  const facing = (ch: Chair, m: number): V => { const t = (m * Math.PI) / 4, c = Math.round(Math.cos(t) * 1e6) / 1e6, n = Math.round(Math.sin(t) * 1e6) / 1e6; return unit([ch.ex[0] * c + ch.ey[0] * n, ch.ex[1] * c + ch.ey[1] * n]); };
  const votes = new Map<string, number[]>();
  for (const ch of chairs) {
    let best: { dist: number; dir: V } | null = null;
    for (const s of rects) for (const t of s.ret ? [s, s.ret] : [s]) { const r = reach(t, ch.c); if (r.dist <= 0.8 && (!best || r.dist < best.dist)) best = r; }
    if (!best) continue;
    let k = 0, most = -Infinity; for (let m = 0; m < 8; m++) { const t = dot(best.dir, facing(ch, m)); if (t > most + 1e-6) { most = t; k = m; } }
    const v = votes.get(ch.name) ?? votes.set(ch.name, [0, 0, 0, 0, 0, 0, 0, 0]).get(ch.name)!; v[k]++;
  }
  for (const ch of chairs) {
    // without a vote, a chair is taken to face along its longer side: the seat is deeper than wide with a person drawn in it
    const v = votes.get(ch.name), k = v ? v.indexOf(Math.max(...v)) : ch.d >= ch.w ? 2 : 0;
    ch.front = facing(ch, k);
    ch.wet = nearLabel(ch.c, 2.2, WET);
  }
  // a chair-sized block that mostly sits in washrooms is a fitting, not a chair
  const wetShare = new Map<string, [number, number]>();
  for (const ch of chairs) { const w = wetShare.get(ch.name) ?? wetShare.set(ch.name, [0, 0]).get(ch.name)!; w[0] += ch.wet ? 1 : 0; w[1]++; }
  const seats = chairs.filter(ch => { const w = wetShare.get(ch.name)!; return w[0] / w[1] < 0.5; });

  /* 4. desks drawn as two rows back to back become one shape */
  const merged: Shape[] = [], gone = new Set<Shape>();
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const p = rects[i], q = rects[j];
    if (p.round || q.round || gone.has(p) || gone.has(q) || p.d > 0.95 || q.d > 0.95 || Math.abs(dot(p.a, q.b)) > 0.035) continue;
    const r = sub(q.c, p.c), across = Math.abs(dot(r, p.b)), along = dot(r, p.a);
    const lo = Math.max(-p.w / 2, along - q.w / 2), hi = Math.min(p.w / 2, along + q.w / 2);
    if (Math.abs(across - (p.d + q.d) / 2) > 0.08 || hi - lo < 0.8 * Math.min(p.w, q.w)) continue;
    const u0 = Math.min(-p.w / 2, along - q.w / 2), u1 = Math.max(p.w / 2, along + q.w / 2), side = Math.sign(dot(r, p.b)) || 1;
    const off = side * ((p.d + q.d) / 2 - p.d / 2);
    merged.push({ c: [p.c[0] + p.a[0] * (u0 + u1) / 2 + p.b[0] * off, p.c[1] + p.a[1] * (u0 + u1) / 2 + p.b[1] * off], w: u1 - u0, d: p.d + q.d, a: p.a, b: p.b, A: [], B: [], E: [], pair: true });
    gone.add(p); gone.add(q);
  }
  const pairOf = new Map<Shape, [Shape, Shape]>();
  { let k = 0; const g = [...gone]; for (const m of merged) { pairOf.set(m, [g[k], g[k + 1]]); k += 2; } }
  let all = [...rects.filter(s => !gone.has(s)), ...merged];

  /* 5. seat every chair at the nearest edge it faces */
  const seat = (list: Shape[]) => {
    for (const s of list) { s.A = []; s.B = []; s.E = []; }
    for (const ch of seats) {
      let best: Shape | null = null, bd = Infinity, side = false;
      for (const s of list) for (const t of s.ret ? [s, s.ret] : [s]) { const r = reach(t, ch.c); if (r.dist > 0.85 || dot(r.dir, ch.front) < 0.64) continue; if (r.dist < bd) { bd = r.dist; best = s; side = t !== s; } }
      ch.shape = best ?? undefined; if (!best) continue;
      if (best.round) { best.A.push(ch); continue; }
      // sitting at the return of an L-shaped desk: at the desk, on the side the chair stands on
      if (side) { (dot(sub(ch.c, best.c), best.b) >= 0 ? best.A : best.B).push(ch); continue; }
      const fb = dot(ch.front, best.b), fa = dot(ch.front, best.a);
      if (Math.abs(fb) >= Math.abs(fa)) (fb < 0 ? best.A : best.B).push(ch); else best.E.push(ch);
    }
  };
  seat(all);
  // a merged pair nobody sits at on both sides was not a sharing desk after all: split it again
  const split = merged.filter(m => !(m.A.length && m.B.length));
  if (split.length) { all = [...all.filter(s => !split.includes(s)), ...split.flatMap(m => pairOf.get(m)!)]; seat(all); }

  /* 5b. desks drawn one by one, end to end in a line, are one row: a row of workstation blocks, or of single rectangles */
  {
    const sides = (s: Shape, flip = false) => (s.A.length ? (flip ? 2 : 1) : 0) + (s.B.length ? (flip ? 1 : 2) : 0);
    for (let guard = 0; guard < 2000; guard++) {
      let hit: { p: Shape; q: Shape; flip: boolean; along: number } | null = null;
      find: for (const p of all) {
        if (p.round || p.E.length || !sides(p) || (sides(p) === 3 && !p.pair)) continue;
        for (const q of all) {
          if (q === p || q.round || q.E.length || !!q.pair !== !!p.pair || Math.abs(dot(p.a, q.b)) > 0.035 || Math.abs(p.d - q.d) > 0.03 || p.w + q.w > 12) continue;
          const r = sub(q.c, p.c), along = dot(r, p.a), gap = Math.abs(along) - (p.w + q.w) / 2, flip = dot(p.b, q.b) < 0;
          if (Math.abs(dot(r, p.b)) > 0.05 || gap < -0.05 || gap > 0.06 || sides(q, flip) !== sides(p)) continue;
          hit = { p, q, flip, along }; break find;
        }
      }
      if (!hit) break;
      const { p, q, flip, along } = hit, lo = Math.min(-p.w / 2, along - q.w / 2), hi = Math.max(p.w / 2, along + q.w / 2), mid = (lo + hi) / 2;
      const m: Shape = { c: [p.c[0] + p.a[0] * mid, p.c[1] + p.a[1] * mid], w: hi - lo, d: p.d, a: p.a, b: p.b, A: [...p.A, ...(flip ? q.B : q.A)], B: [...p.B, ...(flip ? q.A : q.B)], E: [], ...(p.pair ? { pair: true } : {}), ...(p.fromBlock && p.fromBlock === q.fromBlock ? { fromBlock: p.fromBlock } : {}) };
      for (const ch of [...m.A, ...m.B]) ch.shape = m;
      all = [...all.filter(s => s !== p && s !== q), m];
    }
  }

  /* 6. notes name storage */
  const wallSegs: [V, V][] = [];
  const wallGap = (p: V, dir: V, max = 1.2): number => {
    if (!wallSegs.length) flat.leaves.forEach((l, n) => { const c = cls.leaf[n]; if (!(c === 'wall' || (c === 'unknown' && l.ref < 0 && !FURN.test(l.layer))) || !inArea(l.pts[0])) return; for (let i = 0; i < l.pts.length - 1; i++) wallSegs.push([M(l.pts[i]), M(l.pts[i + 1])]); });
    // shortest ray hit from p along dir
    let best = max;
    for (const [a, b] of wallSegs) {
      const e = sub(b, a), den = dir[0] * e[1] - dir[1] * e[0]; if (Math.abs(den) < 1e-9) continue;
      const ap = sub(a, p), t = (ap[0] * e[1] - ap[1] * e[0]) / den, s = (ap[0] * dir[1] - ap[1] * dir[0]) / den;
      if (t >= 0 && t < best && s >= 0 && s <= 1) best = t;
    }
    return best;
  };
  // lockers and tall units are listed, each as drawn, and left out: we do not make them, and they are not chairs
  all.push(...tall);
  for (const l of labels) {
    if (!STORE.test(l.text) || NOT_FLOOR.test(l.text)) continue;
    let best: Shape | null = null, bd = 1.0;
    for (const s of all) { if (s.round || s.tall || s.note || s.A.length + s.B.length + s.E.length || s.d > 0.75 || s.w < 0.6) continue; const d = reach(s, l.at).dist; if (d < bd) { bd = d; best = s; } }
    if (best) best.note = l.text;
  }

  /* 6b. pieces nobody sits at and no note names. Long and shallow, against a wall or long enough to divide a room: storage.
     Deeper, against a wall or in a line with others like it: a counter (a servery, a pantry or reception unit).
     Standing by itself: a table drawn without its chairs. Small loose squares stay out: they could be anything */
  {
    const bare = (s: Shape) => !s.round && !s.tall && !s.note && !s.lounge && !s.sofa && !(s.A.length + s.B.length + s.E.length);
    const neg = (v: V): V => [-v[0], -v[1]], size = (t: Shape, e: V) => Math.abs(dot(t.a, e)) > 0.7 ? t.w : t.d;
    /** another bare piece of the same depth in a line with this one, along either of its sides */
    const inLine = (s: Shape) => [s.a, s.b].some(e => { const n: V = [-e[1], e[0]]; return all.some(t => { if (t === s || !bare(t) || Math.abs(Math.abs(dot(t.a, e)) - 0.5) < 0.46) return false; const r = sub(t.c, s.c), gap = Math.abs(dot(r, e)) - (size(s, e) + size(t, e)) / 2; return Math.abs(dot(r, n)) <= 0.06 && gap >= -0.08 && gap <= 0.25 && Math.abs(size(s, n) - size(t, n)) <= 0.06; }); });
    for (const s of all) {
      if (!bare(s)) continue;
      // from its long side to the wall behind it; a near-square piece may back onto a wall on any side
      const square = s.w - s.d < 0.12, off = Math.min(wallGap(s.c, s.b), wallGap(s.c, neg(s.b))) - s.d / 2, offEnd = square ? Math.min(wallGap(s.c, s.a), wallGap(s.c, neg(s.a))) - s.w / 2 : Infinity;
      if (s.d <= 0.5 && s.w >= 0.6 && (off <= 0.2 || s.w >= 1.5)) s.note = 'storage';
      // a unit along the wall of a cabin or a meeting room is a credenza
      else if (s.d <= 0.8 && s.w >= 0.75 && off <= 0.2 && (nearLabel(s.c, 3.5, CABIN) || nearLabel(s.c, 3.5, MEET))) s.note = 'storage';
      else if (s.d > 0.5 && s.d <= 0.95 && s.w >= 0.55 && s.w <= 6 && (Math.min(off, offEnd) <= 0.35 || inLine(s))) s.role = 'counter';
      else if (s.d >= 0.5 && s.d <= 1.3 && s.w >= 0.6 && s.w <= 2.6) s.role = 'table';
    }
  }

  /* 7. shapes to catalogue pieces */
  // the block's own name says it too: a "MEETING TABLE" in a wide boardroom whose name is written far from it (stress test, 21 Dec)
  const out = placeShapes(all, seats, { catalog, wallGap, isMeeting: s => MEET.test(s.fromBlock ?? '') || nearLabel(s.c, 3.5, MEET), isCabin: s => CABIN.test(s.fromBlock ?? '') || nearLabel(s.c, 3.5, CABIN), blocks: blockCounts(model, area) });
  if (left.rugs + left.plants + left.decor) out.report.left = left;
  return out;
}
