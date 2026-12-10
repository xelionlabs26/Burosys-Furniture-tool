import type { Plan, RoomType } from '../../model/types.ts';

export interface RoomLabel { name: string; type: RoomType | null; seats: number | null }

const TYPES: [RegExp, RoomType][] = [
  [/wash|toilet|w\.?c\.?\b|lavat|store|server|ups\b|electric|\belec\b|utility|janitor|shaft|stair|\bmdb\b|pump|record/i, 'utility'],
  [/conf|board\s*room/i, 'conference'],
  [/meet|discuss|huddle|collab|training|interview/i, 'meeting'],
  [/recep|waiting|lobby|foyer/i, 'reception'],
  [/pantry|caf[eé]|canteen|dining|kitchen/i, 'pantry'],
  [/lounge|break\s*out|recreation|seating\s*space/i, 'lounge'],
  [/passage|corridor|circulation/i, 'corridor'],
  [/work\s*-?\s*station|open\s*office|staff|\bbay\b|sampling|printing/i, 'open'],
  [/cabin|chamber|director|manager|\bmd\b|\bceo\b|\bcfo\b|\bhod\b|office/i, 'cabin'],
];
const SIZE = /\d+\s*['′]\s*-?\s*\d*\s*["″]?\s*[x×]\s*\d+|\d+(?:\.\d+)?\s*m?\s*[x×]\s*\d+(?:\.\d+)?\s*m\b|sq\.?\s*(?:ft|m)/i;
const NOT_A_ROOM = /^(north|south|east|west|up|dn|down|entry|back entry|exit|cutout|openable|s\.s\.?|from ground|lift.*|to \d+.*|\d+\s*x\s*\d+)$/i;

/** "GCO WORKSTATION\n27 PEOPLE\n24'-7\" x 21'-8\"\n(486 SQ.FT)" → a tidy name, a room type and a head count */
/** a dimension or level note ("300mm", "1200 THK", "FFL +150", "R600"): numbers and units only, no name */
const MEASURE = (l: string) => /\d/.test(l) && !/[a-z]{2}/i.test(l.replace(/(?:(?<=\d)|\b)(?:mm|cm|mtrs?|m|ft|feet|in|inch|sq\.?\s?(?:ft|m)|sft|m2|thk|thick|ht|lvl|ffl|aff|sffl|dia|nos?|r|w|h|d|l)\b\.?/gi, ' '));

/** a note about the building, not a room: "300MM SUNK SLAB" marks a wet area's floor recess */
const BUILDING_NOTE = /\b(?:sunk|slab|cut\s?-?out|beam|lintel|shaft opening)\b/i;

export function parseLabel(text: string): RoomLabel | null {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const first = lines.find(l => !SIZE.test(l) && !MEASURE(l) && !/^\(?\d+\s*(people|pax|persons?|seats?|nos?\.?)\)?$/i.test(l) && /[a-z]{2}/i.test(l));
  if (!first || NOT_A_ROOM.test(first) || BUILDING_NOTE.test(text)) return null;
  const seats = /(\d+)\s*(?:people|pax|persons?|seats?|seater)/i.exec(text);
  // a name broken over two lines ("IT" / "SHAFT", "WAITING" / "AREA"): a short second line of plain words belongs to it
  const next = lines[lines.indexOf(first) + 1], more = next && /^[a-z][a-z .&/-]{1,13}$/i.test(next) && !NOT_A_ROOM.test(next) ? ` ${next}` : '';
  const clean = (first + more).replace(/\(?\s*\d+\s*(?:people|pax|persons?|seats?)\s*\)?/i, '').replace(/\s+/g, ' ').trim();
  const name = clean.toLowerCase().replace(/(^|[\s(.'-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()).replace(/'S\b/g, '’s').slice(0, 40);
  const type = TYPES.find(([re]) => re.test(clean))?.[1] ?? null;
  if (!type && !SIZE.test(text) && lines.length < 2) return null; // a stray note, not a room name
  return { name, type, seats: seats ? +seats[1] : null };
}

/** rooms named by what stands in them ("Toilet 3") are counted afresh once the drawing's own labels have taken some of them */
function renumber<T extends { name: string }>(rooms: T[], used: Map<string, number>): T[] {
  const seen = new Map<string, number>([...used].map(([k, v]) => [k.toLowerCase(), v]));
  return rooms.map(r => {
    const m = /^(Toilet|Pantry|Service area|Stairs|Shaft|Cabin|Meeting room|Conference room|Café|Training room|Corridor)(?: \d+)?$/.exec(r.name); if (!m || used.has(r.name)) return r;
    const k = m[1].toLowerCase(), n = (seen.get(k) ?? 0) + 1; seen.set(k, n);
    return { ...r, name: n > 1 ? `${m[1]} ${n}` : m[1] };
  });
}

/** Name the rooms after the labels printed inside them on the CAD drawing. */
export function nameRooms(plan: Plan, labels: { text: string; x: number; z: number }[]): Plan {
  if (!labels.length) return plan;
  const parsed = labels.map(l => ({ ...l, p: parseLabel(l.text) })).filter(l => l.p);
  const used = new Map<string, number>();
  const rooms = plan.rooms.map(r => {
    const area = r.rects.reduce((a, q) => a + (q[2] - q[0]) * (q[3] - q[1]), 0);
    // a toilet or store label that lands in a hall is a note beside its own room (a leader points to it), not the hall's name
    const inside = parsed.filter(l => r.rects.some(q => l.x > q[0] && l.x < q[2] && l.z > q[1] && l.z < q[3]) && !(l.p!.type === 'utility' && area > 150));
    if (!inside.length) return r;
    // an open floor often carries several labels: the one with a head count names it. Otherwise a room
    // named on the drawing wins over a passing note, and the label nearest the room's middle wins a tie
    const cx = r.rects.reduce((a, q) => a + ((q[0] + q[2]) / 2) * (q[2] - q[0]) * (q[3] - q[1]), 0) / area, cz = r.rects.reduce((a, q) => a + ((q[1] + q[3]) / 2) * (q[2] - q[0]) * (q[3] - q[1]), 0) / area;
    const best = inside.sort((a, b) => (b.p!.seats ?? 0) - (a.p!.seats ?? 0) || (b.p!.type ? 1 : 0) - (a.p!.type ? 1 : 0) || Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz))[0].p!;
    const n = (used.get(best.name) ?? 0) + 1; used.set(best.name, n);
    return { ...r, name: n > 1 ? `${best.name} ${n}`.slice(0, 40) : best.name, type: best.type ?? r.type };
  });
  return { ...plan, rooms: renumber(rooms, used) };
}

/**
 * Rooms the drawing does not name, told from the furniture drawn in them:
 * - many small tables for two to six people, and no workstations, make a café;
 * - rows of desks with people shoulder to shoulder (0.9 m each or less) make a training room;
 * - a small room with one cabin table, or one desk for one person, is a cabin;
 * - a room with a table and people round it, and no workstations, is a meeting room (a conference room from ten seats);
 * - a long, narrow room with nothing in it is a corridor.
 * `pieces` are the bill of quantities' lines.
 */
export function typeByFurniture(plan: Plan, pieces: { kind: string; w?: number; seats: number; at?: [number, number][] }[]): Plan {
  const count = new Map<string, number>();
  for (const r of plan.rooms) { const m = /^(Cabin|Meeting room|Conference room|Café|Training room|Corridor|Store room)(?: \d+)?$/.exec(r.name); if (m) count.set(m[1], (count.get(m[1]) ?? 0) + 1); }
  const call = (r: Plan['rooms'][number], name: string, type: RoomType) => { const n = (count.get(name) ?? 0) + 1; count.set(name, n); return { ...r, name: n > 1 ? `${name} ${n}` : name, type }; };
  const rooms = plan.rooms.map(r => {
    if (r.type !== 'open' || !/^Room \d+$/.test(r.name)) return r;
    const area = r.rects.reduce((a, q) => a + (q[2] - q[0]) * (q[3] - q[1]), 0);
    let cabins = 0, desks = 0, solo = 0, tables = 0, seats = 0, small = 0, rows = 0, rowSeats = 0, tight = 0, all = 0, stores = 0;
    for (const l of pieces) for (const [x, z] of l.at ?? []) {
      if (!r.rects.some(q => x > q[0] && x < q[2] && z > q[1] && z < q[3])) continue;
      all++;
      // a table for a few people; a sharing desk no longer than 2 m is one too
      const little = l.seats >= 2 && l.seats <= 6 && (l.kind === 'meeting' || l.kind === 'round' || (l.kind === 'sharing' && (l.w ?? 9999) <= 2000));
      if (little) small++;
      if (l.kind === 'cabin') cabins++;
      if (l.kind === 'storage' || l.kind === 'tall') stores++;
      else if (l.kind === 'run' || l.kind === 'sharing' || l.kind === 'desk') {
        if (!little) desks++;
        if (l.kind !== 'sharing' && l.seats <= 1) solo++;
        // a training row is a long table: 2.4 m or more, three people or more
        if (l.kind === 'run' && l.seats >= 3 && (l.w ?? 0) >= 2400) { rows++; rowSeats += l.seats; if (l.w! / l.seats <= 900) tight += l.seats; }
      }
      if ((l.kind === 'meeting' && l.seats >= 4) || (l.kind === 'round' && l.seats >= 3)) { tables++; seats = Math.max(seats, l.seats); }
    }
    if (small >= 4 && !desks && !cabins && area >= 30) return call(r, 'Café', 'pantry');
    if (rows >= 2 && rowSeats >= 8 && rows === desks && tight >= rowSeats * 0.8 && area <= 250) return call(r, 'Training room', 'meeting');
    if (!all) {
      // long and narrow: at least 6 m, no wider than 3.6 m on average, three times as long as wide
      const long = Math.max(Math.max(...r.rects.map(q => q[2])) - Math.min(...r.rects.map(q => q[0])), Math.max(...r.rects.map(q => q[3])) - Math.min(...r.rects.map(q => q[1]))), wide = area / long;
      return long >= 6 && wide <= 3.6 && long >= wide * 3 ? call(r, 'Corridor', 'corridor') : r;
    }
    // nothing in it but storage or lockers
    if (stores >= 2 && stores === all && area <= 40) return call(r, 'Store room', 'utility');
    if (solo === 1 && desks === 1 && !cabins && tables <= 1 && area <= 35) return call(r, 'Cabin', 'cabin');
    if (desks) return r;
    if (cabins >= 1 && cabins <= 2 && !tables && area <= 35) return call(r, 'Cabin', 'cabin');
    if (!cabins && tables >= 1 && tables <= 2 && area <= 90) return seats >= 10 ? call(r, 'Conference room', 'conference') : call(r, 'Meeting room', 'meeting');
    return r;
  });
  return { ...plan, rooms };
}
