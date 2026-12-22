import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PRODUCT, PRODUCTS, cadProduct } from '../src/catalog/products.ts';
import { dwgToDxf } from '../src/ingest/cad/dwg.ts';
import { withGlass } from '../src/ingest/cad/glass.ts';
import { drawnAt, openCad, plansToOffer, readGlass, readPlanContents, readRoomsOrShell, scaleSure, type CatalogItem } from '../src/ingest/cad/index.ts';
import { nameRooms, typeByFurniture } from '../src/ingest/cad/labels.ts';
import { obb, overlap } from '../src/model/obb.ts';
import { blockedBy, type Footprint } from '../src/model/placement.ts';
import { regularize } from '../src/model/planTools.ts';
import { DEEP, settle } from '../src/model/settle.ts';
import type { DrawingBoq, Item, Plan, Rect } from '../src/model/types.ts';
import { deriveWalls, roomAt } from '../src/model/walls.ts';
import { openDrawn } from '../src/state/drawn.ts';
import { arc, dxf, insert, line, rect } from './helpers/dxf.ts';

/*
 * Furniture from a drawing opens standing clear: not in a wall, not outside the rooms, not deep in another piece.
 * Small plans made here; the client's drawings at the end are skipped when samples/ is empty.
 */

const sizeOf = (sku: string) => (Object.hasOwn(PRODUCT, sku) ? PRODUCT[sku] : null) ?? cadProduct(sku);
const planOf = (...rects: Rect[]): Plan => ({ height: 2.9, rooms: rects.map((q, i) => ({ id: `r${i}`, name: `Room ${i + 1}`, type: 'open' as const, rects: [q] })), openings: [] });
const piece = (sku: string, x: number, z: number, r = 0, src?: string): Item => ({ id: `${sku}@${x},${z}`, sku, x, z, r, fin: {}, ...(src ? { src } : {}) });
/** why a piece cannot stand where it is, looking at walls and rooms only */
const inWall = (plan: Plan, it: Item) => blockedBy({ plan, walls: deriveWalls(plan), items: [], fp: s => sizeOf(s) ?? undefined }, it, it.x, it.z, it.r);
const deep = (a: Item, b: Item) => { const f = sizeOf(a.sku)!, g = sizeOf(b.sku)!; return overlap(obb(a.x, a.z, a.r, f.w, f.d, DEEP / 2), obb(b.x, b.z, b.r, g.w, g.d, DEEP / 2)); };

test('a piece drawn into a wall moves the little way to stand clear, and its chairs come with it', () => {
  const plan = planOf([0, 0, 5, 4]);
  // a desk hard against the top wall, a person at it
  const desk = piece('flexi-linear-2', 2, 0.2, Math.PI), chair = piece('echo', 1.4, 0.75, 0);
  assert.ok(inWall(plan, desk));
  const s = settle([desk, chair], plan, sizeOf), [d, c] = s.items;
  assert.equal(s.moved, 1); assert.equal(s.turned, 0); assert.deepEqual(s.stuck, []); assert.equal(s.outside.length, 0);
  assert.equal(inWall(plan, d), null);
  assert.ok(Math.hypot(d.x - desk.x, d.z - desk.z) <= 0.35, 'only as far as it has to');
  assert.ok(Math.abs((c.x - chair.x) - (d.x - desk.x)) < 1e-9 && Math.abs((c.z - chair.z) - (d.z - desk.z)) < 1e-9, 'the chair moved with its desk');
});

test('a piece that stands clear is left exactly where it is drawn', () => {
  const plan = planOf([0, 0, 5, 4]), items = [piece('flexi-linear-2', 2.5, 2), piece('echo', 2, 2.6, Math.PI), piece('lhs-1200', 4, 3.6, Math.PI)];
  const s = settle(items, plan, sizeOf);
  assert.equal(s.moved, 0); assert.deepEqual(s.items, items);
});

test('a piece that fits its room only one way round is turned, with its chairs', () => {
  // a room 1.6 m wide: the 2.4 m desk is drawn across it
  const plan = planOf([0, 0, 1.6, 5]), desk = piece('flexi-linear-2', 0.8, 2.5, 0), chair = piece('echo', 0.8, 3.1, Math.PI);
  assert.ok(inWall(plan, desk));
  const s = settle([desk, chair], plan, sizeOf), [d, c] = s.items;
  assert.equal(s.turned, 1); assert.equal(inWall(plan, d), null);
  assert.ok(Math.abs(Math.abs(d.r - desk.r) - Math.PI / 2) < 1e-9);
  // the chair keeps its place at the desk: as far from its middle as before
  assert.ok(Math.abs(Math.hypot(c.x - d.x, c.z - d.z) - Math.hypot(chair.x - desk.x, chair.z - desk.z)) < 1e-9);
});

test('a piece too large for its room is handed back, and a piece outside every room is left out', () => {
  const plan = planOf([0, 0, 3.5, 1.9]), cabin = piece('loop-cabin', 1.75, 0.95), far = piece('lhs-1200', 12, 9), chairFar = piece('echo', 12, 9.6);
  const s = settle([cabin, far, chairFar], plan, sizeOf);
  assert.deepEqual(s.stuck, [0]); assert.deepEqual(s.items, [cabin], 'it stays as drawn for the caller to deal with');
  assert.deepEqual(s.outside.map(i => i.sku), ['lhs-1200', 'echo']);
});

test('our product gives way to a piece at its drawn size; two pieces at their drawn size stay as drawn', () => {
  const plan = planOf([0, 0, 8, 6]);
  // a credenza as drawn, and our cabin table reaching 0.4 m into it
  const store = piece('cad-store-1000x400-low', 2, 2), ours = piece('loop-cabin', 2, 2 + 0.2 + 0.91 - 0.4);
  assert.ok(deep(store, ours));
  const s = settle([ours, store], plan, sizeOf);
  assert.equal(s.moved, 1); assert.deepEqual(s.items[1], store, 'the drawn piece did not move'); assert.ok(!deep(s.items[0], s.items[1]));
  // an L-shaped desk drawn as two rectangles that cross
  const arm = piece('cad-desk-1500x700', 5, 4), ret = piece('cad-desk-1400x700', 5.4, 4.3, Math.PI / 2);
  assert.ok(deep(arm, ret)); assert.deepEqual(settle([arm, ret], plan, sizeOf).items, [arm, ret]);
  // and pieces that only touch, or reach a few centimetres into each other, are side by side
  const a = piece('lhs-1200', 1, 5.6, Math.PI), b = piece('lhs-1200', 2.14, 5.6, Math.PI);
  assert.deepEqual(settle([a, b], plan, sizeOf).items, [a, b]);
});

test('a chair drawn where ours has no room moves a little; one with nowhere to go is counted', () => {
  const plan = planOf([0, 0, 5, 4]), desk = piece('flexi-linear-2', 2.5, 0.75, Math.PI), chair = piece('echo', 2.5, 0.2, 0);
  assert.equal(inWall(plan, desk), null); assert.ok(inWall(plan, chair));
  const s = settle([desk, chair], plan, sizeOf);
  assert.equal(s.tight, 0); assert.equal(inWall(plan, s.items[1]), null); assert.deepEqual(s.items[0], desk);
  assert.ok(Math.hypot(s.items[1].x - chair.x, s.items[1].z - chair.z) <= 0.45);
  // a room narrower than the chair itself
  const slot = planOf([0, 0, 0.6, 3]), t = settle([piece('echo', 0.3, 1.5)], slot, sizeOf);
  assert.equal(t.tight, 1);
});

test('opening a drawing: our product that fits nowhere is shown at its drawn size, and the review panel can put it back', () => {
  const plan = planOf([0, 0, 3.5, 1.9], [0, 2.1, 6, 6]);
  const near = [{ sku: 'loop-cabin', x: 1.75, z: 0.95, r: 0 }, { sku: 'echo', x: 1.75, z: 1.45, r: Math.PI }];
  const drawn = [{ sku: 'cad-desk-1500x700', x: 1.75, z: 0.8, r: 0 }, { sku: 'echo', x: 1.75, z: 1.35, r: Math.PI }];
  const items = [...near.map(s => ({ ...piece(s.sku, s.x, s.z, s.r, 'd0') })), piece('lhs-1200', 3, 5.6, Math.PI, 'd1'), piece('cad-table-2000x900', 20, 20, 0, 'd2')];
  const boq: DrawingBoq = { file: 'office.dxf', lines: [], blocks: [] };
  const o = openDrawn(items, boq, plan, { d0: { near, drawn } });
  assert.equal(o.resized, 1); assert.equal(o.left, 1); assert.equal(o.stuck, 0); assert.equal(o.tight, 0);
  assert.deepEqual(o.items.filter(i => i.src === 'd0').map(i => i.sku).sort(), ['cad-desk-1500x700', 'echo']);
  assert.ok(o.items.every(i => i.src !== 'd2'), 'the table drawn beside the plan is left out');
  assert.ok(o.items.every(i => inWall(plan, i) === null));
  assert.equal(o.boq!.chosen!.d0, 'drawn'); assert.deepEqual(o.boq!.alts!.d0.near, near, 'our product is still on offer');
  assert.deepEqual(o.items.find(i => i.src === 'd1'), items[2], 'what stood clear is untouched');
  // with no rooms yet (they are drawn by hand afterwards) nothing is judged
  assert.deepEqual(openDrawn(items, boq, { height: 2.9, rooms: [], openings: [] }).items, items);
});

test('the pieces of one drawn row move together when the one at the wall has to stand clear of it', () => {
  // a row drawn from the left wall's inner face: two FLEXI desks and a 1.2 m end desk, all placed for drawn piece d0
  const plan = planOf([0, 0, 8, 5]);
  const row = [piece('flexi-linear-2', 1.2, 2, 0, 'd0'), piece('flexi-linear-2', 3.6, 2, 0, 'd0'), piece('cad-desk-1200x600', 5.4, 2, 0, 'd0'), piece('echo', 5.4, 2.6, Math.PI, 'd0')];
  const other = piece('lhs-1200', 6, 4.6, Math.PI, 'd1');
  assert.ok(inWall(plan, row[0]), 'the first desk reaches into the 3D wall, which stands on the room edge');
  const o = openDrawn([...row, other], { file: 'row.dxf', lines: [], blocks: [] }, plan);
  const dx = o.items[0].x - row[0].x;
  assert.ok(dx > 0.02 && dx <= 0.2, `moved ${dx}`);
  for (const [k, it] of row.entries()) { assert.ok(Math.abs(o.items[k].x - it.x - dx) < 1e-9, `${it.sku} moved with the row`); assert.equal(o.items[k].z, it.z); }
  assert.deepEqual(o.items[4], other); assert.ok(o.items.every(i => inWall(plan, i) === null));
});

test('a drawing that does not say its units is trusted when its chairs or doors bear the guess out', () => {
  assert.equal(scaleSure({ unitFrom: 'insunits' }, 0, 0), true);
  assert.equal(scaleSure({ unitFrom: 'guess' }, 0, 0), false);
  assert.equal(scaleSure({ unitFrom: 'guess' }, 2, 2), false);
  assert.equal(scaleSure({ unitFrom: 'guess' }, 3, 0), true);
  assert.equal(scaleSure({ unitFrom: 'guess' }, 0, 3), true);
});

test('the reader keeps the drawn size of a piece it matched to a product, so a small cabin still opens clear', () => {
  const F = 'A-INT-FURN', W = 'A-WALL';
  const CHAIR = { name: 'CH1', ents: [rect('0', 9.75, 9.75, 10.25, 10.25), line('0', 9.75, 9.7, 10.25, 9.7)] };
  const ch = (x: number, y: number, rot = 0) => { const r = (rot * Math.PI) / 180, c = Math.cos(r), q = Math.sin(r); return insert(F, 'CH1', x - (10 * c - 10 * q), y - (10 * q + 10 * c), { rot }); };
  // a cabin 3.4 m by 1.9 m inside its walls, with a door; a 1500 x 700 desk, one person behind it and two visitors
  const shell = [rect(W, 0, 0, 3.4, 1.9), rect(W, -0.2, -0.2, 3.6, 2.1), line(W, 3.4, 0.4, 3.6, 0.4), line(W, 3.4, 1.3, 3.6, 1.3), arc('A-DOOR', 3.4, 0.4, 0.9, 90, 180)];
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, blocks: [CHAIR], ents: [...shell, rect(F, 0.6, 0.75, 2.1, 1.45), ch(1.35, 1.65, 180), ch(1.0, 0.45), ch(1.7, 0.45)] }));
  const a = cad.plans[0], toPlan = (x: number, y: number): [number, number] => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit];
  const { furniture } = readPlanContents(cad, a, catalog, toPlan);
  assert.deepEqual(furniture.items.map(i => i.sku).sort(), ['echo', 'echo', 'echo', 'loop-cabin']);
  assert.deepEqual(furniture.alts, {}, 'the review panel has nothing to ask about it');
  const spare = furniture.spare!.d0;
  assert.deepEqual(spare.drawn!.map(q => q.sku).sort(), ['cad-desk-1500x700', 'echo', 'echo', 'echo']); assert.deepEqual(spare.near!.map(q => q.sku).sort(), ['echo', 'echo', 'echo', 'loop-cabin']);
  // our cabin table with its side unit is 1.8 m by 1.82 m: it cannot stand in this room, so the desk opens as drawn
  const plan = regularize(readRoomsOrShell(cad, a, toPlan, drawnAt(furniture))!.plan, 0.18, false);
  const items: Item[] = furniture.items.map((it, i) => ({ id: `f${i}`, fin: {}, ...it }));
  const o = openDrawn(items, { file: 'cabin.dxf', lines: furniture.report.boq, blocks: [] }, plan, furniture.spare);
  assert.equal(o.resized, 1); assert.deepEqual(o.items.map(i => i.sku).sort(), ['cad-desk-1500x700', 'echo', 'echo', 'echo']);
  assert.ok(o.items.filter(i => i.sku !== 'echo').every(i => inWall(plan, i) === null)); assert.equal(o.boq!.chosen!.d0, 'drawn');
});

/* ───── the client's drawings ───── */

const SAMPLES = new URL('../samples/', import.meta.url), catalog = PRODUCTS.filter(p => !p.hidden) as CatalogItem[];
const dwgs = existsSync(SAMPLES) ? readdirSync(SAMPLES).filter(f => f.toLowerCase().endsWith('.dwg')).sort() : [];
test('real drawings: every piece opens inside a room and clear of the walls, and our products are not deep in other pieces', { skip: dwgs.length ? false : 'no DWG files in samples/' }, async () => {
  for (const f of dwgs) {
    const cad = openCad(await dwgToDxf(new Uint8Array(readFileSync(new URL(f, SAMPLES))))); cad.plans = plansToOffer(cad.plans);
    const a = cad.plans[0], toPlan = (x: number, y: number): [number, number] => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit];
    const { furniture, labels } = readPlanContents(cad, a, catalog, toPlan), got = readRoomsOrShell(cad, a, toPlan, drawnAt(furniture));
    assert.ok(got, `${f}: rooms are read from the drawing`);
    const chairs = furniture.report.boq.reduce((n, l) => n + (l.kind === 'chair' ? l.qty : 0), 0);
    assert.ok(scaleSure(cad, chairs, 0), `${f}: its scale can be relied on`);
    const plan = withGlass(typeByFurniture(nameRooms(regularize(got.plan, 0.18, false), labels), furniture.report.boq), readGlass(cad, a, toPlan));
    const items: Item[] = furniture.items.map((it, i) => ({ id: `f${i}`, fin: {}, ...it }));
    const boq: DrawingBoq = { file: f, lines: furniture.report.boq, blocks: furniture.report.blocks, alts: furniture.alts, chosen: { ...furniture.report.chosen } };
    const o = openDrawn(items, boq, plan, furniture.spare);
    const lead = (it: Item) => { const p: Footprint = sizeOf(it.sku)!; return !p.tuck && !p.flat; };
    for (const it of o.items) assert.ok(roomAt(plan.rooms, it.x, it.z), `${f}: ${it.sku} stands in a room`);
    const bad = o.items.filter(it => lead(it) && inWall(plan, it));
    assert.equal(bad.length, o.stuck, `${f}: ${bad.length} desks, tables or storage pieces in a wall (${bad.slice(0, 4).map(i => i.sku).join(', ')})`);
    assert.ok(o.stuck <= 1, `${f}: ${o.stuck} pieces have no room where they are drawn`);
    const chairsBad = o.items.filter(it => !lead(it) && inWall(plan, it)).length;
    assert.ok(chairsBad <= o.tight && o.tight <= 3, `${f}: ${chairsBad} chairs in a wall, ${o.tight} with no room`);
    // our own products never open deep in another piece
    const ours = o.items.filter(it => lead(it) && !it.sku.startsWith('cad-'));
    for (const p of ours) for (const q of o.items) if (q !== p && lead(q) && (q.sku.startsWith('cad-') || q.id < p.id)) assert.ok(!deep(p, q), `${f}: ${p.sku} is deep in ${q.sku}`);
    // and almost everything is still there
    assert.ok(o.left <= items.length * 0.08, `${f}: ${o.left} of ${items.length} pieces left out`);
  }
});
