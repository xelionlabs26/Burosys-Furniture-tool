import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import handler from '../api/quotes.ts';
import { PRODUCT } from '../src/catalog/products.ts';
import { blockedBy, freeSpotNear, inColumn, resolveMove, type Footprint, type World } from '../src/model/placement.ts';
import { regularize, scalePlan } from '../src/model/planTools.ts';
import { checkDesign } from '../src/model/rules.ts';
import type { Column, Design, Item, Plan } from '../src/model/types.ts';
import { columnsOf, deriveWalls, withWallKind, withoutWall } from '../src/model/walls.ts';
import { cleanLead } from '../src/quote/lead.ts';
import { planDrawing } from '../src/quote/plan2d.ts';
import { buildQuote } from '../src/quote/quote.ts';
import { forSaving, summaryOf } from '../src/quote/saved.ts';
import { cleanDesign } from '../src/state/clean.ts';

// an office 10 × 8 m with a 4 × 8 m cabin beside it; one column in the open, one half in the wall between the rooms
const FREE: Column = { id: 'c1', x: 5, z: 4, w: 0.5, d: 0.6 }, BURIED: Column = { id: 'c2', x: 10, z: 2, w: 0.4, d: 0.4 };
const plan = (columns: Column[] = [FREE, BURIED]): Plan => ({
  height: 3,
  rooms: [{ id: 'A', name: 'Office', type: 'open', rects: [[0, 0, 10, 8]] }, { id: 'B', name: 'Cabin', type: 'cabin', rects: [[10, 0, 14, 8]] }],
  openings: [{ id: 'd', kind: 'door', hz: false, c: 10, u: 5, w: 0.9 }],
  columns,
});
const fps: Record<string, Footprint> = { desk: { w: 1.2, d: 0.6, surface: true }, chair: { w: 0.5, d: 0.5, tuck: true }, rug: { w: 2, d: 2, flat: true } };
const world = (p: Plan, items: Item[] = []): World => ({ plan: p, walls: deriveWalls(p), items, fp: k => fps[k] });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('columns move with the rooms when a plan is cleaned, and grow with it when it is scaled', () => {
  // the rooms start at (20, 30): cleaning the plan moves everything to (0, 0)
  const off = plan();
  off.rooms.forEach(r => { r.rects = r.rects.map(q => [q[0] + 20, q[1] + 30, q[2] + 20, q[3] + 30]); });
  off.openings.forEach(o => { o.c += 20; o.u += 30; });
  off.columns = off.columns!.map(c => ({ ...c, x: c.x + 20, z: c.z + 30 }));
  const clean = regularize(off);
  assert.deepEqual(clean.rooms[0].rects, [[0, 0, 10, 8]]);
  assert.deepEqual(clean.columns, [FREE, BURIED]);
  assert.notEqual(clean.columns![0], off.columns[0], 'the cleaned plan has its own copies');
  // left where they are when the plan is not moved, and never invented for a plan that has none
  assert.deepEqual(regularize(off, 0.18, false).columns, off.columns);
  assert.equal('columns' in regularize({ ...plan(), columns: undefined }), false);

  const big = scalePlan(plan(), 2);
  assert.deepEqual(big.columns, [{ id: 'c1', x: 10, z: 8, w: 1, d: 1.2 }, { id: 'c2', x: 20, z: 4, w: 0.8, d: 0.8 }]);
  assert.equal('columns' in scalePlan({ ...plan(), columns: undefined }, 2), false);
});

test('columns stay when a wall is rebuilt or removed', () => {
  const p = plan(), seg = deriveWalls(p).find(w => !w.hz && w.c === 10)!;
  assert.deepEqual(withWallKind(p, seg, 'glass').columns, p.columns);
  assert.deepEqual(withoutWall(p, seg).columns, p.columns);
});

test('a column whose room is gone is kept in the plan but not shown, and one drawn twice counts once', () => {
  const far: Column = { id: 'c3', x: 30, z: 4, w: 0.5, d: 0.5 }, outside: Column = { id: 'c4', x: 14.3, z: 4, w: 0.4, d: 0.4 }, tooFar: Column = { id: 'c5', x: 14.6, z: 4, w: 0.4, d: 0.4 };
  const p = plan([FREE, BURIED, far, outside, tooFar, { ...FREE, id: 'c6' }]);
  // c4 is 0.1 m outside the outer wall, c5 is 0.4 m outside it
  assert.deepEqual(columnsOf(p).map(c => c.id), ['c1', 'c2', 'c4']);
  const cabinOnly = { ...p, rooms: p.rooms.slice(1) };
  assert.deepEqual(columnsOf(cabinOnly).map(c => c.id), ['c2', 'c4']);
  assert.equal(cabinOnly.columns!.length, 6);
  assert.deepEqual(columnsOf({ ...plan(), columns: undefined }), []);
});

test('a saved design keeps its good columns: sizes are brought into range, damaged ones are dropped', () => {
  const d: Design = { plan: plan(), items: [], floors: { A: 'carpet-grey', B: 'carpet-charcoal' }, wallFinish: 'paint-white', light: 'noon' };
  assert.deepEqual(cleanDesign(JSON.parse(JSON.stringify(d)))!.plan.columns, [FREE, BURIED]);
  const raw = JSON.parse(JSON.stringify(d));
  raw.plan.columns = [
    FREE, { id: 'big', x: 2, z: 2, w: 9, d: 0.01 }, { id: 'c1', x: 3, z: 3, w: 0.4, d: 0.4 }, { id: 7, x: 4, z: 4, w: 0.4, d: 0.4 }, { id: 'constructor', x: 6, z: 6, w: 0.4, d: 0.4 },
    { id: 'nan', x: null, z: 2, w: 0.4, d: 0.4 }, { id: 'text', x: '2', z: 2, w: 0.4, d: 0.4 }, { id: 'flat', x: 2, z: 2, w: 0, d: 0.4 }, { id: 'neg', x: 2, z: 2, w: 0.4, d: -1 }, { id: 'far', x: 1e9, z: 2, w: 0.4, d: 0.4 }, { id: 'nosize', x: 2, z: 2 }, null, 'column', [1, 2, 3, 4],
  ];
  const cols = cleanDesign(raw)!.plan.columns!;
  assert.equal(cols.length, 5);
  assert.deepEqual(cols[0], FREE);
  assert.deepEqual(cols[1], { id: 'big', x: 2, z: 2, w: 3, d: 0.1 });
  // every id is a string of its own
  assert.ok(cols.every(c => typeof c.id === 'string' && c.id && !(c.id in Object.prototype)));
  assert.equal(new Set(cols.map(c => c.id)).size, 5);
  // at most 2000, and a plan with none has no list
  raw.plan.columns = Array.from({ length: 2500 }, (_, i) => ({ id: `k${i}`, x: 1, z: 1, w: 0.3, d: 0.3 }));
  assert.equal(cleanDesign(raw)!.plan.columns!.length, 2000);
  for (const none of [[], 'x', { length: 3 }, undefined]) { raw.plan.columns = none; assert.equal('columns' in cleanDesign(raw)!.plan, false); }
});

test('a design with columns can be saved with a quotation and comes back with them', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'burosys-columns-')), before = { ...process.env };
  delete process.env.BLOB_READ_WRITE_TOKEN; delete process.env.BLOB_STORE_ID; process.env.BUROSYS_DATA_DIR = dir;
  const api = async (method: string, url: string, body?: unknown) => {
    const out = { status: 200, body: null as unknown };
    const res = { set statusCode(n: number) { out.status = n; }, setHeader() { /* not needed */ }, status(n: number) { out.status = n; return res; }, json(v: unknown) { out.body = v; return res; }, end() { /* not needed */ } };
    await handler({ method, url, body, headers: { 'x-forwarded-for': '10.0.0.9', host: 'planner.test' }, socket: {} } as never, res as never);
    return out;
  };
  try {
    const d: Design = { plan: plan(), items: [], floors: {}, wallFinish: 'paint-white', light: 'morning' };
    const lead = cleanLead({ name: 'Test Person', company: 'Test Company', city: 'Pune', phone: '98765 43210', email: '', notes: '', offers: false });
    const body = { number: 'BQ-261210-TEST', design: forSaving(d), lead, summary: summaryOf(buildQuote(d)) };
    const saved = await api('POST', '/api/quotes', body);
    assert.equal(saved.status, 200);
    const got = await api('GET', `/api/quotes?id=${(saved.body as { id: string }).id}`);
    assert.deepEqual((got.body as { design: Design }).design.plan.columns, [FREE, BURIED]);
    // a column that is not numbers is refused, like any other damaged design
    const bad = { ...body, design: { ...body.design, plan: { ...d.plan, columns: [{ id: 'c', x: 'left', z: 1, w: 0.4, d: 0.4 }] } } };
    assert.equal((await api('POST', '/api/quotes', bad)).status, 400);
  } finally { process.env = before; rmSync(dir, { recursive: true, force: true }); }
});

test('furniture cannot stand in a column: placing, moving and copying all stop at it', () => {
  const w = world(plan());
  // on the column in the open, and reaching into it from the side
  assert.equal(blockedBy(w, { id: 'n', sku: 'desk' }, 5, 4, 0), 'wall');
  assert.equal(blockedBy(w, { id: 'n', sku: 'desk' }, 5.7, 4, 0), 'wall');
  assert.equal(blockedBy(w, { id: 'n', sku: 'chair' }, 5.3, 4.4, 0), 'wall');
  // turned a quarter the desk is narrower and clears it
  assert.equal(blockedBy(w, { id: 'n', sku: 'desk' }, 5.7, 4, Math.PI / 2), null);
  // touching a face is fine: drawn furniture stands right beside columns
  assert.equal(blockedBy(w, { id: 'n', sku: 'desk' }, 5.85, 4, 0), null);
  assert.equal(blockedBy(w, { id: 'n', sku: 'desk' }, 5, 4.6, 0), null);
  // the half of a column that sticks out of a wall blocks too, on both sides of the wall
  assert.equal(blockedBy(w, { id: 'n', sku: 'chair' }, 9.6, 2, 0), 'wall');
  assert.equal(blockedBy(w, { id: 'n', sku: 'chair' }, 10.4, 2, 0), 'wall');
  assert.equal(blockedBy(w, { id: 'n', sku: 'chair' }, 9.6, 3, 0), null);
  // a rug lies round a column
  assert.equal(blockedBy(w, { id: 'n', sku: 'rug' }, 5, 4, 0), null);
  // without the columns the same spots are free
  assert.equal(blockedBy(world(plan([])), { id: 'n', sku: 'desk' }, 5, 4, 0), null);
  assert.equal(inColumn(plan(), fps.desk, 5, 4, 0), true); assert.equal(inColumn(plan(), fps.desk, 2, 2, 0), false); assert.equal(inColumn(plan(), undefined, 5, 4, 0), false);

  // a copy asked for on the column lands beside it
  const spot = freeSpotNear(w, { id: 'n', sku: 'desk' }, 5, 4, 0, [[0, 0], [0.3, 0]])!;
  assert.ok(spot && !blockedBy(w, { id: 'n', sku: 'desk' }, spot.x, spot.z, 0));
  assert.ok(Math.abs(spot.x - 5) >= 0.83 || Math.abs(spot.z - 4) >= 0.58, `${spot.x}, ${spot.z} is clear of the column`);
  assert.ok(Math.hypot(spot.x - 5, spot.z - 4) < 1.3, 'and close to it');

  // a desk dragged straight into the column stays where it is; dragged at it at an angle it slides along; past it, it goes
  const it: Item = { id: 'a', sku: 'desk', x: 3, z: 4, r: 0, fin: {} }, wi = world(plan(), [it]);
  assert.deepEqual(resolveMove(wi, it, { x: 4.6, z: 4, r: 0 }), { x: 3, z: 4, r: 0 });
  assert.deepEqual(resolveMove(wi, it, { x: 4.6, z: 4.2, r: 0 }), { x: 3, z: 4.2, r: 0 });
  assert.deepEqual(resolveMove(wi, it, { x: 4.6, z: 5.2, r: 0 }), { x: 4.6, z: 5.2, r: 0 });
});

test('the Layout check says nothing about a column: furniture drawn against one is not reported', () => {
  const sku = 'flexi-sharing-4', p = PRODUCT[sku];
  // a workstation with its end against the column, and a cabin table with the column right behind its seat
  const items: Item[] = [{ id: 'a', sku, x: 5 + 0.25 + p.w / 2, z: 4, r: 0, fin: {} }, { id: 'b', sku: 'loop-cabin', x: 12, z: 5, r: 0, fin: {} }];
  const at = (cols: Column[]): World => { const pl = plan(cols); return { plan: pl, walls: deriveWalls(pl), items, fp: k => PRODUCT[k], rules: true }; };
  const cols = [FREE, BURIED, { id: 'c7', x: 12, z: 5 + PRODUCT['loop-cabin'].d / 2 + 0.5, w: 0.4, d: 0.4 }];
  assert.deepEqual(checkDesign(at(cols)), checkDesign(at([])));
  assert.equal(blockedBy(at(cols), items[0], items[0].x, items[0].z, 0), blockedBy(at([]), items[0], items[0].x, items[0].z, 0));
});

test('the quotation layout draws each column as a filled square in the wall colour', () => {
  const d: Design = { plan: plan(), items: [], floors: {}, wallFinish: 'paint-white', light: 'morning' };
  const box = (dr: ReturnType<typeof planDrawing>, c: Column) => dr.shapes.filter(s => s.k === 'poly' && s.fill && !s.stroke && s.pts.length === 4
    && Math.abs(Math.min(...s.pts.map(q => q[0])) - (c.x - c.w / 2)) < 1e-9 && Math.abs(Math.max(...s.pts.map(q => q[0])) - (c.x + c.w / 2)) < 1e-9
    && Math.abs(Math.min(...s.pts.map(q => q[1])) - (c.z - c.d / 2)) < 1e-9 && Math.abs(Math.max(...s.pts.map(q => q[1])) - (c.z + c.d / 2)) < 1e-9);
  const dr = planDrawing(d), none = planDrawing({ ...d, plan: plan([]) });
  for (const c of [FREE, BURIED]) { assert.equal(box(dr, c).length, 1); assert.equal(box(none, c).length, 0); }
  assert.equal(dr.shapes.length, none.shapes.length + 2);
  // the same dark fill as a plain wall
  const wall = dr.shapes.find(s => s.k === 'poly' && s.fill && s.fill[0] < 60)!;
  assert.deepEqual((box(dr, FREE)[0] as { fill: number[] }).fill, (wall as { fill: number[] }).fill);
  // drawn over the floor: after the last floor, and a desk across the column comes before it
  const withDesk = planDrawing({ ...d, items: [{ id: 'i', sku: 'flexi-sharing-4', x: 5, z: 4, r: 0, fin: {} }] });
  const iCol = withDesk.shapes.indexOf(box(withDesk, FREE)[0]), iDesk = withDesk.shapes.findIndex(s => s.k === 'poly' && !!s.stroke);
  assert.ok(iDesk > 0 && iCol > iDesk);
  // a column just outside the outer wall widens the drawing so it is not cut off
  const out = planDrawing({ ...d, plan: plan([{ id: 'c8', x: 14.5, z: 4, w: 0.6, d: 0.6 }]) });
  near(out.box.x1, 14.8 + 0.25); near(dr.box.x1, 14 + 0.25);
  // a column with no room near it is left out
  assert.equal(planDrawing({ ...d, plan: plan([{ id: 'c9', x: 40, z: 4, w: 0.5, d: 0.5 }]) }).shapes.length, none.shapes.length);
});
