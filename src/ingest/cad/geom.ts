import type { CadBlock, CadEntity, CadModel, Pt } from './dxf.ts';

/** 2D affine transform: x' = a·x + c·y + e, y' = b·x + d·y + f */
export type Xf = [a: number, b: number, c: number, d: number, e: number, f: number];
export const IDENT: Xf = [1, 0, 0, 1, 0, 0];
export const apply = (m: Xf, p: Pt): Pt => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
/** first `n`, then `m` */
export const mul = (m: Xf, n: Xf): Xf => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const det = (m: Xf) => m[0] * m[3] - m[1] * m[2];

/** the transforms an INSERT applies to its block's own coordinates: one, or a grid for MINSERT */
export function insertXfs(e: CadEntity, base: Pt): Xf[] {
  const r = ((e.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), sx = e.sx ?? 1, sy = e.sy ?? 1, [px, py] = e.at ?? [0, 0];
  const out: Xf[] = [];
  for (let i = 0; i < (e.cols ?? 1); i++) for (let j = 0; j < (e.rows ?? 1); j++) {
    // block point q → rotate( scale(q − base) + grid offset ) + insertion point, in the entity's own plane
    const ox = i * (e.dc ?? 0), oy = j * (e.dr ?? 0);
    let m: Xf = [c * sx, s * sx, -s * sy, c * sy, px + c * (ox - base[0] * sx) - s * (oy - base[1] * sy), py + s * (ox - base[0] * sx) + c * (oy - base[1] * sy)];
    // an extrusion of (0, 0, −1) mirrors the entity's plane: world x = −x
    if (e.flip) m = mul([-1, 0, 0, 1, 0, 0], m);
    out.push(m);
  }
  return out;
}

const arcPts = (cx: number, cy: number, r: number, a0: number, a1: number): Pt[] => {
  while (a1 <= a0) a1 += Math.PI * 2;
  const n = Math.max(4, Math.ceil((a1 - a0) / 0.26)), out: Pt[] = [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return out;
};

/** a point on a B-spline (de Boor); knots are clamped to their valid range */
function spline(degree: number, knots: number[], ctrl: Pt[]): Pt[] {
  const n = ctrl.length, k = Math.min(degree, n - 1);
  if (knots.length !== n + k + 1) return ctrl;
  const t0 = knots[k], t1 = knots[n], steps = Math.max(8, n * 4), out: Pt[] = [];
  for (let s = 0; s <= steps; s++) {
    const t = Math.min(t1 - 1e-9 * Math.abs(t1 - t0), t0 + ((t1 - t0) * s) / steps);
    let span = k; while (span < n - 1 && knots[span + 1] <= t) span++;
    const d: Pt[] = []; for (let j = 0; j <= k; j++) d.push([...ctrl[span - k + j]] as Pt);
    for (let r = 1; r <= k; r++) for (let j = k; j >= r; j--) {
      const i = span - k + j, den = knots[i + k - r + 1] - knots[i], a = den ? (t - knots[i]) / den : 0;
      d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1]];
    }
    out.push(d[k]);
  }
  return out;
}

/** an entity's own line work as one polyline, with curves sampled; in the entity's own coordinates */
export function outline(e: CadEntity): Pt[] {
  const mirror = (pts: Pt[]): Pt[] => e.flip ? pts.map(p => [-p[0], p[1]] as Pt) : pts;
  switch (e.type) {
    case 'LINE': return e.pts!;
    case 'POLY': {
      const v = e.pts!, out: Pt[] = [], n = v.length, last = e.closed ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const a = v[i], b = v[(i + 1) % n], bulge = e.bulge?.[i] ?? 0;
        out.push(a);
        if (bulge) {
          // a bulge is tan(angle / 4) of the arc between two vertices
          const th = 4 * Math.atan(bulge), dx = b[0] - a[0], dy = b[1] - a[1], ch = Math.hypot(dx, dy);
          if (ch > 1e-9) {
            const r = ch / (2 * Math.sin(th / 2)), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, h = r * Math.cos(th / 2);
            const cx = mx - (dy / ch) * h, cy = my + (dx / ch) * h, a0 = Math.atan2(a[1] - cy, a[0] - cx), steps = Math.max(2, Math.ceil(Math.abs(th) / 0.26));
            for (let s = 1; s < steps; s++) { const ang = a0 + (th * s) / steps; out.push([cx + Math.cos(ang) * Math.abs(r), cy + Math.sin(ang) * Math.abs(r)]); }
          }
        }
      }
      out.push(e.closed ? v[0] : v[n - 1]);
      return mirror(out);
    }
    case 'CIRCLE': return mirror(arcPts(e.at![0], e.at![1], e.r!, 0, Math.PI * 2));
    case 'ARC': return mirror(arcPts(e.at![0], e.at![1], e.r!, (e.a0! * Math.PI) / 180, (e.a1! * Math.PI) / 180));
    case 'ELLIPSE': {
      // an ellipse is stored in world coordinates; a flipped normal only turns the sweep the other way
      const [cx, cy] = e.at!, [mx, my] = e.major!, k = (e.ratio ?? 1) * (e.flip ? -1 : 1); let a0 = e.a0 ?? 0, a1 = e.a1 ?? Math.PI * 2;
      while (a1 <= a0) a1 += Math.PI * 2;
      const n = Math.max(6, Math.ceil((a1 - a0) / 0.26)), out: Pt[] = [];
      for (let i = 0; i <= n; i++) { const t = a0 + ((a1 - a0) * i) / n, c = Math.cos(t), s = Math.sin(t); out.push([cx + mx * c - my * k * s, cy + my * c + mx * k * s]); }
      return out;
    }
    case 'SPLINE': return e.ctrl && e.ctrl.length > 1 && e.knots?.length ? spline(e.degree ?? 3, e.knots, e.ctrl) : e.pts!;
    default: return [];
  }
}

export interface Leaf {
  /** line work in world coordinates */
  pts: Pt[];
  closed: boolean;
  layer: string;
  src: CadEntity;
  /** index into the block references list when this line work came from a block, else −1 */
  ref: number;
  /** index into `subs` when it came from a block placed inside that block (a chair inside a workstation block) */
  sub?: number;
}
/** one placed copy of a block that holds line work of its own (groups of blocks are opened up) */
export interface BlockRef {
  name: string;
  layer: string;
  xf: Xf;
  attribs?: Record<string, string>;
  /** names of the blocks this one is nested in, outermost first */
  path: string[];
}
export interface TextRef { text: string; at: Pt; layer: string; height: number }
/** a block placed inside block reference `ref`: the outermost one that holds line work of its own */
export interface SubRef { name: string; layer: string; xf: Xf; ref: number }
export interface Flat {
  leaves: Leaf[]; refs: BlockRef[]; texts: TextRef[]; subs?: SubRef[];
  /** each block placed on the plan itself, whatever it holds, and the middle of what it draws (see `blockCounts`) */
  tops?: { name: string; mid: Pt }[];
}

const visible = (m: CadModel, layer: string) => { const l = m.layers.get(layer); return !l || !(l.frozen || l.off); };

/**
 * Open every block reference and return all line work in world coordinates.
 * A block that only holds other blocks is a group: its members become references of their own.
 * So do the members of a block the size of a floor (`floor`: its least length, in drawing units): a
 * whole plan is often placed in the drawing as one block. `root` moves and turns the whole drawing.
 */
export function flatten(model: CadModel, root: Xf = IDENT, floor = Infinity, maxDepth = 6): Flat {
  const leaves: Leaf[] = [], refs: BlockRef[] = [], texts: TextRef[] = [], subs: SubRef[] = [], tops: NonNullable<Flat['tops']> = [], boxes = new Map<string, Box | null>();
  const isGroup = (b: CadBlock) => b.entities.length > 0 && b.entities.every(e => e.type === 'INSERT' || e.type === 'TEXT' || e.hatch) && b.entities.some(e => !e.hatch);
  /** a block that draws a whole floor: larger than any piece of furniture both ways, with blocks of its own or many lines */
  const isFloor = (b: CadBlock, w: Xf) => {
    if (floor === Infinity) return false;
    const x = blockBox(model, b.name, boxes); if (!x) return false;
    const k = Math.sqrt(Math.abs(det(w))), l = (x.x1 - x.x0) * k, d = (x.y1 - x.y0) * k;
    return Math.max(l, d) >= floor && Math.min(l, d) >= floor * 0.4 && (b.entities.length >= 12 || b.entities.some(e => e.type === 'INSERT'));
  };
  const walk = (ents: CadEntity[], xf: Xf, parentLayer: string | null, ref: number, depth: number, path: string[], sub = -1, top = true) => {
    for (const e of ents) {
      // inside a block, layer 0 means "the layer of the block reference"
      const layer = e.layer === '0' && parentLayer ? parentLayer : e.layer;
      if (!visible(model, layer)) continue;
      if (e.type === 'INSERT') {
        const b = model.blocks.get(e.name!); if (!b || depth >= maxDepth || path.includes(b.name)) continue;
        for (const m of insertXfs(e, b.base)) {
          const w = mul(xf, m);
          let id = ref, part = sub;
          const open = ref < 0 && isFloor(b, w);
          if (top && !open && !b.xref) { const x = blockBox(model, b.name, boxes); tops.push({ name: b.name, mid: apply(w, x ? [(x.x0 + x.x1) / 2, (x.y0 + x.y1) / 2] : b.base) }); }
          if (open) { /* its members are references of their own */ }
          else if (!isGroup(b) && ref < 0) { id = refs.length; refs.push({ name: b.name, layer, xf: w, attribs: e.attribs, path }); }
          else if (!isGroup(b) && sub < 0) { part = subs.length; subs.push({ name: b.name, layer, xf: w, ref }); }
          walk(b.entities, w, layer, id, depth + 1, open ? path : [...path, b.name], part, top && open);
        }
      } else if (e.type === 'TEXT') {
        if (ref < 0 || depth === 0) texts.push({ text: e.text!, at: apply(xf, e.at!), layer, height: (e.r ?? 0) * Math.sqrt(Math.abs(det(xf))) });
      } else {
        const o = outline(e); if (o.length < 2) continue;
        leaves.push({ pts: o.map(p => apply(xf, p)), closed: e.type === 'CIRCLE' || (e.type === 'POLY' && !!e.closed), layer, src: e, ref, ...(sub >= 0 ? { sub } : {}) });
      }
    }
  };
  walk(model.entities, root, null, -1, 0, []);
  return { leaves, refs, texts, subs, tops };
}

/**
 * The two sides and the ends of a line drawn thick (a wall drawn as one wide polyline), in world coordinates; null for a
 * line with no width. The width is the entity's own, so it grows with the block it is placed in.
 */
export function thickOutline(l: Leaf): Pt[] | null {
  const w = l.src.width; if (!w || l.src.type !== 'POLY' || l.pts.length < 2) return null;
  const v = l.src.pts!, own = Math.hypot(v[1][0] - v[0][0], v[1][1] - v[0][1]), k = own > 1e-9 && !l.src.bulge ? Math.hypot(l.pts[1][0] - l.pts[0][0], l.pts[1][1] - l.pts[0][1]) / own : 1;
  const h = (w * k) / 2, pts = l.pts.filter((p, i) => !i || Math.hypot(p[0] - l.pts[i - 1][0], p[1] - l.pts[i - 1][1]) > 1e-6), n = pts.length; if (n < 2) return null;
  const nor = (i: number): Pt => { const a = pts[i], b = pts[i + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]); return [-(b[1] - a[1]) / d, (b[0] - a[0]) / d]; };
  const side = (s: number): Pt[] => pts.map((p, i) => {
    const a = i ? nor(i - 1) : nor(0), b = i < n - 1 ? nor(i) : a, m: Pt = [a[0] + b[0], a[1] + b[1]], q = m[0] * b[0] + m[1] * b[1];
    // at a corner the side runs to where the two edges meet
    const f = q > 0.3 ? (h * s) / q : (h * s) / 2; return [p[0] + m[0] * f, p[1] + m[1] * f] as Pt;
  });
  const a = side(1), b = side(-1).reverse(); return [...a, ...b, a[0]];
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export const boxOf = (pts: Pt[]): Box => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return { x0, y0, x1, y1 }; };

/** the block's own line work box, in the block's coordinates (nested blocks included) */
export function blockBox(model: CadModel, name: string, memo = new Map<string, Box | null>(), depth = 0): Box | null {
  if (memo.has(name)) return memo.get(name)!;
  const b = model.blocks.get(name); if (!b || depth > 6) return null;
  memo.set(name, null);
  const pts: Pt[] = [];
  for (const e of b.entities) {
    if (e.type === 'TEXT' || e.hatch) continue;
    if (e.type === 'INSERT') {
      const sub = model.blocks.get(e.name!), sb = sub && blockBox(model, e.name!, memo, depth + 1); if (!sub || !sb) continue;
      for (const m of insertXfs(e, sub.base)) for (const c of [[sb.x0, sb.y0], [sb.x1, sb.y0], [sb.x1, sb.y1], [sb.x0, sb.y1]] as Pt[]) pts.push(apply(m, c));
    } else pts.push(...outline(e));
  }
  const out = pts.length ? boxOf(pts) : null; memo.set(name, out); return out;
}

/** Units per metre from the header, or null when the drawing does not say. */
export function declaredUnit(model: CadModel): { m: number; from: 'insunits' | 'lunits' } | null {
  const U: Record<number, number> = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 8: 0.0000254, 9: 0.0000254, 10: 0.9144, 14: 0.1 };
  const u = U[Number(model.header['$INSUNITS'] ?? 0)];
  if (u) return { m: u, from: 'insunits' };
  // architectural or engineering length display, or the imperial flag, means the drawing is in inches
  const lu = Number(model.header['$LUNITS'] ?? 0);
  if (lu === 3 || lu === 4 || (model.header['$MEASUREMENT'] !== undefined && Number(model.header['$MEASUREMENT']) === 0 && lu !== 2)) return { m: 0.0254, from: 'lunits' };
  return null;
}
