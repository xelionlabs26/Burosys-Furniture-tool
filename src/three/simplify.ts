/** Making a lighter copy of one part of a product model: plain numbers in, plain numbers out (it runs in lite.worker.ts and in the tests). */

/** how far a lighter copy may differ from the full model, in metres: one copy for each */
export const STEPS = [0.002, 0.008, 0.025] as const;

/** one part of a model: points, their directions, texture places, and triangles; `scale` turns its units into metres;
 *  `wrapped` when one picture is wrapped round the whole part, as on the ZARA sofa: its seams must stay, or the picture smears */
export interface Part { at: Float32Array; dir: Float32Array; uv: Float32Array | null; ix: Uint32Array; scale: number; wrapped?: boolean }
/** a lighter copy; 'same' when it would save little on the one before; null when nothing of the part is left to see */
export type Copy = { at: Float32Array; dir: Float32Array; uv: Float32Array | null; ix: Uint32Array } | 'same' | null;

/** what a change in the direction of a surface counts for, in metres: too much of it and metal loses its shine */
const BEND = 0.01;
/** a face larger than this many steps squared is seen as a face, and keeps its corners */
const FACE = 12;
/** a copy of a part keeps at least this share of its surface, unless what goes is a few dozen pixels in all (in steps squared) */
const KEEP = 0.4, LOST = 40;

type Simplifier = typeof import('meshoptimizer/simplifier').MeshoptSimplifier;

export function lighter(p: Part, S: Simplifier): Copy[] {
  const { at, dir, scale } = p, same = S.generatePositionRemap(at, 3), size = S.getScale(at, 3), bend = BEND / scale / size;
  let ix = p.ix, areas = areasOf(ix, at), done = 0;
  const area = total(areas), way = wayOf(p), out: Copy[] = [];
  STEPS.forEach((e, k) => {
    // each copy is made from the one before, which is much faster; what that one already differs is taken off
    let next = S.simplifyWithAttributes(ix, at, 3, dir, 3, [bend, bend, bend], fixedPoints(ix, areas, same, (FACE * e * e) / (scale * scale)), 0, (e - done) / scale, ['ErrorAbsolute', 'Prune', ...(p.wrapped ? [] : ['Permissive' as const]), ...(k ? ['Sparse' as const] : [])])[0];
    // some parts are drawn in a way that resists it; from afar a rougher method will do
    if (k === STEPS.length - 1 && next.length > 6000 && !p.wrapped) { const rough = S.simplifySloppy(p.ix, at, 3, null, 0, e / scale / size)[0]; if (rough.length < next.length / 2) next = rough; }
    const now = areasOf(next, at), left = total(now);
    // a grille is made of slats thinner than the step: dropped, it would leave a dark hole in the table top
    const hole = left < area * KEEP && (area - left) * scale * scale > LOST * e * e;
    if (hole || next.length > ix.length * 0.8) { out.push('same'); return; }
    ix = next; areas = now; done = e; out.push(next.length ? reduced(p, next, way) : null);
  });
  return out;
}

/** whether a part's texture places stay inside one picture, rather than repeating it like wood grain along a top */
export const isWrapped = (uv: ArrayLike<number>) => { for (let i = 0; i < uv.length; i++) if (uv[i] < -0.01 || uv[i] > 1.01) return false; return true; };

/** the surface of each triangle, in the part's own units */
export function areasOf(ix: ArrayLike<number>, at: ArrayLike<number>): Float64Array {
  const out = new Float64Array(Math.floor(ix.length / 3));
  for (let t = 0, i = 0; t < out.length; t++, i += 3) {
    const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3, ux = at[b] - at[a], uy = at[b + 1] - at[a + 1], uz = at[b + 2] - at[a + 2], vx = at[c] - at[a], vy = at[c + 1] - at[a + 1], vz = at[c + 2] - at[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; out[t] = Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;
  }
  return out;
}
const total = (a: Float64Array) => { let n = 0; for (const v of a) n += v; return n; };

/**
 * The points that must stay where they are: the corners of every triangle larger than `size`. Without this the two faces of a
 * thin sheet can become one, and a lid or a table top can change colour or vanish into the board under it.
 */
export function fixedPoints(ix: ArrayLike<number>, areas: ArrayLike<number>, same: ArrayLike<number>, size: number): Uint8Array {
  const there = new Uint8Array(same.length), out = new Uint8Array(same.length);
  for (let t = 0, i = 0; t < areas.length; t++, i += 3) if (areas[t] > size) there[same[ix[i]]] = there[same[ix[i + 1]]] = there[same[ix[i + 2]]] = 1;
  for (let v = 0; v < out.length; v++) out[v] = there[same[v]];
  return out;
}

/** for each point, whether its direction is on the front of its triangles (above 0) or, drawn inside out, behind them */
export function wayOf({ at, dir, ix }: Pick<Part, 'at' | 'dir' | 'ix'>): Float32Array {
  const out = new Float32Array(at.length / 3);
  for (let i = 0; i + 2 < ix.length; i += 3) {
    const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3, ux = at[b] - at[a], uy = at[b + 1] - at[a + 1], uz = at[b + 2] - at[a + 2], vx = at[c] - at[a], vy = at[c + 1] - at[a + 1], vz = at[c + 2] - at[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) out[o / 3] += nx * dir[o] + ny * dir[o + 1] + nz * dir[o + 2];
  }
  return out;
}

/**
 * A list of triangles with only the points it uses. Where two faces have become one, a corner can be left with the direction
 * of the face that went, and would be lit from the wrong side: such a corner takes the direction of its triangle instead.
 * Some faces are drawn inside out in the model itself (the LOOP cabin's top is): `way` keeps those as the model shows them.
 */
export function reduced({ at, dir, uv }: Pick<Part, 'at' | 'dir' | 'uv'>, ix: ArrayLike<number>, way: ArrayLike<number>): Exclude<Copy, 'same' | null> {
  const seen = new Map<number, number>(), pos: number[] = [], nor: number[] = [], tex: number[] = [], tri: number[] = [];
  const add = (v: number, n: ArrayLike<number>, o: number) => { pos.push(at[v * 3], at[v * 3 + 1], at[v * 3 + 2]); nor.push(n[o], n[o + 1], n[o + 2]); if (uv) tex.push(uv[v * 2], uv[v * 2 + 1]); return pos.length / 3 - 1; };
  for (let i = 0; i + 2 < ix.length; i += 3) {
    const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3, ux = at[b] - at[a], uy = at[b + 1] - at[a + 1], uz = at[b + 2] - at[a + 2], vx = at[c] - at[a], vy = at[c + 1] - at[a + 1], vz = at[c + 2] - at[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(...n); if (!l) continue;
    for (let q = 0; q < 3; q++) n[q] /= l;
    for (let q = 0; q < 3; q++) {
      const v = ix[i + q], o = v * 3, w = way[v] < 0 ? -1 : 1;
      if ((dir[o] * n[0] + dir[o + 1] * n[1] + dir[o + 2] * n[2]) * w < 0.5) { tri.push(add(v, [n[0] * w, n[1] * w, n[2] * w], 0)); continue; }
      let k = seen.get(v); if (k === undefined) seen.set(v, k = add(v, dir, o)); tri.push(k);
    }
  }
  return { at: Float32Array.from(pos), dir: Float32Array.from(nor), uv: uv ? Float32Array.from(tex) : null, ix: Uint32Array.from(tri) };
}
