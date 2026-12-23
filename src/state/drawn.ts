import { PRODUCT, cadProduct, defaultFinish } from '../catalog/products.ts';
import { finishAt } from '../catalog/styles.ts';
import { blockedBy, type Footprint } from '../model/placement.ts';
import { clearOfWalls, keepInRooms } from '../model/planTools.ts';
import { settle } from '../model/settle.ts';
import { uid, type Design, type DrawingBoq, type DrawnAlts, type DrawnChoice, type Item, type Plan } from '../model/types.ts';
import { deriveWalls } from '../model/walls.ts';

/**
 * The review panel's swaps: a drawn piece furnished another way (our workstations, the drawn size,
 * the nearest product of its kind, or nothing). Pure functions on a design; the store wraps them in
 * one undoable edit.
 */

const sizeOf = (sku: string) => (Object.hasOwn(PRODUCT, sku) ? PRODUCT[sku] : null) ?? cadProduct(sku);

/**
 * Drawn furniture inside the rooms and standing clear of the 3D walls, as a plan opens. `rowOf` names the drawn piece each
 * one was placed for: the pieces of one drawn row (our workstations end to end, with an end piece) move together, so the
 * one at the wall is not pushed a few centimetres into its neighbour.
 */
export function fitDrawn<T extends { sku: string; x: number; z: number; r: number }>(items: T[], plan: Plan, rowOf?: (t: T) => string | undefined): T[] {
  const out = clearOfWalls(keepInRooms(items, plan), plan, sizeOf);
  if (!rowOf || out.length !== items.length) return out;
  const rows = new Map<string, number[]>(), size: (Footprint | null)[] = items.map(it => sizeOf(it.sku)), far = (v: number[]) => Math.hypot(v[0], v[1]);
  items.forEach((it, i) => { const k = rowOf(it), f = size[i]; if (k !== undefined && f && !f.tuck && !f.flat) (rows.get(k) ?? rows.set(k, []).get(k)!).push(i); });
  const world = { plan, walls: deriveWalls(plan), items: [], fp: (sku: string) => sizeOf(sku) ?? undefined };
  const by = (i: number) => [out[i].x - items[i].x, out[i].z - items[i].z];
  for (const [k, idx] of rows) {
    if (idx.length < 2) continue;
    const lead = idx.map(by).reduce((a, b) => (far(b) > far(a) ? b : a));
    if (far(lead) < 0.005) continue;
    for (const i of idx) {
      if (far(by(i)) >= 0.005 || blockedBy(world, { id: '', sku: items[i].sku }, items[i].x + lead[0], items[i].z + lead[1], items[i].r)) continue;
      // its chairs: those of the row that have not moved and are nearer to it than to the row's other pieces
      items.forEach((ch, j) => {
        if (!size[j]?.tuck || rowOf(ch) !== k || far(by(j)) >= 0.005) return;
        const near = idx.reduce((a, b) => (Math.hypot(ch.x - items[b].x, ch.z - items[b].z) < Math.hypot(ch.x - items[a].x, ch.z - items[a].z) ? b : a));
        if (near === i) out[j] = { ...out[j], x: items[j].x + lead[0], z: items[j].z + lead[1] };
      });
      out[i] = { ...out[i], x: items[i].x + lead[0], z: items[i].z + lead[1] };
    }
  }
  return out;
}

/** what `openDrawn` did, for the note on the plan */
export interface Opened {
  items: Item[]; boq: DrawingBoq | undefined;
  /** desks, tables and storage moved to stand clear, and those of them that were also turned */
  moved: number; turned: number;
  /** drawn pieces shown at their drawn size because our product does not fit where they are drawn */
  resized: number;
  /** pieces drawn outside every room, left out */
  left: number;
  /** pieces, and chairs, that still stand in a wall or another piece: as drawn, there is no room for them */
  stuck: number; tight: number;
}

/**
 * The furniture of a drawing as the plan opens: nothing stands in a wall, outside the rooms or deep in another piece when
 * that can be helped. Each piece that does is moved to the nearest clear spot in its own room, turned if it only fits that
 * way, and, when our product fits nowhere near, shown at its drawn size (priced on request; the review panel offers the
 * product again). Pieces drawn outside every room are left out. `spare` is the drawn size of the pieces that were matched
 * straight to a product (`ImportReport.spare`).
 */
export function openDrawn(items: Item[], boq: DrawingBoq | undefined, plan: Plan, spare: Record<string, DrawnAlts> = {}): Opened {
  // details drawn beside the plan are not part of the office: they are not placed, and not counted
  boq = boq && inPlan(boq, plan);
  const out: Opened = { items, boq, moved: 0, turned: 0, resized: 0, left: 0, stuck: 0, tight: 0 };
  if (!plan.rooms.length || !items.length) return out;
  out.items = fitDrawn(items, plan, i => i.src);
  const waysOf = (src: string) => { const a = out.boq?.alts; return a && Object.hasOwn(a, src) ? a[src] : Object.hasOwn(spare, src) ? spare[src] : undefined; };
  const gone = new Set<string>(), done = new Set<string>();
  /**
   * A counter or cabinet drawn wall to wall can be longer than the room as it is traced (it may run on into the
   * thickness of a wall): it is cut to fit, by a third at most, and stays along its wall. It is never turned to fit.
   */
  const cutToFit = (): boolean => {
    let better = false;
    for (const by of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) {
      const s = settle(out.items, plan, sizeOf, i => i.src); if (!s.stuck.length) { out.stuck = 0; break; }
      out.stuck = s.stuck.length;
      const cut = out.items.slice();
      for (const i of s.stuck) {
        const it = items.find(q => q.id === out.items[i].id) ?? out.items[i], m = /^(cad-(?:store|counter)-)(\d+)(x\d+(?:-\w+)?)$/.exec(it.sku);
        if (m && +m[2] >= 1500 && by * 1000 <= +m[2] / 3) cut[i] = { ...out.items[i], sku: `${m[1]}${+m[2] - by * 1000}${m[3]}` };
      }
      const t = settle(cut, plan, sizeOf, i => i.src);
      if (t.stuck.length < s.stuck.length) { out.items = t.items; out.stuck = t.stuck.length; better = true; }
    }
    return better;
  };
  let last = false, cut = false;
  for (let pass = 0; pass < 6; pass++) {
    const s = settle(out.items, plan, sizeOf, i => i.src, last);
    out.items = s.items; out.moved += s.moved; out.turned += s.turned; out.left += s.outside.length; out.stuck = s.stuck.length; out.tight = s.tight;
    for (const it of s.outside) if (it.src) gone.add(it.src);
    const swap = new Set<string>();
    for (const i of s.stuck) { const src = s.items[i].src; if (out.boq && src && !done.has(src) && waysOf(src)?.drawn && choiceOf({ boq: out.boq } as Design, src) !== 'drawn') swap.add(src); }
    if (!swap.size) {
      if (!s.stuck.length || last) break;
      // before the last resort (turning a piece, parting a row): a cabinet that is only too long is cut
      if (!cut) { cut = true; if (cutToFit()) continue; }
      last = true; continue;
    }
    for (const src of swap) {
      const ways = waysOf(src)!, placed: Item[] = fitDrawn(ways.drawn!, plan, () => src).flatMap(q => { const p = sizeOf(q.sku); return p ? [{ id: uid('f'), sku: q.sku, x: q.x, z: q.z, r: q.r, fin: defaultFinish(p), src }] : []; });
      done.add(src);
      // the drawn size is no better where it stands in a wall itself
      if (settle(placed, plan, sizeOf).stuck.length) continue;
      out.items = [...out.items.filter(i => i.src !== src), ...placed];
      out.boq = { ...out.boq!, alts: { ...out.boq!.alts, [src]: ways }, chosen: { ...out.boq!.chosen, [src]: 'drawn' } };
      out.resized++;
    }
  }
  if (out.stuck) cutToFit();
  // a drawn piece none of which is left is "removed" in the review panel, where it can be put back
  for (const src of gone) { const b = out.boq; if (b?.alts && Object.hasOwn(b.alts, src) && !out.items.some(i => i.src === src)) out.boq = { ...b, chosen: { ...b.chosen, [src]: 'removed' } }; }
  return out;
}

/** the bill of quantities without what is drawn clear of every room (a detail, a legend, the flat next door) */
function inPlan(boq: DrawingBoq, plan: Plan): DrawingBoq {
  const near = ([x, z]: [number, number]) => plan.rooms.some(r => r.rects.some(q => x > q[0] - 0.6 && x < q[2] + 0.6 && z > q[1] - 0.6 && z < q[3] + 0.6));
  if (!plan.rooms.length || boq.lines.every(l => !l.at || l.at.every(near))) return boq;
  const out = new Set<string>(), lines = boq.lines.flatMap(l => {
    if (!l.at || l.at.length !== l.qty) return [l];
    const keep = l.at.map(near), qty = keep.filter(Boolean).length; if (qty === l.qty) return [l];
    l.ids?.forEach((id, i) => { if (!keep[i]) out.add(id); });
    if (!qty) return [];
    return [{ ...l, qty, at: l.at.filter((_, i) => keep[i]), ...(l.ids ? { ids: l.ids.filter((_, i) => keep[i]) } : {}), placed: Object.fromEntries(Object.entries(l.placed).map(([k, n]) => [k, Math.max(1, Math.round((n * qty) / l.qty))])) }];
  });
  const rest = <T,>(o: Record<string, T> | undefined) => o && Object.fromEntries(Object.entries(o).filter(([k]) => !out.has(k)));
  return { ...boq, lines, ...(boq.alts ? { alts: rest(boq.alts) } : {}), ...(boq.chosen ? { chosen: rest(boq.chosen) } : {}) };
}

/** what is furnished for a drawn piece now */
export const choiceOf = (d: Design, src: string): DrawnChoice | undefined => {
  const c = d.boq?.chosen; return c && Object.hasOwn(c, src) ? c[src] : undefined;
};

/**
 * The design with one drawn piece furnished another way. The new pieces stand where the piece was
 * drawn, even if the customer had moved it, and take the look's finishes. Null when that way is not known.
 */
export function swapDrawn(d: Design, src: string, choice: DrawnChoice): Design | null {
  const alts = d.boq?.alts; if (!d.boq || !alts || !Object.hasOwn(alts, src)) return null;
  const seeds = choice === 'removed' ? [] : alts[src][choice];
  if (!seeds) return null;
  const added: Item[] = fitDrawn(seeds, d.plan, () => src).flatMap(s => {
    const p = sizeOf(s.sku); if (!p) return [];
    return [{ id: uid('f'), sku: s.sku, x: s.x, z: s.z, r: s.r, fin: finishAt(d, p, s.x, s.z), src }];
  });
  return { ...d, items: [...d.items.filter(i => i.src !== src), ...added], boq: { ...d.boq, chosen: { ...d.boq.chosen, [src]: choice } } };
}

/** every drawn piece that can be furnished this way, furnished this way */
export function swapAll(d: Design, choice: Exclude<DrawnChoice, 'removed'>): Design {
  let out = d;
  for (const [src, a] of Object.entries(d.boq?.alts ?? {})) if (a[choice] && choiceOf(out, src) !== choice) out = swapDrawn(out, src, choice) ?? out;
  return out;
}
