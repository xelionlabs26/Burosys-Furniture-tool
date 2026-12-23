import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PRODUCTS, cadProduct } from '../src/catalog/products.ts';
import { dwgToDxf } from '../src/ingest/cad/dwg.ts';
import { withGlass } from '../src/ingest/cad/glass.ts';
import { drawnAt, openCad, plansToOffer, readGlass, readPlanContents, readRooms, readRoomsOrShell, type CadDrawing, type CatalogItem } from '../src/ingest/cad/index.ts';
import { nameRooms, typeByFurniture } from '../src/ingest/cad/labels.ts';
import { regularize } from '../src/model/planTools.ts';
import type { Plan, Room } from '../src/model/types.ts';
import { deriveWalls } from '../src/model/walls.ts';
import { BOQ_KINDS, boqNote, boqPlaced, boqTotals } from '../src/quote/boq.ts';
import { arc, circle, dxf, insert, line, rect } from './helpers/dxf.ts';

/*
 * The parts of a building a furniture drawing also shows: glass, columns, stairs and shafts; and the
 * pieces nobody sits at (lockers, storage, counters, tables, armchairs). Small drawings made here;
 * the real one at the end is skipped when samples/ is empty.
 */

const near = (a: number, b: number, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const catalog = PRODUCTS.filter(p => !p.hidden) as CatalogItem[];
const planOf = (cad: CadDrawing, n = 0) => { const a = cad.plans[n]; return { a, toPlan: (x: number, y: number): [number, number] => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit] }; };
const F = 'A-INT-FURN', W = 'A-WALL';
const CHAIR = { name: 'CH1', ents: [rect('0', 9.75, 9.75, 10.25, 10.25), line('0', 9.75, 9.7, 10.25, 9.7)] };
const ch = (x: number, y: number, rot = 0) => { const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); return insert(F, 'CH1', x - (10 * c - 10 * s), y - (10 * s + 10 * c), { rot }); };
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
const roomAt = (plan: Plan, x: number, z: number) => plan.rooms.find(r => r.rects.some(q => x > q[0] && x < q[2] && z > q[1] && z < q[3]));
const room = (id: string, x0: number, z0: number, x1: number, z1: number, name = `Room ${id}`): Room => ({ id, name, type: 'open', rects: [[x0, z0, x1, z1]] });

/* ───── glass ───── */

test('glass along an outer wall becomes windows; an inner wall that is mostly glass becomes a glass partition', () => {
  const plan: Plan = { height: 2.9, rooms: [room('1', 0, 0, 5, 4), room('2', 5, 0, 10, 4)], openings: [{ id: 'd', kind: 'door', hz: true, c: 4, u: 7.5, w: 0.9 }] };
  const out = withGlass(plan, [
    { hz: true, c: -0.1, a0: 1, a1: 4 },      // 3 m of glazing in the top wall of room 1, drawn in the wall's thickness
    { hz: false, c: 5.03, a0: 0.1, a1: 3.9 }, // the wall between the rooms
    { hz: true, c: 4.1, a0: 5, a1: 10 },      // the whole bottom wall of room 2, which has a door
    { hz: true, c: 2, a0: 1, a1: 4 },         // glass in the middle of a room is on no wall
  ]);
  const segs = deriveWalls(out), wall = (hz: boolean, c: number, u: number) => segs.find(s => s.hz === hz && Math.abs(s.c - c) < 0.01 && s.a0 < u && s.a1 > u)!;
  const top = wall(true, 0, 2).ops.filter(o => o.kind === 'window');
  assert.equal(top.length, 2, 'a long stretch of glass is windows side by side');
  near(top[0].s, 1, 0.07); near(top[1].s + top[1].w, 4, 0.07);
  assert.equal(wall(true, 0, 7).ops.length, 0, 'a wall with no glass drawn stays solid');
  assert.equal(wall(false, 5, 2).kind, 'glass'); assert.equal(out.partitions!.length, 1);
  const bottom = wall(true, 4, 7.5);
  assert.deepEqual(bottom.ops.map(o => o.kind), ['window', 'door', 'window'], 'the door stays, with glass on each side');
  assert.ok(bottom.ops[0].s + bottom.ops[0].w < bottom.ops[1].s && bottom.ops[1].s + bottom.ops[1].w < bottom.ops[2].s);
  assert.equal(out.openings.length, segs.reduce((t, s) => t + s.ops.length, 0), 'every window made has a wall');
  assert.equal(withGlass(plan, []), plan);
});

test('glass on a thick wall between two rooms is a partition, not windows; a little glass leaves a wall solid', () => {
  // rooms traced to the faces of a 0.3 m wall do not share an edge
  const plan: Plan = { height: 2.9, rooms: [room('1', 0, 0, 5, 4), room('2', 5.3, 0, 10, 4)], openings: [] };
  const out = withGlass(plan, [{ hz: false, c: 5.1, a0: 0.2, a1: 3.8 }]);
  assert.equal(out.openings.length, 0);
  assert.equal(out.partitions!.length, 1); near(out.partitions![0].c, 5);
  const little = withGlass({ ...plan, rooms: [room('1', 0, 0, 5, 4), room('2', 5, 0, 10, 4)] }, [{ hz: false, c: 5, a0: 0.5, a1: 1.5 }]);
  assert.equal(little.partitions, undefined);
});

test('glazing, columns and stairs drawn on their own layers are read from a drawing', () => {
  const treads: string[] = []; for (let i = 0; i < 12; i++) treads.push(line('A-FLOR-STRS', 16.5 + i * 0.27, 0.4, 16.5 + i * 0.27, 1.6));
  const { cad, a, toPlan } = office([
    line('A-GLAZ', 2, 12.1, 8, 12.1), line('A-GLAZ', 2, 12.15, 8, 12.15),
    rect('A-COLS', 5, 5, 5.5, 5.6),
    // a stair in its own room in the bottom right corner, 4 m by 2 m, with a door
    line(W, 16, 0, 16, 2), line(W, 16, 2, 16.5, 2), line(W, 17.4, 2, 20, 2), arc('A-DOOR', 16.5, 2, 0.9, 0, 90), ...treads,
  ]);
  const glass = readGlass(cad, a, toPlan);
  assert.equal(glass.length, 2); assert.equal(glass[0].hz, true); near(glass[0].a1 - glass[0].a0, 6, 0.02);
  const plan = readRooms(cad, a, toPlan)!;
  assert.equal(plan.columns!.length, 1);
  const [cx, cz] = toPlan(5.25, 5.3); near(plan.columns![0].x, cx, 0.02); near(plan.columns![0].z, cz, 0.02); near(plan.columns![0].w, 0.5, 0.02); near(plan.columns![0].d, 0.6, 0.02);
  assert.equal(plan.rooms.length, 3, 'a column does not cut a room');
  const stairs = roomAt(plan, ...toPlan(18, 1))!;
  assert.equal(stairs.name, 'Stairs'); assert.equal(stairs.type, 'utility');
  const win = deriveWalls(withGlass(plan, glass)).flatMap(s => s.ops.filter(o => o.kind === 'window'));
  assert.equal(win.length, 3, '6 m of glazing in the top wall');
});

/* ───── rooms ───── */

test('a room with desks in it is not a toilet, whatever fitting is drawn there', () => {
  const wc = { name: 'WC', ents: [arc('0', 10, 10, 0.25, 0, 180), circle('0', 10, 9.9, 0.2), line('0', 9.75, 10, 10.25, 10)] };
  const desks = [0, 1, 2].flatMap(k => [rect(F, 13 + k * 2, 8, 14.4 + k * 2, 8.6), ch(13.7 + k * 2, 8.95, 180)]);
  // the right room cut in two by a partition with a doorway; the WC and the desks in its upper half
  const cut = [line(W, 12.1, 7, 15, 7), line(W, 15.9, 7, 20, 7), line(W, 12.1, 7.1, 15, 7.1), line(W, 15.9, 7.1, 20, 7.1), line(W, 15, 7, 15, 7.1), line(W, 15.9, 7, 15.9, 7.1)];
  const read = (ents: string[]) => { const { cad, a, toPlan, furniture } = office([...cut, insert('A-PLUMB', 'WC', 9, 0.5), ...ents], [CHAIR, wc]); return roomAt(readRooms(cad, a, toPlan, furniture.items)!, ...toPlan(17, 9))!; };
  assert.match(read([]).name, /^Toilet/);
  assert.doesNotMatch(read(desks).name, /^Toilet/);
});

test('a café, a training room, a corridor and a store room are told from what stands in them', () => {
  const at = (n: number, x: number, z: number): [number, number][] => Array.from({ length: n }, (_, k) => [x + 0.5 + (k % 4), z + 0.5 + Math.floor(k / 4)]);
  const plan: Plan = { height: 2.9, openings: [], rooms: [room('1', 0, 0, 8, 6), room('2', 10, 0, 18, 6), room('3', 20, 0, 32, 2), room('4', 0, 10, 5, 14), room('5', 10, 10, 18, 16), room('6', 20, 10, 23, 13)] };
  const typed = typeByFurniture(plan, [
    { kind: 'meeting', w: 1000, seats: 4, at: at(5, 0, 0) }, { kind: 'counter', w: 1800, seats: 0, at: [[7, 5]] },   // small tables for four and a servery
    { kind: 'run', w: 4500, seats: 6, at: at(3, 10, 0) },                                                        // long rows, 750 mm a person
    { kind: 'storage', w: 2400, seats: 0, at: at(3, 0, 10) },                                                    // nothing but storage
    { kind: 'run', w: 2400, seats: 2, at: at(4, 10, 10) }, { kind: 'storage', w: 2400, seats: 0, at: [[17, 15]] }, // an office with a cupboard
  ]);
  assert.deepEqual(typed.rooms.map(r => `${r.name}:${r.type}`), ['Café:pantry', 'Training room:meeting', 'Corridor:corridor', 'Store room:utility', 'Open office:open', 'Room 6:open']);
});

/* ───── pieces nobody sits at ───── */

test('pieces drawn with no chairs: storage, counters, a table and an armchair are placed; lockers are listed and left out', () => {
  const locker = { name: 'L1', ents: [rect('0', 0, 0, 0.4, 0.45), line('0', 0, 0, 0.4, 0.45), line('0', 0, 0.45, 0.4, 0)] };
  const seater = { name: 'single seater', ents: [rect('0', 0, 0, 1.2, 0.95), line('0', 0.15, 0.15, 1.05, 0.15)] };
  const { furniture: { items, report } } = office([
    ...[0, 1, 2, 3, 4, 5].map(k => insert(F, 'L1', 1 + k * 0.4, 0.02)),                   // six crossed boxes in a row along the bottom wall
    rect(F, 5, 0.02, 7.4, 0.42),                                                          // long and shallow, against the wall
    rect(F, 13, 0.02, 14.8, 0.67),                                                        // deeper, against the wall
    rect(F, 13, 4, 14.5, 4.65), rect(F, 14.55, 4, 15.2, 4.65),                            // two units in a line in the open
    rect(F, 16, 8, 17.2, 8.8),                                                            // alone in the open
    rect(F, 3, 8, 3.45, 8.45),                                                            // a small square: it could be anything
    insert(F, 'single seater', 5, 5),
  ], [CHAIR, locker, seater]);
  assert.equal(report.chairsDrawn, 0, 'a box with a cross through it is not a chair');
  const of = (k: string) => report.boq.filter(l => l.kind === k).map(l => `${l.qty} × ${l.w}×${l.d} ${JSON.stringify(l.placed)}`);
  assert.deepEqual(of('tall'), ['6 × 450×400 {}'], 'the lockers are counted, and nothing is placed for them');
  assert.deepEqual(of('storage'), ['1 × 2400×400 {"lhs-1200":2}']);
  assert.deepEqual(of('counter').sort(), ['1 × 1500×650 {"cad-counter-1500x650":1}', '1 × 1800×650 {"cad-counter-1800x650":1}', '1 × 650×650 {"cad-counter-650x650":1}']);
  assert.deepEqual(of('table'), ['1 × 1200×800 {"cad-table-1200x800":1}']);
  assert.deepEqual(of('sofa'), ['1 × 1200×950 {"zara-1":1}']);
  assert.deepEqual(of('other'), ['1 × 450×450 {}']);
  assert.equal(items.length, 2 + 3 + 1 + 1);
  assert.equal(report.skipped, 1, 'only the small square is a piece we could not name');
  // a counter is a piece at its drawn size, priced on request, with a name for the quotation
  const p = cadProduct('cad-counter-1800x650')!;
  assert.equal(p.name, 'Counter, 1800 × 650 mm'); assert.equal(p.price, null); near(p.w, 1.8); near(p.d, 0.65); near(p.h, 0.9);
  for (const l of report.boq) assert.ok(BOQ_KINDS[l.kind], l.kind);
  const lockers = report.boq.find(l => l.kind === 'tall')!;
  assert.equal(boqPlaced(lockers), 'Not placed'); assert.match(boqNote(lockers), /left out on purpose/i);
  assert.equal(boqTotals({ file: 'f.dxf', lines: report.boq, blocks: [] }).unknown, 1);
});

/* ───── the client's ground floor ───── */

const SAMPLES = new URL('../samples/', import.meta.url);
test('base drawing D: glass, columns, stairs and counters on a real ground floor; its lockers are not chairs', { skip: existsSync(new URL('base-d.dwg', SAMPLES)) ? false : 'base drawings not present' }, async () => {
  const cad = openCad(await dwgToDxf(new Uint8Array(readFileSync(new URL('base-d.dwg', SAMPLES))))); cad.plans = plansToOffer(cad.plans);
  const { a, toPlan } = planOf(cad), { furniture, labels } = readPlanContents(cad, a, catalog, toPlan), got = readRoomsOrShell(cad, a, toPlan, drawnAt(furniture))!;
  const plan = withGlass(typeByFurniture(nameRooms(regularize(got.plan, 0.18, false), labels), furniture.report.boq), readGlass(cad, a, toPlan));
  const names = (re: RegExp) => plan.rooms.filter(r => re.test(r.name)).length;
  assert.equal(names(/^Stairs/), 2); assert.equal(names(/^Shaft/), 2); assert.equal(names(/^Café/), 1); assert.equal(names(/^Training room/), 1); assert.equal(names(/^Store room/) >= 2, true);
  assert.ok(plan.columns!.length >= 60, `${plan.columns!.length} columns`);
  const segs = deriveWalls(plan), windows = segs.reduce((t, s) => t + s.ops.filter(o => o.kind === 'window').length, 0);
  assert.ok(windows >= 50, `${windows} windows`); assert.equal(windows, plan.openings.filter(o => o.kind === 'window').length);
  assert.ok(segs.filter(s => s.kind === 'glass').length >= 10, 'the glass rooms have glass partitions');
  const { report, items } = furniture, count = (sku: string) => items.filter(i => i.sku === sku).length;
  assert.equal(report.chairsPlaced, report.chairsDrawn); assert.ok(report.chairsDrawn >= 250 && report.chairsDrawn <= 270, `${report.chairsDrawn} chairs: the lockers are not chairs`);
  assert.equal(count('zara-1'), 3); assert.equal(count('fhs-800'), 0, 'lockers are left out, not furnished');
  assert.equal(report.boq.filter(l => l.kind === 'tall').reduce((t, l) => t + l.qty, 0), 51);
  assert.ok(items.filter(i => i.sku.startsWith('cad-counter-')).length >= 20);
  assert.ok(report.skipped <= 10, // four of them are the turnstiles at the entrance
    `${report.skipped} pieces left out`);
});
