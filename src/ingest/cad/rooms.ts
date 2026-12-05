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
  /** the swing: hinge and the two ends of the arc */
  arc: { c: Pt; p0: Pt; p1: Pt } | null;
  glass: boolean;
}
export interface CadRooms {
  /** each room as rectangles in drawing units */
  rooms: Box[][];
  /** true for a room nobody walks into: a shaft, ducts, a block of solid line work (same order as `rooms`) */
  service: boolean[];
  openings: { x: number; y: number; w: number; hz: boolean; glass: boolean }[];
}

export function roomsFromCad(walls: Pt[][], doors: DoorHint[], area: Box, unit: number): CadRooms {
  const cell = 0.05 / unit, REACH = 16, pad = REACH + 4;
  const W = Math.ceil((area.x1 - area.x0) / cell) + pad * 2, H = Math.ceil((area.y1 - area.y0) / cell) + pad * 2;
  if (W * H > 6e6 || W < 20 || H < 20) return { rooms: [], service: [], openings: [] };
  const g = new Uint8Array(W * H); // 1 wall
  const ci = (x: number) => Math.floor((x - area.x0) / cell) + pad, cj = (y: number) => Math.floor((y - area.y0) / cell) + pad;
  const line = (a: Pt, b: Pt) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell * 0.5)));
    for (let s = 0; s <= n; s++) { const i = ci(a[0] + ((b[0] - a[0]) * s) / n), j = cj(a[1] + ((b[1] - a[1]) * s) / n); if (i >= 0 && j >= 0 && i < W && j < H) g[j * W + i] = 1; }
  };
  for (const w of walls) for (let i = 0; i < w.length - 1; i++) line(w[i], w[i + 1]);
  const wallAt = (p: Pt) => { const i = ci(p[0]), j = cj(p[1]); for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < W && b < H && g[b * W + a]) return true; } return false; };

  /* close each door: the edge of its swing that carries on into wall at both ends */
  const openings: CadRooms['openings'] = [], closed: [Pt, Pt][] = [];
  for (const d of doors) {
    const cands: [Pt, Pt][] = [];
    if (d.arc) cands.push([d.arc.c, d.arc.p0], [d.arc.c, d.arc.p1]);
    else if (d.box) for (let i = 0; i < 4; i++) cands.push([d.box[i], d.box[(i + 1) % 4]]);
    let best: [Pt, Pt] | null = null, bs = 0;
    for (const [a, b] of cands) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l * unit < 0.45 || l * unit > 5) continue;
      const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
      let s = 0;
      for (const k of [0.08, 0.16, 0.24]) { if (wallAt([a[0] - ux * k / unit, a[1] - uy * k / unit])) s++; if (wallAt([b[0] + ux * k / unit, b[1] + uy * k / unit])) s++; }
      // walls run along the axes in almost every plan
      if (Math.min(Math.abs(ux), Math.abs(uy)) < 0.05) s += 0.5;
      if (s > bs) { bs = s; best = [a, b]; }
    }
    if (!best || bs < 2) continue;
    line(best[0], best[1]); closed.push(best);
    const hz = Math.abs(best[1][0] - best[0][0]) >= Math.abs(best[1][1] - best[0][1]);
    openings.push({ x: (best[0][0] + best[1][0]) / 2, y: (best[0][1] + best[1][1]) / 2, w: Math.hypot(best[1][0] - best[0][0], best[1][1] - best[0][1]), hz, glass: d.glass });
  }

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
  const withDoor = new Set<number>();
  for (const [a, b] of closed) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l * cell, ny = (b[0] - a[0]) / l * cell;
    // look out from three points of the door, on both sides, for the first floor within 0.4 m
    for (const f of [0.25, 0.5, 0.75]) for (const sgn of [1, -1]) for (let s = 2; s <= 8; s++) {
      const i = ci(a[0] + (b[0] - a[0]) * f + nx * s * sgn), j = cj(a[1] + (b[1] - a[1]) * f + ny * s * sgn);
      if (i < 0 || j < 0 || i >= W || j >= H) break;
      const v = lab[j * W + i]; if (v > 0) { withDoor.add(v); break; }
    }
  }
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
      if (m2(r.n) >= 1.5 && r.i1 - r.i0 + 1 >= minSide && r.j1 - r.j0 + 1 >= minSide && byRoom * 5 >= byOut * 4) { regions.push(r); keep.push(r); service.add(id); }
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
    // a strip along a wall (0.4 m and up) still counts: storage and chairs stand there
    const minCover = Math.round(0.4 / 0.05), most = Math.min(24, 8 + Math.floor(m2(total) / 10));
    while (rects.length < most && left > Math.max(total * 0.015, 0.3 / 0.0025)) {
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
