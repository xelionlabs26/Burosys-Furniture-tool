import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PRODUCTS } from '../src/catalog/products.ts';
import { classOf, wetKind } from '../src/ingest/cad/classify.ts';
import { dwgToDxf } from '../src/ingest/cad/dwg.ts';
import { outlineOf } from '../src/ingest/cad/furniture.ts';
import { classify, drawnAt, openCad, plansToOffer, readPlanContents, readRooms, readRoomsOrShell, type CadDrawing, type CatalogItem } from '../src/ingest/cad/index.ts';
import { nameRooms, typeByFurniture } from '../src/ingest/cad/labels.ts';
import { regularize } from '../src/model/planTools.ts';
import { arc, circle, dxf, insert, line, poly, rect, text } from './helpers/dxf.ts';

/*
 * Telling the parts of a drawing apart: only walls make rooms, only furniture is furnished, and
 * decor (rugs, plants) is neither. Small drawings made here; the real ones at the end are skipped
 * when samples/ is empty.
 */

const near = (a: number, b: number, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const catalog = PRODUCTS.filter(p => !p.hidden) as CatalogItem[];
const planOf = (cad: CadDrawing, n = 0) => { const a = cad.plans[n]; return { a, toPlan: (x: number, y: number): [number, number] => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit] }; };
const F = 'A-INT-FURN', W = 'A-WALL';
/** a chair facing +y in its own frame, drawn 10 units from its block's base point */
const CHAIR = { name: 'CH1', ents: [rect('0', 9.75, 9.75, 10.25, 10.25), line('0', 9.75, 9.7, 10.25, 9.7)] };
const ch = (x: number, y: number, rot = 0, name = 'CH1') => { const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); return insert(F, name, x - (10 * c - 10 * s), y - (10 * s + 10 * c), { rot }); };
/** a 20 × 12 m office: a wall with a door at x = 12 splits it in two */
const SHELL = [
  rect(W, 0, 0, 20, 12), rect(W, -0.2, -0.2, 20.2, 12.2),
  line(W, 12, 0, 12, 5), line(W, 12, 5.9, 12, 12), line(W, 12.1, 0, 12.1, 5), line(W, 12.1, 5.9, 12.1, 12), arc('A-DOOR', 12, 5, 0.9, 0, 90),
];
type Block = { name: string; base?: [number, number]; ents: string[] };
const office = (ents: string[], blocks: Block[] = [CHAIR]) => {
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, blocks, ents: [...SHELL, ...ents] })), { a, toPlan } = planOf(cad);
  return { cad, a, toPlan, ...readPlanContents(cad, a, catalog, toPlan) };
};
const skus = (items: { sku: string }[]) => items.map(i => i.sku).sort();
const size = (r: { rects: number[][] }) => r.rects.reduce((t, q) => t + (q[2] - q[0]) * (q[3] - q[1]), 0);

test('a layer or block name says what the thing is, as a person reading the drawing would', () => {
  const is = (name: string, c: string) => assert.equal(classOf(name), c, name);
  is('A-WALL', 'wall'); is('I-PART-FULL', 'wall'); is('A-GLAZ', 'wall'); is('COLUMN', 'wall');
  is('I-DOOR-GLAZ', 'door'); is('I-PART-DOOR', 'door');
  is('I-FURN-MODU', 'furniture'); is('WORKSTATION 02', 'furniture'); is('I-FURN-CHAIR', 'seat'); is('bar stool', 'seat'); is('1bsofa', 'seat');
  // the more telling word wins
  is('I-FURN-TAG', 'note'); is('I-FLOR-PFIX', 'fixture'); is('COLUMN CLADDING', 'finish'); is('I-FURN-EQUIP', 'equipment'); is('I-FURN-DEC-FLOR', 'decor');
  is('I-PLANTS', 'decor'); is('rug 2x3', 'decor'); is('Defpoints', 'note'); is('A-ANNO-GRID', 'note'); is('I-ELEV-LITE', 'note');
  is('TOILET - SANITARY FIXTURE', 'fixture'); is('lf19 dustbin', 'fixture'); is('Fridge', 'equipment');
  // "art" inside "partition" is not artwork, and a lift is not a note
  is('PARTITION', 'wall'); is('ELEVATOR', 'finish');
  // spelt wrong, or bound in from another drawing
  is('CHIAR', 'seat'); is('FURNITRE', 'furniture'); is('Base plan$0$A-WALL', 'wall');
  // a name AutoCAD made up says nothing, whatever letters it holds
  is('A$Cb5ac15a1', 'unknown'); is('*U308', 'unknown'); is('0', 'unknown');
  assert.equal(wetKind('20108-EWC-WM'), 'toilet'); assert.equal(wetKind('URINAL2'), 'toilet'); assert.equal(wetKind('Fridge'), 'pantry'); assert.equal(wetKind('kitchen sink'), 'pantry');
  assert.equal(wetKind('lf19 dustbin'), null, 'a dustbin stands in any room');
});

test('only wall lines make rooms: finishes, fittings, elevations and sheet frames never do', () => {
  const { cad, a, toPlan } = office([
    line('I-ELEV', 6, 0, 6, 12), line('I-ELEV', 6.1, 0, 6.1, 12), // an elevation drawn over the plan, as a pair of lines
    rect('I-FLOR-TILE', 2, 2, 10, 10), rect('COLUMN CLADDING', 14, 2, 15, 3), rect('I-FLOR-PFIX', 16, 8, 18, 8.6),
    rect('Defpoints', -3, -3, 23, 15), rect('A-ANNO-GRID', -1, -1, 21, 13), rect('I-EQP-FIXD', 13, 9, 14, 11), rect(F, 2, 6, 11.9, 6.6),
  ]);
  const plan = readRooms(cad, a, toPlan)!;
  assert.equal(plan.rooms.length, 2);
  const [left, right] = [...plan.rooms].sort((p, q) => p.rects[0][0] - q.rects[0][0]);
  near(size(left), 12 * 12, 2); near(size(right), 7.9 * 12, 2);
  assert.equal(plan.openings.length, 1);
});

test('a line on a layer that says nothing is a wall only when it is drawn like one and joins the walls', () => {
  // a stray single line across the left room, and a partition drawn as a pair of lines in the right room, both on layer 0
  const stray = office([line('0', 6, 0.5, 6, 11.5)]);
  assert.equal(readRooms(stray.cad, stray.a, stray.toPlan)!.rooms.length, 2);
  const part = office([line('0', 16, 0, 16, 12), line('0', 16.1, 0, 16.1, 12)]);
  assert.equal(readRooms(part.cad, part.a, part.toPlan)!.rooms.length, 3);
});

test('a doorway drawn with no door is still a doorway; a sink and a fridge make the room a pantry', () => {
  const sink = { name: 'kitchen sink', ents: [rect('0', 0, 0, 0.9, 0.5), circle('0', 0.45, 0.25, 0.15)] }, fridge = { name: 'Fridge', ents: [rect('0', 0, 0, 0.6, 0.6)] };
  const { cad, a, toPlan } = office([
    // a partition across the right room with a 0.9 m opening and nothing drawn in it
    line(W, 12.1, 6, 15, 6), line(W, 15.9, 6, 20, 6), line(W, 12.1, 6.1, 15, 6.1), line(W, 15.9, 6.1, 20, 6.1), line(W, 15, 6, 15, 6.1), line(W, 15.9, 6, 15.9, 6.1),
    insert('A-EQPM', 'kitchen sink', 17, 0.3), insert('A-EQPM', 'Fridge', 19, 0.3),
  ], [CHAIR, sink, fridge]);
  const plan = readRooms(cad, a, toPlan)!;
  assert.equal(plan.rooms.length, 3);
  const gap = plan.openings.find(o => o.kind === 'open')!;
  assert.ok(gap, 'the opening is kept as an open side, not a door'); assert.equal(gap.hz, true); near(gap.w, 0.9, 0.11); near(gap.u, 15.45 + 0.2, 0.1);
  assert.equal(plan.openings.filter(o => o.kind === 'door').length, 1);
  const [px, pz] = toPlan(17, 2), pantry = plan.rooms.find(r => r.rects.some(q => px > q[0] && px < q[2] && pz > q[1] && pz < q[3]))!;
  assert.equal(pantry.name, 'Pantry'); assert.equal(pantry.type, 'pantry');
  assert.equal(plan.rooms.filter(r => r.type === 'pantry').length, 1);
});

test('a room with a WC in it is a toilet, whatever layer the WC block was placed on', () => {
  // the WC is drawn on a sanitary layer inside a block with a made-up name, placed on the furniture layer
  const wc = { name: 'XQZTV', ents: [arc('SANITARY WARES', 10, 10, 0.25, 0, 180), circle('SANITARY WARES', 10, 9.9, 0.2), line('SANITARY WARES', 9.75, 10, 10.25, 10)] };
  const { cad, a, toPlan, furniture } = office([
    line(W, 18.9, 10.5, 18.9, 12), line(W, 18.9, 10.5, 19.1, 10.5), line(W, 19.8, 10.5, 20, 10.5), arc('A-DOOR', 19.1, 10.5, 0.7, 0, 90),
    insert(F, 'XQZTV', 9.45, 1.3),
  ], [CHAIR, wc]);
  assert.equal(classify(cad).ref[cad.flat.refs.findIndex(r => r.name === 'XQZTV')], 'fixture');
  assert.equal(furniture.report.chairsDrawn, 0, 'the WC is not a chair');
  const plan = readRooms(cad, a, toPlan)!;
  const [px, pz] = toPlan(19.45, 11.25), room = plan.rooms.find(r => r.rects.some(q => px > q[0] && px < q[2] && pz > q[1] && pz < q[3]))!;
  assert.equal(room.name, 'Toilet'); assert.equal(room.type, 'utility');
  // a label on the drawing still wins, and the rooms named by their fittings are counted afresh
  const named = nameRooms({ ...plan, rooms: plan.rooms.map(r => r === room ? r : { ...r, name: 'Toilet 7' }) }, []);
  assert.equal(named.rooms.length, plan.rooms.length);
});

test('a workstation block holds a desk and its chair: desks drawn end to end are one row', () => {
  // desk 1.8 × 0.75 m with a return, and a chair drawn with curves in front of it
  const ws = { name: 'WORKSTATION', ents: [rect('0', 0, 0.75, 1.8, 1.5), rect('0', 1.35, 0, 1.8, 1.2), circle('0', 0.7, 0.42, 0.24), arc('0', 0.7, 0.42, 0.27, 200, 340)] };
  const { furniture: { items, report } } = office([insert(F, 'WORKSTATION', 1, 2), insert(F, 'WORKSTATION', 2.8, 2), insert(F, 'WORKSTATION', 4.6, 2)], [CHAIR, ws]);
  assert.equal(report.chairsDrawn, 3); assert.equal(report.chairsPlaced, 3);
  // 5.4 m with three people: two FLEXI desks of two
  assert.deepEqual(skus(items), ['echo', 'echo', 'echo', 'flexi-linear-2', 'flexi-linear-2']);
  const row = report.boq.find(l => l.kind === 'run')!;
  assert.equal(row.w, 5400); assert.equal(row.d, 750); assert.equal(row.seats, 3); assert.equal(row.block, 'WORKSTATION');
  // the review panel can show it as drawn instead
  assert.ok(Object.values(report.alts).some(a => a.drawn?.some(p => p.sku === 'cad-desk-5400x750')));
});

test('a chair drawn inside a workstation block as short straight lines, with no curve, is still a chair', () => {
  // what AutoCAD leaves of a chair when its curves are turned into lines: an oval of 20 short lines, 520 × 380 mm
  const oval = (cx: number, cy: number, rx = 0.26, ry = 0.19, n = 20) => Array.from({ length: n }, (_, k) => {
    const p = (k / n) * 2 * Math.PI, q = ((k + 1) / n) * 2 * Math.PI;
    return line('0', cx + rx * Math.cos(p), cy + ry * Math.sin(p), cx + rx * Math.cos(q), cy + ry * Math.sin(q));
  });
  // a desk 1200 × 600 mm with the chair in front of it; the block's name says nothing
  const ws = { name: 'A$C8A9D', ents: [rect('0', 0, 0.39, 1.2, 0.99), ...oval(0.6, 0.2)] };
  const row = office([0, 1, 2, 3].map(k => insert(F, 'A$C8A9D', 2 + 1.2 * k, 3)), [CHAIR, ws]).furniture;
  assert.equal(row.report.chairsDrawn, 4); assert.equal(row.report.chairsPlaced, 4);
  assert.deepEqual(skus(row.items), ['echo', 'echo', 'echo', 'echo', 'flexi-linear-2', 'flexi-linear-2'], 'four desks end to end with four people: two FLEXI desks of two');
  const l = row.report.boq.find(q => q.kind === 'run')!; assert.equal(l.w, 4800); assert.equal(l.d, 600); assert.equal(l.seats, 4);
  // the same line work on the desk is a screen and a keyboard, not a person; a pedestal beside the desk is square and long-sided
  const pc = { name: 'A$C11', ents: [rect('0', 0, 0, 1.6, 0.8), ...oval(0.8, 0.4)] };
  const ped = { name: 'A$C12', ents: [rect('0', 0, 0.5, 1.6, 1.3), line('0', 0.1, 0, 0.5, 0), line('0', 0.5, 0, 0.5, 0.5), line('0', 0.1, 0.5, 0.1, 0), line('0', 0.1, 0.25, 0.5, 0.25)] };
  for (const b of [pc, ped]) {
    const one = office([insert(F, b.name, 3, 3)], [CHAIR, b]).furniture;
    assert.equal(one.report.chairsDrawn, 0, b.name); assert.ok(one.items.every(i => i.sku !== 'echo'), b.name);
  }
});

test('a block with chair blocks inside it gives its chairs: a round table with three', () => {
  const set = { name: 'DISC TABLE', ents: [circle('0', 0, 0, 0.5), insert('0', 'CH1', -10, -10.85), insert('0', 'CH1', -10 + 0.74, -10 + 0.42, { rot: 0 }), insert('0', 'CH1', -10 - 0.74, -10 + 0.42)] };
  const { furniture: { items, report } } = office([insert(F, 'DISC TABLE', 5, 5)], [CHAIR, set]);
  assert.equal(report.chairsDrawn, 3);
  assert.deepEqual(skus(items), ['cad-round-1000', 'echo', 'echo', 'echo']);
});

test('an L-shaped desk drawn as one outline is its deeper arm; the person in its corner sits at it', () => {
  // arms 1.6 × 0.45 m and 0.7 × 1.4 m
  const o = outlineOf([[0, 0], [1.6, 0], [1.6, 1.4], [0.9, 1.4], [0.9, 0.45], [0, 0.45]])!;
  assert.deepEqual(o.main.map(v => +v.toFixed(2)), [0.9, 0, 1.6, 1.4]); assert.deepEqual(o.ret!.map(v => +v.toFixed(2)), [0, 0, 1.6, 0.45]);
  // a table with its corners cut is its box; a triangle is nothing
  assert.deepEqual(outlineOf([[0.1, 0], [2.3, 0], [2.4, 0.1], [2.4, 0.9], [2.3, 1], [0.1, 1], [0, 0.9], [0, 0.1]])!.main, [0, 0, 2.4, 1]);
  assert.equal(outlineOf([[0, 0], [2, 0], [0, 2]]), null);
  const { furniture: { items, report } } = office([poly(F, [[1, 1], [2.6, 1], [2.6, 2.4], [1.9, 2.4], [1.9, 1.45], [1, 1.45]]), ch(1.5, 1.9)]);
  assert.deepEqual(skus(items), ['cad-desk-1400x700', 'echo']);
  assert.equal(report.skipped, 0);
  const desk = items.find(i => i.sku !== 'echo')!; near(desk.x, 2.25 + 0.2, 0.02); near(desk.z, 12.2 - 1.7, 0.02);
});

test('a rug is not a table: the furniture standing on it is placed, the rug and the plants are left out and counted', () => {
  const plant = { name: 'PLANT', ents: [circle('0', 10, 10, 0.25), circle('0', 10, 10, 0.1)] };
  const { furniture: { items, report } } = office([
    // a 4 × 3 m rug with a round table and four chairs on it
    rect(F, 2, 2, 6, 5), circle(F, 4, 3.5, 0.45), ch(4, 2.75), ch(4, 4.25, 180), ch(3.25, 3.5, -90), ch(4.75, 3.5, 90),
    // a round rug with two chairs on it, a rug on its own layer, and two plants
    circle(F, 9, 9, 1.2), ch(8.6, 9, -90), ch(9.4, 9, 90), rect('I-FURN-RUG', 14, 2, 17, 4),
    ch(15, 9, 0, 'PLANT'), ch(16, 9, 0, 'PLANT'),
  ], [CHAIR, plant]);
  assert.deepEqual(report.left, { rugs: 3, plants: 2, decor: 0 });
  assert.equal(report.chairsDrawn, 6, 'plants are not chairs');
  assert.deepEqual(skus(items), ['cad-round-900', 'echo', 'echo', 'echo', 'echo', 'echo', 'echo']);
  assert.ok(!items.some(i => /^cad-(table|round-24)/.test(i.sku)), 'no rug is placed as a table');
  assert.ok(!report.boq.some(l => l.w === 4000 || l.w === 2400), 'no rug is in the bill of quantities');
});

test('a room the drawing does not name is told from its furniture: a cabin, a meeting room, a conference room', () => {
  const room = (id: string, x0: number, name = `Room ${id}`, type: 'open' | 'cabin' = 'open') => ({ id, name, type, rects: [[x0, 0, x0 + 5, 5]] as [number, number, number, number][] });
  const plan = { height: 2.9, openings: [], rooms: [room('1', 0), room('2', 5), room('3', 10), room('4', 15), room('5', 20), room('6', 25, 'Cabin', 'cabin')] };
  const typed = typeByFurniture(plan, [
    { kind: 'cabin', seats: 3, at: [[2, 2]] },                 // one cabin table
    { kind: 'meeting', seats: 6, at: [[7, 2]] },               // a table for six
    { kind: 'meeting', seats: 12, at: [[12, 2]] },             // a table for twelve
    { kind: 'run', seats: 4, at: [[17, 2]] }, { kind: 'round', seats: 4, at: [[18, 4]] }, // workstations and a round table: an office
    { kind: 'chair', seats: 1, at: [[22, 2]] },                // loose chairs say nothing
  ]);
  assert.deepEqual(typed.rooms.map(r => `${r.name}:${r.type}`), ['Cabin 2:cabin', 'Meeting room:meeting', 'Conference room:conference', 'Room 4:open', 'Room 5:open', 'Cabin:cabin']);
});

test('a chair block drawn turned 45° inside the block still faces its desk', () => {
  const turned = { name: 'CH45', ents: [poly('0', [[10, 9.65], [10.35, 10], [10, 10.35], [9.65, 10]]), line('0', 9.7, 9.9, 9.9, 9.7)] };
  const { furniture: { items } } = office([rect(F, 1, 1, 3.4, 1.6), ch(1.6, 1.95, 0, 'CH45'), ch(2.8, 1.95, 0, 'CH45')], [CHAIR, turned]);
  assert.deepEqual(skus(items), ['echo', 'echo', 'flexi-linear-2']);
});

test('a fit-out drawing with no outer walls gets a boundary round it, and says so', () => {
  // only a partition with a door, and a desk each side of it
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, blocks: [CHAIR], ents: [
    line('A-PART', 6, 0, 6, 3), line('A-PART', 6, 3.9, 6, 8), line('A-PART', 6.1, 0, 6.1, 3), line('A-PART', 6.1, 3.9, 6.1, 8), arc('A-DOOR', 6, 3, 0.9, 0, 90),
    rect(F, 1, 1, 3.4, 1.6), ch(1.6, 1.95, 180), ch(2.8, 1.95, 180), rect(F, 9, 6, 11.4, 6.6), ch(9.6, 6.95, 180), ch(10.8, 6.95, 180),
  ] })), { a, toPlan } = planOf(cad);
  const { furniture } = readPlanContents(cad, a, catalog, toPlan);
  assert.equal(readRooms(cad, a, toPlan, furniture.items), null, 'nothing is enclosed as drawn');
  const got = readRoomsOrShell(cad, a, toPlan, furniture.items)!;
  assert.equal(got.shell, true); assert.equal(got.plan.rooms.length, 2);
  assert.equal(got.plan.openings.filter(o => o.kind === 'door').length, 1);
  near(got.plan.rooms.reduce((s, r) => s + size(r), 0), 10.6 * 8.2, 4);
  // a drawing with its outer walls is read as it is
  const whole = office([]); assert.equal(readRoomsOrShell(whole.cad, whole.a, whole.toPlan)!.shell, false);
});

test('a small table block is a table, not a chair, and a block named as a meeting table is one wherever its room name is', () => {
  // stress test, 21 Dec: a 900 mm round café table (a circle) was counted as a chair; a meeting table in an 8 m wide
  // boardroom became a shared desk, because the room's name was written more than 3.5 m from it
  const RT = { name: 'ROUND TABLE', ents: [circle('0', 0, 0, 0.45)] }, MT = { name: 'MEETING TABLE', ents: [rect('0', 0, 0, 2.4, 1.2)] };
  const cafe = office([insert(F, 'ROUND TABLE', 5, 6), ch(5, 5.25, 0), ch(5, 6.75, 180), ch(4.25, 6, -90)], [CHAIR, RT]);
  assert.equal(cafe.furniture.report.chairsDrawn, 3, 'the table is not a chair');
  assert.deepEqual(skus(cafe.furniture.items), ['cad-round-900', 'echo', 'echo', 'echo']);
  const chairs = [3.8, 5, 6.2].flatMap(x => [ch(x, 4.95, 0), ch(x, 7.05, 180)]);
  const board = office([insert(F, 'MEETING TABLE', 3.8, 5.4), text('A-TEXT', 0.3, 1, 'BOARDROOM'), ...chairs], [CHAIR, MT]);
  assert.deepEqual(skus(board.furniture.items).filter(k => k !== 'echo'), ['loop-meeting']);
  assert.equal(skus(board.furniture.items).filter(k => k === 'echo').length, 6);
});

test('furniture from a picture: a rug the reader returns anyway is dropped', async () => {
  const { furnitureFromAnswer } = await import('../src/ingest/imageFurniture.ts');
  const none = { seats_top: 0, seats_bottom: 0, seats_left: 0, seats_right: 0, note: null };
  const ans = { pieces: [
    { kind: 'other', x0: 100, y0: 200, x1: 300, y1: 600, ...none }, // a 4 × 4 m rug …
    { kind: 'round-table', x0: 170, y0: 340, x1: 230, y1: 460, ...none, seats_top: 2, seats_bottom: 2 }, // … with a round table on it
    { kind: 'meeting-table', x0: 500, y0: 300, x1: 650, y1: 420, ...none, seats_top: 3, seats_bottom: 3 },
  ], loose_chairs: [] };
  const plan = { height: 3, openings: [], rooms: [{ id: 'o', name: 'Lounge', type: 'lounge' as const, rects: [[0, 0, 20, 10]] as [number, number, number, number][] }] };
  const { items, report } = furnitureFromAnswer(ans as never, plan, 1000, 500, 20, catalog);
  assert.deepEqual(report.left, { rugs: 1, plants: 0, decor: 0 });
  assert.equal(items.filter(i => i.sku === 'echo').length, 10);
  assert.ok(!items.some(i => i.x > 2 && i.x < 6 && i.sku.startsWith('cad-table')), 'the rug is not a table');
});

/* ───── the client's base drawings (confidential, kept out of the repository) ───── */

const SAMPLES = new URL('../samples/', import.meta.url);
const base = (f: string) => existsSync(new URL(f, SAMPLES));
const readBase = async (f: string) => {
  const cad = openCad(await dwgToDxf(new Uint8Array(readFileSync(new URL(f, SAMPLES))))); cad.plans = plansToOffer(cad.plans);
  const { a, toPlan } = planOf(cad), { furniture, labels } = readPlanContents(cad, a, catalog, toPlan), got = readRoomsOrShell(cad, a, toPlan, drawnAt(furniture));
  return { cad, furniture, got, plan: got ? typeByFurniture(nameRooms(regularize(got.plan, 0.18, false), labels), furniture.report.boq) : null };
};

test('base drawing A: a large floor reads as rooms, with its toilets, pantries and workstations', { skip: base('base-a.dwg') ? false : 'base drawings not present' }, async () => {
  const { furniture: { report, items }, got, plan } = await readBase('base-a.dwg');
  assert.equal(got!.shell, false);
  assert.ok(plan!.rooms.length >= 45, `${plan!.rooms.length} rooms`);
  assert.ok(plan!.rooms.filter(r => /^Toilet/.test(r.name)).length >= 10, 'the toilet cubicles are named');
  assert.equal(plan!.rooms.filter(r => r.type === 'pantry').length, 2);
  assert.ok(plan!.rooms.filter(r => r.type === 'meeting' || r.type === 'conference').length >= 5, 'a room with one table and its chairs is a meeting room');
  // the open office is one big room, not cut up by furniture, finishes or the ceiling grid
  assert.ok(plan!.rooms.some(r => size(r) > 1000));
  assert.ok(report.chairsDrawn >= 260, `${report.chairsDrawn} chairs`); assert.equal(report.chairsPlaced, report.chairsDrawn);
  assert.ok(items.filter(i => i.sku === 'flexi-sharing-4').length >= 35, 'the rows of workstation blocks take FLEXI');
  assert.equal(report.left!.plants, 81);
});

test('base drawing B: cabins, conference room, toilets and pantry are separate rooms', { skip: base('base-b.dwg') ? false : 'base drawings not present' }, async () => {
  const { cad, furniture: { report, items }, plan } = await readBase('base-b.dwg');
  assert.ok(cad.plans.length >= 2 && cad.plans.length <= 6, 'a file of many sheets offers the furnished plans');
  const types = (t: string) => plan!.rooms.filter(r => r.type === t).length;
  assert.equal(types('cabin'), 6); assert.equal(types('conference'), 1); assert.equal(types('pantry'), 1); assert.equal(types('reception'), 1);
  assert.ok(types('utility') >= 10, 'toilets, shafts and stores');
  assert.equal(items.filter(i => i.sku === 'loop-cabin').length, 6, 'one for each cabin');
  assert.equal(report.left!.plants, 25);
});

test('base drawing C: no outer walls drawn, read inside a boundary', { skip: base('base-c.dwg') ? false : 'base drawings not present' }, async () => {
  const { furniture: { report }, got, plan } = await readBase('base-c.dwg');
  assert.equal(got!.shell, true);
  assert.ok(plan!.rooms.length >= 10, `${plan!.rooms.length} rooms`);
  assert.equal(plan!.rooms.filter(r => /^Toilet/.test(r.name)).length, 1);
  assert.equal(plan!.rooms.filter(r => r.type === 'cabin').length, 3); assert.equal(plan!.rooms.filter(r => r.type === 'conference').length, 1);
  assert.equal(report.chairsDrawn, 40, 'the pantry sink is not a chair'); assert.equal(report.left?.rugs ?? 0, 0, 'the pantry counter under the sink is no rug');
  assert.equal(report.boq.filter(l => l.kind === 'counter').length >= 1, true);
});
