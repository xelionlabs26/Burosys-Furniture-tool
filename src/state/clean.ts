import { FINISHES } from '../catalog/finishes.ts';
import { cadProduct } from '../catalog/products.ts';
import { INDUSTRY, MOTIVE, MOVE_TIME, SPACE, STYLE, TEAM_SIZE, WORK_STYLE } from '../catalog/styles.ts';
import { GLASS_FILMS, OPENING_KINDS, ROOM_TYPES, WALL_KINDS, uid } from '../model/types.ts';
import type { BoqLine, Column, Design, DrawingBoq, DrawnAlts, DrawnChoice, FurnishedBy, Item, NextStep, Opening, Partition, Plan, Profile, Rect, Room, Seed } from '../model/types.ts';
import { BOQ_KINDS } from '../quote/boq.ts';

/**
 * A design from outside this session — the autosave in this browser, or a saved quotation's link — made safe to use.
 * Anything stored by an older version of the planner, damaged, or written by hand is repaired where it can be and
 * left out where it cannot, so a bad design never stops the planner from opening. Null when no room is left.
 */

/** pieces from the catalogue before the Burosys test package (December 2026): dropped */
const RETIRED = new Set(('cubicle-2 cubicle-3 cubicle-4 bench-2 bench-4 bench-6 bench-8 desk-staff desk-manager desk-exec hat-frame compact-meeting boardroom-walnut ' +
  'boardroom-marble stand-kx36 stand-kt22 stand-ur30 fit-all-hb bravo winner-mb optima-hb q88-hb posh-hb bond-hb austin-hb winster-hb freedom-fg cane ' +
  'bistro-arms wishbone woody-barstool stand-ur22 stand-gs22 alto-z218 futon tokyo aero liberty flow alex-fixed louis albert kenzi stilt-322 piper-299s ' +
  'halo-009 pedestal cab-low cab-tall shelf-open lockers reception-desk phone-booth whiteboard planter floor-lamp').split(' '));
const LIGHTS = ['morning', 'noon', 'evening', 'night'] as const;
/** no plan is near this size: a number past it is damage */
const FAR = 10000;

type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown, max: number): unknown[] => Array.isArray(v) ? v.slice(0, max) : [];
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < FAR;
const str = (v: unknown, max: number): string | undefined => typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined;
/** a name that means something to every object in JavaScript ("constructor", "__proto__", "toString"): never a key of ours */
const builtin = (k: string) => k in Object.prototype;
/** a key of one of our own tables, and nothing it inherits */
const key = <T extends object>(table: T, k: unknown): k is keyof T & string => typeof k === 'string' && Object.hasOwn(table, k);

/** ids are used as keys (floors, selection, React): each must be a plain string, used once */
function ids() {
  const seen = new Set<string>();
  return (v: unknown, prefix: string) => { let id = typeof v === 'string' && v && v.length <= 64 && !builtin(v) ? v : ''; if (!id || seen.has(id)) id = uid(prefix); seen.add(id); return id; };
}

function cleanRect(v: unknown): Rect | null {
  if (!Array.isArray(v) || v.length !== 4 || !v.every(num)) return null;
  const [x0, z0, x1, z1] = v as number[];
  return x1 > x0 && z1 > z0 ? [x0, z0, x1, z1] : null;
}

function cleanPlan(v: unknown): Plan | null {
  if (!obj(v)) return null;
  const id = ids(), oid = ids();
  const rooms = list(v.rooms, 1000).flatMap((r): Room[] => {
    if (!obj(r)) return [];
    const rects = list(r.rects, 200).map(cleanRect).filter((q): q is Rect => !!q);
    if (!rects.length) return [];
    const type = key(ROOM_TYPES, r.type) ? r.type : 'open';
    return [{ id: id(r.id, 'r'), name: str(r.name, 80) ?? ROOM_TYPES[type].label, type, rects }];
  });
  if (!rooms.length) return null;
  const openings = list(v.openings, 4000).flatMap((o): Opening[] =>
    obj(o) && key(OPENING_KINDS, o.kind) && typeof o.hz === 'boolean' && num(o.c) && num(o.u) && num(o.w) && o.w > 0
      ? [{ id: oid(o.id, 'o'), kind: o.kind, hz: o.hz, c: o.c, u: o.u, w: o.w }] : []);
  const pid = ids();
  const partitions = list(v.partitions, 4000).flatMap((p): Partition[] =>
    obj(p) && key(WALL_KINDS, p.kind) && typeof p.hz === 'boolean' && num(p.c) && num(p.u)
      ? [{ id: pid(p.id, 'p'), hz: p.hz, c: p.c, u: p.u, kind: p.kind, ...(key(GLASS_FILMS, p.film) ? { film: p.film } : {}), ...(num(p.top) && p.top >= 0.6 && p.top < 6 ? { top: p.top } : {}) }] : []);
  // the building's columns: a size out of range is brought into it (0.1 to 3 m), one with no size or place is dropped
  const cid = ids(), side = (n: number) => Math.min(3, Math.max(0.1, n));
  const columns = list(v.columns, 2000).flatMap((c): Column[] =>
    obj(c) && num(c.x) && num(c.z) && num(c.w) && num(c.d) && c.w > 0 && c.d > 0 ? [{ id: cid(c.id, 'k'), x: c.x, z: c.z, w: side(c.w), d: side(c.d) }] : []);
  const height = num(v.height) ? Math.min(6, Math.max(2.2, v.height)) : 2.9;
  return { height, rooms, openings, ...(partitions.length ? { partitions } : {}), ...(columns.length ? { columns } : {}) };
}

/** a drawn piece's name: d0, d1, … or c0, c1, … */
const SRC = /^[dc]\d{1,5}$/;
/** at most this many pieces in one way of furnishing a drawn piece */
const MAX_SEEDS = 40;
function cleanSeeds(v: unknown): Seed[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_SEEDS) return undefined;
  const out: Seed[] = [];
  for (const s of v) {
    const sku = obj(s) ? str(s.sku, 80) : undefined;
    if (!obj(s) || !sku || builtin(sku) || RETIRED.has(sku) || !num(s.x) || !num(s.z) || !num(s.r)) return undefined;
    // as for items: a product from the models folder may register a moment later; a drawn-size piece is rebuilt from its sku
    if (sku.startsWith('cad-')) cadProduct(sku);
    out.push({ sku, x: s.x, z: s.z, r: s.r });
  }
  return out;
}
const CHOICES: Record<DrawnChoice, true> = { flexi: true, drawn: true, near: true, removed: true };
/** the review panel's choices: drawn pieces named as the import names them, every way checked like an item */
function cleanChoices(v: Obj, known: Set<string>): Pick<DrawingBoq, 'alts' | 'chosen'> {
  if (!obj(v.alts)) return {};
  const alts: Record<string, DrawnAlts> = {}, chosen: Record<string, DrawnChoice> = {};
  for (const [src, a] of Object.entries(v.alts).slice(0, 5000)) {
    if (!SRC.test(src) || !known.has(src) || !obj(a)) continue;
    const o: DrawnAlts = {};
    for (const k of ['flexi', 'drawn', 'near'] as const) if (Object.hasOwn(a, k)) { const s = cleanSeeds(a[k]); if (s) o[k] = s; }
    if (!Object.keys(o).length) continue;
    alts[src] = o;
    const c = obj(v.chosen) && Object.hasOwn(v.chosen, src) ? v.chosen[src] : undefined;
    if (key(CHOICES, c) && (c === 'removed' || o[c])) chosen[src] = c;
  }
  return Object.keys(alts).length ? { alts, chosen } : {};
}

function cleanItems(v: unknown): Item[] {
  const id = ids();
  return list(v, 5000).flatMap((i): Item[] => {
    if (!obj(i)) return [];
    const sku = str(i.sku, 80);
    // pieces whose product is not known yet stay: products from the models folder register a moment after start-up
    if (!sku || builtin(sku) || RETIRED.has(sku) || !num(i.x) || !num(i.z)) return [];
    // pieces sized from a CAD layout are rebuilt from their sku
    if (sku.startsWith('cad-')) cadProduct(sku);
    const fin: Record<string, string> = {};
    if (obj(i.fin)) for (const [role, f] of Object.entries(i.fin)) if (!builtin(role) && key(FINISHES, f)) fin[role] = f;
    return [{ id: id(i.id, 'i'), sku, x: i.x, z: i.z, r: num(i.r) ? i.r : 0, fin, ...(typeof i.src === 'string' && SRC.test(i.src) ? { src: i.src } : {}) }];
  });
}

/** the team's answers: only answers the planner offers are kept */
export function cleanProfile(v: unknown): Profile | undefined {
  if (!obj(v)) return undefined;
  const p: Profile = {};
  if (key(INDUSTRY, v.industry)) p.industry = v.industry;
  if (key(MOTIVE, v.motive)) p.motive = v.motive;
  if (key(TEAM_SIZE, v.size)) p.size = v.size;
  if (key(WORK_STYLE, v.work)) p.work = v.work;
  const spaces = [...new Set(list(v.spaces, 20).filter((s): s is string => key(SPACE, s)))]; if (spaces.length) p.spaces = spaces;
  if (key(MOVE_TIME, v.when)) p.when = v.when;
  if (key(STYLE, v.style)) p.style = v.style;
  const site = str(v.website, 200); if (site) p.website = site;
  if (v.skipped === true) p.skipped = true;
  return p;
}

function cleanBoq(v: unknown): DrawingBoq | undefined {
  if (!obj(v) || !Array.isArray(v.lines) || !Array.isArray(v.blocks)) return undefined;
  const lines = list(v.lines, 2000).flatMap((l): BoqLine[] => {
    if (!obj(l) || !key(BOQ_KINDS, l.kind) || ![l.w, l.d, l.qty, l.seats].every(num) || !['match', 'drawn', 'none'].includes(l.fit as string)) return [];
    const placed: Record<string, number> = {};
    if (obj(l.placed)) for (const [sku, n] of Object.entries(l.placed)) if (!builtin(sku) && num(n)) placed[sku] = n;
    return [{ kind: l.kind, w: l.w as number, d: l.d as number, qty: l.qty as number, seats: l.seats as number, placed, fit: l.fit as BoqLine['fit'],
      ...(str(l.block, 120) ? { block: str(l.block, 120) } : {}), ...(num(l.unseated) ? { unseated: l.unseated } : {}),
      ...(Array.isArray(l.at) ? { at: list(l.at, 5000).flatMap((p): [number, number][] => Array.isArray(p) && p.length === 2 && num(p[0]) && num(p[1]) ? [[p[0], p[1]]] : []) } : {}),
      ...(Array.isArray(l.ids) ? { ids: list(l.ids, 5000).map(s => typeof s === 'string' && SRC.test(s) ? s : '') } : {}) }];
  });
  const blocks = list(v.blocks, 5000).flatMap(b => obj(b) && str(b.name, 120) && num(b.count) ? [{ name: str(b.name, 120)!, count: b.count as number }] : []);
  const known = new Set(lines.flatMap(l => l.ids ?? []).filter(Boolean));
  return { file: str(v.file, 200) ?? 'drawing', lines, blocks, ...(v.from === 'picture' ? { from: 'picture' as const } : {}), ...cleanChoices(v, known) };
}

/** what "Furnish this office for me" placed: only pieces and rooms that are still there */
function cleanFurnished(v: unknown, items: Item[], rooms: Plan['rooms']): FurnishedBy | undefined {
  if (!obj(v) || !key(STYLE, v.style)) return undefined;
  const have = new Set(items.map(i => i.id)), here = new Set(rooms.map(r => r.id)), only = (l: unknown, s: Set<string>) => [...new Set(list(l, 5000).filter((i): i is string => typeof i === 'string' && s.has(i)))];
  const ids = only(v.ids, have), count = (n: unknown) => num(n) && n >= 0 && n <= 100000 ? Math.round(n) : undefined;
  if (!ids.length) return undefined;
  return { style: v.style, ids, rooms: only(v.rooms, here), seats: count(v.seats) ?? 0, ...(key(TEAM_SIZE, v.size) ? { size: v.size } : {}), ...(count(v.room) !== undefined ? { room: count(v.room) } : {}) };
}
const STEPS: Record<NextStep, true> = { drawing: true, empty: true, after: true };

export function cleanDesign(v: unknown): Design | null {
  if (!obj(v)) return null;
  const plan = cleanPlan(v.plan); if (!plan) return null;
  const profile = cleanProfile(v.profile), style = profile?.style ? STYLE[profile.style] : undefined;
  // every room has a floor: the one it had, or the look's, or its type's
  const had = obj(v.floors) ? v.floors : {};
  const floors = Object.fromEntries(plan.rooms.map(r => [r.id, Object.hasOwn(had, r.id) && key(FINISHES, had[r.id]) ? had[r.id] as string : style?.floors[r.type] ?? ROOM_TYPES[r.type].floor]));
  // cable points placed by hand in an older planner are dropped: the floor boxes now follow the desks
  const boq = cleanBoq(v.boq);
  const ignored = list(v.ignoredChecks, 5000).filter((k): k is string => typeof k === 'string' && k.length <= 200);
  const items = cleanItems(v.items), furnished = cleanFurnished(v.furnished, items, plan.rooms);
  const nextOff = [...new Set(list(v.nextOff, 10).filter((s): s is NextStep => key(STEPS, s)))];
  return {
    plan, items, floors,
    wallFinish: key(FINISHES, v.wallFinish) ? v.wallFinish : 'paint-white',
    light: LIGHTS.includes(v.light as typeof LIGHTS[number]) ? v.light as Design['light'] : 'morning',
    ...(ignored.length ? { ignoredChecks: ignored } : {}),
    ...(profile ? { profile } : {}),
    ...(boq ? { boq } : {}),
    ...(furnished ? { furnished } : {}),
    ...(nextOff.length ? { nextOff } : {}),
  };
}
