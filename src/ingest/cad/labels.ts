import type { Plan, RoomType } from '../../model/types.ts';

export interface RoomLabel { name: string; type: RoomType | null; seats: number | null }

const TYPES: [RegExp, RoomType][] = [
  [/lift\s*lobby/i, 'corridor'],
  [/wash|toilet|w\.?c\.?\b|lavat|store|server|\bups\b|electric|\belec\b|utility|janitor|shaft|stair|\bmdb\b|pump|record/i, 'utility'],
  [/conf|board\s*room/i, 'conference'],
  [/meet|discuss|huddle|collab|training|interview|\bpods?\b|booth/i, 'meeting'],
  [/recep|waiting|lobby|foyer/i, 'reception'],
  [/pantry|caf[eé]|canteen|dining|kitchen/i, 'pantry'],
  [/lounge|break\s*out|recreation|seating\s*space/i, 'lounge'],
  [/passage|corridor|circulation/i, 'corridor'],
  [/work\s*-?\s*station|open\s*office|staff|\bbay\b|sampling|printing/i, 'open'],
  [/cabins?\b|chamber|director|manager|\bmd\b|\bceo\b|\bcfo\b|\bhod\b|\bvp\b|president|partner|principal|\boffice\b/i, 'cabin'],
];
const SIZE = /\d+\s*['′]\s*-?\s*\d*\s*["″]?\s*[x×]\s*\d+|\d+(?:\.\d+)?\s*m?\s*[x×]\s*\d+(?:\.\d+)?\s*m\b|sq\.?\s*(?:ft|m)/i;
const NOT_A_ROOM = /^(north|south|east|west|up|dn|down|entry|back entry|exit|cutout|openable|s\.s\.?|from ground|lift(?!\s*lobby).*|to \d+.*|\d+\s*x\s*\d+)$/i;

/** a note about a thing in the room, not the room's name ("existing table", "glass partition", "false ceiling") */
const THING = /\b(?:cabinets?|tables?|chairs?|desks?|sofas?|existing|proposed|doors?|windows?|partitions?|glass|glazing|walls?|columns?|ceiling|carpet|tiles?|flooring|finish(?:es)?|detail|refer|drawing|scale|typical|typ|legend)\b/i;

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
  const clean = (first + more).replace(/\(?\s*\d+\s*(?:people|pax|persons?|seats?)\s*\)?/i, '').replace(/\s+/g, ' ').trim().replace(/[\s\-–:,.;]+$/, '').replace(/^[\s\-–:,.;]+/, '');
  if (!/[a-z]{2}/i.test(clean)) return null;
  const name = clean.toLowerCase().replace(/(^|[\s(.'-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()).replace(/'S\b/g, '’s').slice(0, 40);
  const type = TYPES.find(([re]) => re.test(clean))?.[1] ?? null;
  if (!type && THING.test(clean)) return null;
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
  // ("1500 mm wide passage" written across an open office is a note about the way through it)
  const worth = (p: RoomLabel) => !p.type ? 0 : p.type === 'corridor' ? 1 : 2;
  const used = new Map<string, number>();
  const rooms = plan.rooms.map(r => {
    const area = r.rects.reduce((a, q) => a + (q[2] - q[0]) * (q[3] - q[1]), 0);
    // a toilet or store label that lands in a hall is a note beside its own room (a leader points to it), not the hall's name
    const inside = parsed.filter(l => r.rects.some(q => l.x > q[0] && l.x < q[2] && l.z > q[1] && l.z < q[3]) && !(l.p!.type === 'utility' && area > 150)
      // nor does "cabin 3" across a large floor ("office" alone may)
      && !(l.p!.type === 'cabin' && area > 70 && !/office/i.test(l.p!.name)));
    if (!inside.length) return r;
    // an open floor often carries several labels: the one with a head count names it. Otherwise a room
    // named on the drawing wins over a passing note, and the label nearest the room's middle wins a tie
    const cx = r.rects.reduce((a, q) => a + ((q[0] + q[2]) / 2) * (q[2] - q[0]) * (q[3] - q[1]), 0) / area, cz = r.rects.reduce((a, q) => a + ((q[1] + q[3]) / 2) * (q[2] - q[0]) * (q[3] - q[1]), 0) / area;
    // a label whose first letter just reaches into the room, or that stands in a doorway of it, belongs to the small room beside it:
    // it names this one only when nothing else does
    const within = (x: number, z: number) => r.rects.some(q => Math.min(q[2] - q[0], q[3] - q[1]) >= 0.5 && x > q[0] && x < q[2] && z > q[1] && z < q[3]);
    const weight = (l: typeof inside[number]) => worth(l.p!) > 0 && ![[0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]].every(([dx, dz]) => within(l.x + dx, l.z + dz)) ? 0.5 : worth(l.p!);
    const best = inside.sort((a, b) => (b.p!.seats ?? 0) - (a.p!.seats ?? 0) || weight(b) - weight(a) || Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz))[0].p!;
    const n = (used.get(best.name) ?? 0) + 1; used.set(best.name, n);
    // "office" across a large floor is no cabin
    const type = best.type === 'cabin' && area > 70 ? 'open' : best.type ?? r.type;
    return { ...r, name: n > 1 ? `${best.name} ${n}`.slice(0, 40) : best.name, type };
  });
  return { ...plan, rooms: renumber(rooms, used) };
}

/**
 * Rooms the drawing does not name, told from the furniture drawn in them:
 * - many small tables for two to six people, and no workstations, make a café (three do beside a counter);
 * - rows of desks with people shoulder to shoulder (0.9 m each or less) make a training room;
 * - a small room with one cabin table, or one desk for one person, is a cabin;
 * - with a door from outside and an open side to the office, that room is the reception;
 * - a room with a table and people round it, and no workstations, is a meeting room (a conference room from ten seats);
 * - a room with sofas or armchairs and no desk is a lounge;
 * - a long, narrow room with nothing in it is a corridor;
 * - an empty room of up to 8 m² behind one door is a store room, and a small one with a door each way a lobby;
 * - an empty room reached only through a toilet is part of the toilet.
 * A room with several desks is the open office, also when "corridor", "reception" or "cabin" is written across it.
 * `pieces` are the bill of quantities' lines.
 */
const touches = (r: Plan['rooms'][number], o: Plan['openings'][number]) => r.rects.some(q => o.hz
  ? (Math.abs(o.c - q[1]) <= 0.3 || Math.abs(o.c - q[3]) <= 0.3) && o.u > q[0] - 0.1 && o.u < q[2] + 0.1
  : (Math.abs(o.c - q[0]) <= 0.3 || Math.abs(o.c - q[2]) <= 0.3) && o.u > q[1] - 0.1 && o.u < q[3] + 0.1);

export function typeByFurniture(plan: Plan, pieces: { kind: string; w?: number; seats: number; at?: [number, number][] }[]): Plan {
  const count = new Map<string, number>();
  for (const r of plan.rooms) { const m = /^(Cabin|Meeting room|Conference room|Café|Training room|Corridor|Store room|Toilet|Lobby|Open office|Lounge|Reception)(?: \d+)?$/.exec(r.name); if (m) count.set(m[1], (count.get(m[1]) ?? 0) + 1); }
  const call = (r: Plan['rooms'][number], name: string, type: RoomType) => { const n = (count.get(name) ?? 0) + 1; count.set(name, n); return { ...r, name: n > 1 ? `${name} ${n}` : name, type }; };
  const rooms = plan.rooms.map(r => {
    const wrong = r.type === 'corridor' || r.type === 'reception' || r.type === 'cabin';
    if (!wrong && (r.type !== 'open' || !/^Room \d+$/.test(r.name))) return r;
    const area = r.rects.reduce((a, q) => a + (q[2] - q[0]) * (q[3] - q[1]), 0);
    let cabins = 0, desks = 0, solo = 0, tables = 0, seats = 0, small = 0, rows = 0, rowSeats = 0, tight = 0, all = 0, stores = 0, sofas = 0, people = 0, counters = 0;
    for (const l of pieces) for (const [x, z] of l.at ?? []) {
      if (!r.rects.some(q => x > q[0] && x < q[2] && z > q[1] && z < q[3])) continue;
      all++;
      // a table for a few people; a sharing desk no longer than 2 m is one too
      const little = l.seats >= 2 && l.seats <= 6 && (l.kind === 'meeting' || l.kind === 'round' || (l.kind === 'sharing' && (l.w ?? 9999) <= 2000));
      if (little) small++;
      if (l.kind === 'cabin') cabins++;
      if (l.kind === 'sofa') sofas++;
      if (l.kind === 'counter') counters++;
      if (l.kind === 'storage' || l.kind === 'tall') stores++;
      else if (l.kind === 'run' || l.kind === 'sharing' || l.kind === 'desk') {
        if (!little) desks++;
        people += l.seats;
        if (l.kind !== 'sharing' && l.seats <= 1) solo++;
        // a training row is a long table: 2.4 m or more, three people or more
        if (l.kind === 'run' && l.seats >= 3 && (l.w ?? 0) >= 2400) { rows++; rowSeats += l.seats; if (l.w! / l.seats <= 900) tight += l.seats; }
      }
      if ((l.kind === 'meeting' && l.seats >= 4) || (l.kind === 'round' && l.seats >= 3)) { tables++; seats = Math.max(seats, l.seats); }
    }
    if (r.type === 'cabin') return people >= 6 ? call(r, 'Open office', 'open') : r;
    if (wrong) return desks + cabins >= (r.type === 'corridor' ? 3 : 6) ? call(r, 'Open office', 'open') : r;
    if ((small >= 4 && area >= 30 || small >= 3 && counters && area >= 15) && !desks && !cabins) return call(r, 'Café', 'pantry');
    if (rows >= 2 && rowSeats >= 8 && rows === desks && tight >= rowSeats * 0.8 && area <= 250) return call(r, 'Training room', 'meeting');
    if (!all) {
      // long and narrow: at least 6 m, no wider than 3.6 m on average, three times as long as wide
      const long = Math.max(Math.max(...r.rects.map(q => q[2])) - Math.min(...r.rects.map(q => q[0])), Math.max(...r.rects.map(q => q[3])) - Math.min(...r.rects.map(q => q[1]))), wide = area / long;
      if (long >= 6 && wide <= 3.6 && long >= wide * 3) return call(r, 'Corridor', 'corridor');
      // what its doors open onto
      const doors = plan.openings.filter(o => o.kind !== 'window' && touches(r, o)), others = doors.map(o => plan.rooms.find(q => q !== r && touches(q, o)));
      if (doors.length && area <= 12 && others.every(q => q && /^Toilet|wash|toilet/i.test(q.name))) return call(r, 'Toilet', 'utility');
      // (a closet too small to store in, such as the recess in front of a lift, is a riser or a duct)
      if (doors.length === 1 && doors[0].kind !== 'open' && area <= 9) return call(r, area < 1.5 ? 'Service area' : 'Store room', 'utility');
      if (doors.length >= 2 && area <= 10 && doors.some(o => o.kind !== 'open')) return call(r, 'Lobby', 'corridor');
      return r;
    }
    // nothing in it but storage or lockers
    if (stores >= 2 && stores === all && area <= 40) return call(r, 'Store room', 'utility');
    // one desk, a door from outside, and an open way on into the office: the person at the entrance
    if (solo + cabins === 1 && desks + cabins === 1 && !tables && area <= 60) {
      const ways = plan.openings.filter(o => o.kind !== 'window' && touches(r, o)).map(o => ({ o, on: plan.rooms.some(q => q !== r && touches(q, o)) }));
      if (ways.some(w => w.o.kind !== 'open' && !w.on) && ways.some(w => w.o.kind === 'open' && w.on)) return call(r, 'Reception', 'reception');
    }
    if (solo === 1 && desks === 1 && !cabins && tables <= 1 && area <= 35) return call(r, 'Cabin', 'cabin');
    // one large table with its people, whatever small desk or table stands beside it
    if (seats >= 8 && tables <= 2 && desks + cabins <= 2 && area <= 90) return call(r, seats >= 10 ? 'Conference room' : 'Meeting room', seats >= 10 ? 'conference' : 'meeting');
    if (desks >= 4 && area >= 30) return call(r, 'Open office', 'open');
    if (desks) return r;
    if (sofas >= 2 && !cabins && !tables && area <= 90) return call(r, 'Lounge', 'lounge');
    if (cabins >= 1 && cabins <= 2 && !tables && area <= 35) return call(r, 'Cabin', 'cabin');
    if (!cabins && tables >= 1 && tables <= 2 && area <= 90) return seats >= 10 ? call(r, 'Conference room', 'conference') : call(r, 'Meeting room', 'meeting');
    return r;
  });
  return { ...plan, rooms };
}
