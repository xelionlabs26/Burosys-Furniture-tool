import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCT, PRODUCTS, cadProduct } from '../src/catalog/products.ts';
import { withGlass } from '../src/ingest/cad/glass.ts';
import { drawnAt, openCad, plansToOffer, readGlass, readPlanContents, readRooms, readRoomsOrShell, type CatalogItem } from '../src/ingest/cad/index.ts';
import { nameRooms, parseLabel, typeByFurniture } from '../src/ingest/cad/labels.ts';
import { fillGaps, tidyCad } from '../src/model/planTools.ts';
import { settle } from '../src/model/settle.ts';
import type { DrawingBoq, Item, Plan, Rect } from '../src/model/types.ts';
import { openDrawn } from '../src/state/drawn.ts';
import { arc, dxf, insert, line, poly, rect, text } from './helpers/dxf.ts';

/*
 * Drawings come from many offices, each with its own habits: other layer names, everything on layer 0, blocks taken
 * apart, no units, a plan turned on the sheet. One small office is drawn here each of those ways, and has to read the
 * same: two rooms, two doors, a four-person desk and a two-person desk.
 */

const catalog = PRODUCTS.filter(p => !p.hidden) as CatalogItem[];
type P = [number, number];
interface Style { wall?: string; door?: string; furn?: string; seat?: string; /** drawing units to the metre */ k?: number; units?: number; exploded?: boolean; at?: P; turn?: number; more?: string[]; glass?: string; blocks?: { name: string; ents: string[] }[] }

/** the office, 14 × 8 m, drawn in a style: walls 0.2 m thick, a dividing wall at x = 8 */
function draw(s: Style = {}): string {
  const W = s.wall ?? 'A-WALL', D = s.door ?? 'A-DOOR', F = s.furn ?? 'A-FURN', C = s.seat ?? F, k = s.k ?? 1, a = ((s.turn ?? 0) * Math.PI) / 180, [ox, oy] = s.at ?? [0, 0];
  const t = (x: number, y: number): P => [(x * Math.cos(a) - y * Math.sin(a) + ox) * k, (x * Math.sin(a) + y * Math.cos(a) + oy) * k];
  const L = (l: string, x0: number, y0: number, x1: number, y1: number) => line(l, ...t(x0, y0), ...t(x1, y1));
  const box = (l: string, x0: number, y0: number, x1: number, y1: number) => [L(l, x0, y0, x1, y0), L(l, x1, y0, x1, y1), L(l, x1, y1, x0, y1), L(l, x0, y1, x0, y0)];
  const pl = (l: string, pts: P[], shut = true) => poly(l, pts.map(p => t(...p)), shut);
  const door = (x: number, y: number, up: boolean) => [arc(D, ...t(x, y), 0.9 * k, up ? s.turn ?? 0 : 90 + (s.turn ?? 0), up ? 90 + (s.turn ?? 0) : 180 + (s.turn ?? 0)), up ? L(D, x, y, x + 0.9, y) : L(D, x, y, x, y + 0.9)];
  const chair = (x: number, y: number, down: boolean) => {
    const f = down ? -1 : 1; // the back is on the far side of the desk
    return s.exploded
      ? [pl(C, [[x - 0.25, y - 0.25], [x + 0.25, y - 0.25], [x + 0.25, y + 0.25], [x - 0.25, y + 0.25]]), pl(C, [[x - 0.25, y - f * 0.25], [x - 0.25, y - f * 0.32], [x + 0.25, y - f * 0.32], [x + 0.25, y - f * 0.25]])]
      : [insert(C, 'CH', ...t(x, y), { rot: (down ? 180 : 0) + (s.turn ?? 0) })];
  };
  const G = s.glass;
  const ents = [
    // outer walls, with the entrance at x 2 to 2.9 in the bottom wall and a window at x 10 to 12 in the top one
    L(W, 0, 0, 2, 0), L(W, 2.9, 0, 14, 0), L(W, -0.2, -0.2, 2, -0.2), L(W, 2.9, -0.2, 14.2, -0.2), L(W, 2, -0.2, 2, 0), L(W, 2.9, -0.2, 2.9, 0),
    L(W, 14, 0, 14, 8), L(W, 14.2, -0.2, 14.2, 8.2), L(W, 0, 0, 0, 8), L(W, -0.2, -0.2, -0.2, 8.2),
    ...(G ? [L(W, 0, 8, 10, 8), L(W, 12, 8, 14, 8), L(W, -0.2, 8.2, 10, 8.2), L(W, 12, 8.2, 14.2, 8.2), L(W, 10, 8, 10, 8.2), L(W, 12, 8, 12, 8.2), L(G, 10, 8.07, 12, 8.07), L(G, 10, 8.12, 12, 8.12)] : [L(W, 0, 8, 14, 8), L(W, -0.2, 8.2, 14.2, 8.2)]),
    L(W, 8, 0, 8, 3), L(W, 8.1, 0, 8.1, 3), L(W, 8, 3, 8.1, 3), L(W, 8, 3.9, 8, 8), L(W, 8.1, 3.9, 8.1, 8), L(W, 8, 3.9, 8.1, 3.9),
    ...door(2, 0, true), ...door(8, 3, false),
    ...(s.exploded ? box(F, 3, 4, 5.4, 5.2) : [pl(F, [[3, 4], [5.4, 4], [5.4, 5.2], [3, 5.2]])]), ...chair(3.6, 3.65, false), ...chair(4.8, 3.65, false), ...chair(3.6, 5.55, true), ...chair(4.8, 5.55, true),
    ...(s.exploded ? box(F, 10, 4, 12.4, 4.6) : [pl(F, [[10, 4], [12.4, 4], [12.4, 4.6], [10, 4.6]])]), ...chair(10.6, 3.65, false), ...chair(11.8, 3.65, false),
    ...(s.more ?? []),
  ];
  const seat = [poly('0', [[-0.25 * k, -0.25 * k], [0.25 * k, -0.25 * k], [0.25 * k, 0.25 * k], [-0.25 * k, 0.25 * k]]), poly('0', [[-0.25 * k, -0.25 * k], [-0.25 * k, -0.32 * k], [0.25 * k, -0.32 * k], [0.25 * k, -0.25 * k]])];
  return dxf({ header: { $INSUNITS: s.units ?? 6 }, blocks: [...(s.exploded ? [] : [{ name: 'CH', ents: seat }]), ...(s.blocks ?? [])], ents });
}
function read(s: Style = {}) {
  const cad = openCad(draw(s)); cad.plans = plansToOffer(cad.plans);
  const a = cad.plans[0], toPlan = (x: number, y: number): P => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit];
  const { furniture, labels } = readPlanContents(cad, a, catalog, toPlan), plan = readRooms(cad, a, toPlan, drawnAt(furniture));
  return { cad, a, toPlan, furniture, labels, plan };
}
const size = (r: { rects: Rect[] }) => r.rects.reduce((t, q) => t + (q[2] - q[0]) * (q[3] - q[1]), 0);
const count = (items: { sku: string }[], sku: string) => items.filter(i => i.sku === sku).length;
/** the office as it should read, whatever way it was drawn */
function good(s: Style, what: string, o: { furniture?: boolean } = {}) {
  const r = read(s); assert.ok(r.plan, `${what}: rooms are read`);
  const rooms = tidyCad(r.plan!).rooms.map(size).sort((p, q) => p - q);
  assert.equal(rooms.length, 2, `${what}: two rooms, not ${rooms.map(v => v.toFixed(1))}`);
  assert.ok(Math.abs(rooms[0] - 47.2) < 2.5 && Math.abs(rooms[1] - 64) < 2.5, `${what}: ${rooms.map(v => v.toFixed(1))}`);
  assert.equal(r.plan!.openings.filter(x => x.kind === 'door').length, 2, `${what}: two doors`);
  if (o.furniture !== false) {
    assert.equal(r.furniture.report.chairsPlaced, 6, `${what}: six chairs`);
    assert.equal(count(r.furniture.items, 'flexi-sharing-4'), 1, `${what}: ${r.furniture.items.map(i => i.sku)}`); assert.equal(count(r.furniture.items, 'flexi-linear-2'), 1, `${what}: ${r.furniture.items.map(i => i.sku)}`);
  }
  return r;
}

test('the office reads the same whatever its layers are called', () => {
  good({}, 'plain names');
  good({ wall: 'BRICKWORK 230', door: 'SHUTTERS', furn: 'LOOSE FURNITURE', seat: 'CHAIRS' }, 'Indian office names');
  good({ wall: 'GYP PARTITION', door: 'D-LEAF' }, 'gypsum partitions');
  good({ wall: '0', door: '0' }, 'walls and doors on layer 0');
  good({ wall: 'Layer1', door: 'Layer1' }, 'walls and doors on a layer with no meaning');
});

test('blocks taken apart: desks of four lines and chairs drawn in place are still furniture', () => {
  good({ exploded: true }, 'exploded');
  good({ exploded: true, units: 0, k: 1000 }, 'exploded, in millimetres, units not stated');
});

test('the scale comes from the doors and chairs when the file does not say its units', () => {
  for (const [k, name] of [[1000, 'millimetres'], [100, 'centimetres'], [1, 'metres'], [39.37, 'inches'], [3.2808, 'feet']] as const) {
    const { cad } = good({ units: 0, k }, name); assert.ok(Math.abs(cad.unit * k - 1) < 0.02, `${name}: one unit is ${cad.unit} m`);
  }
});

test('a plan turned on its sheet, or drawn a long way from the origin, is read straight', () => {
  good({ turn: 30 }, 'turned 30 degrees');
  good({ turn: -12.5 }, 'turned 12.5 degrees the other way');
  good({ at: [512000, 2154000] }, 'at survey coordinates');
});

test('lines that are not walls do not cut the rooms: tiles, dimensions, grid lines on layer 0', () => {
  const tiles = Array.from({ length: 14 }, (_, i) => line('0', 0.3 + i * 0.5, 0.05, 0.3 + i * 0.5, 2.6));
  good({ more: tiles }, 'floor tiles');
  good({ more: [line('S-GRID', -2, 6, 16, 6), line('S-COLS', 5, -3, 5, 11)] }, 'grid lines, one on the column layer');
});

test('the screen between two desks on a wall layer is not a wall, and a stray furniture line does not hide a real one', () => {
  // back-to-back desks with a panel between them, drawn on the partition layer
  const desk = (y: number) => rect('A-FURN', 1, y, 6, y + 0.6), panel = [line('A-WALL', 1, 1.6, 6, 1.6), line('A-WALL', 1, 1.63, 6, 1.63)];
  good({ more: [desk(1), desk(1.63), ...panel] }, 'a desk screen', { furniture: false });
  // an open line on the furniture layer that wanders over the dividing wall
  good({ more: [poly('A-FURN', [[7.3, 4.2], [8.6, 4.2], [8.6, 7.8], [7.3, 7.8], [7.3, 7.6]], false)] }, 'a stray line over the wall', { furniture: false });
});

test('windows are read from a layer that says nothing, across the break in the wall', () => {
  for (const glass of ['0', 'DW', 'A-GLAZ']) {
    const r = good({ glass }, `window on ${glass}`), plan = withGlass(tidyCad(r.plan!), readGlass(r.cad, r.a, r.toPlan)), win = plan.openings.filter(o => o.kind === 'window');
    assert.equal(win.length, 1, `${glass}: one window`); assert.ok(win[0].hz && win[0].w > 1.7 && win[0].w < 2.2, `${win[0].w}`);
  }
});

/* ───── furniture ───── */

const furn = (more: string[]) => read({ more }).furniture;

test('what a wash basin stands on, a planter and a bare box in a washroom are not furniture', () => {
  const plain = furn([rect('A-FURN', 0.1, 7.4, 1.5, 7.9)]); assert.equal(plain.report.boq.filter(l => l.kind === 'storage' || l.kind === 'counter').length, 1, 'a bare box against the wall is storage');
  const planter = read({ more: [rect('A-FURN', 0.1, 7.4, 1.5, 7.9), ...[0.35, 0.8, 1.25].map(x => `0\nCIRCLE\n8\nPLANTS\n10\n${x}\n20\n7.65\n40\n0.24`)] }).furniture;
  assert.equal(planter.report.boq.filter(l => l.kind === 'storage' || l.kind === 'counter').length, 0, 'the same box full of plants is a planter');
  const wash = furn([rect('A-FURN', 0.1, 7.4, 1.5, 7.9), text('A-TEXT', 0.8, 6.8, 'GENTS TOILET')]); assert.equal(wash.report.boq.filter(l => l.kind === 'storage' || l.kind === 'counter').length, 0, 'nothing bare in a washroom is furniture');
});

test('a curved reception counter is read as a counter of its length, with the person at it', () => {
  // a quarter ring, 1.6 m inside and 2.3 m outside, its middle at (4, 2): the person sits in the bend
  const ring = (r: number, back = false) => { const p = Array.from({ length: 13 }, (_, i) => { const a = (45 + i * 7.5) * Math.PI / 180; return [3.4 + r * Math.cos(a), 0.4 + r * Math.sin(a)] as P; }); return back ? p.reverse() : p; };
  const cad = read({ exploded: true, more: [poly('A-FURN', [...ring(2.3), ...ring(1.6, true)])] }), line = cad.furniture.report.boq.find(l => l.kind === 'counter');
  assert.ok(line, JSON.stringify(cad.furniture.report.boq.map(l => [l.kind, l.w, l.d]))); assert.ok(line!.w! > 2700 && line!.w! < 3600 && line!.d! > 550 && line!.d! < 800, `${line!.w} × ${line!.d}`);
});

test('a reception counter with a raised front, its worktop closed by one line, is one desk', () => {
  // 3.0 × 0.8 m: the front and its two ends are one outline, the edge the person sits at is a single line
  const u: P[] = [[1, 2.2], [4, 2.2], [4, 1.4], [3.8, 1.4], [3.8, 2], [1.2, 2], [1.2, 1.4], [1, 1.4]];
  const cad = read({ exploded: true, more: [poly('A-FURN', u), line('A-FURN', 1.2, 1.4, 3.8, 1.4)] });
  assert.ok(cad.furniture.report.boq.some(l => Math.abs((l.w ?? 0) - 3000) < 30 && Math.abs((l.d ?? 0) - 800) < 30), JSON.stringify(cad.furniture.report.boq.map(l => [l.kind, l.w, l.d])));
});

test('floor tiles and dimension lines on layer 0 are not walls', () => {
  // the cabin is 5 × 6 m or so; whatever is drawn on its floor, its size is what it was without it
  const was = tidyCad(read().plan!).rooms.map(size).sort((p, q) => p - q), r = read().plan!.rooms.map(q => q.rects).flat();
  const x0 = Math.min(...r.map(q => q[0])), x1 = Math.max(...r.map(q => q[2])), z0 = Math.min(...r.map(q => q[1])), z1 = Math.max(...r.map(q => q[3])); assert.ok(x1 - x0 > 10 && z1 - z0 > 6);
  const same = (more: string[], what: string) => { const now = tidyCad(read({ more }).plan!).rooms.map(size).sort((p, q) => p - q); assert.equal(now.length, was.length, what); now.forEach((v, i) => assert.ok(Math.abs(v - was[i]) < 1.2, `${what}: ${now.map(n => n.toFixed(1))}, not ${was.map(n => n.toFixed(1))}`)); };
  const step = (n: number, f: (v: number) => string) => Array.from({ length: n }, (_, i) => f((i + 1) * 0.3));
  same([...step(26, y => line('0', 0, y, 7, y)), ...step(22, x => line('0', x, 0, x, 8))], 'tiles from the corner');
  same([line('0', 0.2, 0, 0.2, 8), line('0', 0, 0.3, 7, 0.3)], 'dimension lines beside the walls');
});

test('two flights of stairs out of step, each tread two lines, are one room named Stairs', () => {
  const W = 'A-WALL', treads = (x0: number, x1: number, y: number) => Array.from({ length: 11 }, (_, i) => [line('0', x0, y + i * 0.3, x1, y + i * 0.3), line('0', x0, y + i * 0.3 + 0.035, x1, y + i * 0.3 + 0.035)]).flat();
  const box = (x0: number, y0: number, x1: number, y1: number) => [line(W, x0, y0, x1, y0), line(W, x1, y0, x1, y1), line(W, x0, y1, x1, y1), line(W, x0, y0, x0, y1)];
  // a hall, and beside it a stair 3.6 × 7 m with a door onto the hall
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, ents: [
    ...box(-0.2, -0.2, 13.8, 7.2), line(W, 0, 0, 10, 0), line(W, 0, 7, 10, 7), line(W, 0, 0, 0, 3), line(W, 0, 3.9, 0, 7), line(W, 10.1, 0, 13.6, 0), line(W, 10.1, 7, 13.6, 7), line(W, 13.6, 0, 13.6, 7),
    line(W, 10, 0, 10, 0.3), line(W, 10.1, 0, 10.1, 0.3), line(W, 10, 0.3, 10.1, 0.3), line(W, 10, 1.2, 10.1, 1.2), line(W, 10, 1.2, 10, 7), line(W, 10.1, 1.2, 10.1, 7), arc('A-DOOR', 10, 0.3, 0.9, 90, 180), line('A-DOOR', 10, 0.3, 9.1, 0.3),
    ...treads(10.1, 11.75, 2), ...treads(11.95, 13.6, 1.88),
  ] })), a = cad.plans[0], plan = readRooms(cad, a, (x, y) => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit]);
  assert.deepEqual(plan?.rooms.map(r => r.name).filter(n => /Stairs/.test(n)), ['Stairs']); assert.equal(plan!.rooms.length, 2);
});

test('an entrance drawn only as a shutter line keeps its room', () => {
  // the entrance is 3 m wide, one line on the door layer across it
  const W = 'A-WALL', cad = openCad(dxf({ header: { $INSUNITS: 6 }, ents: [
    line(W, 0, 0, 2, 0), line(W, 5, 0, 12, 0), line(W, -0.2, -0.2, 2, -0.2), line(W, 5, -0.2, 12.2, -0.2), line(W, 2, -0.2, 2, 0), line(W, 5, -0.2, 5, 0), line('A-DOOR', 2, -0.1, 5, -0.1),
    line(W, 12, 0, 12, 7), line(W, 12.2, -0.2, 12.2, 7.2), line(W, 0, 7, 12, 7), line(W, -0.2, 7.2, 12.2, 7.2), line(W, 0, 0, 0, 7), line(W, -0.2, -0.2, -0.2, 7.2),
    line(W, 7, 0, 7, 3), line(W, 7.1, 0, 7.1, 3), line(W, 7, 3, 7.1, 3), line(W, 7, 3.9, 7.1, 3.9), line(W, 7, 3.9, 7, 7), line(W, 7.1, 3.9, 7.1, 7), arc('A-DOOR', 7, 3, 0.9, 90, 180), line('A-DOOR', 7, 3, 6.1, 3),
  ] })), a = cad.plans[0], plan = readRooms(cad, a, (x, y) => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit]);
  assert.equal(plan?.rooms.length, 2); assert.equal(plan!.openings.filter(o => o.kind === 'door').length, 2);
});

/* ───── names ───── */

test('a label names a room only when it is a room\'s name', () => {
  assert.equal(parseLabel('EXISTING TABLE'), null); assert.equal(parseLabel('GLASS PARTITION\nFULL HEIGHT'), null);
  assert.equal(parseLabel('CAFETERIA -')?.name, 'Cafeteria'); assert.equal(parseLabel('LIFT LOBBY')?.type, 'corridor'); assert.equal(parseLabel('UPS ROOM')?.type, 'utility');
  assert.notEqual(parseLabel('CABINET\n600 DEEP')?.type, 'cabin');
});

const room = (name: string, q: Rect, type: Plan['rooms'][number]['type'] = 'open') => ({ id: name, name, type, rects: [q] });
test('a corridor, reception or cabin label written across an office with desks does not name it', () => {
  const plan: Plan = { height: 3, openings: [], rooms: [room('Room 1', [0, 0, 20, 10])] }, desks = [{ kind: 'run', w: 4800, seats: 4, at: [[3, 3], [3, 6], [12, 3], [12, 6], [16, 3], [16, 6]] as P[] }];
  for (const label of ['1500 MM WIDE PASSAGE', 'RECEPTION', 'CABIN 3']) {
    const r = typeByFurniture(nameRooms(plan, [{ text: label, x: 10, z: 8 }]), desks).rooms[0]; assert.equal(`${r.name}:${r.type}`, 'Open office:open', label);
  }
  // with nothing but a reception desk in it, it is the reception
  assert.equal(typeByFurniture(nameRooms(plan, [{ text: 'RECEPTION', x: 10, z: 8 }]), [{ kind: 'desk', w: 1800, seats: 1, at: [[3, 3]] }]).rooms[0].type, 'reception');
});

test('small empty rooms are told from their doors; a large table makes a conference room', () => {
  const door = (c: number, u: number, hz = true) => ({ id: `${c}${u}`, kind: 'door' as const, hz, c, u, w: 0.9 });
  const plan: Plan = { height: 3, rooms: [room('Room 1', [0, 0, 12, 6]), room('Room 2', [0, 6, 2, 8.5]), room('Room 3', [2, 6, 4, 8.5]), room('Toilet', [4, 6, 6, 8.5], 'utility'), room('Room 5', [12, 0, 19, 6])], openings: [door(6, 1), door(6, 3), door(4, 7, false)] };
  const out = typeByFurniture(plan, [{ kind: 'meeting', w: 4000, seats: 10, at: [[15, 3]] }, { kind: 'cabin', w: 1200, seats: 2, at: [[18, 1]] }]).rooms.map(r => `${r.name}:${r.type}`);
  assert.deepEqual(out, ['Room 1:open', 'Store room:utility', 'Lobby:corridor', 'Toilet:utility', 'Conference room:conference']);
});

test('the box drawn round a pillar in the middle of an office is part of the office', () => {
  // four rectangles round a hole of 2 × 2 m
  const ring = { id: 'o', name: 'Office', type: 'open' as const, rects: [[0, 0, 10, 4], [0, 6, 10, 10], [0, 4, 4, 6], [6, 4, 10, 6]] as Rect[] };
  const next = room('Next', [10, 0, 14, 10]), hole = fillGaps([ring, next]), pillar = fillGaps([ring, next], 1.5, [{ id: 'c', x: 5, z: 5, w: 0.6, d: 0.6 }]);
  assert.equal(hole.length, 3); assert.equal(pillar.length, 2); assert.ok(Math.abs(size(pillar[0]) - 100) < 0.01);
});

/* ───── faults seen in real drawings when each was looked at beside its reading (23 Dec) ───── */

/** four desks in a cross round (x, y), 3 m each way, 1.2 m deep; the people sit in the corners, turned 45° */
const cross = (layer: string, x: number, y: number, how: 'closed' | 'fronts' | 'open', people = true) => {
  const out: string[] = [];
  for (const [i, j] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const q = (pts: P[]): P[] => pts.map(([a, b]) => [x + a * i, y + b * j]);
    if (how === 'closed') out.push(poly(layer, q([[0, 0], [1.5, 0], [1.5, 0.6], [0.6, 0.6], [0.6, 1.5], [0, 1.5]])));
    // only the edge each person sits at, cut at the corner, with the screens as lines
    else if (how === 'fronts') out.push(poly(layer, q([[1.5, 0.6], [0.85, 0.6], [0.6, 0.85], [0.6, 1.5]]), false));
    else out.push(poly(layer, q([[1.5, 0], [0, 0], [0, 1.5], [0.6, 1.5], [0.6, 0.6], [1.5, 0.6]]), false));
    if (people) out.push(insert('A-FURN', 'CH', x + 0.95 * i, y + 0.95 * j, { rot: Math.atan2(-j, -i) * 180 / Math.PI - 90 }));
  }
  if (how !== 'closed') out.push(line(layer, x - 1.5, y, x + 1.5, y), line(layer, x, y - 1.5, x, y + 1.5));
  return out;
};

test('four desks in a cross are one workstation for four, however they are drawn', () => {
  for (const [how, layer, people] of [['closed', 'A-FURN', true], ['fronts', 'A-FURN', true], ['open', '0', false]] as const) {
    const r = read({ more: cross(layer, 11.2, 6.2, how, people) }), what = `${how} on ${layer}`;
    assert.equal(count(r.furniture.items, 'flexi-sharing-4'), 2, `${what}: ${r.furniture.items.map(i => i.sku)}`);
    // the chairs are the ones drawn: none is made up for a cross drawn without them
    assert.equal(r.furniture.report.chairsPlaced, people ? 10 : 6, what);
  }
});

test('a room whose corner is closed by a pillar in its casing is a room', () => {
  // a cabin in the right corner of the office: its two walls stop at a pillar cased on a layer named for the finish
  const more = [rect('A-WALL', 11, 5.2, 11.1, 7.99), rect('A-WALL', 11.6, 4.7, 13.99, 4.8), ...['COLUMN CLADDING'].flatMap(l => [rect(l, 11, 4.6, 11.6, 5.2), rect(l, 11.05, 4.65, 11.55, 5.15)])];
  assert.equal(tidyCad(read({ more }).plan!).rooms.length, 3);
});

test('a double door closes the way between its hinges, not the wall its open leaf stands at', () => {
  // across the right-hand office, 0.1 m clear of its jambs; one open leaf reaches a nib of wall
  const more = [rect('A-WALL', 8.1, 5.6, 9.9, 5.7), rect('A-WALL', 11.6, 5.6, 14, 5.7), rect('A-WALL', 9.95, 4.7, 10.05, 4.9), arc('A-DOOR', 10, 5.65, 0.75, 270, 360), line('A-DOOR', 10, 5.65, 10, 4.9), arc('A-DOOR', 11.5, 5.65, 0.75, 180, 270), line('A-DOOR', 11.5, 5.65, 11.5, 4.9)];
  const plan = tidyCad(read({ more }).plan!), wide = plan.openings.filter(o => o.kind === 'door' && o.hz && Math.abs(o.w - 1.5) < 0.1);
  assert.equal(plan.rooms.length, 3); assert.equal(wide.length, 1, JSON.stringify(plan.openings)); assert.equal(plan.openings.filter(o => o.kind === 'door').length, 3);
});

test('L-shaped desks in a row are not a cross', () => {
  const ell = (x: number, up: number): string => poly('A-FURN', [[x, 6], [x + 1.8, 6], [x + 1.8, 6 + 0.6 * up], [x + 0.45, 6 + 0.6 * up], [x + 0.45, 6 + 1.2 * up], [x, 6 + 1.2 * up]]);
  const more = [0.6, 2.4, 4.2].flatMap(x => [ell(x + 8, 1), ell(x + 8, -1)]);
  assert.ok(read({ more }).furniture.report.boq.every(l => !(l.kind === 'sharing' && l.seats === 0)));
});

test('a cabin drawn on layer 0: the desk, with a chair of a few curved outlines', () => {
  const blob = (x0: number, y0: number, x1: number, y1: number) => { const c = 0.03; return poly('0', [[x0 + c, y0], [x1 - c, y0], [x1 - c / 3, y0 + c / 3], [x1, y0 + c], [x1, y1 - c], [x1 - c / 3, y1 - c / 3], [x1 - c, y1], [x0 + c, y1], [x0 + c / 3, y1 - c / 3], [x0, y1 - c], [x0, y0 + c], [x0 + c / 3, y0 + c / 3]]); };
  const r = read({ more: [rect('0', 10, 6.4, 11.5, 7), rect('0', 10, 6.1, 10.45, 6.7), blob(10.75, 5.9, 11.2, 6.33), blob(10.7, 6.0, 10.75, 6.27), blob(11.2, 6.0, 11.25, 6.27), blob(10.75, 5.82, 11.2, 5.9)] });
  assert.equal(r.furniture.report.chairsPlaced, 7);
  assert.equal(r.furniture.items.filter(i => i.sku === 'cad-desk-1500x600').length, 1, `${r.furniture.items.map(i => i.sku)}`);
  assert.equal(r.furniture.items.filter(i => sizeOf(i.sku)?.surface).length, 3, 'the drawer unit is part of the desk');
});

test('an outline drawn on past its own start is closed', () => {
  // round a small table and 1.1 m on along its first side again
  const top: P[] = [[11.6, 7.17], [11.6, 6.0], [11, 6.0], [11, 7.17], [11.03, 7.2], [11.57, 7.2], [11.6, 7.17], [11.6, 6.05]];
  const r = read({ more: [poly('A-FURN', top, false), ...[6.3, 6.9].flatMap(y => [insert('A-FURN', 'CH', 10.75, y, { rot: -90 }), insert('A-FURN', 'CH', 11.85, y, { rot: 90 })])] });
  assert.equal(r.furniture.report.chairsPlaced, 10); assert.ok(r.furniture.items.some(i => /1200x600/.test(i.sku)), `${r.furniture.items.map(i => i.sku)}`);
});

test('a large chair that is never at a desk is an armchair; a console is storage', () => {
  const blocks = [{ name: 'xx1', ents: [poly('0', Array.from({ length: 24 }, (_, k) => { const t = (k / 24) * 2 * Math.PI; return [0.39 * Math.sign(Math.cos(t)) * Math.abs(Math.cos(t)) ** 0.3, 0.38 * Math.sign(Math.sin(t)) * Math.abs(Math.sin(t)) ** 0.3] as P; }))] }, { name: 'CONSOLE', ents: [rect('0', 0, 0, 1.36, 0.35)] }];
  const ents = [rect('A-WALL', 0, 0, 10, 8), rect('A-WALL', -0.2, -0.2, 10.2, 8.2), rect('A-FURN', 4, 4, 5.2, 4.6), insert('A-FURN', 'xx1', 4.6, 5.35), insert('A-FURN', 'xx1', 4.6, 3.25, { rot: 180 }), insert('A-FURN', 'CONSOLE', 1, 6.5)];
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, blocks, ents })), a = cad.plans[0], f = readPlanContents(cad, a, catalog, (x, y) => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit]).furniture;
  const arm = f.items.filter(i => i.sku === 'zara-1'); assert.equal(arm.length, 2, `${f.items.map(i => i.sku)}`);
  // they face each other across the table
  const dz = (i: { r: number }) => Math.round(Math.cos(i.r)); assert.equal(dz(arm[0]) + dz(arm[1]), 0); assert.ok(arm.every(i => Math.sign(dz(i)) === (i.z < arm.reduce((t, o) => t + o.z, 0) / 2 ? 1 : -1)));
  assert.ok(f.items.some(i => PRODUCT[i.sku]?.cat === 'storage' || i.sku.startsWith('cad-store')));
});

test('the entrance of a plan drawn with no outer walls, and the reception behind it', () => {
  // partitions only: the front room at the left, open to the office beside it, its door at the edge of the drawing
  const W = 'PARTITION', wall = (x0: number, y0: number, x1: number, y1: number) => rect(W, x0, y0, x1, y1);
  const blocks = [{ name: 'CH', ents: [poly('0', [[-0.25, -0.25], [0.25, -0.25], [0.25, 0.25], [-0.25, 0.25]]), poly('0', [[-0.25, -0.25], [-0.25, -0.32], [0.25, -0.32], [0.25, -0.25]])] }];
  const ents = [wall(0.1, 3, 4, 3.1), wall(4, 0, 4.1, 1.8), wall(4, 3, 4.1, 8), wall(8, 0, 8.1, 3.5), wall(8, 4.4, 8.1, 8), wall(8.1, 3, 12, 3.1), arc('DOOR', 8, 3.5, 0.9, 90, 180), line('DOOR', 8, 3.5, 7.1, 3.5),
    arc('DOOR', 0, 2.2, 1.1, 277, 360), line('DOOR', 0, 2.2, 1.1, 2.2), rect('A-FURN', 2, 0.7, 2.6, 1.9), insert('A-FURN', 'CH', 2.95, 1.3, { rot: 90 }),
    rect('A-FURN', 5, 5, 7.4, 6.2), ...[5.6, 6.8].flatMap(x => [insert('A-FURN', 'CH', x, 4.65), insert('A-FURN', 'CH', x, 6.55, { rot: 180 })]), rect('A-FURN', 9, 6, 11.4, 6.6), insert('A-FURN', 'CH', 9.6, 5.65), insert('A-FURN', 'CH', 10.8, 5.65)];
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, blocks, ents })), a = cad.plans[0], toPlan = (x: number, y: number): P => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit];
  const f = readPlanContents(cad, a, catalog, toPlan).furniture, got = readRoomsOrShell(cad, a, toPlan, drawnAt(f)); assert.ok(got?.shell, 'read inside a boundary of our own');
  const plan = typeByFurniture(tidyCad(got.plan), f.report.boq), [x, z] = toPlan(2.3, 1.3), front = plan.rooms.find(r => r.rects.some(q => x > q[0] && x < q[2] && z > q[1] && z < q[3]));
  assert.ok(plan.openings.some(o => o.kind === 'door' && !o.hz && o.c < 0.5), 'the entrance'); assert.equal(front?.type, 'reception', plan.rooms.map(r => `${r.name}:${r.type}`).join());
});

/* ───── where the furniture ends up ───── */

const sizeOf = (sku: string) => (Object.hasOwn(PRODUCT, sku) ? PRODUCT[sku] : null) ?? cadProduct(sku);
const piece = (id: string, sku: string, x: number, z: number, r = 0, src?: string): Item => ({ id, sku, x, z, r, fin: {}, ...(src ? { src } : {}) });
const hall: Plan = { height: 3, openings: [], rooms: [room('Room 1', [0, 0, 12, 8])] };

test('the workstations of one drawn row move together, and never onto somebody else\'s chair', () => {
  // two in a row, the first 0.2 m into the left wall
  const row = [piece('a', 'flexi-sharing-4', 1.0, 3, 0, 'd0'), piece('b', 'flexi-sharing-4', 3.41, 3, 0, 'd0')], s = settle(row, hall, sizeOf, i => i.src);
  assert.deepEqual(s.stuck, []); assert.ok(s.items[0].x > 1.2); assert.ok(Math.abs(s.items[1].x - s.items[0].x - 2.41) < 1e-9, 'still side by side');
  // a desk that has to leave a table finds the spots on both sides taken by people
  const items = [piece('t', 'cad-table-2400x1200', 6, 4), piece('u', 'flexi-linear-2', 6, 4.75, 0, 'd1'), ...[5, 6, 7].map((x, i) => piece(`c${i}`, 'echo', x, 5.7, Math.PI))];
  const out = settle(items, hall, sizeOf, i => i.src), u = out.items[1];
  if (!out.stuck.length) assert.ok(out.items.slice(2).every(c => Math.abs(c.x - u.x) > 1.3 || Math.abs(c.z - u.z) > 0.4), 'clear of the chairs');
});

test('a counter drawn wall to wall is cut to the room, and a detail beside the plan is not counted', () => {
  const plan: Plan = { height: 3, openings: [], rooms: [room('Pantry', [0, 0, 3, 3])] };
  const boq = { file: 'x', blocks: [], lines: [{ kind: 'counter', w: 3150, d: 610, block: null, qty: 2, seats: 0, placed: { 'cad-counter-3150x610': 2 }, ids: ['d0', 'd1'], at: [[1.5, 0.4], [20, 20]] }] } as unknown as DrawingBoq;
  const o = openDrawn([piece('a', 'cad-counter-3150x610', 1.5, 0.4, 0, 'd0'), piece('b', 'cad-counter-3150x610', 20, 20, 0, 'd1')], boq, plan);
  assert.equal(o.stuck, 0); assert.equal(o.left, 1); assert.equal(o.items.length, 1); assert.match(o.items[0].sku, /^cad-counter-2\d{3}x610$/);
  assert.equal(o.boq!.lines[0].qty, 1); assert.deepEqual(o.boq!.lines[0].ids, ['d0']);
});

test('a room edge is moved by the wall it stands at, never by a room across the plan', () => {
  // A and B face each other across a 0.2 m wall; C is 15 m away, with its top edge 0.12 m off theirs
  const plan: Plan = { height: 3, openings: [], rooms: [room('A', [0, 0, 5, 4]), room('B', [5.2, 0, 9, 4]), room('C', [20, 0.12, 24, 4])] };
  const tidy = tidyCad(plan), [a, b, c] = tidy.rooms.map(r => r.rects[0]);
  assert.equal(a[2], 5.1, 'the two rooms meet in the middle of their wall'); assert.equal(b[0], 5.1);
  assert.equal(a[1], -0.1, 'an outer edge steps out by half the wall built on it: the wall\'s inside face is the drawn one');
  assert.ok(Math.abs(c[1] - 0.02) <= 0.03, 'the far room has not pulled it');
  // so counters drawn in an L against both walls of the corner stand where they are drawn, clear of each other
  const items = [piece('h', 'cad-counter-2000x600', 4.0, 0.3, 0, 'd0'), piece('v', 'cad-counter-1500x600', 4.7, 1.35, Math.PI / 2, 'd1')], o = openDrawn(items, undefined, tidy);
  assert.equal(o.moved, 0); assert.equal(o.stuck, 0);
  o.items.forEach((it, i) => { assert.ok(Math.abs(it.x - items[i].x) < 0.01 && Math.abs(it.z - items[i].z) < 0.01, `${it.id} stands as drawn`); });
});

test('a cabinet drawn longer than its room is cut to it and stays along its wall, not turned across the desk', () => {
  const plan: Plan = { height: 3, openings: [], rooms: [room('Cabin', [0, 0, 4, 1.9])] };
  const o = openDrawn([piece('desk', 'cad-desk-1500x700', 2.0, 0.95, 0, 'd0'), piece('unit', 'cad-store-2320x400-low', 3.7, 1.16, Math.PI / 2, 'd1')], undefined, plan), unit = o.items.find(i => i.id === 'unit')!;
  assert.equal(o.stuck, 0); assert.match(unit.sku, /^cad-store-1[5-9]\d\dx400-low$/);
  assert.ok(Math.abs(Math.sin(unit.r)) > 0.99, 'still along the wall'); assert.ok(Math.abs(unit.x - 3.7) < 0.15);
  // a piece at its drawn size that has to move never lands on another one
  // (b is drawn 0.2 m into the left wall, with a against its other side)
  const two = settle([piece('a', 'cad-counter-1800x650', 1.45, 1, 0), piece('b', 'cad-counter-650x600', 0.2, 1, 0)], { height: 3, openings: [], rooms: [room('Kitchen', [0, 0, 6, 3])] }, sizeOf);
  const [p, q] = two.items; assert.equal(two.items.length, 2); assert.ok(Math.abs(p.x - q.x) >= (1.8 + 0.65) / 2 - 0.11 || Math.abs(p.z - q.z) >= (0.65 + 0.6) / 2 - 0.11, 'not pushed into its neighbour');
});

test('a T-shaped table whose stem is drawn as three lines is a table, with the people at it', () => {
  const side = (x: number, rot: number) => [1.25, 1.9, 2.55].map(y => insert('A-FURN', 'CH', x, y, { rot }));
  const more = [poly('A-FURN', [[9, 0.4], [12, 0.4], [12, 0.85], [9, 0.85]], true), poly('A-FURN', [[9.98, 0.85], [9.98, 2.9], [11.03, 2.9], [11.03, 0.85]], false), ...side(9.6, 270), ...side(11.4, 90)];
  const r = read({ more }), [x, z] = r.toPlan(10.505, 1.875), top = r.furniture.items.find(i => !PRODUCT[i.sku]?.tuck && Math.hypot(i.x - x, i.z - z) < 0.3);
  assert.ok(top, 'the stem is a table'); assert.equal(r.furniture.items.filter(i => i.src === top.src && PRODUCT[i.sku]?.tuck).length, 6, 'six people at it');
  assert.equal(r.furniture.report.chairsPlaced, r.furniture.report.chairsDrawn);
});

test('three seats drawn as boxes shoulder to shoulder are one sofa; the same seats apart are chairs', () => {
  const box = { name: 'UNIT', ents: [poly('0', [[-0.285, -0.295], [0.285, -0.295], [0.285, 0.295], [-0.285, 0.295]], true), line('0', -0.285, -0.215, 0.285, -0.215)] };
  const row = (gap: number) => [0, 1, 2].map(k => insert('A-FURN', 'UNIT', 0.32, 5.6 + k * (0.59 + gap), { rot: 270 }));
  const tight = read({ blocks: [box], more: row(0.03) }).furniture.items, apart = read({ blocks: [box], more: row(0.4) }).furniture.items;
  assert.equal(count(tight, 'zara-3'), 1); assert.equal(count(tight, 'echo'), 6, 'only the chairs at the two desks');
  assert.equal(count(apart, 'zara-3'), 0); assert.equal(count(apart, 'echo'), 9);
});

test('a thick wall between rooms is not a corridor, and a closet\'s name in its doorway does not rename the corridor', () => {
  // two rooms across a wall 0.45 m thick, shut in by a room at each end
  const plan: Plan = { height: 3, openings: [], rooms: [room('A', [1, 0, 7, 3]), room('B', [1, 3.45, 7, 6]), room('L', [0, 0, 0.8, 6]), room('R', [7.2, 0, 8, 6])] };
  const tidy = tidyCad(plan); assert.equal(tidy.rooms.length, 4, 'no room made of the wall');
  assert.ok(tidy.rooms.every(r => r.rects.every(q => Math.min(q[2] - q[0], q[3] - q[1]) >= 0.6)), 'and no room grown into it');
  // a corridor with the doorway of a closet as part of it: the closet's label stands in the doorway
  const hallway: Plan = { height: 3, openings: [], rooms: [{ id: 'c', name: 'Room 1', type: 'open', rects: [[2, 0, 3.6, 10], [1.7, 4, 2, 4.9]] }] };
  const named = nameRooms(hallway, [{ text: 'CORRIDOR', x: 2.8, z: 7 }, { text: 'JANITOR', x: 1.85, z: 4.5 }]);
  assert.equal(named.rooms[0].type, 'corridor');
  assert.equal(nameRooms(hallway, [{ text: 'JANITOR', x: 1.85, z: 4.5 }]).rooms[0].type, 'utility', 'alone, it still names the room');
});
