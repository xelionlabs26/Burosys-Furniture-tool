import { PRODUCT, PRODUCTS } from '../catalog/products.ts';
import { INDUSTRY, STYLE, stylesFor } from '../catalog/styles.ts';
import type { World } from '../model/placement.ts';
import type { Design, Opening, Rect, Room, RoomType } from '../model/types.ts';
import { roomAt } from '../model/walls.ts';
import { buildQuote, inr } from '../quote/quote.ts';
import { furnishOffice } from './furnish.ts';

/**
 * The AI brief, a test (step 8 of the 14 Dec plan): "5,000 sq ft, 60 workstations, 2 meeting rooms, 4 cabins".
 * The AI only turns the words into the list below (`api/parse-plan.ts`, task "brief"). Everything here is our own code:
 * a plain starting office is drawn from the list, "Furnish this office for me" fills it, and what was asked is set
 * beside what was placed. No AI places or prices anything. Not on the live site.
 */
export interface Brief {
  is_office_brief: boolean;
  area: { value: number; unit: 'sqft' | 'sqm' | 'sqyd' } | null;
  people: number | null;
  workstations: number | null;
  cabins: number | null;
  meeting_rooms: { count: number; seats: number | null }[];
  reception: boolean; lounge: boolean; pantry: boolean;
  industry: string | null;
  style: string | null;
  /** only when the customer says it themselves: the planner never asks */
  budget: { value: number; unit: 'rupees' | 'lakh' | 'crore'; covers: 'furniture' | 'everything' | 'not_said' } | null;
  other_requests: string[];
  unclear: string[];
}

const SQM = { sqft: 0.09290304, sqm: 1, sqyd: 0.83612736 }, RUPEES = { rupees: 1, lakh: 1e5, crore: 1e7 };
const count = (n: unknown, max: number): number | null => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : null;

/** the brief in the planner's own terms, with numbers no office has left out */
export interface Program { area: number | null; desks: number | null; cabins: number; meetings: number[]; reception: boolean; lounge: boolean; pantry: boolean; style: string; budget: number | null }
export function programOf(b: Brief): Program {
  const m2 = b.area ? b.area.value * (SQM[b.area.unit] ?? NaN) : NaN, cabins = Math.min(count(b.cabins, 60) ?? 0, 60), people = count(b.people, 2000), ws = count(b.workstations, 2000);
  const meetings = (b.meeting_rooms ?? []).flatMap(m => Array.from({ length: count(m.count, 30) ?? 0 }, () => count(m.seats, 200) || 8)).slice(0, 30).sort((x, y) => y - x);
  const industry = b.industry && Object.hasOwn(INDUSTRY, b.industry) ? b.industry : undefined, rupees = b.budget ? b.budget.value * (RUPEES[b.budget.unit] ?? NaN) : NaN;
  return {
    area: m2 >= 15 && m2 <= 20000 ? m2 : null,
    // desks when they are said; else the team, less the people in cabins
    desks: ws ?? (people != null ? Math.max(0, people - cabins) : null),
    cabins, meetings, reception: !!b.reception, lounge: !!b.lounge, pantry: !!b.pantry,
    style: b.style && Object.hasOwn(STYLE, b.style) ? b.style : stylesFor(industry).suited[0].id,
    budget: rupees > 0 && rupees < 1e11 ? rupees : null,
  };
}

/** a room in the band along the outer wall: its width at the usual depth, in metres */
const CABIN = 3.4, DEPTH = 4.2, HALL = 1.5;
// the range has one meeting table, 2.4 m long with 8 chairs: with the space behind every chair it needs 6.0 × 4.0 m
const meetingWidth = (seats: number) => seats <= 14 ? 6.2 : 8;
/** floor for one person at a workstation, walkways included (about 60 sq ft) */
const PER_DESK = 5.6;

export type Starter = { ok: true; plans: Design['plan'][]; assumed: string[] } | { ok: false; why: string };
/** Plain rectangular offices, in a few proportions, with the rooms the brief asks for along its long walls and the open office between them. */
export function officeFor(p: Program): Starter {
  const list: { name: string; type: RoomType; w: number }[] = [];
  if (p.reception) list.push({ name: 'Reception', type: 'reception', w: 5 });
  p.meetings.forEach((s, i) => list.push({ name: p.meetings.length > 1 ? `Meeting room ${i + 1}` : 'Meeting room', type: s > 8 ? 'conference' : 'meeting', w: meetingWidth(s) }));
  for (let i = 0; i < p.cabins; i++) list.push({ name: p.cabins > 1 ? `Cabin ${i + 1}` : 'Cabin', type: 'cabin', w: CABIN });
  if (p.lounge) list.push({ name: 'Lounge', type: 'lounge', w: 5 });
  if (p.pantry) list.push({ name: 'Pantry', type: 'pantry', w: 4 });
  const desks = p.desks ?? 0, run = list.reduce((a, r) => a + r.w, 0), assumed: string[] = [];
  if (!list.length && !desks) return { ok: false, why: 'The brief names no rooms and no team size, so there is nothing to plan yet.' };
  const need = run * DEPTH + Math.max(desks * PER_DESK, run / 2 * HALL);
  let area = p.area ?? 0;
  if (!area) { area = need * 1.05; assumed.push(`No floor area was given. We used ${sqft(area)}, enough for what was asked.`); }
  // one band of rooms when they fit along one long wall, else one on each side
  const plans: Design['plan'][] = [];
  for (const ratio of [1.6, 2, 1.3, 2.5, 1]) for (const bands of [1, 2]) {
    const D = Math.sqrt(area / ratio), W = area / D, open = D - DEPTH * (list.length ? bands : 0);
    if (!list.length && bands === 2) continue;
    const top: typeof list = [], bottom: typeof list = []; let left = W;
    for (const r of list) { if (r.w <= left + 1e-6) { top.push(r); left -= r.w; } else bottom.push(r); }
    if (bottom.length && bands === 1) continue;
    if (bottom.reduce((a, r) => a + r.w, 0) > W + 1e-6 || open < (desks ? 4 : HALL)) continue;
    plans.push(draw(W, D, top, bottom)); if (!bottom.length) break;
  }
  if (plans.length) return { ok: true, plans, assumed };
  return { ok: false, why: `These rooms do not fit in ${sqft(area)}. They need about ${sqft(need)} with ${desks} desks.` };
}
const sqft = (m2: number) => `${(Math.round(m2 / SQM.sqft / 10) * 10).toLocaleString('en-IN')} sq ft`;

function draw(W: number, D: number, top: { name: string; type: RoomType; w: number }[], bottom: typeof top): Design['plan'] {
  const rooms: Room[] = [], openings: Opening[] = [], z0 = top.length ? DEPTH : 0, z1 = bottom.length ? D - DEPTH : D, middle: Rect[] = [[0, z0, W, z1]];
  let n = 0; const cut = (v: number) => +v.toFixed(3), opening = (kind: Opening['kind'], hz: boolean, c: number, u: number, w: number) => openings.push({ id: `bo${n++}`, kind, hz, c: cut(c), u: cut(u), w });
  const band = (list: typeof top, a: number, b: number, inner: number, outer: number) => {
    if (!list.length) return;
    // rooms take up a little of what is left over; the rest is open office
    const used = list.reduce((s, r) => s + r.w, 0), k = W - used < 2.4 ? W / used : Math.min(1.15, (W - 2.4) / used); let x = 0;
    list.forEach((r, i) => {
      const x1 = i === list.length - 1 && k * used > W - 0.01 ? W : x + r.w * k;
      rooms.push({ id: `br${rooms.length}`, name: r.name, type: r.type, rects: [[cut(x), cut(a), cut(x1), cut(b)]] });
      opening(r.type === 'pantry' ? 'door' : 'glassdoor', true, inner, x + 0.75, 0.9); opening('window', true, outer, (x + x1) / 2, Math.min(1.8, x1 - x - 1)); x = x1;
    });
    if (x < W - 0.01) middle.push([cut(x), cut(a), W, cut(b)]);
  };
  band(top, 0, z0, z0, 0); band(bottom, z1, D, z1, D);
  rooms.unshift({ id: 'open', name: 'Open office', type: 'open', rects: middle.map(q => q.map(cut) as Rect) });
  // the way in: through the reception when there is one, and always into the open office
  if (top[0]?.type === 'reception') opening('glassdoor', false, 0, DEPTH / 2, 1.5);
  opening('glassdoor', false, 0, (z0 + z1) / 2, 1.5); opening('window', false, W, (z0 + z1) / 2, Math.min(2.4, z1 - z0 - 1));
  return { height: 2.9, rooms, openings };
}

export interface Line { what: string; asked: string; got: string; ok: boolean }
export interface Planned { design: Design; lines: Line[]; notes: string[]; total: number; onRequest: number }
/** The office drawn from the list and furnished by our own rules, with what was asked beside what was placed. */
export function planBrief(b: Brief, world: (d: Design, rules: boolean) => World): Planned | { why: string } {
  if (!b.is_office_brief) return { why: 'This does not read as a brief for an office.' };
  const p = programOf(b), start = officeFor(p); if (!start.ok) return { why: start.why };
  // workstations come in fours: the last few people get a whole one rather than none
  const four = Math.max(...PRODUCTS.filter(q => q.cat === 'workstations' && !q.hidden).map(q => q.seats ?? 1)), cap = p.cabins + Math.ceil((p.desks ?? 0) / four) * four;
  // the first proportion with a desk for everyone; else the one with the most desks
  let best: { design: Design; seats: number } | null = null;
  for (const plan of start.plans) {
    const f = furnishOffice({ plan, items: [], floors: {}, wallFinish: STYLE[p.style].wall, light: 'morning' }, p.style, world, { cap });
    if (!best || f.seats > best.seats) best = f;
    if (best.seats >= cap) break;
  }
  const { design } = best!, inRoom = (r: Room) => design.items.filter(i => roomAt(design.plan.rooms, i.x, i.z)?.id === r.id);
  const seated = (type: RoomType[]) => design.plan.rooms.filter(r => type.includes(r.type)).map(r => inRoom(r).filter(i => PRODUCT[i.sku]?.tuck).length);
  const lines: Line[] = [], notes = [...start.assumed], desks = seated(['open']).reduce((a, n) => a + n, 0);
  if (p.desks != null) lines.push({ what: 'Desks', asked: String(p.desks), got: String(desks), ok: desks >= p.desks });
  if (p.cabins) { const n = design.plan.rooms.filter(r => r.type === 'cabin' && inRoom(r).some(i => PRODUCT[i.sku].cat === 'desks')).length; lines.push({ what: 'Cabins', asked: String(p.cabins), got: String(n), ok: n >= p.cabins }); }
  if (p.meetings.length) {
    const got = seated(['meeting', 'conference']).sort((x, y) => y - x);
    lines.push({ what: 'Meeting rooms (people in each)', asked: p.meetings.join(', '), got: got.join(', '), ok: p.meetings.every((s, i) => (got[i] ?? 0) >= s) });
  }
  for (const [on, type, what] of [[p.reception, 'reception', 'Reception'], [p.lounge, 'lounge', 'Lounge']] as const) if (on) { const n = design.plan.rooms.filter(r => r.type === type && inRoom(r).length).length; lines.push({ what, asked: 'yes', got: n ? 'yes' : 'empty', ok: !!n }); }
  if (p.pantry) lines.push({ what: 'Pantry', asked: 'yes', got: 'room only', ok: false });
  if (desks > (p.desks ?? desks)) notes.push(`Workstations come in twos and fours, so there are ${desks} desks.`);
  if ((b.meeting_rooms ?? []).some(m => m.count > 0 && !m.seats)) notes.push('The brief does not say how large the meeting rooms are. We used 8 people.');
  if (p.pantry) notes.push('The range has no café tables yet, so the pantry is an empty room.');
  const q = buildQuote(design);
  if (p.budget) {
    const gap = q.subtotal - p.budget;
    notes.push(`The furniture comes to ${inr(q.subtotal)} before GST. The brief says ${inr(p.budget)}${b.budget!.covers === 'everything' ? ' for the whole office' : b.budget!.covers === 'not_said' ? ', without saying what it covers' : ''}: ${gap > 0 ? `${inr(gap)} over` : `${inr(-gap)} left`}.`);
  }
  return { design, lines, notes, total: q.subtotal, onRequest: q.onRequest };
}

/** what the AI should have read in a test brief: only the parts that matter for it are given */
export type Expected = Partial<Omit<Brief, 'other_requests' | 'unclear'>> & { mentions?: string[]; asks?: boolean };
/** the parts of a test brief the AI read wrongly, in words; empty when all of it is right */
export function mistakes(got: Brief, want: Expected): string[] {
  const out: string[] = [], show = (v: unknown) => JSON.stringify(v), num = (v: number, w: number) => Math.abs(v - w) <= Math.abs(w) * 0.005;
  const meet = (l: Brief['meeting_rooms']) => l.flatMap(m => Array.from({ length: m.count }, () => m.seats ?? 0)).sort((a, b) => a - b);
  for (const k of Object.keys(want) as (keyof Expected)[]) {
    const w = want[k] as never, g = (got as unknown as Record<string, unknown>)[k]; let ok: boolean;
    if (k === 'mentions') { const said = [...got.other_requests, ...got.unclear].join(' ').toLowerCase(), lost = want.mentions!.filter(m => !m.split('|').some(x => said.includes(x))); if (lost.length) out.push(`did not note: ${lost.join(', ')}`); continue; }
    if (k === 'asks') { if (want.asks && !got.unclear.length) out.push('did not say that the brief is unclear'); continue; }
    if (k === 'meeting_rooms') ok = show(meet(got.meeting_rooms)) === show(meet(want.meeting_rooms!));
    else if (k === 'area') ok = !!want.area === !!got.area && (!want.area || num(got.area!.value * SQM[got.area!.unit], want.area.value * SQM[want.area.unit]));
    else if (k === 'budget') ok = !!want.budget === !!got.budget && (!want.budget || (num(got.budget!.value * RUPEES[got.budget!.unit], want.budget.value * RUPEES[want.budget.unit]) && got.budget!.covers === want.budget.covers));
    else ok = g === w;
    if (!ok) out.push(`${k}: read ${show(g)}, should be ${show(w)}`);
  }
  return out;
}
