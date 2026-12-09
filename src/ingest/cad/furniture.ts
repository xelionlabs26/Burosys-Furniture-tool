import type { CadModel, Pt } from './dxf.ts';
import { apply, blockBox, insertXfs, type Box, type Flat } from './geom.ts';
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
const CABIN = /cabin|chamber|director|manager|\bmd\b|\bceo\b|\bcfo\b|\bhod\b|\bvp\b|president|partner|principal/i;

export function findFurniture(model: CadModel, flat: Flat, area: Box, u: number, catalog: CatalogItem[]): { placed: Placed[]; report: ImportReport } {
  const inArea = (p: Pt) => p[0] >= area.x0 && p[0] <= area.x1 && p[1] >= area.y0 && p[1] <= area.y1;
  const M = (p: Pt): V => [p[0] * u, p[1] * u];
  const labels = flat.texts.filter(t => inArea(t.at) && /[a-z]{3}/i.test(t.text)).map(t => ({ text: t.text, at: M(t.at), layer: t.layer }));
  // room names, as opposed to notes about a piece of furniture
  const rooms = labels.filter(l => !FURN.test(l.layer) && !STORE.test(l.text));
  /** does the room label nearest to p (within reach) match? */
  const nearLabel = (p: V, within: number, test: RegExp) => { let text = '', bd = within; for (const l of rooms) { const d = len(sub(l.at, p)); if (d <= bd) { bd = d; text = l.text; } } return test.test(text); };

  /* 1. block references: chairs, and furniture drawn as a block */
  const chairs: Chair[] = [], shapes: Shape[] = [], boxes = new Map<string, Box | null>();
  for (const r of flat.refs) {
    if (NOT_FURN.test(r.name) || NOT_FURN.test(r.layer) || r.name.startsWith('*D')) continue;
    if (!(FURN.test(r.layer) || /chair|seat|sofa|desk|table|workst|stool|couch/i.test(r.name))) continue;
    const bx = blockBox(model, r.name, boxes); if (!bx) continue;
    const cw = apply(r.xf, [(bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2]); if (!inArea(cw)) continue;
    const sx = Math.hypot(r.xf[0], r.xf[1]), sy = Math.hypot(r.xf[2], r.xf[3]);
    const w = (bx.x1 - bx.x0) * sx * u, d = (bx.y1 - bx.y0) * sy * u, ex: V = [r.xf[0] / sx, r.xf[1] / sx], ey: V = [r.xf[2] / sy, r.xf[3] / sy];
    if (Math.min(w, d) >= 0.35 && Math.max(w, d) <= 1.0) chairs.push({ c: M(cw), w, d, name: r.name, ex, ey, front: ey });
    else if (Math.max(w, d) > 1.0 && Math.min(w, d) >= 0.3) shapes.push(w >= d ? { c: M(cw), w, d, a: ex, b: ey, fromBlock: r.name, A: [], B: [], E: [] } : { c: M(cw), w: d, d: w, a: ey, b: [-ex[0], -ex[1]], fromBlock: r.name, A: [], B: [], E: [] });
  }

  /* 2. loose rectangles and circles on furniture layers */
  for (const l of flat.leaves) {
    if (l.ref >= 0 || !FURN.test(l.layer) || NOT_SHAPE.test(l.layer) || !inArea(l.pts[0])) continue;
    if (l.src.type === 'CIRCLE') { const r = l.src.r! * u; if (r >= 0.2 && r <= 1.3) shapes.push({ c: M(l.src.at!), w: r * 2, d: r * 2, a: [1, 0], b: [0, 1], round: true, A: [], B: [], E: [] }); continue; }
    if (l.src.type !== 'POLY' || l.src.bulge) continue;
    const pts: V[] = []; for (const p of l.pts) { const q = M(p); if (!pts.length || len(sub(q, pts[pts.length - 1])) > 0.005) pts.push(q); }
    if (pts.length > 1 && len(sub(pts[0], pts[pts.length - 1])) <= 0.005) pts.pop(); else if (!l.closed) continue;
    if (pts.length !== 4) continue;
    const e0 = sub(pts[1], pts[0]), e1 = sub(pts[2], pts[1]), e2 = sub(pts[3], pts[2]), l0 = len(e0), l1 = len(e1);
    if (l0 < 0.02 || l1 < 0.02 || Math.abs(dot(e0, e1)) > 0.02 * l0 * l1 || Math.abs(len(e2) - l0) > 0.02) continue;
    const c: V = [(pts[0][0] + pts[2][0]) / 2, (pts[0][1] + pts[2][1]) / 2], long = l0 >= l1;
    const a = unit(long ? e0 : e1); shapes.push({ c, w: Math.max(l0, l1), d: Math.min(l0, l1), a, b: [-a[1], a[0]], A: [], B: [], E: [] });
  }
  // accessories (monitors, keyboards), oversized outlines and duplicates go
  let rects = shapes.filter(s => s.d >= 0.25 && s.w <= 14 && s.d <= 2.6);
  rects = rects.filter((s, i) => !rects.some((o, j) => j < i && !!o.round === !!s.round && len(sub(o.c, s.c)) < 0.03 && Math.abs(o.w - s.w) < 0.03 && Math.abs(o.d - s.d) < 0.03));
  const within = (s: Shape, o: Shape) => o !== s && o.w * o.d > s.w * s.d * 1.15 && [[1, 1], [1, -1], [-1, 1], [-1, -1]].every(([i, j]) => { const p: V = [s.c[0] + s.a[0] * i * s.w / 2 + s.b[0] * j * s.d / 2, s.c[1] + s.a[1] * i * s.w / 2 + s.b[1] * j * s.d / 2]; return reach(o, p).dist < 0.02; });
  rects = rects.filter(s => !rects.some(o => !o.round && within(s, o)) && !(s.round && rects.some(o => o.round && o.w > s.w && len(sub(o.c, s.c)) < 0.05)));

  /* 3. which way a chair block faces: its instances vote with the desk each one is nearest to */
  const votes = new Map<string, number[]>();
  for (const ch of chairs) {
    let best: { dist: number; dir: V } | null = null;
    for (const s of rects) { const r = reach(s, ch.c); if (r.dist <= 0.8 && (!best || r.dist < best.dist)) best = r; }
    if (!best) continue;
    const px = dot(best.dir, ch.ex), py = dot(best.dir, ch.ey), k = Math.abs(px) >= Math.abs(py) ? (px >= 0 ? 0 : 2) : (py >= 0 ? 1 : 3);
    const v = votes.get(ch.name) ?? votes.set(ch.name, [0, 0, 0, 0]).get(ch.name)!; v[k]++;
  }
  for (const ch of chairs) {
    // without a vote, a chair is taken to face along its longer side: the seat is deeper than wide with a person drawn in it
    const v = votes.get(ch.name), k = v ? v.indexOf(Math.max(...v)) : ch.d >= ch.w ? 1 : 0;
    ch.front = k === 0 ? ch.ex : k === 1 ? ch.ey : k === 2 ? [-ch.ex[0], -ch.ex[1]] : [-ch.ey[0], -ch.ey[1]];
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
      let best: Shape | null = null, bd = Infinity;
      for (const s of list) { const r = reach(s, ch.c); if (r.dist > 0.85 || dot(r.dir, ch.front) < 0.64) continue; if (r.dist < bd) { bd = r.dist; best = s; } }
      ch.shape = best ?? undefined; if (!best) continue;
      if (best.round) { best.A.push(ch); continue; }
      const fb = dot(ch.front, best.b), fa = dot(ch.front, best.a);
      if (Math.abs(fb) >= Math.abs(fa)) (fb < 0 ? best.A : best.B).push(ch); else best.E.push(ch);
    }
  };
  seat(all);
  // a merged pair nobody sits at on both sides was not a sharing desk after all: split it again
  const split = merged.filter(m => !(m.A.length && m.B.length));
  if (split.length) { all = [...all.filter(s => !split.includes(s)), ...split.flatMap(m => pairOf.get(m)!)]; seat(all); }

  /* 6. notes name storage */
  const wallSegs: [V, V][] = [];
  const wallGap = (p: V, dir: V, max = 1.2): number => {
    if (!wallSegs.length) for (const l of flat.leaves) { if (l.ref >= 0 || FURN.test(l.layer) || !inArea(l.pts[0])) continue; for (let i = 0; i < l.pts.length - 1; i++) wallSegs.push([M(l.pts[i]), M(l.pts[i + 1])]); }
    // shortest ray hit from p along dir
    let best = max;
    for (const [a, b] of wallSegs) {
      const e = sub(b, a), den = dir[0] * e[1] - dir[1] * e[0]; if (Math.abs(den) < 1e-9) continue;
      const ap = sub(a, p), t = (ap[0] * e[1] - ap[1] * e[0]) / den, s = (ap[0] * dir[1] - ap[1] * dir[0]) / den;
      if (t >= 0 && t < best && s >= 0 && s <= 1) best = t;
    }
    return best;
  };
  for (const l of labels) {
    if (!STORE.test(l.text) || NOT_FLOOR.test(l.text)) continue;
    let best: Shape | null = null, bd = 1.0;
    for (const s of all) { if (s.round || s.note || s.A.length + s.B.length + s.E.length || s.d > 0.75 || s.w < 0.6) continue; const d = reach(s, l.at).dist; if (d < bd) { bd = d; best = s; } }
    if (best) best.note = l.text;
  }

  /* 7. shapes to catalogue pieces */
  return placeShapes(all, seats, { catalog, wallGap, isMeeting: s => nearLabel(s.c, 3.5, MEET), isCabin: s => nearLabel(s.c, 3.5, CABIN), blocks: blockCounts(model, area) });
}
