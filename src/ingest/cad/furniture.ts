import type { CadModel, Pt } from './dxf.ts';
import { apply, blockBox, boxOf, flatten, type Box, type Flat, type Leaf, type Xf } from './geom.ts';
import { classOf, plainName, type Classes } from './classify.ts';
import { armsOf, bandOf, bitOf, crossesOf, curved, lineRects, loopsOf, outlineOf, seatSets, sofaBack, tidy, type Bit, type Rc } from './linework.ts';
import { dot, len, placeShapes, reach, sub, unit, type CatalogItem, type Chair, type ImportReport, type Placed, type Shape, type V } from '../place.ts';

/**
 * Furniture from a CAD layout. Architects draw chairs as blocks, but desks, tables and storage are
 * very often plain rectangles on a furniture layer. So: read both, let the chairs say what each
 * shape is and where people sit, then pick the closest catalogue piece.
 *
 * Everything here is in metres in the drawing's own frame (x right, y up). Angles are radians,
 * counter-clockwise. A piece's `front` is the direction of its seat side (the product's +z).
 */

export { outlineOf } from './linework.ts';
export type { CatalogItem, ImportReport, PieceKind, Placed } from '../place.ts';

/**
 * Block references placed directly on the plan, counted by name: what BCOUNT gives for the same area.
 * Blocks inside other blocks are not counted, and neither are dimension, hatch and table blocks.
 */
export function blockCounts(model: CadModel, area: Box, tops = flatten(model).tops!): { name: string; count: number }[] {
  const n = new Map<string, number>();
  // a block is on the plan when the middle of its line work is: its insertion point can be far from what it draws
  for (const { name, mid: p } of tops) if (!/^\*[DXT]/i.test(name) && p[0] >= area.x0 && p[0] <= area.x1 && p[1] >= area.y0 && p[1] <= area.y1) n.set(name, (n.get(name) ?? 0) + 1);
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const FURN = /furn|fur[-_ ]|chair|seat|desk|table|workst|sofa/i;
const NOT_SHAPE = /text|txt|patt|hatch|dim|anno/i;
const NOT_FURN = /door|window|glaz|tree|plant|shaft|trap|sanit|toilet|\bwc\b|basin|sink|urinal|lift|stair|column|north|title/i;
const WET = /wash|toilet|w\.?c\.?\b|lavat|bath|rest\s*room/i;
/** a basin or a WC, as opposed to a kitchen sink: a pantry counter with a sink in it is still a counter */
const BASIN = /basin|\bw\.? ?c\b|vanity|urinal|commode|lavat|ewc|iwc|toilet|sanit/i;
const STORE = /storage|cabinet|credenza|\bconsole\b|side ?board|locker|shel[fv]|rack|cupboard|wardrobe|almirah|\bstore ?unit|book ?case/i;
const NOT_FLOOR = /overhead|hanging|above|loft/i;
const MEET = /conf|meet|board|discuss|huddle|collab/i;
/** a name that says it is a chair */
const SEAT_NAME = /chair|seat|stool|\bchr\b/i;
const LOUNGE = /sofa|seater|couch|settee|lounge|arm ?chair/;
const CABIN = /cabin|chamber|director|manager|\bmd\b|\bceo\b|\bcfo\b|\bhod\b|\bvp\b|president|partner|principal/i;

/** a circle as it stands on the plan: the block it is in may be placed at another scale */
/** drawn as a circle or an arc, with no straight edge to it */
const curvedOnly = (l: Leaf) => l.src.type === 'CIRCLE' || l.src.type === 'ARC' || l.src.type === 'ELLIPSE';
const radius = (l: Leaf) => { const b = boxOf(l.pts); return Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2; };
const centre = (l: Leaf): Pt => { const b = boxOf(l.pts); return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; };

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
  /** drawn as a box: straight lines along three sides or more of its outline, as a sofa's seat is and a chair's is not */
  const boxed = (ls: Leaf[], ch: Chair) => {
    const side = [0, 0, 0, 0];
    for (const l of ls) {
      if (curved(l)) continue;
      const p = l.pts.map(M);
      for (let k = 0; k + 1 < p.length; k++) {
        const a = sub(p[k], ch.c), b = sub(p[k + 1], ch.c), ax = dot(a, ch.ex), ay = dot(a, ch.ey), bx = dot(b, ch.ex), by = dot(b, ch.ey);
        if (Math.abs(ay - by) < 0.02 && Math.abs(Math.abs(ay) - ch.d / 2) < 0.04 && Math.abs(ax - bx) >= 0.7 * ch.w) side[ay > 0 ? 0 : 1] = 1;
        if (Math.abs(ax - bx) < 0.02 && Math.abs(Math.abs(ax) - ch.w / 2) < 0.04 && Math.abs(ay - by) >= 0.7 * ch.d) side[ax > 0 ? 2 : 3] = 1;
      }
    }
    return side[0] + side[1] + side[2] + side[3] >= 3;
  };
  /** a block named as a table, desk or cabinet: never a chair, however small or curved */
  const TABLE_NAME = /table|\btbl\b|\bdesk|workst|work ?station|counter|console|cabinet|pedestal|storage/;
  /** a chair by its name or its layer, or by how it is drawn: chairs are drawn with curves, pedestals and tags are not */
  const saysSeat = (name: string, layer: string) => { const c = classOf(name); return c === 'seat' || (c === 'unknown' && classOf(layer) === 'seat'); };
  const decorOf = (name: string) => { const n = plainName(name); return /plant|tree|palm/.test(n) ? 'plants' : /\brugs?\b|carpet|\bmat\b/.test(n) ? 'rugs' : 'decor'; };

  /** how far a point is from the nearest of these desks, and how deep it stands in one */
  const topsIn = (list: Shape[]) => (c: V) => {
    let off = Infinity, deep = 0;
    for (const s of list) for (const t of s.ret ? [s, s.ret] : [s]) {
      const r = sub(c, t.c), n = t.round ? t.w / 2 - len(r) : Math.min(t.w / 2 - Math.abs(dot(r, t.a)), t.d / 2 - Math.abs(dot(r, t.b)));
      if (n > 0) { deep = Math.max(deep, n); off = 0; } else off = Math.min(off, reach(t, c).dist);
    }
    return { off, deep };
  };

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
    const cur = rest.filter(l => curved(l) && !(l.src.type === 'CIRCLE' && radius(l) * u >= 0.3)), cb = cur.map(boxL), top = cur.map((_, k) => k), root = (k: number): number => top[k] === k ? k : (top[k] = root(top[k]));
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
    /** the return of an L-shaped outline, and which outlines are oval or boat-shaped */
    const rets = new Map<Rc, Rc>(), ovals = new Set<Rc>(), arms: Shape[] = [];
    for (const l of line) {
      if (l.src.type === 'CIRCLE') { const rad = radius(l) * u; if (rad >= 0.3 && rad <= 1.3) rounds.push({ c: (() => { const q = boxL(l); return back([(q[0] + q[2]) / 2, (q[1] + q[3]) / 2]); })(), w: rad * 2, d: rad * 2, a: [1, 0], b: [0, 1], round: true, fromBlock: r.name, A: [], B: [], E: [] }); continue; }
      const pts = tidy(l.pts.map(L)), shut = l.closed || (pts.length > 2 && len(sub(pts[0], pts[pts.length - 1])) <= 0.005);
      if (shut && pts.length > 1 && len(sub(pts[0], pts[pts.length - 1])) <= 0.005) pts.pop();
      if (shut && pts.length >= 4) { const o = outlineOf(pts); if (o) { rcs.push(o.main); if (o.ret) rets.set(o.main, o.ret); if (o.oval) ovals.add(o.main); continue; }
        for (const q of armsOf(pts)) { const turn = (v: V): V => [f.ex[0] * v[0] + f.ey[0] * v[1], f.ex[1] * v[0] + f.ey[1] * v[1]]; arms.push({ c: back(q.c), w: q.w, d: q.d, a: turn(q.a), b: turn(q.b), fromBlock: r.name, A: [], B: [], E: [] }); } }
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
    if (!inner.length && classOf(r.name) !== 'seat' && !LOUNGE.test(plainName(r.name)) && (big.length || rounds.length || arms.length)) {
      // a chair drawn as a plain seat with a line for its back, or an arc between two lines
      const desks = [...big.map(mk), ...rounds, ...arms], off = topsIn(desks);
      for (const s of seatSets(line.map(l => bitOf(l, L)), c => off(back(c)))) if (s.sure || desks.length > 1) {
        inner.push({ c: back([(s.bx[0] + s.bx[2]) / 2, (s.bx[1] + s.bx[3]) / 2]), w: s.bx[2] - s.bx[0], d: s.bx[3] - s.bx[1], name: `${r.name} (seat)`, ex: f.ex, ey: f.ey, front: f.ey }); s.of.forEach(l => member.add(l));
      }
      line = line.filter(l => !member.has(l));
    }
    if (!inner.length) return null;
    // several chairs drawn into one block sit every way round: each faces the desk it stands at, not all the same way
    if (inner.length > 1) for (const ch of inner) if (ch.name === `${r.name} (seat)`) ch.loose = true;
    if (!big.length) {
      if (arms.length) return { chairs: inner, shapes: [...arms, ...rounds] };
      if (rounds.length) return { chairs: inner, shapes: rounds };
      // a table drawn some other way: its largest closed outline, else the outline of everything that is not a chair
      const shut = line.map(l => bitOf(l, L)).filter(b => b.shut && Math.max(b.bx[2] - b.bx[0], b.bx[3] - b.bx[1]) >= 0.9 && Math.min(b.bx[2] - b.bx[0], b.bx[3] - b.bx[1]) >= 0.45).sort((p, q) => (q.bx[2] - q.bx[0]) * (q.bx[3] - q.bx[1]) - (p.bx[2] - p.bx[0]) * (p.bx[3] - p.bx[1]))[0];
      if (shut) return { chairs: inner, shapes: [mk(shut.bx)] };
      const all: Rc = [Infinity, Infinity, -Infinity, -Infinity];
      for (const l of line) { const q = boxL(l); all[0] = Math.min(all[0], q[0]); all[1] = Math.min(all[1], q[1]); all[2] = Math.max(all[2], q[2]); all[3] = Math.max(all[3], q[3]); }
      return { chairs: inner, shapes: Math.min(all[2] - all[0], all[3] - all[1]) >= 0.3 && Math.max(all[2] - all[0], all[3] - all[1]) >= 0.6 ? [mk(all)] : [] };
    }
    // each rectangle a chair stands at is a desk; one that joins a desk and has nobody of its own is its return, one inside a desk a drawer
    const away = (q: Rc, c: V) => Math.hypot(Math.max(q[0] - c[0], 0, c[0] - q[2]), Math.max(q[1] - c[1], 0, c[1] - q[3]));
    const local = inner.map(ch => [dot(ch.c, f.ex), dot(ch.c, f.ey)] as V), size = (q: Rc) => (q[2] - q[0]) * (q[3] - q[1]);
    const inIt = (q: Rc, o: Rc) => q[0] >= o[0] - 0.02 && q[1] >= o[1] - 0.02 && q[2] <= o[2] + 0.02 && q[3] <= o[3] + 0.02;
    const tops = big.filter((q, k) => !big.some((o, n) => n !== k && inIt(q, o) && (!inIt(o, q) || n < k)));
    const seated = new Map<Rc, number>();
    for (const c of local) { const q = [...tops].sort((x, y) => away(x, c) - away(y, c) || size(y) - size(x))[0]; seated.set(q, (seated.get(q) ?? 0) + 1); }
    const joins = (q: Rc, o: Rc) => q[0] <= o[2] + 0.05 && o[0] <= q[2] + 0.05 && q[1] <= o[3] + 0.05 && o[1] <= q[3] + 0.05;
    const alike = (q: Rc, o: Rc) => { const s = (x: Rc) => [x[2] - x[0], x[3] - x[1]].sort((m, n) => m - n), [a, b] = [s(q), s(o)]; return Math.abs(a[0] - b[0]) < 0.03 && Math.abs(a[1] - b[1]) < 0.03; };
    const mains: Rc[] = [];
    for (const q of [...tops].sort((x, y) => (seated.get(y) ?? 0) - (seated.get(x) ?? 0) || size(y) - size(x))) {
      const o = seated.has(q) ? undefined : mains.filter(m => seated.has(m) && joins(q, m)).sort((x, y) => size(y) - size(x))[0];
      if (!o || alike(q, o)) { mains.push(q); continue; }
      const old = rets.get(o); if (!old || size(q) > size(old)) rets.set(o, q);
    }
    const made = mains.map(q => { const s = mk(q), b = rets.get(q); if (b) s.ret = mk(b); if (ovals.has(q)) s.oval = true; return s; });
    return { chairs: inner, shapes: [...made, ...arms, ...rounds] };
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
    } else if (chairSized(w, d) && Math.min(w, d) >= 0.7 && (LOUNGE.test(plainName(r.name)) || (!SEAT_NAME.test(r.name) && !!sofaBack({ c: M(f.cw), w, d, a: ex, b: ey }, (of.get(i) ?? []).map(l => bitOf(l, M)))))) {
      // an armchair or a one-seat sofa: too deep to be a chair at a desk
      const s: Shape = { c: M(f.cw), w, d, a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [], lounge: true }, to = sofaBack(s, (of.get(i) ?? []).map(l => bitOf(l, M))); if (to) s.back = to;
      shapes.push(s);
    } else if (chairSized(w, d)) {
      const ch: Chair = { c: M(f.cw), w, d, name: r.name, ex, ey, front: ey };
      if (boxed(of.get(i) ?? [], ch)) ch.boxy = true;
      if (c === 'seat' || saysSeat(r.name, r.layer) || (of.get(i) ?? []).some(curved)) chairs.push(ch);
      else if (crossed(of.get(i) ?? [], f)) tall.push(w >= d ? { c: M(f.cw), w, d, a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [], tall: true } : { c: M(f.cw), w: d, d: w, a: ey, b: [-ex[0], -ex[1]], fromBlock: r.name, A: [], B: [], E: [], tall: true });
      else weak.push(ch);
    } else if (Math.max(w, d) > 1.0 && Math.min(w, d) >= 0.3) {
      const parts = opened(i, r, f);
      if (parts) { chairs.push(...parts.chairs); shapes.push(...parts.shapes); }
      else {
        // a block too large to be a chair whose name says people sit on it: a sofa or an armchair
        const lounge = classOf(r.name) === 'seat' || LOUNGE.test(plainName(r.name)) ? { lounge: true } : {};
        const list = of.get(i) ?? [], round = Math.abs(w - d) <= 0.05 && list.some(l => l.src.type === 'CIRCLE' && Math.abs(radius(l) * u * 2 - w) <= 0.05);
        if (round) { shapes.push({ c: M(f.cw), w: Math.max(w, d), d: Math.max(w, d), a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [], round: true }); return; }
        const whole: Shape = { c: M(f.cw), w, d, a: ex, b: ey, A: [], B: [], E: [] }, to = d <= 1.15 || w <= 1.15 ? sofaBack(whole, list.map(l => bitOf(l, M))) : null;
        if (to && (lounge.lounge || list.some(l => l.closed && !!l.src.bulge))) Object.assign(lounge, { lounge: true, back: to });
        shapes.push(w >= d ? { c: M(f.cw), w, d, a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [], ...lounge } : { c: M(f.cw), w: d, d: w, a: ey, b: [-ex[0], -ex[1]], fromBlock: r.name, A: [], B: [], E: [], ...lounge });
      }
    }
  });

  /* 2. loose rectangles, L shapes and circles on furniture layers. A drawing that was exploded has its desks as four single
     lines each and its tables as lines and arcs that close: they are put together first */
  const loose: Bit[] = [], seatLayer = new Set<Leaf>();
  flat.leaves.forEach((l, n) => {
    const c = cls.leaf[n];
    if (l.ref >= 0 || (c !== 'furniture' && c !== 'seat' && c !== 'decor') || NOT_SHAPE.test(l.layer) || !inArea(l.pts[0])) return;
    if (c === 'decor') {
      // a closed outline on a rug or carpet layer is one rug
      if (l.closed && decorOf(l.layer) === 'rugs') { const xs = l.pts.map(p => p[0]), ys = l.pts.map(p => p[1]); if ((Math.max(...xs) - Math.min(...xs)) * u >= 0.8 && (Math.max(...ys) - Math.min(...ys)) * u >= 0.8) left.rugs++; }
      return;
    }
    if (c === 'seat') seatLayer.add(l);
    loose.push(bitOf(l, M));
  });
  {
    // three sides of a table drawn as one line, standing with its open end on the edge of another piece (the stem of a
    // T-shaped table, a desk drawn off its credenza): the other piece's edge is its fourth side
    const onEdge = (p: V, o: Bit) => o.pts.some((q, k) => { const r = o.pts[(k + 1) % o.pts.length], e = sub(r, q), n = len(e); if (n < 0.05) return false; const t = dot(sub(p, q), e) / (n * n); return t >= -0.02 && t <= 1.02 && len(sub(p, [q[0] + e[0] * t, q[1] + e[1] * t])) <= 0.03; });
    for (const b of loose) {
      if (b.shut || b.curved || b.pts.length !== 4) continue;
      const e0 = sub(b.pts[1], b.pts[0]), e1 = sub(b.pts[2], b.pts[1]), e2 = sub(b.pts[3], b.pts[2]), l0 = len(e0), l1 = len(e1);
      if (l0 < 0.4 || l1 < 0.4 || Math.max(l0, l1) > 6 || Math.abs(dot(e0, e1)) > 0.02 * l0 * l1 || Math.abs(len(e2) - l0) > 0.02 || dot(e0, e2) > -0.99 * l0 * l0) continue;
      if (loose.some(o => o !== b && o.shut && !o.curved && !o.circle && onEdge(b.pts[0], o) && onEdge(b.pts[3], o))) b.shut = true;
    }
    // (outlines that close by themselves first: the front edge of a sofa is not the side of its cushions)
    const made = loopsOf(loose), taken = new Set(made.flatMap(b => b.of));
    made.push(...lineRects(loose.filter(b => !b.shut && !b.of.some(l => taken.has(l)))));
    for (const b of made) for (const l of b.of) taken.add(l);
    for (let k = loose.length - 1; k >= 0; k--) if (!loose[k].shut && loose[k].of.some(l => taken.has(l))) loose.splice(k, 1);
    loose.push(...made);
  }
  /** the desk, table or unit a closed outline is, if it is one */
  const shapeOf = (b: Bit): Shape[] => {
    if (b.circle) { const w = b.bx[2] - b.bx[0]; return w >= 0.4 && w <= 2.6 ? [{ c: [(b.bx[0] + b.bx[2]) / 2, (b.bx[1] + b.bx[3]) / 2], w, d: w, a: [1, 0], b: [0, 1], round: true, A: [], B: [], E: [] }] : []; }
    const pts = b.pts; if (!b.shut) return [];
    if (pts.length === 4 && !b.curved) {
      const e0 = sub(pts[1], pts[0]), e1 = sub(pts[2], pts[1]), e2 = sub(pts[3], pts[2]), l0 = len(e0), l1 = len(e1);
      if (l0 < 0.02 || l1 < 0.02 || Math.abs(dot(e0, e1)) > 0.02 * l0 * l1 || Math.abs(len(e2) - l0) > 0.02) return [];
      const c: V = [(pts[0][0] + pts[2][0]) / 2, (pts[0][1] + pts[2][1]) / 2], a = unit(l0 >= l1 ? e0 : e1);
      return [{ c, w: Math.max(l0, l1), d: Math.min(l0, l1), a, b: [-a[1], a[0]], A: [], B: [], E: [] }];
    }
    if (pts.length < 5 || pts.length > 120) return [];
    // an L-shaped desk, or a table with rounded corners: read in the frame of its longest edge; an oval has none, and is read along its length
    let a: V = [1, 0], best = 0, far = 0, along: V = [1, 0], round = 0;
    for (let k = 0; k < pts.length; k++) {
      const e = sub(pts[(k + 1) % pts.length], pts[k]), n = len(e); round += n; if (n > best) { best = n; a = unit(e); }
      for (let q = k + 1; q < pts.length; q++) { const v = sub(pts[q], pts[k]), m = len(v); if (m > far) { far = m; along = unit(v); } }
    }
    if (b.curved && best < 0.15 * round) a = along;
    const bb: V = [-a[1], a[0]], local = pts.map(p => [dot(p, a), dot(p, bb)] as V);
    // a reception counter: a raised front that turns at both ends, and the edge of the worktop as one line across its mouth. It is one desk
    if (pts.length >= 8) {
      const xs = local.map(p => p[0]), ys = local.map(p => p[1]), q: Rc = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], w = q[2] - q[0], d = q[3] - q[1];
      const corner = (p: V) => local.some(v => Math.abs(v[0] - p[0]) < 0.02 && Math.abs(v[1] - p[1]) < 0.02), side = (m: V, n: V) => [0, 1].some(k => Math.abs(m[k] - n[k]) < 0.02 && (Math.abs(m[k] - q[k]) < 0.02 || Math.abs(m[k] - q[k + 2]) < 0.02));
      const mouth = Math.max(w, d) >= 1.2 && Math.max(w, d) <= 6 && Math.min(w, d) >= 0.45 && Math.min(w, d) <= 1.3 && loose.some(l => {
        if (l.shut || l.pts.length !== 2 || len(sub(l.pts[0], l.pts[1])) < Math.max(w, d) * 0.4) return false;
        const m: V = [dot(l.pts[0], a), dot(l.pts[0], bb)], n: V = [dot(l.pts[1], a), dot(l.pts[1], bb)]; return side(m, n) && corner(m) && corner(n);
      });
      if (mouth) local.splice(0, local.length, [q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]);
    }
    const o = outlineOf(local);
    const world = (p: V): V => [a[0] * p[0] + bb[0] * p[1], a[1] * p[0] + bb[1] * p[1]];
    const band = !o && b.curved ? bandOf(pts) : null;
    if (band) return [{ ...band, A: [], B: [], E: [], bent: true }];
    if (!o) return armsOf(local).map(q => ({ c: world(q.c), w: q.w, d: q.d, a: world(q.a), b: world(q.b), A: [], B: [], E: [] }));
    const mk = (q: Rc): Shape => { const c = world([(q[0] + q[2]) / 2, (q[1] + q[3]) / 2]), wx = q[2] - q[0], wy = q[3] - q[1]; return wx >= wy ? { c, w: wx, d: wy, a, b: bb, A: [], B: [], E: [] } : { c, w: wy, d: wx, a: bb, b: [-a[0], -a[1]], A: [], B: [], E: [] }; };
    const s = mk(o.main); if (o.ret) s.ret = mk(o.ret); if (o.oval) s.oval = true;
    return [s];
  };
  {
    const made = loose.map(b => ({ b, list: shapeOf(b) }));
    // chairs drawn in place, a few lines each: at a desk, or on a layer for chairs
    const desks = [...shapes, ...made.flatMap(m => m.list)].filter(s => s.round ? s.w >= 0.58 : s.d >= 0.45 && s.w >= 0.67), top = new Set(desks), off = topsIn(desks);
    const rest = made.filter(m => !m.list.some(s => top.has(s))).map(m => m.b), blocks = chairs.length + weak.length;
    const sets = seatSets(rest, c => { const t = off(c); return seatLayer.size && t.off > 0.62 ? { ...t, off: 0.6 } : t; }).filter(s => s.of.some(l => seatLayer.has(l)) || off([(s.bx[0] + s.bx[2]) / 2, (s.bx[1] + s.bx[3]) / 2]).off <= 0.62);
    const alike = (s: { bx: Rc }) => sets.filter(o => Math.abs(o.bx[2] - o.bx[0] + o.bx[3] - o.bx[1] - (s.bx[2] - s.bx[0] + s.bx[3] - s.bx[1])) < 0.02).length;
    const gone = new Set<Leaf>();
    for (const s of sets) {
      const c: V = [(s.bx[0] + s.bx[2]) / 2, (s.bx[1] + s.bx[3]) / 2], w = s.bx[2] - s.bx[0], d = s.bx[3] - s.bx[1];
      // a bare square or circle beside a desk is as likely a pedestal or a side table: it takes several alike, in a drawing with no chair blocks, or a layer for chairs
      if (!s.of.some(l => seatLayer.has(l)) && (!s.curve || s.of.length === 1) && (alike(s) < 3 || blocks > alike(s))) continue;
      if (chairs.some(ch => len(sub(ch.c, c)) < 0.3)) continue;
      chairs.push({ c, w, d, name: '', ex: [1, 0], ey: [0, 1], front: [0, 1], loose: true }); s.of.forEach(l => gone.add(l));
    }
    for (const { b, list } of made) {
      if (b.of.some(l => gone.has(l)) || (b.of.every(l => seatLayer.has(l)) && Math.max(b.bx[2] - b.bx[0], b.bx[3] - b.bx[1]) < 0.7)) continue;
      for (const s of list) {
        // a sofa or an armchair drawn in place: rounded corners, a line along the back, and arms
        if (b.curved && !s.round && s.w <= 2.8 && s.d >= 0.6 && s.d <= 1.1) { const to = sofaBack(s, loose.filter(o => o !== b && o.bx[0] >= b.bx[0] - 0.02 && o.bx[1] >= b.bx[1] - 0.02 && o.bx[2] <= b.bx[2] + 0.02 && o.bx[3] <= b.bx[3] + 0.02)); if (to) { s.sofa = true; s.back = to; } }
        shapes.push(s); if (!s.ret && !s.sofa && !b.curved || s.round) plain.add(s);
      }
    }
  }
  /* 2b. a drawing whose furniture is on layer 0, or on a layer whose name says nothing: a chair-sized block drawn with curves that
     mostly stands at the edge of a desk-sized box is a chair, and the box is a desk. Each says what the other is */
  {
    const known = [...shapes], offKnown = topsIn(known), tops: { s: Shape; layer: string }[] = [];
    flat.leaves.forEach((l, n) => {
      if (l.ref >= 0 || cls.leaf[n] !== 'unknown' || !inArea(l.pts[0]) || NOT_SHAPE.test(l.layer) || NOT_FURN.test(l.layer) || l.pts.length < 4 || l.pts.length > 120) return;
      const b = bitOf(l, M); if (!b.shut) return;
      for (const s of shapeOf(b)) if (s.w >= 0.6 && s.w <= 9 && s.d >= 0.28 && s.d <= 2.2 && offKnown(s.c).off > 0.05) tops.push({ s, layer: l.layer });
    });
    // a drawer unit half under a desk is part of it
    for (let k = tops.length - 1; k >= 0; k--) { const s = tops[k].s; if (!s.round && s.w <= 0.8 && tops.some(o => o.s !== s && !o.s.round && o.s.w >= 1 && o.s.w * o.s.d > s.w * s.d * 1.5 && topsIn([o.s])(s.c).deep > 0.02)) tops.splice(k, 1); }
    const at = topsIn([...known, ...tops.filter(t => t.s.round || t.s.d >= 0.45).map(t => t.s)]), byName = new Map<string, { ch: Chair; ok: boolean; layer: string }[]>();
    if (tops.length || known.length) flat.refs.forEach((r, i) => {
      if (cls.ref[i] !== 'unknown' || NOT_FURN.test(r.name) || NOT_FURN.test(r.layer)) return;
      const bx = blockBox(model, r.name, boxes); if (!bx) return; const f = frame(r.xf, bx);
      if (!inArea(f.cw) || !chairSized(f.w, f.d) || Math.max(f.w, f.d) > 0.85 || !(of.get(i) ?? []).some(curved)) return;
      const ch: Chair = { c: M(f.cw), w: f.w, d: f.d, name: r.name, ex: f.ex, ey: f.ey, front: f.ey }, t = at(ch.c);
      (byName.get(r.name) ?? byName.set(r.name, []).get(r.name)!).push({ ch, ok: t.deep <= 0.1 && t.off <= 0.6 && !nearLabel(ch.c, 2.2, WET), layer: r.layer });
    });
    const layers = new Set<string>(), fresh: Chair[] = [];
    for (const list of byName.values()) if (list.length >= 3 && list.filter(q => q.ok).length >= list.length * 0.7) { fresh.push(...list.map(q => q.ch)); list.forEach(q => layers.add(q.layer)); }
    chairs.push(...fresh);
    // a chair drawn in place there: three curved outlines or more (the seat, its back and arms) that keep together at the edge of a desk
    const desks = tops.filter(t => !t.s.round && t.s.w >= 1.0 && t.s.w <= 2.8 && t.s.d >= 0.45 && t.s.d <= 0.95).map(t => t.s);
    if (desks.length) {
      const by = topsIn(desks), bits = flat.leaves.flatMap((l, n) => { if (l.ref >= 0 || cls.leaf[n] !== 'unknown' || !inArea(l.pts[0]) || NOT_SHAPE.test(l.layer) || NOT_FURN.test(l.layer)) return []; const b = bitOf(l, M); return Math.max(b.bx[2] - b.bx[0], b.bx[3] - b.bx[1]) <= 0.85 && by([(b.bx[0] + b.bx[2]) / 2, (b.bx[1] + b.bx[3]) / 2]).off <= 1 ? [b] : []; });
      for (const q of seatSets(bits, by)) {
        const c: V = [(q.bx[0] + q.bx[2]) / 2, (q.bx[1] + q.bx[3]) / 2];
        if (q.of.filter(curved).length < 3 || nearLabel(c, 2.2, WET) || chairs.some(ch => len(sub(ch.c, c)) < 0.3)) continue;
        chairs.push({ c, w: q.bx[2] - q.bx[0], d: q.bx[3] - q.bx[1], name: '', ex: [1, 0], ey: [0, 1], front: [0, 1], loose: true });
      }
    }
    // a box with one of these chairs, or any chair, at its edge; and the other boxes on a layer that turned out to hold the furniture
    const near = (s: Shape) => (s.round || s.d >= 0.45) && [...chairs, ...weak].some(ch => { const t = topsIn([s])(ch.c); return t.deep <= 0.1 && t.off <= 0.55 && offKnown(ch.c).off > t.off; });
    const good = tops.filter(t => near(t.s)); for (const t of good) layers.add(t.layer);
    for (const t of tops) if (good.includes(t) || (t.layer !== '0' && fresh.length && layers.has(t.layer))) { shapes.push(t.s); plain.add(t.s); }
  }
  /* 2c. four desks in a cross are one sharing desk for four, whatever was made of its parts */
  {
    const lines = flat.leaves.flatMap((l, n) => { const c = cls.leaf[n]; return (c !== 'furniture' && c !== 'seat' && c !== 'unknown') || l.pts.length < 3 || curvedOnly(l) || !inArea(l.pts[0]) || NOT_SHAPE.test(l.layer) || NOT_FURN.test(l.layer) ? [] : [bitOf(l, M)]; });
    for (const x of crossesOf(lines, [...chairs, ...weak].map(ch => ch.c))) {
      const inIt = (p: V, k = 0) => { const r = sub(p, x.c); return Math.abs(dot(r, x.a)) <= x.w / 2 + k && Math.abs(dot(r, x.b)) <= x.reach + k; };
      for (let k = shapes.length - 1; k >= 0; k--) if (inIt(shapes[k].c, -0.1)) { plain.delete(shapes[k]); shapes.splice(k, 1); }
      // each person sits in a corner, turned 45°: at the desk through the middle, on the side they are
      for (const list of [chairs, weak]) for (const ch of list) if (inIt(ch.c, 0.25)) ch.loose = true;
      shapes.push({ c: x.c, w: x.w, d: x.d, a: x.a, b: x.b, A: [], B: [], E: [], pair: true, cross: true });
    }
  }
  // accessories (monitors, keyboards), oversized outlines and duplicates go
  let rects = shapes.filter(s => s.d >= 0.25 && s.w <= 14 && s.d <= 2.6);
  rects = rects.filter((s, i) => !rects.some((o, j) => j < i && !!o.round === !!s.round && len(sub(o.c, s.c)) < 0.03 && Math.abs(o.w - s.w) < 0.03 && Math.abs(o.d - s.d) < 0.03));
  // a block that does not say it is a chair and is drawn with straight lines: a chair unless it mostly stands inside desks (a pedestal)
  {
    const deep = (ch: Chair) => rects.some(s => { if (s.round) return false; const r = sub(ch.c, s.c); return Math.abs(dot(r, s.a)) <= s.w / 2 - 0.18 && Math.abs(dot(r, s.b)) <= s.d / 2 - 0.18; });
    const share = new Map<string, [number, number]>();
    for (const ch of weak) { const v = share.get(ch.name) ?? share.set(ch.name, [0, 0]).get(ch.name)!; v[0] += deep(ch) ? 1 : 0; v[1]++; }
    for (const ch of weak) { const v = share.get(ch.name)!; if (v[0] * 2 < v[1]) chairs.push(ch); }
    // a computer on a desk or a telephone on a table is not a chair either, however curved; a name that says chair is believed
    const others = chairs.filter(ch => !ch.loose && !SEAT_NAME.test(ch.name)), on = new Map<string, [number, number]>();
    for (const ch of others) { const v = on.get(ch.name) ?? on.set(ch.name, [0, 0]).get(ch.name)!; v[0] += deep(ch) ? 1 : 0; v[1]++; }
    for (const ch of others) { const v = on.get(ch.name)!; if (v[0] * 2 >= v[1]) chairs.splice(chairs.indexOf(ch), 1); }
  }
  // an outline with a chair standing wholly on it is a rug or a floor pattern, not a table: nobody sits in the middle of a table
  {
    const on = (s: Shape, ch: Chair) => { const r = sub(ch.c, s.c), m = Math.max(ch.w, ch.d) / 2; return s.round ? len(r) <= s.w / 2 - m : Math.abs(dot(r, s.a)) <= s.w / 2 - m && Math.abs(dot(r, s.b)) <= s.d / 2 - m; };
    const rugs = new Set(rects.filter(s => plain.has(s) && chairs.some(ch => on(s, ch))));
    // an outline too deep to be a table was never placed; with a chair on it, it is a rug too
    const wide = shapes.filter(s => plain.has(s) && s.d > 2.6 && s.w <= 14 && chairs.some(ch => on(s, ch))).length;
    left.rugs += rugs.size + wide; rects = rects.filter(s => !rugs.has(s));
  }
  const within = (s: Shape, o: Shape) => o !== s && o.w * o.d > s.w * s.d * 1.02 && [[1, 1], [1, -1], [-1, 1], [-1, -1]].every(([i, j]) => { const p: V = [s.c[0] + s.a[0] * i * s.w / 2 + s.b[0] * j * s.d / 2, s.c[1] + s.a[1] * i * s.w / 2 + s.b[1] * j * s.d / 2]; return reach(o, p).dist < 0.02; });
  rects = rects.filter(s => !rects.some(o => !o.round && within(s, o)) && !(s.round && rects.some(o => o.round && o.w > s.w && len(sub(o.c, s.c)) < 0.05)));

  /* 3. which way a chair block faces: its instances vote with the desk each one is nearest to.
     One of eight ways in the block's own frame: some chair blocks are drawn turned 45° inside the block */
  const facing = (ch: Chair, m: number): V => { const t = (m * Math.PI) / 4, c = Math.round(Math.cos(t) * 1e6) / 1e6, n = Math.round(Math.sin(t) * 1e6) / 1e6; return unit([ch.ex[0] * c + ch.ey[0] * n, ch.ex[1] * c + ch.ey[1] * n]); };
  const votes = new Map<string, number[]>();
  for (const ch of chairs) {
    let best: { dist: number; dir: V } | null = null;
    for (const s of rects) for (const t of s.ret ? [s, s.ret] : [s]) { const r = reach(t, ch.c); if (r.dist <= 0.8 && (!best || r.dist < best.dist)) best = r; }
    if (ch.loose) { ch.front = best ? best.dir : ch.front; continue; }
    if (!best) continue;
    let k = 0, most = -Infinity; for (let m = 0; m < 8; m++) { const t = dot(best.dir, facing(ch, m)); if (t > most + 1e-6) { most = t; k = m; } }
    const v = votes.get(ch.name) ?? votes.set(ch.name, [0, 0, 0, 0, 0, 0, 0, 0]).get(ch.name)!; v[k]++;
  }
  for (const ch of chairs) {
    ch.wet = nearLabel(ch.c, 2.2, WET); if (ch.loose) continue;
    // without a vote, a chair is taken to face along its longer side: the seat is deeper than wide with a person drawn in it
    const v = votes.get(ch.name), k = v ? v.indexOf(Math.max(...v)) : ch.d >= ch.w ? 2 : 0;
    ch.front = facing(ch, k);
  }
  // a chair-sized block that mostly sits in washrooms is a fitting, not a chair
  const wetShare = new Map<string, [number, number]>();
  for (const ch of chairs) { const w = wetShare.get(ch.name) ?? wetShare.set(ch.name, [0, 0]).get(ch.name)!; w[0] += ch.wet ? 1 : 0; w[1]++; }
  let seats = chairs.filter(ch => { const w = wetShare.get(ch.name)!; return w[0] / w[1] < 0.5; });
  // a chair 0.72 m or more each way that never stands up to a desk is an armchair, whatever its block is called
  {
    const big = new Map<string, Chair[]>();
    for (const ch of seats) if (!ch.loose && ch.name && Math.min(ch.w, ch.d) >= 0.72) (big.get(ch.name) ?? big.set(ch.name, []).get(ch.name)!).push(ch);
    const off = topsIn(rects.filter(s => !s.lounge && !s.sofa));
    for (const list of big.values()) {
      if (list.some(ch => off(ch.c).off < 0.58)) continue;
      const turned = votes.has(list[0].name);
      for (const ch of list) rects.push({ c: ch.c, w: ch.w, d: ch.d, a: ch.ex, b: ch.ey, fromBlock: ch.name, A: [], B: [], E: [], lounge: true, ...(turned ? { back: [-ch.front[0], -ch.front[1]] as V } : {}) });
      seats = seats.filter(ch => !list.includes(ch));
    }
  }

  // seats drawn as plain boxes, three or four shoulder to shoulder and at no desk, are one sofa (a modular one, drawn seat by seat)
  {
    const off = topsIn(rects.filter(s => !s.lounge && !s.sofa)), boxes = seats.filter(ch => ch.boxy && !ch.loose && off(ch.c).off >= 0.9), used = new Set<Chair>();
    for (const s0 of boxes) for (const [ax, w0, d0] of [[s0.ex, s0.w, s0.d], [s0.ey, s0.d, s0.w]] as [V, number, number][]) {
      if (used.has(s0)) break;
      const along = (ch: Chair) => dot(sub(ch.c, s0.c), ax), same = (ch: Chair) => { const [w, d] = Math.abs(dot(ch.ex, ax)) > 0.99 ? [ch.w, ch.d] : Math.abs(dot(ch.ey, ax)) > 0.99 ? [ch.d, ch.w] : [0, 0]; return Math.abs(w - w0) <= 0.05 && Math.abs(d - d0) <= 0.05; };
      const line = boxes.filter(ch => !used.has(ch) && same(ch) && Math.abs(dot(sub(ch.c, s0.c), [-ax[1], ax[0]])) <= 0.08).sort((p, q) => along(p) - along(q));
      let at = line.indexOf(s0), lo = at, hi = at;
      while (lo > 0 && along(line[lo]) - along(line[lo - 1]) - w0 <= 0.12) lo--;
      while (hi < line.length - 1 && along(line[hi + 1]) - along(line[hi]) - w0 <= 0.12) hi++;
      const run = line.slice(lo, hi + 1), w = along(run[run.length - 1]) - along(run[0]) + w0;
      if (run.length < 3 || run.length > 4 || w > 2.7 || d0 < 0.5) continue;
      const m = (along(run[0]) + along(run[run.length - 1])) / 2;
      rects.push({ c: [s0.c[0] + ax[0] * m, s0.c[1] + ax[1] * m], w, d: d0, a: ax, b: [-ax[1], ax[0]], A: [], B: [], E: [], sofa: true });
      for (const ch of run) used.add(ch);
    }
    if (used.size) seats = seats.filter(ch => !used.has(ch));
  }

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
      for (const s of list) if (!s.lounge && !s.sofa) for (const t of s.ret ? [s, s.ret] : [s]) { const r = reach(t, ch.c); if (r.dist > 0.85 || dot(r.dir, ch.front) < 0.64) continue; if (r.dist < bd) { bd = r.dist; best = s; side = t !== s; } }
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

  /* 5a. a unit nobody sits at that joins the side of a one-person desk at a right angle, on the person's side, is its return */
  for (const s of all) {
    const people = Math.min(s.A.length, s.B.length) ? 0 : s.A.length + s.B.length, side = s.A.length ? 1 : -1;
    if (s.ret || s.round || s.pair || s.lounge || s.E.length || s.w < 1.2 || s.w > 2.8 || !(people === 1 || (Math.min(s.A.length, s.B.length) === 1 && s.A.length + s.B.length <= 3))) continue;
    const ways = people === 1 ? [side] : [...(s.A.length === 1 ? [1] : []), ...(s.B.length === 1 ? [-1] : [])];
    const q = all.find(o => {
      if (o === s || o.round || o.ret || o.lounge || o.sofa || o.A.length + o.B.length + o.E.length || o.d > 0.65 || o.d < 0.3 || o.w > 1.6 || Math.abs(dot(o.a, s.a)) > 0.05) return false;
      const r = sub(o.c, s.c), x = Math.abs(dot(r, s.a)), y = dot(r, s.b);
      return Math.abs(x - (s.w - o.d) / 2) <= 0.06 && ways.some(k => Math.abs(y * k - (s.d + o.w) / 2) <= 0.05);
    });
    if (q) { s.ret = q; all = all.filter(o => o !== q); }
  }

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
  /* 5c. not furniture: the counter a wash basin or a WC is drawn on, anything bare in a washroom, and a box that holds plants */
  {
    const bare = (s: Shape) => !(s.A.length + s.B.length + s.E.length), on = (s: Shape, p: V, slack = 0) => { const r = sub(p, s.c); return Math.abs(dot(r, s.a)) <= s.w / 2 + slack && Math.abs(dot(r, s.b)) <= s.d / 2 + slack; };
    const wet: V[] = [], plants: { c: V; r: number }[] = [];
    flat.refs.forEach((r, i) => {
      const c = cls.ref[i]; if (c !== 'fixture' && c !== 'decor') return;
      const bx = blockBox(model, r.name, boxes); if (!bx) return; const f = frame(r.xf, bx); if (!inArea(f.cw) || Math.max(f.w, f.d) > 3) return;
      if (c === 'fixture') { if (BASIN.test(plainName(r.name)) || BASIN.test(r.layer)) wet.push(M(f.cw)); } else if (decorOf(classOf(r.name) === 'decor' ? r.name : r.layer) === 'plants') plants.push({ c: M(f.cw), r: Math.min(f.w, f.d) / 2 });
    });
    flat.leaves.forEach((l, n) => { if (l.ref < 0 && cls.leaf[n] === 'decor' && l.src.type === 'CIRCLE' && decorOf(l.layer) === 'plants' && inArea(l.pts[0])) plants.push({ c: M(centre(l)), r: radius(l) * u }); });
    /** a washroom's name is written beside it, with no wall in between: the storage on the other side of its wall stays */
    const inWashroom = (p: V) => rooms.some(l => { const v = sub(l.at, p), n = len(v); return WET.test(l.text) && n <= 1.8 && nearLabel(p, n + 0.001, WET) && wallGap(p, unit(v), n) >= n; });
    all = all.filter(s => {
      if (!bare(s) || s.lounge || s.sofa) return true;
      if (wet.some(p => on(s, p)) || inWashroom(s.c)) return false;
      const held = plants.filter(p => on(s, p.c)); if (!held.length || s.round || s.d > 0.9 || STORE.test(plainName(s.fromBlock ?? ''))) return true;
      // plants along most of its length: a planter
      const n = Math.max(6, Math.round(s.w / 0.1)); let got = 0;
      for (let k = 0; k < n; k++) { const x = (k + 0.5) / n * s.w - s.w / 2; if (held.some(p => Math.abs(dot(sub(p.c, s.c), s.a) - x) <= p.r)) got++; }
      return got < n * 0.55; // its plants are counted already
    });
  }

  // lockers and tall units are listed, each as drawn, and left out: we do not make them, and they are not chairs
  all.push(...tall);
  for (const l of labels) {
    if (!STORE.test(l.text) || NOT_FLOOR.test(l.text)) continue;
    let best: Shape | null = null, bd = 1.0;
    for (const s of all) { if (s.round || s.tall || s.note || s.lounge || s.sofa || s.A.length + s.B.length + s.E.length || s.d > 0.75 || s.w < 0.6) continue; const d = reach(s, l.at).dist; if (d < bd) { bd = d; best = s; } }
    if (best) best.note = l.text;
  }

  for (const s of all) if (s.fromBlock && !s.tall && !s.note && !s.lounge && !s.round && !(s.A.length + s.B.length + s.E.length) && s.d <= 0.95 && STORE.test(plainName(s.fromBlock)) && !NOT_FLOOR.test(s.fromBlock)) s.note = plainName(s.fromBlock);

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
  const out = placeShapes(all, seats, { catalog, wallGap, isMeeting: s => MEET.test(s.fromBlock ?? '') || nearLabel(s.c, 3.5, MEET), isCabin: s => CABIN.test(s.fromBlock ?? '') || nearLabel(s.c, 3.5, CABIN), blocks: blockCounts(model, area, flat.tops) });
  if (left.rugs + left.plants + left.decor) out.report.left = left;
  return out;
}
