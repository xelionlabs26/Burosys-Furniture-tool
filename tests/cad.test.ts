import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PRODUCT, PRODUCTS, cadProduct } from '../src/catalog/products.ts';
import { cleanText, decodeDxf, dwgVersion, isBinaryDxf, parseDxf } from '../src/ingest/cad/dxf.ts';
import { dwgToDxf } from '../src/ingest/cad/dwg.ts';
import { blockBox, boxOf, declaredUnit, flatten } from '../src/ingest/cad/geom.ts';
import { blockCounts } from '../src/ingest/cad/furniture.ts';
import { boqByRoom, boqCsv, boqNote, boqTotals } from '../src/quote/boq.ts';
import { openCad, readPlanContents, readRooms, type CadDrawing, type CatalogItem } from '../src/ingest/cad/index.ts';
import { obb, overlap, wallBox } from '../src/model/obb.ts';
import { clearOfWalls, keepInRooms, regularize } from '../src/model/planTools.ts';
import { deriveWalls, solidRuns } from '../src/model/walls.ts';
import { nameRooms, parseLabel } from '../src/ingest/cad/labels.ts';
import { arc, binary, circle, dxf, insert, line, poly, rect, text } from './helpers/dxf.ts';

const near = (a: number, b: number, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const catalog = PRODUCTS.filter(p => !p.hidden) as CatalogItem[];
/** plan metres: x right, z down, from the plan's top-left corner */
const planOf = (cad: CadDrawing, n = 0) => { const a = cad.plans[n]; return { a, toPlan: (x: number, y: number): [number, number] => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit] }; };

/* ───── the reader ───── */

test('a block reference applies base point, scale, rotation and mirroring', () => {
  // the block's line work sits far from its base point, as in real drawings
  const blocks = [{ name: 'B', base: [100, 50] as [number, number], ents: [rect('0', 101, 50, 103, 51)] }];
  const at = (o: Parameters<typeof insert>[4]) => boxOf(flatten(parseDxf(dxf({ blocks, ents: [insert('L', 'B', 10, 20, o)] }))).leaves[0].pts);
  let b = at({});
  near(b.x0, 11); near(b.y0, 20); near(b.x1, 13); near(b.y1, 21);
  b = at({ sx: 2, sy: 3 });
  near(b.x0, 12); near(b.x1, 16); near(b.y1, 23);
  b = at({ rot: 90 });
  near(b.x0, 9); near(b.x1, 10); near(b.y0, 21); near(b.y1, 23);
  b = at({ sx: -1 });
  near(b.x0, 7); near(b.x1, 9);
  // a flipped normal mirrors the whole reference about the y axis
  b = at({ flip: true });
  near(b.x0, -13); near(b.x1, -11);
});

test('line work inside a block takes the layer of the reference when it is on layer 0', () => {
  const f = flatten(parseDxf(dxf({ blocks: [{ name: 'B', ents: [line('0', 0, 0, 1, 0), line('OWN', 0, 1, 1, 1)] }], ents: [insert('A-FURN', 'B', 0, 0)] })));
  assert.deepEqual(f.leaves.map(l => l.layer), ['A-FURN', 'OWN']);
  assert.equal(f.refs.length, 1);
  assert.equal(f.refs[0].name, 'B');
});

test('an array of blocks and a group of blocks are opened up', () => {
  const blocks = [
    { name: 'CH', ents: [rect('0', 0, 0, 0.5, 0.5)] },
    { name: 'GROUP', ents: [insert('0', 'CH', 0, 0), insert('0', 'CH', 2, 0)] },
  ];
  const grid = flatten(parseDxf(dxf({ blocks, ents: [insert('F', 'CH', 0, 0, { cols: 3, dc: 1, rows: 2, dr: 4 })] })));
  assert.equal(grid.refs.length, 6);
  near(Math.max(...grid.leaves.map(l => boxOf(l.pts).x1)), 2.5); near(Math.max(...grid.leaves.map(l => boxOf(l.pts).y1)), 4.5);
  // a block that only holds other blocks is a group: its two chairs are counted, the group is not
  const group = flatten(parseDxf(dxf({ blocks, ents: [insert('F', 'GROUP', 10, 0)] })));
  assert.deepEqual(group.refs.map(r => r.name), ['CH', 'CH']);
  assert.deepEqual(group.refs.map(r => r.path), [['GROUP'], ['GROUP']]);
  near(boxOf(group.leaves[1].pts).x0, 12);
});

test('frozen layers and paper space are left out', () => {
  const f = flatten(parseDxf(dxf({ layers: { HIDDEN: 1, SHOWN: 0 }, ents: [line('HIDDEN', 0, 0, 1, 1), line('SHOWN', 0, 0, 2, 2), line('SHOWN', 0, 0, 3, 3, { paper: true })] })));
  assert.equal(f.leaves.length, 1);
  near(f.leaves[0].pts[1][0], 2);
});

test('a bulge is drawn as an arc, and a block is measured by its real curve', () => {
  // a half circle from (0,0) to (2,0): the curve reaches y = −1 (bulge 1 turns left of the chord)
  const m = parseDxf(dxf({ blocks: [{ name: 'D', ents: [poly('0', [[0, 0, 1], [2, 0]], false)] }], ents: [insert('L', 'D', 0, 0)] }));
  const b = blockBox(m, 'D')!;
  near(b.x0, 0); near(b.x1, 2); near(Math.max(Math.abs(b.y0), Math.abs(b.y1)), 1, 0.02);
});

test('units come from the header; the display format is the fallback', () => {
  assert.equal(declaredUnit(parseDxf(dxf({ header: { $INSUNITS: 1 }, ents: [] })))!.m, 0.0254);
  assert.equal(declaredUnit(parseDxf(dxf({ header: { $INSUNITS: 4 }, ents: [] })))!.m, 0.001);
  assert.deepEqual(declaredUnit(parseDxf(dxf({ header: { $INSUNITS: 0, $LUNITS: 4 }, ents: [] }))), { m: 0.0254, from: 'lunits' });
  assert.equal(declaredUnit(parseDxf(dxf({ ents: [] }))), null);
  // no units at all: a plan 30,000 wide can only be millimetres
  const cad = openCad(dxf({ ents: [rect('W', 0, 0, 30000, 20000), rect('W', 200, 200, 29800, 19800), line('W', 15000, 200, 15000, 19800)] }));
  assert.equal(cad.unitFrom, 'guess');
  assert.equal(cad.unit, 0.001);
});

test('text codes are stripped and old files are read in their code page', () => {
  assert.equal(cleanText('{\\fArial|b0;GCO WORKSTATION}\\P24\'-7" x 21\'-8"\\P(486 SQ.FT)'), 'GCO WORKSTATION\n24\'-7" x 21\'-8"\n(486 SQ.FT)');
  assert.equal(cleanText('PANTRY^J104 SQ.FT'), 'PANTRY\n104 SQ.FT');
  // 0x92 is a curly apostrophe in Windows-1252 and not valid UTF-8
  const bytes = new Uint8Array([...new TextEncoder().encode('9\n$ACADVER\n1\nAC1018\n1\nMD'), 0x92, 0x53]);
  assert.ok(decodeDxf(bytes).endsWith('MD’S'));
});

test('two plans in one file are found; stray line work far away is ignored', () => {
  const plan = (x: number, y: number) => [rect('W', x, y, x + 28, y + 17), rect('W', x + 0.2, y + 0.2, x + 27.8, y + 16.8), ...Array.from({ length: 12 }, (_, i) => line('W', x + 2 + i * 2, y, x + 2 + i * 2, y + 17)), ...Array.from({ length: 8 }, (_, i) => line('W', x, y + 2 + i * 2, x + 28, y + 2 + i * 2))];
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, ents: [...plan(0, 20), ...plan(0, 0), line('W', 900, 400, 1700, 800), rect('W', 1500, 700, 1501, 701)] }));
  assert.equal(cad.plans.length, 2);
  for (const p of cad.plans) { near(p.x1 - p.x0, 28, 0.01); near(p.y1 - p.y0, 17, 0.01); }
  assert.deepEqual(cad.plans.map(p => Math.round(p.y0)).sort((a, b) => a - b), [0, 20]);
});

/* ───── furniture ───── */

const F = 'A-INT-FURN', W = 'A-WALL';
/** a chair facing +y in its own frame (back rest on the −y side), drawn 10 units from its block's base point */
const CHAIR = { name: 'CH1', ents: [rect('0', 9.75, 9.75, 10.25, 10.25), line('0', 9.75, 9.7, 10.25, 9.7)] };
/** place that chair with its centre at (x, y), turned `rot` degrees */
const ch = (x: number, y: number, rot = 0, name = 'CH1') => { const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); return insert(F, name, x - (10 * c - 10 * s), y - (10 * s + 10 * c), { rot }); };
/** a 20 × 12 m office: a wall with a door at x = 12 splits it in two */
const SHELL = [
  rect(W, 0, 0, 20, 12), rect(W, -0.2, -0.2, 20.2, 12.2),
  line(W, 12, 0, 12, 5), line(W, 12, 5.9, 12, 12), line(W, 12.1, 0, 12.1, 5), line(W, 12.1, 5.9, 12.1, 12), arc('A-DOOR', 12, 5, 0.9, 0, 90),
];
const office = (ents: string[], blocks = [CHAIR]) => {
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, blocks, ents: [...SHELL, ...ents] })), { a, toPlan } = planOf(cad);
  return { cad, a, toPlan, ...readPlanContents(cad, a, catalog, toPlan) };
};
const skus = (items: { sku: string }[]) => items.map(i => i.sku).sort();

test('a desk with people on one side becomes a workstation row facing them', () => {
  // desk 2.4 × 0.6 m; two people on its upper side (plan: the side nearer the top of the drawing)
  const { furniture: { items, report } } = office([rect(F, 1, 1, 3.4, 1.6), ch(1.6, 1.95, 180), ch(2.8, 1.95, 180)]);
  assert.deepEqual(skus(items), ['echo', 'echo', 'flexi-linear-2']);
  const desk = items.find(i => i.sku === 'flexi-linear-2')!, chairs = items.filter(i => i.sku === 'echo');
  near(desk.x, 2.4); near(desk.z, 10.9);
  // the seat side is the product's +z; turned half round, it points up the drawing (−z)
  near(Math.abs(desk.r), Math.PI);
  for (const c of chairs) { assert.ok(c.z < desk.z, 'chairs sit on the side they were drawn'); near(c.r, 0); }
  // chairs go to the product's own seat places, not where they were drawn
  const slots = PRODUCT['flexi-linear-2'].slots!;
  assert.deepEqual(chairs.map(c => +(c.x - desk.x).toFixed(2)).sort(), slots.map(s => +(-s[0]).toFixed(2)).sort());
  assert.equal(report.chairsDrawn, 2); assert.equal(report.chairsPlaced, 2); assert.equal(report.shortRows.length, 0);
});

test('a deep desk with people on both sides becomes a sharing workstation', () => {
  const { furniture: { items } } = office([rect(F, 5, 3, 7.4, 4.2), ch(5.6, 4.55, 180), ch(6.8, 4.55, 180), ch(5.6, 2.65, 0), ch(6.8, 2.65, 0)]);
  assert.deepEqual(skus(items), ['echo', 'echo', 'echo', 'echo', 'flexi-sharing-4']);
  const desk = items.find(i => i.sku === 'flexi-sharing-4')!, chairs = items.filter(i => i.sku === 'echo');
  near(desk.x, 6.4); near(desk.z, 8.6);
  assert.equal(chairs.filter(c => c.z < desk.z).length, 2);
  // every chair faces the desk
  for (const c of chairs) near(Math.cos(c.r), c.z < desk.z ? 1 : -1);
});

test('two rows drawn back to back are one sharing workstation', () => {
  const { furniture: { items } } = office([rect(F, 5, 3, 7.4, 3.6), rect(F, 5, 3.6, 7.4, 4.2), ch(5.6, 4.55, 180), ch(6.8, 4.55, 180), ch(5.6, 2.65, 0), ch(6.8, 2.65, 0)]);
  assert.deepEqual(skus(items), ['echo', 'echo', 'echo', 'echo', 'flexi-sharing-4']);
});

test('a row drawn tighter than our sizes keeps every seat, on a desk at the drawn size', () => {
  // three people on 2.4 m (0.8 m each): FLEXI at 1200 mm a person seats two, so the drawn desk is kept with all three
  const { furniture: { items, report } } = office([rect(F, 1, 6, 3.4, 6.6), ch(1.4, 6.95, 180), ch(2.2, 6.95, 180), ch(3.0, 6.95, 180)]);
  assert.deepEqual(skus(items), ['cad-desk-2400x600', 'echo', 'echo', 'echo']);
  assert.deepEqual(report.shortRows, []);
  assert.equal(report.tight, 1); assert.equal(report.planning, 1);
  assert.equal(report.chairsDrawn, 3); assert.equal(report.chairsPlaced, 3);
  // the chairs stay where they were drawn, facing the desk
  const desk = items.find(i => i.sku.startsWith('cad-desk'))!;
  for (const c of items.filter(i => i.sku === 'echo')) { assert.ok(c.z < desk.z); near(Math.cos(c.r), 1); }
  // the other choice is kept for the review panel: one FLEXI 2-user desk, with its two places taken
  const { alts } = office([rect(F, 1, 6, 3.4, 6.6), ch(1.4, 6.95, 180), ch(2.2, 6.95, 180), ch(3.0, 6.95, 180)]).furniture;
  assert.equal(report.chosen[desk.src!], 'drawn');
  assert.deepEqual(skus(alts[desk.src!].flexi!), ['echo', 'echo', 'flexi-linear-2']);
  assert.deepEqual(skus(alts[desk.src!].drawn!), skus(items));
  const flexi = alts[desk.src!].flexi!.find(i => i.sku === 'flexi-linear-2')!;
  near(flexi.x, desk.x); near(flexi.z, desk.z); near(flexi.r, desk.r);
});

test('each placed piece knows the drawn piece it was placed for', () => {
  const { furniture: { items, report, alts } } = office([rect(F, 1, 1, 3.4, 1.6), ch(1.6, 1.95, 180), ch(2.8, 1.95, 180), ch(10, 5, 0)]);
  const desk = items.find(i => i.sku === 'flexi-linear-2')!, chairs = items.filter(i => i.sku === 'echo');
  assert.match(desk.src!, /^d\d+$/);
  // the row's two chairs share its name; the chair standing alone has its own
  assert.equal(chairs.filter(c => c.src === desk.src).length, 2);
  const alone = chairs.find(c => c.src !== desk.src)!;
  assert.match(alone.src!, /^c\d+$/);
  // the bill of quantities names them in the same order as where they stand
  assert.deepEqual(report.boq.find(l => l.kind === 'run')!.ids, [desk.src]);
  assert.ok(report.boq.find(l => l.kind === 'chair')!.ids!.includes(alone.src!));
  // a row FLEXI seats can also be shown at its drawn size
  assert.equal(report.chosen[desk.src!], 'flexi');
  assert.deepEqual(skus(alts[desk.src!].drawn!), ['cad-desk-2400x600', 'echo', 'echo']);
});

test('a sharing desk drawn tighter than our sizes keeps every seat too', () => {
  // eight people round 3.55 × 1.2 m: one FLEXI sharing module seats four
  const { furniture: { items, report } } = office([rect(F, 5, 3, 8.55, 4.2), ...[5.45, 6.35, 7.25, 8.1].flatMap(x => [ch(x, 4.55, 180), ch(x, 2.65, 0)])]);
  assert.deepEqual(skus(items), ['cad-table-3550x1200', ...Array(8).fill('echo')]);
  assert.equal(report.tight, 1); assert.equal(report.chairsPlaced, 8);
  const src = items[0].src!;
  assert.equal(report.chosen[src], 'drawn');
  assert.deepEqual(skus(office([rect(F, 5, 3, 8.55, 4.2), ...[5.45, 6.35, 7.25, 8.1].flatMap(x => [ch(x, 4.55, 180), ch(x, 2.65, 0)])]).furniture.alts[src].flexi!), ['echo', 'echo', 'echo', 'echo', 'flexi-sharing-4']);
});

test('a row at our spacing with an odd person a side gets FLEXI and one end piece at the drawn size', () => {
  // five a side on 6 × 1.2 m, 1.2 m a person: FLEXI sharing comes two a side, so two of them and a 1.2 m end table
  const xs = [5.6, 6.8, 8.0, 9.2, 10.4], shared = office([rect(F, 5, 3, 11, 4.2), ...xs.flatMap(x => [ch(x, 4.55, 180), ch(x, 2.65, 0)])]).furniture;
  assert.deepEqual(skus(shared.items), ['cad-table-1200x1200', ...Array(10).fill('echo'), 'flexi-sharing-4', 'flexi-sharing-4']);
  assert.equal(shared.report.tight, 0); assert.equal(shared.report.chairsPlaced, 10); assert.equal(shared.report.shortRows.length, 0);
  // the three pieces stand end to end along the row, the end table last
  const desks = shared.items.filter(i => i.sku !== 'echo').sort((p, q) => p.x - q.x), end = desks.find(i => i.sku.startsWith('cad-'))!;
  assert.ok(end === desks[0] || end === desks[2]);
  assert.deepEqual([desks[1].x - desks[0].x, desks[2].x - desks[1].x].map(v => Math.round(v * 100)).sort(), [180, 240]);
  for (const i of desks) near(i.z, desks[0].z);
  // two people sit at the end table, where they are drawn; the other eight at FLEXI's places
  assert.equal(shared.items.filter(i => i.sku === 'echo' && Math.abs(i.x - end.x) <= 0.6).length, 2);
  // every piece of the row is one drawn piece, and the review panel can show the whole row as drawn instead
  const src = end.src!;
  assert.ok(shared.items.every(i => i.src === src)); assert.equal(shared.report.chosen[src], 'flexi');
  assert.deepEqual(skus(shared.alts[src].drawn!), ['cad-table-6000x1200', ...Array(10).fill('echo')]);
  const l = shared.report.boq.find(q => q.kind === 'sharing')!;
  assert.deepEqual(l.placed, { 'flexi-sharing-4': 2, 'cad-table-1200x1200': 1 }); assert.equal(l.seats, 10);
  assert.equal(boqNote(l), 'Our workstations, and one end piece at the drawn size for the odd seat. Burosys will suggest the closest model for it.');
  // five in a row along one side of 6 × 0.6 m: two FLEXI desks of two and a 1.2 m end desk
  const row = office([rect(F, 5, 3, 11, 3.6), ...xs.map(x => ch(x, 3.95, 180))]).furniture;
  assert.deepEqual(skus(row.items), ['cad-desk-1200x600', ...Array(5).fill('echo'), 'flexi-linear-2', 'flexi-linear-2']);
  assert.equal(row.report.tight, 0); assert.equal(row.report.chairsPlaced, 5);
  // three a side on 3.6 m: one FLEXI and the end table
  const six = office([rect(F, 5, 3, 8.6, 4.2), ...xs.slice(0, 3).flatMap(x => [ch(x, 4.55, 180), ch(x, 2.65, 0)])]).furniture;
  assert.deepEqual(skus(six.items), ['cad-table-1200x1200', ...Array(6).fill('echo'), 'flexi-sharing-4']);
});

test('a short row drawn for two still gets FLEXI at its real size, not a planning piece', () => {
  // 1.8 m for two people (0.9 m each); FLEXI is 1200 mm per user, so its 2.4 m module is placed
  const { furniture: { items, report } } = office([rect(F, 1, 6, 2.8, 6.6), ch(1.45, 6.95, 180), ch(2.35, 6.95, 180), rect(F, 5, 3, 6.85, 4.2), ch(5.45, 4.55, 180), ch(6.4, 4.55, 180), ch(5.45, 2.65, 0), ch(6.4, 2.65, 0)]);
  assert.deepEqual(skus(items), ['echo', 'echo', 'echo', 'echo', 'echo', 'echo', 'flexi-linear-2', 'flexi-sharing-4']);
  assert.equal(report.planning, 0); assert.equal(report.chairsPlaced, 6); assert.equal(report.shortRows.length, 0);
});

test('one person at a short desk is not given a two-person workstation', () => {
  const { furniture: { items } } = office([rect(F, 1, 6, 2.2, 6.6), ch(1.6, 6.95, 180)]);
  assert.ok(!items.some(i => i.sku.startsWith('flexi')), JSON.stringify(skus(items)));
});

test('a long row is filled with several workstations end to end', () => {
  const { furniture: { items } } = office([rect(F, 1, 1, 8.2, 1.6), ...[1.6, 2.8, 4.0, 5.2, 6.4, 7.6].map(x => ch(x, 1.95, 180))]);
  const desks = items.filter(i => i.sku === 'flexi-linear-2').sort((a, b) => a.x - b.x);
  assert.equal(desks.length, 3);
  near(desks[1].x - desks[0].x, PRODUCT['flexi-linear-2'].w, 0.02);
  near((desks[0].x + desks[2].x) / 2, 0.2 + 4.6, 0.02); // centred on the drawn desk
  assert.equal(items.filter(i => i.sku === 'echo').length, 6);
});

test('a table of a size we do not make is kept at the drawn size as a planning piece', () => {
  const { furniture: { items, report } } = office([circle(F, 15, 3, 0.6), ch(15, 3.95, 180), ch(15, 2.05, 0), ch(15.95, 3, 90), ch(14.05, 3, -90)]);
  assert.deepEqual(skus(items), ['cad-round-1200', 'echo', 'echo', 'echo', 'echo']);
  assert.equal(report.planning, 1);
  const p = cadProduct('cad-round-1200')!;
  assert.equal(p.hidden, true); assert.equal(p.price, null); near(p.w, 1.2); assert.equal(p.round, true);
  // its chairs stay where they were drawn, facing the table
  const table = items[0], chairs = items.filter(i => i.sku === 'echo');
  for (const c of chairs) { near(Math.hypot(c.x - table.x, c.z - table.z), 0.95, 0.06); near(Math.sin(c.r) * (table.x - c.x) + Math.cos(c.r) * (table.z - c.z), Math.hypot(c.x - table.x, c.z - table.z), 0.02); }
});

test('planning pieces carry their size in the code', () => {
  const t = cadProduct('cad-table-3200x1220')!;
  near(t.w, 3.2); near(t.d, 1.22); assert.equal(t.cat, 'tables'); assert.equal(t.surface, true);
  const s = cadProduct('cad-store-910x430-low')!;
  near(s.w, 0.91); near(s.d, 0.43); assert.equal(s.cat, 'storage'); assert.ok(s.h < 1.3);
  assert.ok(cadProduct('cad-store-910x430-full')!.h > 1.8);
  assert.equal(cadProduct('cad-sofa-1x1'), null);
  assert.equal(cadProduct('flexi-linear-2'), PRODUCT['flexi-linear-2'], 'a catalogue product is returned as it is');
  assert.ok(!PRODUCTS.filter(p => !p.hidden).some(p => p.sku.startsWith('cad-')), 'planning pieces stay out of the catalogue');
});

test('a note names a chairless rectangle as storage, standing with its back to the wall', () => {
  const { furniture: { items } } = office([rect(F, 14, 11.5, 15.2, 11.95), text('A-INT-FURN-TEXT', 14.2, 11.2, 'LOW HT CABINET')]);
  assert.deepEqual(skus(items), ['lhs-1200']);
  near(items[0].x, 14.8); near(items[0].z, 0.475, 0.02);
  near(Math.cos(items[0].r), 1); // front (+z) points into the room, away from the top wall
});

test('chair-sized blocks in a washroom are fittings, not chairs', () => {
  const wc = { name: 'FIX1', ents: [rect('0', 9.8, 9.7, 10.2, 10.3)] };
  const { furniture: { items, report } } = office([text('A-ANNO-TEXT', 16, 9, 'STAFF WASHROOM'), ch(15, 9, 0, 'FIX1'), ch(16, 9, 0, 'FIX1'), ch(17, 9, 0, 'FIX1')], [CHAIR, wc]);
  assert.equal(items.length, 0);
  assert.equal(report.chairsDrawn, 0);
});

test('furniture on other layers and tiny shapes are ignored', () => {
  const { furniture: { items } } = office([rect('A-CLNG', 1, 1, 3.4, 1.6), rect(F, 5, 5, 5.46, 5.03), rect('A-FURN-HATCH', 8, 8, 9, 9)]);
  assert.equal(items.length, 0);
});

/* ───── rooms and labels ───── */

test('rooms and doors are read from the wall lines', () => {
  const { cad, a, toPlan } = office([]);
  const plan = readRooms(cad, a, toPlan)!;
  assert.equal(plan.rooms.length, 2);
  const [left, right] = [...plan.rooms].sort((p, q) => p.rects[0][0] - q.rects[0][0]);
  near(left.rects[0][0], 0.2, 0.06); near(left.rects[0][2], 12.2, 0.06); near(left.rects[0][1], 0.2, 0.06); near(left.rects[0][3], 12.2, 0.06);
  near(right.rects[0][0], 12.3, 0.06); near(right.rects[0][2], 20.2, 0.06);
  assert.equal(plan.openings.length, 1);
  const d = plan.openings[0];
  assert.equal(d.kind, 'door'); assert.equal(d.hz, false);
  near(d.c, 12.2, 0.06); near(d.u, 12.2 - 5.45, 0.06); near(d.w, 0.9, 0.02);
});

test('windows and entrances in the outer wall do not drain the floor', () => {
  // the same office, but its outer wall is drawn with a 1.2 m window gap and a 1 m entrance left open
  const wall = (x0: number, y0: number, x1: number, y1: number) => [line(W, x0, y0, x1, y1), ...(x0 === x1 ? [line(W, x0 + (x0 < 10 ? -0.2 : 0.2), y0, x0 + (x0 < 10 ? -0.2 : 0.2), y1)] : [line(W, x0, y0 + (y0 < 6 ? -0.2 : 0.2), x1, y1 + (y0 < 6 ? -0.2 : 0.2))])];
  const ents = [
    ...wall(0, 0, 4, 0), ...wall(5.2, 0, 20, 0), ...wall(0, 12, 15, 12), ...wall(16, 12, 20, 12), ...wall(0, 0, 0, 12), ...wall(20, 0, 20, 12),
    line(W, 12, 0, 12, 5), line(W, 12, 5.9, 12, 12), line(W, 12.1, 0, 12.1, 5), line(W, 12.1, 5.9, 12.1, 12), arc('A-DOOR', 12, 5, 0.9, 0, 90),
  ];
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, ents })), { a, toPlan } = planOf(cad);
  const plan = readRooms(cad, a, toPlan)!;
  assert.equal(plan.rooms.length, 2);
  const area = plan.rooms.reduce((s, r) => s + r.rects.reduce((t, q) => t + (q[2] - q[0]) * (q[3] - q[1]), 0), 0);
  near(area, 20 * 12 - 0.1 * 12, 6);
});

test('a small space with a door is a room (a toilet cubicle); the same space with no door is a closed service area', () => {
  const { cad, a, toPlan } = office([
    // a cubicle 1.1 m by 1.5 m in the top right corner, with a 0.7 m door in its lower wall
    line(W, 18.9, 10.5, 18.9, 12), line(W, 18.9, 10.5, 19.1, 10.5), line(W, 19.8, 10.5, 20, 10.5), arc('A-DOOR', 19.1, 10.5, 0.7, 0, 90),
    // a closed box with no door in the bottom right corner, 1.5 m by 2 m, crossed out as a shaft is drawn
    line(W, 18.5, 0, 18.5, 2), line(W, 18.5, 2, 20, 2), line(W, 18.5, 0, 20, 2), line(W, 18.5, 2, 20, 0),
  ]);
  const plan = readRooms(cad, a, toPlan)!;
  assert.equal(plan.rooms.length, 4);
  const size = (r: typeof plan.rooms[number]) => r.rects.reduce((t, q) => t + (q[2] - q[0]) * (q[3] - q[1]), 0);
  const at = (x: number, y: number) => { const [px, pz] = toPlan(x, y); return plan.rooms.find(r => r.rects.some(q => px > q[0] && px < q[2] && pz > q[1] && pz < q[3])); };
  const cubicle = at(19.45, 11.25)!, shaft = at(19.25, 1)!;
  near(size(cubicle), 1.1 * 1.5, 0.2); assert.match(cubicle.name, /^Room/);
  near(cubicle.rects[0][0], 19.1, 0.06); near(cubicle.rects[0][1], 0.2, 0.06);
  assert.equal(shaft.name, 'Service area'); assert.equal(shaft.type, 'utility');
  near(size(shaft), 1.5 * 2, 0.5);
  assert.equal(plan.openings.length, 2);
});

test('a solid block that stands outside the office (a stair core) is not made part of the floor', () => {
  // stairs drawn as treads 0.25 m apart, in a 4 m by 3 m box against the outside of the bottom wall
  const treads: string[] = []; for (let x = 8.25; x < 12; x += 0.25) treads.push(line(W, x, -3.2, x, -0.2));
  const { cad, a, toPlan } = office([line(W, 8, -3.2, 8, -0.2), line(W, 12, -3.2, 12, -0.2), line(W, 8, -3.2, 12, -3.2), ...treads]);
  const plan = readRooms(cad, a, toPlan)!;
  assert.equal(plan.rooms.length, 2);
  // the same block inside the office, with floor on three sides, is a service area
  const inside = office([line(W, 4, 8, 4, 12), line(W, 8, 8, 8, 12), line(W, 4, 8, 8, 8), ...treads.map((_, n) => line(W, 4.25 + n * 0.25, 8, 4.25 + n * 0.25, 12))]);
  const plan2 = readRooms(inside.cad, inside.a, inside.toPlan)!;
  assert.deepEqual(plan2.rooms.map(r => r.name).sort(), ['Room 1', 'Room 2', 'Service area']);
});

test('a drawing whose walls do not enclose rooms is not trusted', () => {
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, ents: [line(W, 0, 0, 20, 0), line(W, 0, 0, 0, 12), line(W, 6, 0, 6, 5), line(W, 0, 6, 9, 6), line(W, 12, 2, 18, 2)] })), { a, toPlan } = planOf(cad);
  assert.equal(readRooms(cad, a, toPlan), null);
});

test('room labels give names, types and head counts', () => {
  assert.deepEqual(parseLabel('GCO WORKSTATION\n27 PEOPLE\n24\'-7" x 21\'-8"\n(486 SQ.FT)'), { name: 'Gco Workstation', type: 'open', seats: 27 });
  assert.deepEqual(parseLabel('WORKSTATION (22 PEOPLE)\n745 SQ.FT'), { name: 'Workstation', type: 'open', seats: 22 });
  assert.deepEqual(parseLabel('BIG CONFERENCE ROOM\n20\'-10" x 9\'-0"'), { name: 'Big Conference Room', type: 'conference', seats: null });
  assert.equal(parseLabel("MD'S CABIN")!.type, 'cabin');
  assert.equal(parseLabel("MD'S CABIN")!.name, 'Md’s Cabin');
  for (const t of ['300mm', '1200 THK', 'FFL +150', 'R600', '300MM\nSUNK SLAB', '2400 MM']) assert.equal(parseLabel(t), null, `${t} is a dimension note, not a room name`);
  assert.equal(parseLabel('FEMALE STAFF WASHROOM')!.type, 'utility');
  for (const note of ['NORTH', 'UP', 'CUTOUT', 'LIFT-5', 'FROM GROUND', 'TO 33RD FLOOR', 'ENTRY', '12 PEOPLE']) assert.equal(parseLabel(note), null, note);
});

test('rooms are named after the labels inside them', () => {
  const { cad, a, toPlan, labels } = office([text('A-ANNO-TEXT', 6, 9, "WORKSTATION (7 PEOPLE)\\P39'-4\" x 39'-4\""), text('A-ANNO-TEXT', 3, 3, 'RECEPTION'), text('A-ANNO-TEXT', 16, 8, 'MEETING ROOM'), text('A-INT-FURN-TEXT', 16, 2, 'LOW HT CABINET')]);
  assert.ok(!labels.some(l => /cabinet/i.test(l.text)), 'furniture notes are not room labels');
  const plan = nameRooms(regularize(readRooms(cad, a, toPlan)!, 0.18, false), labels);
  const byName = Object.fromEntries(plan.rooms.map(r => [r.name, r.type]));
  // the label with a head count names an open floor that carries several labels
  assert.deepEqual(byName, { Workstation: 'open', 'Meeting Room': 'meeting' });
});

test('a piece drawn against a wall is moved the little way into its room', () => {
  const plan = { height: 2.9, rooms: [{ id: 'a', name: 'A', type: 'open' as const, rects: [[1, 1, 6, 5] as [number, number, number, number]] }], openings: [] };
  const out = keepInRooms([{ x: 3, z: 3 }, { x: 0.8, z: 3 }, { x: 6.2, z: 5.3 }, { x: 9, z: 3 }], plan);
  assert.deepEqual(out[0], { x: 3, z: 3 });
  near(out[1].x, 1.03); near(out[1].z, 3);
  near(out[2].x, 5.97); near(out[2].z, 4.97);
  assert.deepEqual(out[3], { x: 9, z: 3 }, 'a piece far outside is left alone');
});

/* ───── real drawings (kept out of the repository; skipped when there are none) ───── */

test('a binary DXF reads the same as the text one, in both the old and the new byte layout', () => {
  const src = dxf({ header: { $INSUNITS: 4, $LUNITS: 2 }, layers: { HIDDEN: 1 }, blocks: [CHAIR], ents: [...SHELL, rect(F, 1, 1, 3.4, 1.6), ch(1.6, 1.95, 180), insert(F, 'CH1', 3, 1, { cols: 3, dc: 1.5, flip: true }), circle(F, 15.25, 6.5, 0.6), text('A-TEXT', 4, 9, 'MEETING ROOM\\P12\' x 10\'')] });
  const want = parseDxf(src);
  assert.ok(want.entities.length > 10 && want.blocks.size === 1);
  for (const wide of [true, false]) {
    const bytes = binary(src, wide);
    assert.ok(isBinaryDxf(bytes));
    assert.deepEqual(parseDxf(bytes), want, wide ? 'two-byte group codes' : 'one-byte group codes');
  }
  // the bytes of a text DXF are read as text
  assert.deepEqual(parseDxf(new TextEncoder().encode(src)), want);
});

test('a DWG is recognised by how it starts, whatever the file is called', () => {
  const head = (s: string) => new Uint8Array([...new TextEncoder().encode(s), 0, 0, 0, 0, 0, 0]);
  assert.equal(dwgVersion(head('AC1032')), 'AC1032');
  assert.equal(dwgVersion(head('AC1015')), 'AC1015');
  assert.equal(dwgVersion(new TextEncoder().encode(dxf({ ents: SHELL }))), null);
  assert.equal(dwgVersion(binary(dxf({ ents: SHELL }))), null);
});

/** a DWG of a test drawing, written by the DWG library in the given version */
async function dwgOf(src: string | Uint8Array, version: string, off: string[] = []): Promise<Uint8Array> {
  const acad = await import('@node-projects/acad-ts');
  const doc = acad.DxfReader.readFromStream(typeof src === 'string' ? new TextEncoder().encode(src) : src, () => {});
  // our test drawings carry no style tables; a DWG needs the standard ones
  doc.createDefaults(); doc.updateCollections(true, true);
  for (const l of doc.layers ?? []) if (off.includes(l.name)) l.isOn = false;
  doc.header!.version = acad.ACadVersion[version as keyof typeof acad.ACadVersion];
  return acad.DwgWriter.writeToBuffer(doc, null, () => {});
}
/** what the import makes of a drawing: plan size, pieces and their places, labels, counts */
const digest = (src: string | Uint8Array, n = 0) => {
  const cad = openCad(src), { a, toPlan } = planOf(cad, n), r = readPlanContents(cad, a, catalog, toPlan);
  return {
    unit: cad.unit, size: [+((a.x1 - a.x0) * cad.unit).toFixed(2), +((a.y1 - a.y0) * cad.unit).toFixed(2)],
    items: r.furniture.items.map(i => `${i.sku} ${i.x.toFixed(2)} ${i.z.toFixed(2)} ${i.r.toFixed(2)}`).sort(),
    boq: r.furniture.report.boq, blocks: r.furniture.report.blocks, labels: r.labels.map(l => l.text).sort(),
  };
};

test('a DWG opens as the same drawing as its DXF: units, furniture, labels and counts', async () => {
  const src = dxf({ header: { $INSUNITS: 6 }, layers: { 'A-INT-FURN': 0, 'A-WALL': 0, 'A-DOOR': 0, 'A-TEXT': 0, HIDDEN: 1 }, blocks: [CHAIR], ents: [
    ...SHELL,
    rect(F, 1, 1, 3.4, 1.6), ch(1.6, 1.95, 180), ch(2.8, 1.95, 180),
    rect(F, 5, 3, 7.4, 4.2), ch(5.6, 4.55, 180), ch(6.8, 4.55, 180), ch(5.6, 2.65, 0), ch(6.8, 2.65, 0),
    circle(F, 15.25, 6.5, 0.6), ch(15.25, 7.45, 180), ch(15.25, 5.55, 0),
    insert('HIDDEN', 'CH1', -2, -2), text('A-TEXT', 14, 10, 'MEETING ROOM'),
  ] });
  const want = digest(src);
  assert.ok(want.items.length >= 9 && want.boq.length >= 4 && want.labels.length === 1, 'the test drawing has furniture and a label');
  for (const v of ['AC1015', 'AC1018', 'AC1027', 'AC1032']) {
    const dwg = await dwgOf(src, v);
    assert.equal(dwgVersion(dwg), v);
    assert.deepEqual(digest(await dwgToDxf(dwg)), want, v);
  }
});

test('the production build keeps class names, which the DWG reader needs', () => {
  // the library looks its DXF classes up by class name: a build that shortens names fails on every DWG ("X is not a DXF subclass")
  assert.match(readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8'), /keepNames:\s*true/);
});

test('a file that only looks like a DWG is refused, not read as an empty drawing', async () => {
  await assert.rejects(dwgToDxf(new Uint8Array([...new TextEncoder().encode('AC1032'), ...new Array(200).fill(0)])));
});

test('bill of quantities: each type drawn is one line, with its count and what was placed for it', () => {
  const { furniture: { items, report } } = office([
    // two equal rows of two people, one sharing desk of four, and a shape nobody sits at
    rect(F, 1, 1, 3.4, 1.6), ch(1.6, 1.95, 180), ch(2.8, 1.95, 180),
    rect(F, 1, 7, 3.4, 7.6), ch(1.6, 7.95, 180), ch(2.8, 7.95, 180),
    rect(F, 5, 3, 7.4, 4.2), ch(5.6, 4.55, 180), ch(6.8, 4.55, 180), ch(5.6, 2.65, 0), ch(6.8, 2.65, 0),
    rect(F, 14, 8, 14.45, 8.45),
  ]);
  // where each one stands is checked in the per-room test
  const of = (k: string) => report.boq.filter(l => l.kind === k).map(({ at: _, ids: __, ...l }) => l);
  assert.deepEqual(of('run'), [{ kind: 'run', w: 2400, d: 600, qty: 2, seats: 2, placed: { 'flexi-linear-2': 2 }, fit: 'match' }]);
  assert.deepEqual(of('sharing'), [{ kind: 'sharing', w: 2400, d: 1200, qty: 1, seats: 4, placed: { 'flexi-sharing-4': 1 }, fit: 'match' }]);
  assert.deepEqual(of('chair'), [{ kind: 'chair', w: 500, d: 550, block: 'CH1', qty: 8, seats: 1, placed: { echo: 8 }, fit: 'match' }]);
  assert.deepEqual(of('other'), [{ kind: 'other', w: 450, d: 450, qty: 1, seats: 0, placed: {}, fit: 'none' }]);
  assert.deepEqual(report.boq.map(l => l.kind), ['run', 'sharing', 'chair', 'other'], 'desks first, chairs after, unknown shapes last');
  assert.deepEqual(report.blocks, [{ name: 'CH1', count: 8 }]);
  // the lines add up to what was placed
  const boq = { file: 'office.dxf', lines: report.boq, blocks: report.blocks }, t = boqTotals(boq);
  assert.deepEqual({ pieces: t.pieces, chairs: t.chairs, seatsPlaced: t.seatsPlaced, unknown: t.unknown }, { pieces: 3, chairs: 8, seatsPlaced: 8, unknown: 1 });
  assert.equal(t.products.reduce((a, p) => a + p.qty, 0), items.length);
  const csv = boqCsv(boq).split('\r\n');
  const row = (start: string) => csv.find(l => l.startsWith(start)) ?? '';
  assert.ok(row('"Workstation row, people on one side",,2400,600,2,2,').includes('2 × ' + PRODUCT['flexi-linear-2'].name));
  assert.ok(row('Chair,CH1,500,550,8,,').includes('8 × ' + PRODUCT.echo.name));
  assert.ok(csv.includes('CH1,,,,8'), 'the block count is in the file too');
});

test('bill of quantities: a piece nothing in the catalogue is close to is listed at its drawn size', () => {
  // a 3.2 × 1.2 m table with people all round it
  const { furniture: { report } } = office([rect(F, 4, 4, 7.2, 5.2), ch(4.6, 5.55, 180), ch(5.6, 5.55, 180), ch(6.6, 5.55, 180), ch(4.6, 3.65), ch(5.6, 3.65), ch(6.6, 3.65), ch(3.65, 4.6, 270), ch(7.55, 4.6, 90)]);
  const [table] = report.boq;
  assert.deepEqual({ kind: table.kind, w: table.w, d: table.d, seats: table.seats, fit: table.fit, placed: table.placed }, { kind: 'meeting', w: 3200, d: 1200, seats: 8, fit: 'drawn', placed: { 'cad-table-3200x1200': 1 } });
  assert.match(boqNote(table), /drawn size/);
});

test('block count: blocks placed on the plan are counted as BCOUNT does, grids included', () => {
  const GROUP = { name: 'PAIR', ents: [insert('0', 'CH1', 0, 0), insert('0', 'CH1', 1, 0)] };
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, layers: { HIDDEN: 1 }, blocks: [CHAIR, GROUP], ents: [...SHELL, insert(F, 'CH1', 1, 1), insert(F, 'CH1', 3, 1, { cols: 3, dc: 1 }), insert(F, 'PAIR', 5, -5), insert('HIDDEN', 'CH1', 8, 8), insert(F, 'CH1', 500, 500)] }));
  // the frozen layer, the chairs inside the group and the copy far outside the plan do not count
  assert.deepEqual(blockCounts(cad.model, { x0: -1, y0: -1, x1: 21, y1: 13 }), [{ name: 'CH1', count: 4 }, { name: 'PAIR', count: 1 }]);
});

const SAMPLES = new URL('../samples/', import.meta.url);
const drawings = existsSync(SAMPLES) ? readdirSync(SAMPLES).filter(f => f.toLowerCase().endsWith('.dxf')) : [];
test('real layouts: saved as binary DXF they read the same', { skip: drawings.length ? false : 'no drawings in samples/' }, () => {
  for (const f of drawings) {
    const text = decodeDxf(new Uint8Array(readFileSync(new URL(f, SAMPLES)))).replace(/\r\n/g, '\n');
    assert.deepEqual(parseDxf(binary(text)), parseDxf(text), f);
  }
});

test('real layouts: saved as DWG they open as the same drawing', { skip: drawings.length ? false : 'no drawings in samples/' }, async () => {
  for (const f of drawings) {
    const bytes = new Uint8Array(readFileSync(new URL(f, SAMPLES))), model = parseDxf(bytes);
    // the DWG library's own DXF reader drops "layer off", so it is set again from our reading before the DWG is written
    const off = [...model.layers].filter(([, l]) => l.off).map(([name]) => name);
    const plans = Math.min(2, openCad(bytes).plans.length);
    for (const v of ['AC1018', 'AC1032']) {
      const text = await dwgToDxf(await dwgOf(bytes, v, off));
      for (let n = 0; n < plans; n++) assert.deepEqual(digest(text, n), digest(bytes, n), `${f} as ${v}, plan ${n + 1}`);
    }
  }
});

const dwgs = existsSync(SAMPLES) ? readdirSync(SAMPLES).filter(f => f.toLowerCase().endsWith('.dwg')) : [];
test('real DWG files: each opens quickly, and as the same drawing as the DXF of the same name', { skip: dwgs.length ? false : 'no DWG files in samples/' }, async () => {
  for (const f of dwgs) {
    const file = new Uint8Array(readFileSync(new URL(f, SAMPLES))), t0 = Date.now(), text = await dwgToDxf(file), took = Date.now() - t0;
    const cad = openCad(text);
    assert.ok(cad.plans.length >= 1 && cad.flat.leaves.length > 50, f);
    // one object type made the reference layout take 13 s before it was skipped (see dwg.ts)
    // a very large file (the biggest sample is 12 MB, 16 s by itself on a slow machine) is given longer, as the other tests run beside it
    assert.ok(took < 6000 + Math.max(0, file.length / 1e6 - 4) * 2400, `${f} took ${took} ms to read`);
    const twin = drawings.find(d => d.toLowerCase() === f.toLowerCase().replace(/\.dwg$/, '.dxf')); if (!twin) continue;
    const dxfBytes = new Uint8Array(readFileSync(new URL(twin, SAMPLES)));
    for (let n = 0; n < Math.min(2, cad.plans.length); n++) assert.deepEqual(digest(text, n), digest(dxfBytes, n), `${f} against ${twin}, plan ${n + 1}`);
  }
});

test('real layouts: plans are found, and nearly all furniture lands inside a room', { skip: drawings.length ? false : 'no drawings in samples/' }, () => {
  for (const name of drawings) {
    const cad = openCad(decodeDxf(readFileSync(new URL(name, SAMPLES))));
    assert.ok(cad.plans.length >= 1, `${name}: a plan is found`);
    for (let n = 0; n < Math.min(cad.plans.length, 4); n++) {
      const { a, toPlan } = planOf(cad, n), { furniture } = readPlanContents(cad, a, catalog, toPlan);
      const w = (a.x1 - a.x0) * cad.unit, h = (a.y1 - a.y0) * cad.unit;
      assert.ok(w > 5 && w < 300 && h > 5 && h < 300, `${name} plan ${n}: a believable size (${w.toFixed(0)} × ${h.toFixed(0)} m)`);
      for (const it of furniture.items) assert.ok(PRODUCT[it.sku] ?? cadProduct(it.sku), `${name}: ${it.sku} is a product`);
      const r = furniture.report;
      assert.ok(r.chairsPlaced <= r.chairsDrawn);
      const raw = readRooms(cad, a, toPlan, furniture.items); if (!raw) continue;
      const plan = regularize(raw, 0.18, false), items = keepInRooms(furniture.items, plan);
      const inside = items.filter(i => plan.rooms.some(room => room.rects.some(q => i.x > q[0] && i.x < q[2] && i.z > q[1] && i.z < q[3]))).length;
      assert.ok(inside >= items.length * 0.95, `${name} plan ${n}: ${inside} of ${items.length} pieces are inside rooms`);
    }
  }
});

test('the client reference layout reads as expected', { skip: drawings.includes('reference-layout.dxf') ? false : 'reference layout not present' }, () => {
  const cad = openCad(decodeDxf(readFileSync(new URL('reference-layout.dxf', SAMPLES))));
  assert.equal(cad.unit, 0.0254);
  assert.equal(cad.plans.length, 2);
  const main = cad.plans.reduce((p, q) => (q.y0 > p.y0 ? q : p)), { toPlan } = planOf(cad, cad.plans.indexOf(main));
  near((main.x1 - main.x0) * cad.unit, 28.2, 0.3); near((main.y1 - main.y0) * cad.unit, 16.9, 0.3);
  const { furniture } = readPlanContents(cad, main, catalog, toPlan), { items, report } = furniture;
  assert.equal(report.chairsDrawn, 84);
  assert.equal(report.chairsPlaced, 84, 'every drawn seat is placed');
  const count = (sku: string) => items.filter(i => i.sku === sku).length;
  assert.equal(count('loop-cabin'), 6);
  // rows drawn at about 900 mm a person keep their drawn size; the ones FLEXI seats get FLEXI
  assert.equal(count('flexi-sharing-4'), 2);
  assert.equal(count('flexi-linear-2'), 2);
  // two three-seat desks drawn end to end are one row of six
  assert.equal(report.tight, 4);
  assert.ok(items.some(i => i.sku === 'cad-desk-5400x610'), 'two desks drawn end to end are one row');
  assert.ok(items.some(i => i.sku === 'cad-desk-1600x510'), 'the L-shaped desk is read by its deeper arm');
  assert.deepEqual(report.left, { rugs: 0, plants: 6, decor: 0 }, 'plants are counted and left out');
  // the review panel: each of the four tight rows can also be FLEXI, and each piece at a size we don't make can be our nearest
  const chosen = Object.entries(report.chosen);
  assert.equal(chosen.filter(([src, c]) => c === 'drawn' && furniture.alts[src].flexi).length, 4);
  assert.ok(chosen.some(([src]) => furniture.alts[src].near?.some(s => s.sku === 'loop-meeting')), 'the conference table can be a LOOP meeting table');
  assert.ok(items.some(i => i.sku === 'cad-desk-6600x610'), 'the seven-seat row in the stretch room is kept whole');
  assert.ok(items.some(i => i.sku === 'cad-table-3200x1220'), 'the conference table is kept at its drawn size');
  const plan = readRooms(cad, main, toPlan, items)!;
  assert.ok(plan.rooms.length >= 14 && plan.openings.length >= 20);
  // drawn tight to the walls' inner faces, the pieces end up standing clear of the 3D walls (as Start.tsx places them)
  const tidy = regularize(plan, 0.18, false), size = (sku: string) => PRODUCT[sku] ?? cadProduct(sku);
  const into = (list: typeof items) => list.filter(it => { const p = size(it.sku); return p && !p.tuck && deriveWalls(tidy).some(s => solidRuns(s).some(([a0, a1]) => overlap(obb(it.x, it.z, it.r, p.w, p.d, 0.01), wallBox(s, a0, a1)))); });
  const before = keepInRooms(items, tidy), after = clearOfWalls(before, tidy, size);
  assert.ok(into(before).length > 10, `${into(before).length} pieces reach into walls as drawn`);
  // two storage units are drawn across a wall and stay here (`settle` moves them when the plan opens); so do counters built in from wall to wall
  const loose = into(after).filter(i => !i.sku.startsWith('cad-counter-'));
  assert.ok(loose.length <= 2, JSON.stringify(loose.map(i => i.sku)));
});

test('the bill of quantities counts each drawn piece in the room it stands in', () => {
  // a row of two on the left of the dividing wall, a sharing desk for four on the right
  const { furniture: { report }, toPlan, cad, a } = office([rect(F, 1, 1, 3.4, 1.6), ch(1.6, 1.95, 180), ch(2.8, 1.95, 180), rect(F, 14, 3, 16.4, 4.2), ch(14.6, 4.55, 180), ch(15.8, 4.55, 180), ch(14.6, 2.65, 0), ch(15.8, 2.65, 0)]);
  const plan = readRooms(cad, a, toPlan)!;
  assert.ok(plan && plan.rooms.length >= 2);
  for (const l of report.boq) assert.equal(l.at?.length, l.qty, 'one point per drawn piece');
  const boq = { file: 'test.dxf', lines: report.boq, blocks: report.blocks }, per = boqByRoom(boq, plan.rooms);
  const left = per.find(r => r.lines.some(l => l.kind === 'run'))!, right = per.find(r => r.lines.some(l => l.kind === 'sharing'))!;
  assert.notEqual(left.room, right.room);
  assert.equal(left.lines.find(l => l.kind === 'chair')!.qty, 2); assert.equal(right.lines.find(l => l.kind === 'chair')!.qty, 4);
  assert.equal(per.reduce((n, r) => n + r.total, 0), report.boq.reduce((n, l) => n + l.qty, 0), 'every drawn piece is counted once');
  assert.match(boqCsv(boq, plan.rooms), /By room/);
  // a bill of quantities kept from before (no points) has no count by room
  assert.deepEqual(boqByRoom({ ...boq, lines: boq.lines.map(({ at: _, ...l }) => l) }, plan.rooms), []);
});

/* ───── furniture read from a picture (the AI reader's answer, saved) ───── */

test('furniture from a picture: each piece is placed as for a CAD layout', async () => {
  const { furnitureFromAnswer } = await import('../src/ingest/imageFurniture.ts');
  const ans = JSON.parse(readFileSync(new URL('./fixtures/furniture-answer.json', import.meta.url), 'utf8'));
  const plan = { height: 3, openings: [], rooms: [
    { id: 'o', name: 'Open office', type: 'open' as const, rects: [[0, 0, 14, 10]] as [number, number, number, number][] },
    { id: 'm', name: 'Meeting room', type: 'meeting' as const, rects: [[14, 0, 20, 10]] as [number, number, number, number][] },
  ] };
  const { items, report } = furnitureFromAnswer(ans, plan, 1000, 500, 20, catalog);
  const inBox = (x0: number, z0: number, x1: number, z1: number) => items.filter(i => i.x > x0 && i.x < x1 && i.z > z0 && i.z < z1);
  const skus = (list: typeof items) => list.map(i => i.sku).sort();
  const chair = (i: { sku: string }) => i.sku === 'echo';

  // a row with four people on its top side: two FLEXI linear desks, four chairs above them, facing down the plan
  const row = inBox(0.5, 2, 6.5, 4.5);
  assert.deepEqual(skus(row.filter(i => !chair(i))), ['flexi-linear-2', 'flexi-linear-2']);
  const rowChairs = row.filter(chair);
  assert.equal(rowChairs.length, 4);
  for (const c of rowChairs) { assert.ok(c.z < 3, 'the chairs are on the top side'); near(Math.cos(c.r), 1, 0.05); }
  for (const d of row.filter(i => !chair(i))) near(Math.abs(d.r), Math.PI, 0.01); // seat side up the plan

  // four and four at a 4.8 m sharing desk: two FLEXI sharing desks and eight chairs
  const share = inBox(0.5, 5, 6.5, 8.5);
  assert.deepEqual(skus(share.filter(i => !chair(i))), ['flexi-sharing-4', 'flexi-sharing-4']);
  assert.equal(share.filter(chair).length, 8);

  // the same people at a 3 m desk sit tighter than FLEXI does: the drawn size, with every seat (the 7 Dec rule)
  const tight = inBox(6.5, 5, 10.5, 8.5);
  assert.deepEqual(skus(tight.filter(i => !chair(i))), ['cad-table-3000x1200']);
  assert.equal(tight.filter(chair).length, 8);
  assert.equal(report.tight, 1);

  // outside every room: left out
  assert.equal(items.filter(i => i.z < 0).length, 0);

  // full-height storage against the top wall, backing onto it
  const store = inBox(6.5, 0, 9, 1);
  assert.deepEqual(skus(store), ['fhs-800', 'fhs-800']);
  for (const s of store) near(Math.cos(s.r), 1, 0.01);

  // eight people round a 2.4 × 1.2 m table in the meeting room
  const meet = inBox(14.5, 3, 19.5, 7);
  assert.deepEqual(skus(meet.filter(i => !chair(i))), ['loop-meeting']);
  assert.equal(meet.filter(chair).length, 8);

  // a chair at no desk keeps its place and faces the way it was read
  const loose = inBox(11.5, 1.5, 12.5, 2.5);
  assert.deepEqual(skus(loose), ['echo']); near(Math.cos(loose[0].r), 1, 0.01);

  assert.equal(report.chairsDrawn, 4 + 8 + 8 + 8 + 1);
  assert.equal(report.chairsPlaced, report.chairsDrawn);
  // the bill of quantities knows where each piece stands, in plan metres
  const runLine = report.boq.find(l => l.kind === 'run')!;
  assert.ok(runLine.at!.every(([x, z]) => x > 3 && x < 4 && z > 3 && z < 3.7));
});

test('a cabin desk takes the catalogue cabin table, however it is drawn', () => {
  const loops = (items: { sku: string }[]) => items.filter(i => i.sku === 'loop-cabin').length;
  // the boss's chair alone at a desk in a room named for a director: no visitors, so it was a row of one before
  const alone = office([rect(F, 3, 3, 4.6, 3.7), ch(3.8, 4.05, 180), text('A-ANNO-TEXT', 3.8, 3.2, 'DIRECTOR CABIN')]);
  assert.equal(loops(alone.furniture.items), 1, JSON.stringify(skus(alone.furniture.items)));
  assert.equal(alone.furniture.report.boq.find(l => l.kind === 'cabin')?.qty, 1);
  // a deeper desk (1.2 m) with the boss and two visitors, which looked like a shared desk
  const deep = office([rect(F, 3, 3, 5, 4.2), ch(4, 2.65, 0), ch(3.4, 4.55, 180), ch(4.6, 4.55, 180), text('A-ANNO-TEXT', 4, 3.6, 'MD CABIN')]);
  assert.equal(loops(deep.furniture.items), 1, JSON.stringify(skus(deep.furniture.items)));
  assert.equal(deep.furniture.items.filter(i => i.sku === 'echo').length, 3);
  // a short desk, 1.2 m, with a visitor across, in an unlabelled room: the cabin table is still the closest
  const short = office([rect(F, 3, 3, 4.2, 3.7), ch(3.6, 4.05, 180), ch(3.6, 2.65, 0)]);
  assert.equal(loops(short.furniture.items), 1, JSON.stringify(skus(short.furniture.items)));
  // an unlabelled desk with one chair stays a workstation row
  const lone = office([rect(F, 3, 3, 4.8, 3.7), ch(3.6, 4.05, 180)]);
  assert.equal(loops(lone.furniture.items), 0);
});
