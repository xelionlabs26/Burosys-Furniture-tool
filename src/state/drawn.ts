import { PRODUCT, cadProduct } from '../catalog/products.ts';
import { finishAt } from '../catalog/styles.ts';
import { clearOfWalls, keepInRooms } from '../model/planTools.ts';
import { uid, type Design, type DrawnChoice, type Item, type Plan } from '../model/types.ts';

/**
 * The review panel's swaps: a drawn piece furnished another way (our workstations, the drawn size,
 * the nearest product of its kind, or nothing). Pure functions on a design; the store wraps them in
 * one undoable edit.
 */

const sizeOf = (sku: string) => (Object.hasOwn(PRODUCT, sku) ? PRODUCT[sku] : null) ?? cadProduct(sku);

/** drawn furniture inside the rooms and standing clear of the 3D walls, as a plan opens */
export const fitDrawn = <T extends { sku: string; x: number; z: number; r: number }>(items: T[], plan: Plan): T[] => clearOfWalls(keepInRooms(items, plan), plan, sizeOf);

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
  const added: Item[] = fitDrawn(seeds, d.plan).flatMap(s => {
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
