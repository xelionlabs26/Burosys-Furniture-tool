import type { Pt } from './dxf.ts';
import type { Box } from './geom.ts';

/**
 * Rooms straight from the CAD line work, with no AI: the walls are drawn onto a fine grid, every
 * door is closed with a line across its opening, and each enclosed patch of floor is a room.
 * It is exact and instant, but it needs a drawing whose walls close; the caller checks the result
 * and falls back to the plan reader when it looks wrong.
 */
export interface DoorHint {
  /** the corners of the door block's box, or null for a loose swing arc */
  box: Pt[] | null;
  /** the swing: hinge and the two ends of the arc; `leaf` is the end the leaf is drawn at, open: the doorway is the other one */
  arc: { c: Pt; p0: Pt; p1: Pt; leaf?: Pt } | null;
  glass: boolean;
}
export interface CadRooms {
  /** each room as rectangles in drawing units */
  rooms: Box[][];
  /** true for a room nobody walks into: a shaft, ducts, a block of solid line work (same order as `rooms`) */
  service: boolean[];
  /** `open`: a gap in a wall with no door drawn in it; `out`: the outside is on one side of it */
  openings: { x: number; y: number; w: number; hz: boolean; glass: boolean; open?: boolean; out?: boolean }[];
}

export function roomsFromCad(walls: Pt[][], doors: DoorHint[], area: Box, unit: number): CadRooms {
  const cell = 0.05 / unit, REACH = 16, pad = REACH + 4;
  const W = Math.ceil((area.x1 - area.x0) / cell) + pad * 2, H = Math.ceil((area.y1 - area.y0) / cell) + pad * 2;
  if (W * H > 1.6e7 || W < 20 || H < 20) return { rooms: [], service: [], openings: [] };
  const g = new Uint8Array(W * H); // 1 wall
  const ci = (x: number) => Math.floor((x - area.x0) / cell) + pad, cj = (y: number) => Math.floor((y - area.y0) / cell) + pad;
  const line = (a: Pt, b: Pt) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell * 0.5)));
    for (let s = 0; s <= n; s++) { const i = ci(a[0] + ((b[0] - a[0]) * s) / n), j = cj(a[1] + ((b[1] - a[1]) * s) / n); if (i >= 0 && j >= 0 && i < W && j < H) g[j * W + i] = 1; }
  };
  for (const w of walls) for (let i = 0; i < w.length - 1; i++) line(w[i], w[i + 1]);
  /** how much of the way from a to b, its ends aside, runs along a wall */
  const onWall = (a: Pt, b: Pt) => { let n = 0; for (let s = 0; s <= 10; s++) { const f = 0.15 + s * 0.07, i = ci(a[0] + (b[0] - a[0]) * f), j = cj(a[1] + (b[1] - a[1]) * f); if (i >= 0 && j >= 0 && i < W && j < H && g[j * W + i]) n++; } return n / 11; };
  const wallAt = (p: Pt) => { const i = ci(p[0]), j = cj(p[1]); for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < W && b < H && g[b * W + a]) return true; } return false; };

  /* close each door: the edge of its swing that carries on into wall at both ends */
  const openings: CadRooms['openings'] = [], closed: [Pt, Pt][] = [], missed: { x: number; y: number; glass: boolean }[] = [];
  // a double door: two swings that meet in the middle, with a hinge at each jamb. It closes from hinge to hinge
  const paired = new Set<DoorHint>(), gap = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) * unit;
  doors.forEach((d, n) => {
    if (!d.arc || paired.has(d)) return;
    for (const e of doors.slice(n + 1)) {
      if (!e.arc || paired.has(e)) continue;
      const a = d.arc.c, b = e.arc.c, w = gap(a, b); if (w < 1 || w > 2.8) continue;
      const meet = [d.arc.p0, d.arc.p1].some(p => [e.arc!.p0, e.arc!.p1].some(q => gap(p, q) < 0.15 && Math.abs(gap(a, p) + gap(b, q) - w) < 0.12));
      if (!meet || onWall(a, b) > 0.6) continue;
      // the jamb may stand a little way behind the hinge, with the frame between them
      const jamb = (p: Pt, q: Pt): Pt | null => { for (let k = 0; k <= 0.3; k += 0.05) { const f = k / w, at: Pt = [p[0] + (p[0] - q[0]) * f, p[1] + (p[1] - q[1]) * f]; if (wallAt(at)) return at; } return null; };
      const ja = jamb(a, b), jb = jamb(b, a); if (!ja || !jb) continue;
      paired.add(d).add(e); line(ja, jb); closed.push([ja, jb]);
      openings.push({ x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, w: w / unit, hz: Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]), glass: d.glass || e.glass });
      break;
    }
  });
  for (const d of doors) {
    if (paired.has(d)) continue;
    const cands: [Pt, Pt][] = [];
    if (d.arc) cands.push([d.arc.c, d.arc.p0], [d.arc.c, d.arc.p1]);
    else if (d.box) for (let i = 0; i < 4; i++) cands.push([d.box[i], d.box[(i + 1) % 4]]);
    const thin = !!d.box && Math.min(...[0, 1].map(i => Math.hypot(d.box![i + 1][0] - d.box![i][0], d.box![i + 1][1] - d.box![i][1]))) * unit < 0.1;
    let best: [Pt, Pt] | null = null, bs = 0;
    for (const [a, b] of cands) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l * unit < 0.45 || l * unit > 5) continue;
      const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
      let ea = 0, eb = 0;
      // (a shutter line stops at the jamb itself, with the hollow of the wall beyond it)
      for (const k of thin ? [0, 0.08, 0.16, 0.24] : [0.08, 0.16, 0.24]) { if (wallAt([a[0] - ux * k / unit, a[1] - uy * k / unit])) ea++; if (wallAt([b[0] + ux * k / unit, b[1] + uy * k / unit])) eb++; }
      let s = ea + eb;
      // walls run along the axes in almost every plan
      if (Math.min(Math.abs(ux), Math.abs(uy)) < 0.05) s += 0.5;
      // a doorway is a gap between two ends of wall: not a stretch along a wall (a leaf standing open against it),
      // not a line that ends in the middle of the room, and not where the open leaf is drawn
      if (d.arc && onWall(a, b) > 0.6) s -= 3;
      // nor is a long door-layer line drawn along the face of a wall
      if (thin && l * unit > 2.6 && [-0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15].some(o => { const x = -uy * o / unit, y = ux * o / unit; return onWall([a[0] + x, a[1] + y], [b[0] + x, b[1] + y]) > 0.6; })) continue;
      if (d.arc && (!ea || !eb)) s -= 1.5;
      if (d.arc?.leaf && Math.hypot(b[0] - d.arc.leaf[0], b[1] - d.arc.leaf[1]) * unit < 0.15) s -= 2;
      if (s > bs) { bs = s; best = [a, b]; }
    }
    if (!best || bs < 2) { const q = d.arc ? [d.arc.c, d.arc.p0, d.arc.p1] : d.box!; missed.push({ x: q.reduce((a, p) => a + p[0], 0) / q.length, y: q.reduce((a, p) => a + p[1], 0) / q.length, glass: d.glass }); continue; }
    line(best[0], best[1]); closed.push(best);
    const hz = Math.abs(best[1][0] - best[0][0]) >= Math.abs(best[1][1] - best[0][1]);
    openings.push({ x: (best[0][0] + best[1][0]) / 2, y: (best[0][1] + best[1][1]) / 2, w: Math.hypot(best[1][0] - best[0][0], best[1][1] - best[0][1]), hz, glass: d.glass });
  }

  /*
   * A doorway with no door drawn in it. Seen from the floor it is a pinch: for the thickness of a wall
   * (half a metre at most) the way through is the width of a door, and it opens out again on both
   * sides. It is closed as an open side, up to 1.8 m wide (over 1.1 m only between two real walls, not past a column); where a door symbol stands that we could
   * not fit, up to 2 m and as a door. A corridor is no pinch (it stays narrow), nor is a recess (it
   * leads nowhere). A closing that turns out to part nothing is taken out again further down.
   */
  const gapCells: number[][] = [], gapOpening: number[] = [];
  {
    const g0 = new Uint8Array(g);
    // how long each connected piece of wall is, so that the way past a free-standing column is not taken for a doorway
    const piece = new Int32Array(W * H), size: number[] = [0];
    for (let k0 = 0; k0 < W * H; k0++) {
      if (!g0[k0] || piece[k0]) continue;
      const id = size.length, q = [k0]; piece[k0] = id; let i0 = W, i1 = 0, j0 = H, j1 = 0;
      while (q.length) {
        const k = q.pop()!, i = k % W, j = (k - i) / W; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= W || b >= H) continue; const n = b * W + a; if (g0[n] && !piece[n]) { piece[n] = id; q.push(n); } }
      }
      size.push(Math.max(i1 - i0, j1 - j0) + 1);
    }
    const at = (i: number, j: number, hz: boolean) => hz ? g0[j * W + i] : g0[i * W + j];
    const world = (i: number, j: number, hz: boolean): Pt => hz ? [area.x0 + (i - pad + 0.5) * cell, area.y0 + (j - pad + 0.5) * cell] : [area.x0 + (j - pad + 0.5) * cell, area.y0 + (i - pad + 0.5) * cell];
    const seen: { x: number; y: number; k: number }[] = [];
    const fitted = openings.slice();
    for (const hz of [true, false]) {
      const N = hz ? W : H, M = hz ? H : W;
      /** length of the free run through (i, j), counted up to `cap`; 0 in a wall or when it runs off the grid */
      const run = (i: number, j: number, cap: number): number => {
        if (j < 0 || j >= M || at(i, j, hz)) return 0;
        let a = i, b = i; while (a > 0 && !at(a - 1, j, hz) && i - a < cap) a--; while (b < N - 1 && !at(b + 1, j, hz) && b - i < cap) b++;
        return a === 0 || b === N - 1 ? 0 : b - a + 1;
      };
      for (let j = 1; j < M - 1; j++) {
        for (let i = 1; i < N - 1; i++) {
          if (at(i, j, hz) || !at(i - 1, j, hz)) continue;
          let e = i; while (e < N && !at(e, j, hz)) e++;
          const L = e - i, i0 = i; i = e;
          if (e >= N || L < 11 || L > 40) continue;
          const mid = (i0 + e - 1) >> 1, cap = L + 8;
          let up = 0, down = 0;
          while (up < 11) { const r = run(mid, j - up - 1, cap); if (!r || r > L + 2) break; up++; }
          while (down < 11) { const r = run(mid, j + down + 1, cap); if (!r || r > L + 2) break; down++; }
          // closed once, on the middle line of the pinch
          if (up + down + 1 > 10 || up !== ((up + down) >> 1)) continue;
          // it opens out on both sides: within a few lines, since a jamb is often drawn with a small return
          // (a passage entered at its end is only a little wider than the way in: 5 cm of nib each side will do there)
          const wide = (from: number, dir: number) => { let most = 0; for (let k = 0; k < 6; k++) { const r = run(mid, from + dir * k, cap); if (!r) return 0; most = Math.max(most, r - L); } return most; };
          const wa = wide(j - up - 1, -1), wb = wide(j + down + 1, 1); if (Math.min(wa, wb) < 3 || Math.max(wa, wb) < 6) continue;
          const a = world(i0 - 1, j, hz), b = world(e, j, hz), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
          const door = missed.find(d => Math.hypot(d.x - mx, d.y - my) * unit <= Math.max(0.9, L * 0.05)) ?? null;
          if (L > 36 && !door) continue;
          if (L > 22 && !door && Math.min(...[i0 - 1, e].map(c => size[piece[hz ? j * W + c : c * W + j]])) * 0.05 < 1.6) continue;
          // a door already closes this doorway: a wall drawn as two lines leaves a second gap beside it
          if (fitted.some(o => Math.hypot(o.x - mx, o.y - my) * unit < Math.max(0.45, o.w * unit * 0.6))) continue;
          const cells: number[] = []; for (let c = i0 - 1; c <= e; c++) { const k = hz ? j * W + c : c * W + j; if (!g[k]) { g[k] = 1; cells.push(k); } }
          closed.push([a, b]); gapCells.push(cells);
          const twin = seen.find(o => Math.hypot(o.x - mx, o.y - my) * unit < 0.45);
          if (twin) { gapOpening.push(twin.k); continue; }
          seen.push({ x: mx, y: my, k: openings.length }); gapOpening.push(openings.length);
          openings.push({ x: mx, y: my, w: Math.hypot(b[0] - a[0], b[1] - a[1]), hz, glass: !!door?.glass, ...(door ? {} : { open: true }) });
        }
      }
    }
  }
  const firstGap = closed.length - gapCells.length;

  /* thicken walls by one cell so hairline gaps in the drawing do not let a room leak */
  const t = new Uint8Array(g);
  for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) if (g[j * W + i]) { t[j * W + i - 1] = 1; t[j * W + i + 1] = 1; t[(j - 1) * W + i] = 1; t[(j + 1) * W + i] = 1; }

  /* outside: everything reachable from the border */
  const lab = new Int32Array(W * H); // 0 free, -1 wall, -2 outside, >0 region
  for (let k = 0; k < W * H; k++) if (t[k]) lab[k] = -1;
  const stack: number[] = [];
  const flood = (start: number, id: number): number => {
    let n = 0; lab[start] = id; stack.push(start);
    while (stack.length) {
      const k = stack.pop()!, i = k % W; n++;
      if (i > 0 && lab[k - 1] === 0) { lab[k - 1] = id; stack.push(k - 1); }
      if (i < W - 1 && lab[k + 1] === 0) { lab[k + 1] = id; stack.push(k + 1); }
      if (k >= W && lab[k - W] === 0) { lab[k - W] = id; stack.push(k - W); }
      if (k < W * (H - 1) && lab[k + W] === 0) { lab[k + W] = id; stack.push(k + W); }
    }
    return n;
  };
  /*
   * Outside. A facade is full of gaps (windows, entrances), so "reachable from the border" would
   * drain the whole floor. Instead the outside is what a probe 1.6 m wide can reach from the border:
   * it cannot squeeze through a window or a door, so the floor behind stays inside.
   */
  const far = new Uint8Array(W * H); // 1 when no wall is within REACH cells
  {
    const d = new Uint16Array(W * H).fill(65535), q = new Int32Array(W * H); let qh = 0, qt = 0;
    for (let k = 0; k < W * H; k++) if (lab[k] === -1) { d[k] = 0; q[qt++] = k; }
    while (qh < qt) {
      const k = q[qh++], i = k % W, j = (k - i) / W, nd = d[k] + 1; if (nd > REACH) continue;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= W || b >= H) continue; const n = b * W + a; if (d[n] > nd) { d[n] = nd; q[qt++] = n; } }
    }
    for (let k = 0; k < W * H; k++) far[k] = d[k] > REACH ? 1 : 0;
    // the probe's centre floods in from the border ...
    const out = new Uint8Array(W * H); qh = qt = 0;
    const seed = (k: number) => { if (far[k] && !out[k]) { out[k] = 1; q[qt++] = k; } };
    for (let i = 0; i < W; i++) { seed(i); seed((H - 1) * W + i); }
    for (let j = 0; j < H; j++) { seed(j * W); seed(j * W + W - 1); }
    while (qh < qt) { const k = q[qh++], i = k % W; if (i > 0) seed(k - 1); if (i < W - 1) seed(k + 1); if (k >= W) seed(k - W); if (k < W * (H - 1)) seed(k + W); }
    // ... and everything within the probe's half-width of it is outside
    d.fill(65535); qh = 0; // q already holds every outside centre
    for (let n = 0; n < qt; n++) d[q[n]] = 0;
    while (qh < qt) {
      const k = q[qh++], i = k % W, j = (k - i) / W, nd = d[k] + 1; if (lab[k] === 0) lab[k] = -2; if (nd > REACH) continue;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= W || b >= H) continue; const n = b * W + a; if (d[n] > nd) { d[n] = nd; q[qt++] = n; } }
    }
    // the probe bulges a little way in through each gap: the floor takes that back
    qh = qt = 0; d.fill(65535);
    for (let k = 0; k < W * H; k++) if (lab[k] === 0) { d[k] = 0; q[qt++] = k; }
    while (qh < qt) {
      const k = q[qh++], i = k % W, nd = d[k] + 1; if (nd > 7) continue;
      for (const n of [i > 0 ? k - 1 : -1, i < W - 1 ? k + 1 : -1, k >= W ? k - W : -1, k < W * (H - 1) ? k + W : -1]) if (n >= 0 && lab[n] === -2 && d[n] > nd) { d[n] = nd; lab[n] = 0; q[qt++] = n; }
    }
  }

  /*
   * Regions of floor. Two rooms joined only by a slit (the hollow of a wall drawn as two lines, a crack
   * between panels) are two rooms: floor within 0.15 m of a wall is set aside, the rest is labelled,
   * and each label then grows back out to its own walls.
   */
  const SLIT = 3, regions: { id: number; n: number; i0: number; j0: number; i1: number; j1: number }[] = [];
  {
    const d = new Uint8Array(W * H).fill(255), q = new Int32Array(W * H); let qh = 0, qt = 0;
    const spread = (k: number, nd: number, ok: (n: number) => boolean, take: (n: number, from: number) => void) => {
      const i = k % W, j = (k - i) / W;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, c = j + dj; if (a < 0 || c < 0 || a >= W || c >= H) continue; const n = c * W + a; if (d[n] > nd && ok(n)) { d[n] = nd; take(n, k); q[qt++] = n; } }
    };
    for (let k = 0; k < W * H; k++) if (lab[k] !== 0) { d[k] = 0; q[qt++] = k; }
    while (qh < qt) { const k = q[qh++]; if (d[k] < SLIT) spread(k, d[k] + 1, n => lab[n] === 0, n => { lab[n] = -3; }); }
    for (let k = 0; k < W * H; k++) {
      if (lab[k] !== 0) continue;
      const id = regions.length + 1, n = flood(k, id);
      regions.push({ id, n, i0: W, j0: H, i1: 0, j1: 0 });
    }
    d.fill(255); qh = qt = 0;
    for (let k = 0; k < W * H; k++) if (lab[k] > 0) { d[k] = 0; q[qt++] = k; }
    while (qh < qt) { const k = q[qh++]; if (d[k] < SLIT) spread(k, d[k] + 1, n => lab[n] === -3, (n, from) => { lab[n] = lab[from]; regions[lab[from] - 1].n++; }); }
    for (let k = 0; k < W * H; k++) if (lab[k] === -3) lab[k] = -1;
  }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const v = lab[j * W + i]; if (v > 0) { const r = regions[v - 1]; if (i < r.i0) r.i0 = i; if (i > r.i1) r.i1 = i; if (j < r.j0) r.j0 = j; if (j > r.j1) r.j1 = j; } }
  const m2 = (cells: number) => cells * 0.05 * 0.05, minSide = Math.round(0.6 / 0.05);

  /*
   * What is a room. A patch of 2 m² or more always is. A smaller one is a column casing, a shaft or
   * a gap between lines, unless a door opens onto it: then it is a toilet cubicle or a small store,
   * and leaving it out would show as a hole in the floor. Such a patch must be box-shaped, at least
   * 0.6 m each way and 0.6 m² (a cubicle 0.8 m by 1.2 m, less the thickened walls).
   */
  const withDoor = new Set<number>(), dropped = new Set<number>();
  closed.forEach(([a, b], n) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l * cell, ny = (b[0] - a[0]) / l * cell, sides: number[][] = [[], []];
    // look out from three points of the door, on both sides, for the first floor within 0.4 m
    for (const f of [0.25, 0.5, 0.75]) for (const sgn of [1, -1]) for (let s = 2; s <= 8; s++) {
      const i = ci(a[0] + (b[0] - a[0]) * f + nx * s * sgn), j = cj(a[1] + (b[1] - a[1]) * f + ny * s * sgn);
      if (i < 0 || j < 0 || i >= W || j >= H) break;
      const v = lab[j * W + i]; if (v > 0 || v === -2) { sides[sgn > 0 ? 0 : 1].push(v); break; }
    }
    // a closed pinch with the same room on both sides parted nothing: the floor gets its cells back
    const made = n >= firstGap ? openings[gapOpening[n - firstGap]] : openings[n];
    if (made && sides.some(s => s.length > 0 && s.every(v => v === -2))) made.out = true;
    const one = sides[0].find(v => v > 0);
    if (n >= firstGap && one !== undefined && sides[0].every(v => v === one) && sides[1].length > 0 && sides[1].every(v => v === one)) {
      for (const k of gapCells[n - firstGap]) { if (lab[k] === -1) { lab[k] = one; regions[one - 1].n++; } for (const q of [k - 1, k + 1, k - W, k + W]) if (lab[q] === -1 && !g[q]) { lab[q] = one; regions[one - 1].n++; } }
      dropped.add(n - firstGap); return;
    }
    // (a gap with no door drawn in it says nothing: the space round a column outside the building has those too)
    if (!made?.open) for (const side of sides) for (const v of side) if (v > 0) withDoor.add(v);
  });
  // an opening goes when every closing that made it was taken out again
  { const live = new Set<number>(); gapOpening.forEach((k, n) => { if (!dropped.has(n)) live.add(k); }); const gone = new Set(gapOpening.filter(k => !live.has(k))); if (gone.size) { const kept = openings.filter((_, k) => !gone.has(k)); openings.length = 0; openings.push(...kept); } }
  const boxy = (r: typeof regions[number]) => r.n >= 0.5 * (r.i1 - r.i0 + 1) * (r.j1 - r.j0 + 1);
  const keep = regions.filter(r => r.i1 - r.i0 + 1 >= minSide && r.j1 - r.j0 + 1 >= minSide && (m2(r.n) >= 2 || (m2(r.n) >= 0.6 && withDoor.has(r.id) && boxy(r))));

  /* a column standing free in a room is part of its floor: small islands of wall join the room round them */
  {
    const kept = new Set(keep.map(r => r.id));
    for (let k = 0; k < W * H; k++) if (lab[k] > 0 && !kept.has(lab[k])) lab[k] = -1;
    const seen = new Uint8Array(W * H);
    for (let k0 = 0; k0 < W * H; k0++) {
      if (lab[k0] > 0 || lab[k0] === -2 || seen[k0]) continue;
      const cells: number[] = [], q = [k0]; seen[k0] = 1; let i0 = W, i1 = 0, j0 = H, j1 = 0, owner = 0, mixed = false;
      while (q.length) {
        const k = q.pop()!, i = k % W, j = (k - i) / W; cells.push(k);
        if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
        if (cells.length > 1600) { mixed = true; }
        for (const nk of [i > 0 ? k - 1 : -1, i < W - 1 ? k + 1 : -1, j > 0 ? k - W : -1, j < H - 1 ? k + W : -1]) {
          if (nk < 0) continue; const v = lab[nk];
          if (v > 0) { if (!owner) owner = v; else if (owner !== v) mixed = true; }
          else if (v === -2) mixed = true;
          else if (!seen[nk]) { seen[nk] = 1; q.push(nk); }
        }
      }
      if (!mixed && owner && (i1 - i0 + 1) * 0.05 <= 1.6 && (j1 - j0 + 1) * 0.05 <= 1.6 && keep.some(r => r.id === owner)) { for (const k of cells) lab[k] = owner; regions[owner - 1].n += cells.length; }
    }
  }

  /*
   * What is left inside the building is wall, or a space nobody walks into: a service shaft, a row of
   * ducts, stairs drawn as a block of lines. Left out, it shows as a hole in the floor, so a solid
   * mass more than about 0.8 m across and 1.5 m² or more, with rooms on about half of its sides or more,
   * becomes a closed service room. A mass that mostly faces the outside (a lift core beside the
   * office, a bay on the facade) is not part of the floor.
   */
  const service = new Set<number>();
  {
    const DEEP = 6, GROW = 3, FAR = 250;
    // steps to the nearest cell that `from` picks, through any cell, counted up to 24
    const reach = (from: (k: number) => boolean) => {
      const d = new Uint8Array(W * H).fill(FAR), q = new Int32Array(W * H); let qh = 0, qt = 0;
      for (let k = 0; k < W * H; k++) if (from(k)) { d[k] = 0; q[qt++] = k; }
      while (qh < qt) {
        const k = q[qh++], i = k % W, j = (k - i) / W, nd = d[k] + 1; if (nd > 24) continue;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= W || b >= H) continue; const n = b * W + a; if (d[n] > nd) { d[n] = nd; q[qt++] = n; } }
      }
      return d;
    };
    const toRoom = reach(k => lab[k] > 0), toOut = reach(k => lab[k] === -2);
    // how far the rooms along the facade stand from the outside: a service room stops on the same line
    const seen = new Int32Array(25);
    for (let k = W; k < W * (H - 1); k++) if (lab[k] > 0 && toOut[k] <= 14 && (lab[k - 1] === -1 || lab[k + 1] === -1 || lab[k - W] === -1 || lab[k + W] === -1)) seen[toOut[k]]++;
    let facade = 3; for (let v = 2; v <= 14; v++) if (seen[v] > seen[facade]) facade = v;
    // the middle of each mass, then out again to one wall line short of the rooms round it
    const hole = new Uint8Array(W * H), q = new Int32Array(W * H); let qh = 0, qt = 0;
    for (let k = 0; k < W * H; k++) if (lab[k] === -1 && toRoom[k] >= DEEP && toOut[k] >= facade + GROW) { hole[k] = 1; q[qt++] = k; }
    while (qh < qt) {
      const k = q[qh++], i = k % W, j = (k - i) / W; if (hole[k] > GROW) continue;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= W || b >= H) continue; const n = b * W + a; if (!hole[n] && lab[n] === -1 && toRoom[n] >= 3 && toOut[n] >= facade) { hole[n] = hole[k] + 1; q[qt++] = n; } }
    }
    for (let k0 = 0; k0 < W * H; k0++) {
      if (!hole[k0] || lab[k0] !== -1) continue;
      const id = regions.length + 1, cells: number[] = [k0], r = { id, n: 0, i0: W, j0: H, i1: 0, j1: 0 }; lab[k0] = id;
      let byRoom = 0, byOut = 0;
      for (let c = 0; c < cells.length; c++) {
        const k = cells[c], i = k % W, j = (k - i) / W; let edge = false;
        if (i < r.i0) r.i0 = i; if (i > r.i1) r.i1 = i; if (j < r.j0) r.j0 = j; if (j > r.j1) r.j1 = j;
        for (const n of [i > 0 ? k - 1 : -1, i < W - 1 ? k + 1 : -1, j > 0 ? k - W : -1, j < H - 1 ? k + W : -1]) {
          if (n >= 0 && hole[n]) { if (lab[n] === -1) { lab[n] = id; cells.push(n); } } else edge = true;
        }
        if (edge) { if (toRoom[k] <= 4) byRoom++; else if (toOut[k] <= facade + 1) byOut++; }
      }
      r.n = cells.length;
      if (m2(r.n) >= 1.5 && r.i1 - r.i0 + 1 >= 17 && r.j1 - r.j0 + 1 >= 17 && byRoom * 5 >= byOut * 4) { regions.push(r); keep.push(r); service.add(id); }
      else { for (const k of cells) { lab[k] = -1; hole[k] = 0; } }
    }
  }

  /* each region as a few rectangles: take the biggest rectangle that fits, again and again */
  const rooms: Box[][] = [], kinds: boolean[] = [];
  for (const r of keep) {
    const w = r.i1 - r.i0 + 1, h = r.j1 - r.j0 + 1, mask = new Uint8Array(w * h);
    let left = 0;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (lab[(j + r.j0) * W + i + r.i0] === r.id) { mask[j * w + i] = 1; left++; }
    const total = left, rects: Box[] = [], heights = new Int32Array(w);
    // a strip along a wall (0.3 m and up) still counts: storage and chairs stand there. A large office has many corners
    // (columns, recesses, cabins in the middle of the floor), so it gets as many rectangles as it takes
    const minCover = Math.round(0.3 / 0.05), most = Math.min(200, 8 + Math.floor(m2(total) / 5));
    while (rects.length < most && left > Math.max(Math.min(total * 0.004, 2 / 0.0025), 0.3 / 0.0025)) {
      heights.fill(0);
      let best = 0, bi0 = 0, bi1 = 0, bj0 = 0, bj1 = 0;
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) heights[i] = mask[j * w + i] ? heights[i] + 1 : 0;
        // largest rectangle under this row's histogram
        const st: number[] = [];
        for (let i = 0; i <= w; i++) {
          const cur = i < w ? heights[i] : 0;
          while (st.length && heights[st[st.length - 1]] >= cur) {
            const top = st.pop()!, hh = heights[top], lo = st.length ? st[st.length - 1] + 1 : 0, ww = i - lo;
            if (hh >= minCover && ww >= minCover && hh * ww > best) { best = hh * ww; bi0 = lo; bi1 = i - 1; bj1 = j; bj0 = j - hh + 1; }
          }
          st.push(i);
        }
      }
      if (!best) break;
      for (let j = bj0; j <= bj1; j++) for (let i = bi0; i <= bi1; i++) mask[j * w + i] = 0;
      left -= best;
      // the thickened walls took one cell off every side: give it back
      rects.push({ x0: area.x0 + (bi0 + r.i0 - pad - 1) * cell, y0: area.y0 + (bj0 + r.j0 - pad - 1) * cell, x1: area.x0 + (bi1 + r.i0 - pad + 2) * cell, y1: area.y0 + (bj1 + r.j0 - pad + 2) * cell });
    }
    if (rects.length) { rooms.push(rects); kinds.push(service.has(r.id)); }
  }
  return { rooms, service: kinds, openings };
}
