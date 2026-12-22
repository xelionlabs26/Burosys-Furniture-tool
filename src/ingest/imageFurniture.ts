import { deriveWalls, roomAt } from '../model/walls.ts';
import type { Plan } from '../model/types.ts';
import { altsIn, placeShapes, type CatalogItem, type Chair, type Placed, type Shape, type V } from './place.ts';
import type { CadFurniture } from './cad/index.ts';

/**
 * Furniture read from a picture or PDF plan by the AI reader (api/parse-plan.ts, task "furniture").
 * The reader gives each desk or table as an outline with the number of people along each side;
 * here that becomes shapes with chairs at their sides, and the same placing as a CAD layout
 * (place.ts) picks the closest Burosys products.
 */

export type PieceRead = 'desk-row' | 'sharing' | 'cabin-table' | 'meeting-table' | 'round-table' | 'storage' | 'sofa' | 'other';
/** the reader's answer, in image units (0–1000 on each axis, y down) */
export interface FurnitureAnswer {
  pieces: {
    kind: PieceRead; x0: number; y0: number; x1: number; y1: number;
    seats_top: number; seats_bottom: number; seats_left: number; seats_right: number;
    note: string | null;
  }[];
  loose_chairs: { x: number; y: number; facing: 'up' | 'down' | 'left' | 'right' }[];
  notes: string;
}

/** how far a drawn chair's centre stands out from the edge of its desk */
const CHAIR_OUT = 0.4;
/** a side seats at most this many: more is a misreading */
const MAX_SIDE = 40;
const count = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(MAX_SIDE, Math.max(0, n)) : 0; };
const FACING: Record<string, V> = { up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0] };

/**
 * The furniture in plan coordinates (metres, x right, z down), placed as for a CAD layout.
 * `widthM` is the real width of the whole image, as used for the rooms (detectedToPlan).
 */
export function furnitureFromAnswer(ans: FurnitureAnswer, plan: Plan, imgW: number, imgH: number, widthM: number, catalog: CatalogItem[]): CadFurniture {
  const W = widthM, H = W * imgH / imgW;
  const X = (v: number) => (Number(v) / 1000) * W, Z = (v: number) => (Number(v) / 1000) * H;
  // placing works with y up, as in a CAD drawing: y = −z
  const shapes: Shape[] = [], chairs: Chair[] = [], kindOf = new Map<Shape, PieceRead>();
  const chairAt = (c: V, front: V, shape?: Shape): Chair => ({ c, w: 0.55, d: 0.55, name: '', ex: [front[1], -front[0]], ey: front, front, shape });

  for (const p of ans.pieces ?? []) {
    const x0 = Math.min(X(p.x0), X(p.x1)), x1 = Math.max(X(p.x0), X(p.x1)), z0 = Math.min(Z(p.y0), Z(p.y1)), z1 = Math.max(Z(p.y0), Z(p.y1));
    const wx = x1 - x0, dz = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (!(Math.max(wx, dz) >= 0.3) || Math.max(wx, dz) > 14 || !roomAt(plan.rooms, cx, cz)) continue;
    const c: V = [cx, -cz], top = count(p.seats_top), bottom = count(p.seats_bottom), left = count(p.seats_left), right = count(p.seats_right);
    let s: Shape;
    if (p.kind === 'round-table') s = { c, w: (wx + dz) / 2, d: (wx + dz) / 2, a: [1, 0], b: [0, 1], round: true, A: [], B: [], E: [] };
    // the long side runs along a; b is a turned a quarter turn anticlockwise. A holds the people on the +b side
    else if (wx >= dz) s = { c, w: wx, d: dz, a: [1, 0], b: [0, 1], A: [], B: [], E: [] };
    else s = { c, w: dz, d: wx, a: [0, 1], b: [-1, 0], A: [], B: [], E: [] };
    if (p.kind === 'sharing') s.pair = true;
    if (p.kind === 'sofa') s.sofa = true;
    if (p.kind === 'storage') s.note = p.note?.trim() || 'storage';
    shapes.push(s); kindOf.set(s, p.kind);
    // people along each side of the outline, evenly spaced, facing the piece
    const side = (k: number, out: V, along: V, length: number, half: number) => {
      const list: Chair[] = [];
      for (let i = 0; i < k; i++) {
        const t = ((i + 0.5) / k - 0.5) * length, ch = chairAt([c[0] + out[0] * (half + CHAIR_OUT) + along[0] * t, c[1] + out[1] * (half + CHAIR_OUT) + along[1] * t], [-out[0], -out[1]], s);
        list.push(ch); chairs.push(ch);
      }
      return list;
    };
    const byImage = { top: side(top, [0, 1], [1, 0], wx, dz / 2), bottom: side(bottom, [0, -1], [1, 0], wx, dz / 2), left: side(left, [-1, 0], [0, 1], dz, wx / 2), right: side(right, [1, 0], [0, 1], dz, wx / 2) };
    if (s.round) s.A = [...byImage.top, ...byImage.bottom, ...byImage.left, ...byImage.right];
    else if (wx >= dz) { s.A = byImage.top; s.B = byImage.bottom; s.E = [...byImage.left, ...byImage.right]; }
    else { s.A = byImage.left; s.B = byImage.right; s.E = [...byImage.top, ...byImage.bottom]; }
  }
  for (const ch of ans.loose_chairs ?? []) {
    const x = X(ch.x), z = Z(ch.y);
    if (Number.isFinite(x) && Number.isFinite(z) && roomAt(plan.rooms, x, z)) chairs.push(chairAt([x, -z], FACING[ch.facing] ?? [0, -1]));
  }

  // an outline with another piece or a loose chair standing wholly on it is a rug or a floor pattern, not a table:
  // the reader is told to leave rugs out, and this catches the ones it returns anyway
  const boxOf = (s: Shape) => { const hx = (Math.abs(s.a[0]) * s.w + Math.abs(s.b[0]) * s.d) / 2, hy = (Math.abs(s.a[1]) * s.w + Math.abs(s.b[1]) * s.d) / 2; return [s.c[0] - hx, s.c[1] - hy, s.c[0] + hx, s.c[1] + hy]; };
  const rugs = new Set(shapes.filter(s => {
    if (kindOf.get(s) === 'storage') return false;
    const b = boxOf(s), holds = (x0: number, y0: number, x1: number, y1: number, m: number) => x0 >= b[0] + m && y0 >= b[1] + m && x1 <= b[2] - m && y1 <= b[3] - m;
    return shapes.some(o => { if (o === s || o.w * o.d > s.w * s.d * 0.6) return false; const q = boxOf(o); return holds(q[0], q[1], q[2], q[3], 0.2); })
      || chairs.some(ch => !ch.shape && holds(ch.c[0], ch.c[1], ch.c[0], ch.c[1], 0.35));
  }));
  const kept = shapes.filter(s => !rugs.has(s)), seats = chairs.filter(ch => !ch.shape || !rugs.has(ch.shape));

  // the walls of the plan that was read, for which way storage and sofas back onto a wall
  const segs: [V, V][] = deriveWalls(plan).map(w => w.hz ? [[w.a0, -w.c], [w.a1, -w.c]] : [[w.c, -w.a0], [w.c, -w.a1]]);
  const wallGap = (p: V, dir: V): number => {
    let best = 1.2;
    for (const [a, b] of segs) {
      const e: V = [b[0] - a[0], b[1] - a[1]], den = dir[0] * e[1] - dir[1] * e[0]; if (Math.abs(den) < 1e-9) continue;
      const ap: V = [a[0] - p[0], a[1] - p[1]], t = (ap[0] * e[1] - ap[1] * e[0]) / den, u = (ap[0] * dir[1] - ap[1] * dir[0]) / den;
      if (t >= 0 && t < best && u >= 0 && u <= 1) best = t;
    }
    return best;
  };
  const isMeeting = (s: Shape) => {
    if (kindOf.get(s) === 'meeting-table') return true;
    const t = roomAt(plan.rooms, s.c[0], -s.c[1])?.type; return t === 'meeting' || t === 'conference';
  };

  const isCabin = (s: Shape) => roomAt(plan.rooms, s.c[0], -s.c[1])?.type === 'cabin';
  const { placed, report } = placeShapes(kept, seats, { catalog, wallGap, isMeeting, isCabin });
  if (rugs.size) report.left = { rugs: rugs.size, plants: 0, decor: 0 };
  const cm = (v: number) => Math.round(v * 100) / 100;
  for (const l of report.boq) if (l.at) l.at = l.at.map(([x, y]) => [cm(x), cm(-y)]);
  // y up to z down: a product's front (+z) at angle a with y up is r = a + 90°, as for CAD
  const conv = (p: Placed) => { const r = p.front + Math.PI / 2; return { sku: p.sku, x: p.x, z: -p.y, r: Math.atan2(Math.sin(r), Math.cos(r)) }; };
  const items = placed.map(p => ({ ...conv(p), ...(p.src ? { src: p.src } : {}) }));
  return { items, report, alts: altsIn(report.alts, conv), spare: altsIn(report.spare, conv) };
}
