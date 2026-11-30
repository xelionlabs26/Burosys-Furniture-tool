import type { DetectedPlan } from '../model/planTools.ts';

/**
 * Corrections applied to the plan reader's answer before it is shown, using the drawing itself:
 *  - every room edge is moved onto the centre of the wall drawn nearest to it, so rooms line up
 *    with the drawing and neighbours share the same wall line;
 *  - the scale is worked out from room sizes printed on the drawing ("3.6M X 3.6M").
 * Pure functions over a greyscale image, so they run in the browser and in tests alike.
 */
export interface Gray { w: number; h: number; d: Uint8Array }

/** Pixels that belong to walls: dark strokes clearly thicker than text, furniture and door swings. */
export function wallMask(g: Gray): { mask: Uint8Array; thick: number } | null {
  const { w, h, d } = g, N = w * h;
  // Otsu threshold between paper and ink
  const hist = new Float64Array(256); for (let i = 0; i < N; i++) hist[d[i]]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, T = 128;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = N - wB; if (!wF) break; sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; T = t; } }
  T = Math.min(170, Math.max(60, T));
  const dark = new Uint8Array(N); for (let i = 0; i < N; i++) dark[i] = d[i] < T ? 1 : 0;
  // run length through each dark pixel, across and down; a wall pixel is thick both ways only across the wall
  const run = new Uint16Array(N);
  for (let y = 0; y < h; y++) { let x = 0; while (x < w) { if (!dark[y * w + x]) { x++; continue; } let e = x; while (e < w && dark[y * w + e]) e++; const L = Math.min(1000, e - x); for (let k = x; k < e; k++) run[y * w + k] = L; x = e; } }
  for (let x = 0; x < w; x++) { let y = 0; while (y < h) { if (!dark[y * w + x]) { y++; continue; } let e = y; while (e < h && dark[e * w + x]) e++; const L = Math.min(1000, e - y); for (let k = y; k < e; k++) { const i = k * w + x; if (L < run[i]) run[i] = L; } y = e; } }
  // the commonest stroke width of 3 px or more is the wall thickness
  const th = new Float64Array(81); for (let i = 0; i < N; i++) if (dark[i] && run[i] >= 3 && run[i] <= 80) th[run[i]]++;
  let thick = 0; for (let t = 3; t <= 80; t++) if (th[t] > th[thick]) thick = t;
  if (!thick || th[thick] < N * 0.0008) return null;
  const lo = Math.max(3, Math.round(thick * 0.6)), hi = Math.round(thick * 4) + 2;
  const mask = new Uint8Array(N); let n = 0;
  for (let i = 0; i < N; i++) if (dark[i] && run[i] >= lo && run[i] <= hi) { mask[i] = 1; n++; }
  return n > N * 0.002 ? { mask, thick } : null;
}

type Edge = { horizontal: boolean; at: number; from: number; to: number };

/** Centre of the wall band nearest to an edge, in pixels, or null when no wall runs there. */
function snapEdge(m: Uint8Array, w: number, h: number, e: Edge, tol: number, thick: number): number | null {
  const span = Math.abs(e.to - e.from), inset = Math.max(2, span * 0.12);
  const a = Math.round(Math.min(e.from, e.to) + inset), b = Math.round(Math.max(e.from, e.to) - inset);
  if (b - a < 4) return null;
  const lim = e.horizontal ? h : w, c0 = Math.max(0, Math.round(e.at - tol)), c1 = Math.min(lim - 1, Math.round(e.at + tol));
  const cov: number[] = [];
  for (let c = c0; c <= c1; c++) {
    let hit = 0;
    for (let t = Math.max(0, a); t <= Math.min((e.horizontal ? w : h) - 1, b); t++) hit += e.horizontal ? m[c * w + t] : m[t * w + c];
    cov.push(hit / (b - a + 1));
  }
  // Bands of rows (or columns) with solid wall along the edge. Doors and windows (drawn as thin lines)
  // can leave little solid wall, so 12 % is enough, but the band must be about one wall thick:
  // a wall crossing the edge at right angles covers every row in the window equally and is ignored.
  const MIN = 0.12, maxBand = thick * 2.5 + 2;
  let pick: { centre: number; dist: number } | null = null;
  for (let i = 0; i < cov.length; i++) {
    if (cov[i] < MIN) continue;
    let j = i, ws = 0, wc = 0; while (j < cov.length && cov[j] >= MIN) { ws += cov[j]; wc += cov[j] * (c0 + j + 0.5); j++;   /* pixel centres */ }
    if (j - i <= maxBand) { const centre = wc / ws, dist = Math.abs(centre - e.at); if (!pick || dist < pick.dist) pick = { centre, dist }; }
    i = j;
  }
  return pick ? pick.centre : null;
}

/**
 * Slide the whole reading so that its room edges fall on drawn walls. A reading is often right in
 * shape but displaced, typically by the blank margin around the drawing; edge-by-edge snapping
 * cannot recover that, a search over whole-plan shifts can. Works on a coarse copy of the wall mask.
 */
export function registerToWalls(det: DetectedPlan, w: number, h: number, mask: Uint8Array): { det: DetectedPlan; dx: number; dy: number } {
  const f = Math.max(1, Math.round(Math.max(w, h) / 420)), cw = Math.ceil(w / f), ch = Math.ceil(h / f);
  const raw = new Uint8Array(cw * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) raw[((y / f) | 0) * cw + ((x / f) | 0)] = 1;
  const cm = new Uint8Array(cw * ch);   // one coarse pixel of slack either way
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (raw[y * cw + x]) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const a = x + i, b = y + j; if (a >= 0 && b >= 0 && a < cw && b < ch) cm[b * cw + a] = 1; }
  const edges: { hz: boolean; at: number; a: number; b: number }[] = [];
  for (const r of det.rooms) for (const q of r.rects) {
    const x0 = (Math.min(q.x0, q.x1) / 1000) * cw, x1 = (Math.max(q.x0, q.x1) / 1000) * cw, y0 = (Math.min(q.y0, q.y1) / 1000) * ch, y1 = (Math.max(q.y0, q.y1) / 1000) * ch;
    if (x1 - x0 < 3 || y1 - y0 < 3) continue;
    edges.push({ hz: true, at: y0, a: x0, b: x1 }, { hz: true, at: y1, a: x0, b: x1 }, { hz: false, at: x0, a: y0, b: y1 }, { hz: false, at: x1, a: y0, b: y1 });
  }
  if (edges.length < 8) return { det, dx: 0, dy: 0 };
  const score = (dx: number, dy: number) => {
    let s = 0;
    for (const e of edges) {
      const c = Math.round(e.at + (e.hz ? dy : dx)), a = Math.round(e.a + (e.hz ? dx : dy)), b = Math.round(e.b + (e.hz ? dx : dy));
      if (c < 0 || c >= (e.hz ? ch : cw)) continue;
      let hit = 0; const lim = e.hz ? cw : ch;
      for (let t = Math.max(0, a); t <= Math.min(lim - 1, b); t++) hit += e.hz ? cm[c * cw + t] : cm[t * cw + c];
      s += hit / Math.max(1, b - a + 1);
    }
    return s / edges.length;
  };
  const R = Math.round(Math.max(cw, ch) * 0.18), s0 = score(0, 0);
  let best = { s: s0, dx: 0, dy: 0, d: 0 };
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const s = score(dx, dy), d = Math.hypot(dx, dy);
    if (s > best.s + 1e-9 || (Math.abs(s - best.s) <= 1e-9 && d < best.d)) best = { s, dx, dy, d };
  }
  // only move the plan for a clear gain; a reading already on its walls stays where it is
  if (best.d === 0 || best.s < s0 + 0.1 || best.s < 0.3) return { det, dx: 0, dy: 0 };
  const sx = ((best.dx * f) / w) * 1000, sy = ((best.dy * f) / h) * 1000;
  return {
    det: { ...det,
      rooms: det.rooms.map(r => ({ ...r, rects: r.rects.map(q => ({ x0: q.x0 + sx, y0: q.y0 + sy, x1: q.x1 + sx, y1: q.y1 + sy })) })),
      openings: det.openings.map(o => ({ ...o, x: o.x + sx, y: o.y + sy })) },
    dx: best.dx * f, dy: best.dy * f,
  };
}

/** Line the reading up with the drawing: slide it into place if displaced, then move every room edge onto the nearest wall. Coordinates stay 0–1000. */
export function snapToWalls(input: DetectedPlan, g: Gray): { det: DetectedPlan; snapped: number; edges: number; shift: [number, number] } {
  const wm = wallMask(g);
  if (!wm) return { det: input, snapped: 0, edges: 0, shift: [0, 0] };
  const reg = registerToWalls(input, g.w, g.h, wm.mask), det = reg.det;
  const { w, h } = g, X = (v: number) => (v / 1000) * w, Y = (v: number) => (v / 1000) * h;
  const tol = Math.max(8, Math.max(w, h) * 0.035, wm.thick * 3);
  let snapped = 0, edges = 0;
  const rooms = det.rooms.map(r => ({ ...r, rects: r.rects.map(q => ({ ...q })) }));
  for (let pass = 0; pass < 2; pass++) for (const r of rooms) for (const q of r.rects) {
    const x0 = X(Math.min(q.x0, q.x1)), x1 = X(Math.max(q.x0, q.x1)), y0 = Y(Math.min(q.y0, q.y1)), y1 = Y(Math.max(q.y0, q.y1));
    const top = snapEdge(wm.mask, w, h, { horizontal: true, at: y0, from: x0, to: x1 }, tol, wm.thick);
    const bottom = snapEdge(wm.mask, w, h, { horizontal: true, at: y1, from: x0, to: x1 }, tol, wm.thick);
    const left = snapEdge(wm.mask, w, h, { horizontal: false, at: x0, from: y0, to: y1 }, tol, wm.thick);
    const right = snapEdge(wm.mask, w, h, { horizontal: false, at: x1, from: y0, to: y1 }, tol, wm.thick);
    if (pass === 1) { edges += 4; snapped += [top, bottom, left, right].filter(v => v != null).length; }
    const nx0 = left ?? x0, nx1 = right ?? x1, ny0 = top ?? y0, ny1 = bottom ?? y1;
    if (nx1 - nx0 < 4 || ny1 - ny0 < 4) continue;   // never collapse a room
    q.x0 = (nx0 / w) * 1000; q.x1 = (nx1 / w) * 1000; q.y0 = (ny0 / h) * 1000; q.y1 = (ny1 / h) * 1000;
  }
  return { det: { ...det, rooms }, snapped, edges, shift: [reg.dx, reg.dy] };
}

/**
 * Real width of the whole image in metres, from room sizes printed on the drawing.
 * Printed sizes are usually clear inside dimensions, while rooms here run to wall centres,
 * so half a wall is allowed for on each side. Null unless at least one room carries a size
 * whose proportions match its shape; with several, outliers are dropped.
 */
export function scaleFromLabels(det: DetectedPlan, imgW: number, imgH: number, wallM = 0.15): number | null {
  const k = imgH / imgW, est: number[] = [];
  for (const r of det.rooms) {
    const L = r.label_size_m; if (!L || !(L.a > 0.5) || !(L.b > 0.5) || r.rects.length !== 1) continue;
    const q = r.rects[0], fw = Math.abs(q.x1 - q.x0) / 1000, fd = (Math.abs(q.y1 - q.y0) / 1000) * k;
    if (fw <= 0 || fd <= 0) continue;
    // proportions must agree (the printed size may list either side first)
    const lr = Math.max(L.a, L.b) / Math.min(L.a, L.b), rr = Math.max(fw, fd) / Math.min(fw, fd);
    if (Math.abs(lr - rr) / lr > 0.25) continue;
    // (fw·W − c)(fd·W − c) = a·b  →  quadratic in W
    const A = fw * fd, B = -wallM * (fw + fd), C = wallM * wallM - L.a * L.b, disc = B * B - 4 * A * C;
    if (disc < 0) continue;
    const W = (-B + Math.sqrt(disc)) / (2 * A);
    if (W > 1 && W < 2000) est.push(W);
  }
  if (!est.length) return null;
  est.sort((p, q) => p - q);
  const med = est[Math.floor(est.length / 2)], keep = est.filter(v => Math.abs(v - med) / med <= 0.15);
  return keep.reduce((s, v) => s + v, 0) / keep.length;
}
