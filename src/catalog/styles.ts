import type { Design, Item, Profile, RoomType } from '../model/types.ts';
import { roomAt } from '../model/walls.ts';
import { PRODUCT, type Product } from './products.ts';

/**
 * Looks: a set of finishes that go together (floors by kind of room, wall paint, tops, frames, fabrics),
 * and which looks suit which industry. Choosing a look sets the finishes of the whole office in one step;
 * every colour can still be changed afterwards. Only finish ids from `finishes.ts` are used here.
 */
export interface Style {
  id: string;
  name: string;
  /** one short line under the name */
  blurb: string;
  floors: Record<RoomType, string>;
  wall: string;
  /** desks and workstations; meeting and coffee tables */
  top: string; tableTop: string;
  frame: string;
  /** task-chair seats: one per room in turn, so a look with several accents gives each room its own */
  seat: string[];
  screen: string;
  /** sofas and armchairs */
  lounge: string;
  mesh: string;
  storage: string;
}

const floors = (open: string, cabin: string, meeting: string, conference: string, reception: string, lounge: string, pantry: string, corridor: string): Record<RoomType, string> =>
  ({ open, cabin, meeting, conference, reception, lounge, pantry, corridor, utility: 'concrete' });

export const STYLES: Style[] = [
  { id: 'warm-minimal', name: 'Warm Minimal', blurb: 'Light oak, white frames and soft neutral fabrics.',
    floors: floors('carpet-sand', 'wood-oak', 'carpet-sand', 'wood-oak', 'wood-oak', 'wood-oak', 'vinyl-light', 'vinyl-light'),
    wall: 'paint-warm', top: 'lam-oak', tableTop: 'lam-oak', frame: 'met-white', seat: ['fab-sand'], screen: 'fab-sand', lounge: 'fab-light', mesh: 'mesh-grey', storage: 'lam-white' },
  { id: 'corporate-classic', name: 'Corporate Classic', blurb: 'Greys and walnut with deep blue. Quiet and formal.',
    floors: floors('carpet-grey', 'carpet-charcoal', 'carpet-charcoal', 'wood-walnut', 'stone-terrazzo', 'wood-walnut', 'vinyl-light', 'carpet-grey'),
    wall: 'paint-grey', top: 'lam-walnut', tableTop: 'lam-walnut', frame: 'met-black', seat: ['fab-graphite'], screen: 'fab-slate', lounge: 'fab-slate', mesh: 'mesh-black', storage: 'lam-grey' },
  { id: 'tech-bold', name: 'Tech Bold', blurb: 'Charcoal floors, black frames and one strong teal accent.',
    floors: floors('carpet-charcoal', 'carpet-charcoal', 'carpet-blue', 'concrete', 'concrete', 'wood-oak', 'concrete', 'concrete'),
    wall: 'paint-white', top: 'lam-white', tableTop: 'lam-black', frame: 'met-black', seat: ['fab-teal'], screen: 'fab-teal', lounge: 'fab-teal', mesh: 'mesh-black', storage: 'lam-black' },
  { id: 'creative-colour', name: 'Creative Colour', blurb: 'Light wood and a different bright fabric in each room.',
    floors: floors('wood-oak', 'carpet-sand', 'carpet-blue', 'wood-oak', 'stone-terrazzo', 'wood-oak', 'stone-terrazzo', 'vinyl-light'),
    wall: 'paint-white', top: 'lam-oak', tableTop: 'lam-white', frame: 'met-white', seat: ['fab-ochre', 'fab-teal', 'fab-rust', 'fab-moss'], screen: 'fab-ochre', lounge: 'fab-rust', mesh: 'mesh-grey', storage: 'lam-white' },
  { id: 'calm-care', name: 'Calm Care', blurb: 'Soft neutrals with sage and moss green. Easy on the eye.',
    floors: floors('vinyl-light', 'carpet-sand', 'carpet-sand', 'wood-oak', 'vinyl-light', 'wood-oak', 'vinyl-light', 'vinyl-light'),
    wall: 'paint-sage', top: 'lam-oak', tableTop: 'lam-oak', frame: 'met-white', seat: ['fab-moss'], screen: 'fab-moss', lounge: 'fab-sand', mesh: 'mesh-grey', storage: 'lam-white' },
  { id: 'industrial', name: 'Industrial', blurb: 'Polished concrete, black steel and rust fabric.',
    floors: floors('concrete', 'carpet-charcoal', 'carpet-charcoal', 'concrete', 'concrete', 'wood-walnut', 'concrete', 'concrete'),
    wall: 'paint-grey', top: 'lam-walnut', tableTop: 'lam-black', frame: 'met-black', seat: ['fab-rust'], screen: 'fab-graphite', lounge: 'fab-rust', mesh: 'mesh-black', storage: 'lam-black' },
];
export const STYLE: Record<string, Style> = Object.fromEntries(STYLES.map(s => [s.id, s]));

/** every finish a look uses */
export const styleFinishes = (s: Style): string[] => [...new Set([...Object.values(s.floors), s.wall, s.top, s.tableTop, s.frame, ...s.seat, s.screen, s.lounge, s.mesh, s.storage])];
/** the few finishes that show a look at a glance: main floor, wall, top, fabrics */
export const styleSwatches = (s: Style): string[] => [...new Set([s.floors.open, s.wall, s.top, ...s.seat, s.lounge])].slice(0, 6);

export interface Industry {
  id: string;
  label: string;
  /** how it reads in a sentence: "a technology team" */
  team: string;
  /** the warm answer once it is chosen */
  reply: string;
  /** the looks offered first, best first */
  styles: string[];
  /** finishes this industry is never offered: a law firm does not get bright yellow or teal */
  avoid?: string[];
}
/** bright fabrics that are wrong for a formal office */
const LOUD = ['fab-ochre', 'fab-teal', 'fab-rust'];
export const INDUSTRIES: Industry[] = [
  { id: 'technology', label: 'Technology', team: 'a technology team', reply: 'Tech teams grow fast, so we will leave room to add desks later.', styles: ['tech-bold', 'warm-minimal', 'creative-colour', 'industrial'] },
  { id: 'finance', label: 'Finance & banking', team: 'a finance team', reply: 'A finance office should feel calm and trustworthy. We will keep the colours quiet.', styles: ['corporate-classic', 'warm-minimal', 'calm-care'], avoid: LOUD },
  { id: 'legal', label: 'Legal & consulting', team: 'a legal or consulting team', reply: 'Clients judge a firm by its office. We will keep it formal, with good cabins and meeting rooms.', styles: ['corporate-classic', 'warm-minimal', 'calm-care'], avoid: LOUD },
  { id: 'marketing', label: 'Marketing & media', team: 'a marketing or media team', reply: 'Creative teams like a space with energy. We have design styles with real colour for you.', styles: ['creative-colour', 'tech-bold', 'warm-minimal'] },
  { id: 'retail', label: 'D2C & retail', team: 'a D2C or retail team', reply: 'Your office is part of your brand. Let us make it one your team is proud to show.', styles: ['creative-colour', 'warm-minimal', 'industrial'] },
  { id: 'manufacturing', label: 'Trading & manufacturing', team: 'a trading or manufacturing team', reply: 'A working office needs furniture that lasts. Burosys builds for exactly that.', styles: ['industrial', 'corporate-classic', 'warm-minimal'] },
  { id: 'healthcare', label: 'Healthcare', team: 'a healthcare team', reply: 'A healthcare office should feel calm and clean. We have soft, easy design styles for you.', styles: ['calm-care', 'warm-minimal', 'corporate-classic'], avoid: ['fab-ochre', 'fab-rust'] },
  { id: 'education', label: 'Education', team: 'an education team', reply: 'Places of learning work best when they are bright and calm. Here is what suits them.', styles: ['calm-care', 'creative-colour', 'warm-minimal'] },
  { id: 'other', label: 'Other', team: 'your team', reply: 'Thank you. Burosys would love to help with your office.', styles: ['warm-minimal', 'corporate-classic', 'tech-bold', 'calm-care'] },
];
export const INDUSTRY: Record<string, Industry> = Object.fromEntries(INDUSTRIES.map(i => [i.id, i]));

export const MOTIVES: { id: string; label: string; reply: string }[] = [
  { id: 'growing', label: 'Growing the team', reply: 'Congratulations on growing. We will plan with space for the people still to join.' },
  { id: 'better', label: 'Same team, better space', reply: 'A better space for the same team: comfort and a fresh look come first.' },
  { id: 'together', label: 'Bringing teams together', reply: 'Bringing teams together works best with shared tables and places to meet.' },
];
export const MOTIVE: Record<string, (typeof MOTIVES)[number]> = Object.fromEntries(MOTIVES.map(m => [m.id, m]));

/** An answer to one of the chat's questions: the chip's label and the short reply it gets. */
export interface Choice { id: string; label: string; reply: string }
const table = (list: Choice[]): Record<string, Choice> => Object.fromEntries(list.map(c => [c.id, c]));

export const TEAM_SIZES: Choice[] = [
  { id: '1-10', label: '1–10', reply: 'A small team. We will make every square metre work hard.' },
  { id: '11-25', label: '11–25', reply: 'A team that size fits well on one floor, with room to meet.' },
  { id: '26-50', label: '26–50', reply: 'At that size, good zones for focus and for meetings make a real difference.' },
  { id: '51-100', label: '51–100', reply: 'A big team. Clear walkways and enough meeting rooms will matter.' },
  { id: '100+', label: '100+', reply: 'A large office. Burosys fits out floors like this often.' },
];
export const WORK_STYLES: Choice[] = [
  { id: 'desks', label: 'At their own desks', reply: 'Then good desks and chairs come first. Everyone gets a proper place to work.' },
  { id: 'mixed', label: 'A mix of desks and meetings', reply: 'A good balance. We will keep meeting rooms close to the desks.' },
  { id: 'meetings', label: 'Mostly in meetings', reply: 'Then meeting rooms and quiet places to talk come first.' },
  { id: 'hybrid', label: 'Hybrid, some days from home', reply: 'With people in on different days, shared desks and good meeting rooms go a long way.' },
];
/** the spaces a team cares about most; any number can be picked */
export const SPACES: Choice[] = [
  { id: 'cabins', label: 'Private cabins', reply: 'cabins' },
  { id: 'meeting', label: 'Meeting rooms', reply: 'meeting rooms' },
  { id: 'workstations', label: 'Open workstations', reply: 'workstations' },
  { id: 'breakout', label: 'Breakout and lounge', reply: 'breakout areas' },
  { id: 'pantry', label: 'Pantry', reply: 'pantry' },
  { id: 'reception', label: 'Reception', reply: 'reception' },
];
export const MOVE_TIMES: Choice[] = [
  { id: 'month', label: 'Within a month', reply: 'That is soon. Our team can help you move quickly.' },
  { id: '1-3', label: 'In 1–3 months', reply: 'Good timing. That is enough time to plan it well.' },
  { id: '3-6', label: 'In 3–6 months', reply: 'Plenty of time to try a few layouts and design styles.' },
  { id: 'exploring', label: 'Just exploring', reply: 'No rush. Try as many layouts as you like.' },
];
export const TEAM_SIZE = table(TEAM_SIZES), WORK_STYLE = table(WORK_STYLES), SPACE = table(SPACES), MOVE_TIME = table(MOVE_TIMES);

/** the reply to the spaces picked: "We will plan the cabins and meeting rooms with extra care." */
export function spacesReply(ids: string[]): string {
  const names = ids.flatMap(id => (Object.hasOwn(SPACE, id) ? [SPACE[id].reply] : []));
  if (!names.length) return '';
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `We will plan the ${list} with extra care.`;
}

/** the looks for an industry: those that suit it first, then the others it may still have; looks with a finish it avoids are left out */
export function stylesFor(industry?: string): { suited: Style[]; more: Style[] } {
  const ind = industry ? INDUSTRY[industry] : undefined;
  if (!ind) return { suited: STYLES.slice(0, 4), more: STYLES.slice(4) };
  const ok = (s: Style) => !styleFinishes(s).some(f => ind.avoid?.includes(f));
  const suited = ind.styles.map(id => STYLE[id]).filter(s => s && ok(s));
  return { suited, more: STYLES.filter(s => !suited.includes(s) && ok(s)) };
}

/** a product's finishes in a look. `n` picks the seat fabric (the room's number); a part that does not come in the look's finish keeps `keep` or its own default */
export function styleFinish(p: Product, s: Style, n = 0, keep: Record<string, string> = {}): Record<string, string> {
  const want: Record<string, string> = {
    top: p.cat === 'tables' || p.cat === 'lounge' ? s.tableTop : s.top, frame: s.frame, screen: s.screen,
    seat: p.cat === 'lounge' ? s.lounge : s.seat[((n % s.seat.length) + s.seat.length) % s.seat.length], back: s.mesh, body: s.storage,
  };
  return Object.fromEntries(Object.entries(p.roles).map(([k, r]) => [k, want[k] && r.options.includes(want[k]) ? want[k] : keep[k] ?? r.def]));
}
/** the finishes a new piece gets at (x, z): the design's look when it has one, else the product's own */
export function finishAt(d: Design, p: Product, x: number, z: number): Record<string, string> {
  const s = d.profile?.style ? STYLE[d.profile.style] : undefined;
  if (!s) return Object.fromEntries(Object.entries(p.roles).map(([k, r]) => [k, r.def]));
  const room = roomAt(d.plan.rooms, x, z);
  return styleFinish(p, s, room ? d.plan.rooms.indexOf(room) : 0);
}

/** the whole design in a look: every floor, the wall paint and every piece; the look is noted in the profile */
export function applyStyle(d: Design, id: string): Design {
  const s = STYLE[id]; if (!s) return d;
  const items: Item[] = d.items.map(it => {
    const p = PRODUCT[it.sku]; if (!p) return it;
    const room = roomAt(d.plan.rooms, it.x, it.z);
    return { ...it, fin: { ...it.fin, ...styleFinish(p, s, room ? d.plan.rooms.indexOf(room) : 0, it.fin) } };
  });
  return { ...d, items, floors: Object.fromEntries(d.plan.rooms.map(r => [r.id, s.floors[r.type]])), wallFinish: s.wall, profile: { ...d.profile, style: id } };
}

/** the profile in a few words for the quotation: "A technology team of 26–50 · Warm Minimal look" */
export function profileLine(p: Profile | undefined): string {
  const team = p?.industry && p.industry !== 'other' ? INDUSTRY[p.industry]?.team : '', look = p?.style ? STYLE[p.style]?.name : '';
  const size = p?.size && Object.hasOwn(TEAM_SIZE, p.size) ? TEAM_SIZE[p.size].label : '';
  const who = team ? team[0].toUpperCase() + team.slice(1) + (size ? ` of ${size}` : '') : size ? `A team of ${size}` : '';
  return [who, look ? `${look} style` : ''].filter(Boolean).join(' · ');
}
