import type { Pt } from './dxf.ts';
import { IDENT, type BlockRef, type Flat, type Leaf, type SubRef, type Xf } from './geom.ts';
import { classOf } from './classify.ts';

/**
 * The scale and the direction of a drawing, judged from what is drawn in it.
 *
 * A drawing can say the wrong units (a template in inches with a plan in millimetres), or none, or be
 * drawn at the size of the paper. But a door is a door: its swing is about 0.9 m, and a chair is about
 * 0.6 m across. Those two tell the scale better than the header does.
 */

/** what a drawing is likely to be drawn in: metres per unit. 0.1 and 0.05: millimetres on paper at 1:100 and 1:50 */
const SCALES = [0.001, 0.0254, 0.01, 0.3048, 1, 0.1, 0.05];
const middle = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const DOOR_WORD = /door|^d-?\d{3,4}$|^dr-?\d/i;

/** a quarter circle: its radius, or 0 */
export function swingRadius(l: Leaf): number {
  if (l.src.type !== 'ARC' && !(l.src.type === 'POLY' && !l.closed && l.pts.length >= 4 && l.src.bulge?.some(Boolean))) return 0;
  const a = l.pts[0], b = l.pts[l.pts.length >> 1], c = l.pts[l.pts.length - 1];
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1])); if (!d) return 0;
  const o = l.pts[0], q = (p: Pt) => (p[0] - o[0]) ** 2 + (p[1] - o[1]) ** 2;
  const r = Math.hypot(((q(b)) * (c[1] - a[1]) + q(c) * (a[1] - b[1])) / d, ((q(b)) * (a[0] - c[0]) + q(c) * (b[0] - a[0])) / d);
  const sweep = 2 * Math.asin(Math.min(1, Math.hypot(c[0] - a[0], c[1] - a[1]) / (2 * r)));
  return sweep > 1.3 && sweep < 1.75 ? r : 0;
}

/** sizes of the doors and the chairs drawn, in drawing units */
export function evidence(flat: Flat): { doors: number[]; seats: number[] } {
  const isDoor = flat.refs.map(r => DOOR_WORD.test(r.name) || classOf(r.name) === 'door' || (classOf(r.name) === 'unknown' && classOf(r.layer) === 'door'));
  let doors: number[] = [], loose: number[] = []; const seats: number[] = [], swing = new Map<number, number>();
  const boxes = new Map<BlockRef | SubRef, [number, number, number, number]>();
  const seat = (r: BlockRef | SubRef) => { const c = classOf(r.name); return c === 'seat' || (c === 'unknown' && classOf(r.layer) === 'seat'); };
  for (const l of flat.leaves) {
    const r = swingRadius(l);
    if (r) { const c = classOf(l.layer); if (l.ref >= 0 && isDoor[l.ref]) swing.set(l.ref, Math.max(r, swing.get(l.ref) ?? 0)); else if (l.ref < 0 && c === 'door') doors.push(r); else if (l.ref < 0 && c === 'unknown') loose.push(r); }
    if (l.ref < 0) continue;
    const s = l.sub !== undefined ? flat.subs![l.sub] : null, at = s && seat(s) ? s : seat(flat.refs[l.ref]) ? flat.refs[l.ref] : null; if (!at) continue;
    const b = boxes.get(at) ?? boxes.set(at, [Infinity, Infinity, -Infinity, -Infinity]).get(at)!;
    for (const [x, y] of l.pts) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
  }
  for (const b of boxes.values()) seats.push(Math.max(b[2] - b[0], b[3] - b[1]));
  doors.push(...swing.values());
  // the rounded corners of handles and frames are quarter circles too: far smaller than the swings
  const swings = (a: number[]) => { const top = [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.9)]; return a.filter(r => r > top * 0.3); };
  doors = swings(doors); loose = swings(loose);
  return { doors: doors.length ? doors : loose.length >= 3 ? loose : [], seats };
}

/**
 * Metres per drawing unit. What the drawing says stands as long as its doors and chairs come out a
 * believable size; otherwise the scale at which they do. `sure` is true when they bear it out.
 */
export function scaleOf(flat: Flat, declared: number | null): { m: number; sure: boolean } | null {
  const e = evidence(flat), door = e.doors.length ? middle(e.doors) : 0, seat = e.seats.length ? middle(e.seats) : 0;
  if (!door && !seat) return null;
  const doorOk = (u: number, slack = 1) => door * u >= 0.55 / slack && door * u <= 1.3 * slack, seatOk = (u: number, slack = 1) => seat * u >= 0.38 / slack && seat * u <= 0.95 * slack;
  // a header that gives doors or chairs of a believable size is right
  if (declared && ((door && doorOk(declared, 1.35)) || (seat && seatOk(declared, 1.35)))) return { m: declared, sure: true };
  // two kinds of thing, or a few of one, before we go against what the drawing says
  if (declared && !(door && seat) && e.doors.length + e.seats.length < 2) return null;
  const off = (u: number) => ((door ? Math.abs(Math.log((door * u) / 0.9)) : 0) + (seat ? Math.abs(Math.log((seat * u) / 0.62)) : 0)) / ((door ? 1 : 0) + (seat ? 1 : 0));
  const good = SCALES.filter(u => (!door || doorOk(u)) && (!seat || seatOk(u))).sort((a, b) => off(a) - off(b));
  return good.length ? { m: good[0], sure: true } : null;
}

/** the angle most of the walls run at, −45° to 45°, in radians; 0 when that is square already or there is no clear one */
export function slantOf(leaves: Leaf[]): number {
  const walls = leaves.filter(l => classOf(l.layer) === 'wall'), from = walls.length >= 8 ? walls : leaves.filter(l => { const c = classOf(l.layer); return c === 'unknown' || c === 'wall'; });
  const bin = new Float64Array(900); let total = 0;
  const each = (f: (deg: number, len: number) => void) => { for (const l of from) { if (l.src.type !== 'LINE' && l.src.type !== 'POLY') continue; const p = l.pts; for (let i = 0; i < p.length - 1; i++) { const dx = p[i + 1][0] - p[i][0], dy = p[i + 1][1] - p[i][1], len = Math.hypot(dx, dy); if (!(len > 0)) continue; let d = (Math.atan2(dy, dx) * 180) / Math.PI; d = ((d % 90) + 90) % 90; f(d, len); } } };
  // long lines say more than short ones: a few metres of wall outweigh a curve cut into chords
  const lens: number[] = []; each((_, len) => lens.push(len)); if (!lens.length) return 0;
  const most = [...lens].sort((a, b) => b - a)[Math.floor(lens.length * 0.02)], w = (len: number) => (len < most * 0.02 ? 0 : Math.min(len, most));
  each((d, len) => { bin[Math.min(899, Math.floor(d * 10))] += w(len); total += w(len); });
  const near = (k: number, r: number) => { let s = 0; for (let i = -r; i <= r; i++) s += bin[(k + i + 900) % 900]; return s; };
  let best = 0; for (let k = 1; k < 900; k++) if (near(k, 3) > near(best, 3)) best = k;
  const square = near(0, 3), top = near(best, 3);
  if (Math.min(best, 900 - best) <= 3 && square >= top * 0.999 && bin[0] + bin[899] > top * 0.7) return 0;
  if (top < total * 0.4 || (Math.min(best, 900 - best) > 3 && top < square * 1.5)) return 0;
  // the exact angle: the weighted mean of what falls in the winning bins
  const mid = best / 10; let sum = 0, n = 0;
  each((d, len) => { let e = d - mid; if (e > 45) e -= 90; if (e < -45) e += 90; if (Math.abs(e) <= 0.35) { sum += e * w(len); n += w(len); } });
  let deg = mid + (n ? sum / n : 0); if (deg > 45) deg -= 90;
  return Math.abs(deg) < 0.05 ? 0 : (deg * Math.PI) / 180;
}

/** where the drawing is moved and turned to before it is read: near the origin (coordinates can be kilometres away) and square */
export function rootOf(flat: Flat, slant: number, u: number): Xf {
  const xs = flat.leaves.map(l => l.pts[0][0]).sort((a, b) => a - b), ys = flat.leaves.map(l => l.pts[0][1]).sort((a, b) => a - b); if (!xs.length) return IDENT;
  const cx = xs[xs.length >> 1], cy = ys[ys.length >> 1], far = Math.max(Math.abs(cx), Math.abs(cy)) * u > 5000;
  if (!slant && !far) return IDENT;
  const c = Math.cos(-slant), s = Math.sin(-slant), [ox, oy] = far ? [cx, cy] : [0, 0];
  return [c, s, -s, c, -(c * ox - s * oy), -(s * ox + c * oy)];
}
