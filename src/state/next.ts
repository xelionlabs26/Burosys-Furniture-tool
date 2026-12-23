import { STYLE } from '../catalog/styles.ts';
import type { Design, FurnishedBy, NextStep, Plan } from '../model/types.ts';
import { emptyRooms, teamCap } from './furnish.ts';

/**
 * What the bar on the 3D view offers next (fewer steps on screen, approved 23 Dec): one thing at a time, and nothing
 * once the customer has closed it. The bar is drawn by `NextBar` in `src/ui/NextStep.tsx`.
 */
export interface Next { step: NextStep; title: string; text: string; /** a phone has room for a few words */ short: string }

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** drawn pieces shown at the drawn size, priced on request, that our range has a product for: what the review can change */
export function atDrawnSize(d: Design): number {
  const alts = d.boq?.alts ?? {}, srcs = new Set<string>();
  for (const i of d.items) if (i.src && i.sku.startsWith('cad-') && Object.hasOwn(alts, i.src) && d.boq?.chosen?.[i.src] === 'drawn' && (alts[i.src].near || alts[i.src].flexi)) srcs.add(i.src);
  return srcs.size;
}

/** how the furnishing met the team size, or "Undo takes it back." when there is nothing to say about it */
export function teamNote(f: FurnishedBy): string {
  const team = teamCap(f.size), room = f.room ?? f.seats; if (!team) return '';
  if (room < team.min) return `Only ${room} fit; your team is ${team.min}–${team.max}.`;
  return room > f.seats ? `We stopped at ${f.seats} for your team of ${team.min}–${team.max}. There is room for ${room}.` : '';
}

export function nextStep(d: Design): Next | null {
  const off = new Set(d.nextOff ?? []), f = d.furnished;
  if (f && !off.has('after')) {
    const mine = new Set(f.ids), name = STYLE[f.style]?.name;
    if (name && d.items.some(i => mine.has(i.id))) {
      const what = f.seats ? `desks for ${people(f.seats)}` : `${f.rooms.length} room${f.rooms.length === 1 ? '' : 's'}`;
      return { step: 'after', title: `Furnished in ${name}: ${what}.`, text: teamNote(f) || 'Undo takes it back.', short: f.seats ? `Desks for ${people(f.seats)}` : `Furnished ${what}` };
    }
  }
  const n = off.has('drawing') ? 0 : atDrawnSize(d);
  if (n) return { step: 'drawing', title: `${n} piece${n === 1 ? ' is' : 's are'} at the drawn size, priced on request.`, text: `We can swap ${n === 1 ? 'it' : 'them'} for our nearest product${n === 1 ? '' : 's'}.`, short: `${n} piece${n === 1 ? '' : 's'} priced on request` };
  // once we have furnished, a room still empty is one we tried: it had no room for our pieces, or the team size was met
  const e = off.has('empty') || f ? 0 : emptyRooms(d).length;
  if (!e) return null;
  return d.items.length
    ? { step: 'empty', title: `${e} room${e === 1 ? ' is' : 's are'} still empty.`, text: `We can furnish ${e === 1 ? 'it' : 'them'} in a design style.`, short: `${e} empty room${e === 1 ? '' : 's'}` }
    : { step: 'empty', title: 'This office is empty.', text: 'We can furnish every room in a design style.', short: 'This office is empty' };
}

/**
 * Does a CAD drawing open straight in 3D? Yes when it reads cleanly. One with no outer walls (we drew a boundary round
 * it) or in which we found no door opens in the floor plan first, because the customer has something to check there.
 */
export const opensIn3D = (plan: Plan, boundaryDrawn: boolean): boolean => !boundaryDrawn && plan.rooms.length > 0 && plan.openings.some(o => o.kind !== 'window');
