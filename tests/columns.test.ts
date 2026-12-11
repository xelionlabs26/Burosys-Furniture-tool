import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import handler from '../api/quotes.ts';
import * as THREE from 'three';
import { PRODUCT, PRODUCTS } from '../src/catalog/products.ts';
import { COLUMN_GAP, boxLinks, cableRuns } from '../src/model/cables.ts';
import { blockedBy, freeSpotNear, inColumn, resolveMove, type Footprint, type World } from '../src/model/placement.ts';
import { regularize, scalePlan } from '../src/model/planTools.ts';
import { checkDesign, checkPlacement, explain } from '../src/model/rules.ts';
import type { Column, Design, Item, Plan } from '../src/model/types.ts';
import { columnsOf, deriveWalls, withWallKind, withoutWall } from '../src/model/walls.ts';
import { cleanLead } from '../src/quote/lead.ts';
import { planDrawing } from '../src/quote/plan2d.ts';
import { buildQuote } from '../src/quote/quote.ts';
import { forSaving, summaryOf } from '../src/quote/saved.ts';
import { cleanDesign } from '../src/state/clean.ts';
import { EYE, planTour, roundPillars } from '../src/three/walkthrough.ts';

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

test('a column behind a seat counts as a wall does', () => {
  // FLEXI linear, 2.4 × 0.64, people on its +z side; the column's face is at z = 3.7
  const LIN = 'flexi-linear-2', at = (items: Item[], cols: Column[] = [FREE, BURIED]): World => { const pl = plan(cols); return { plan: pl, walls: deriveWalls(pl), items, fp: k => PRODUCT[k], rules: true }; };
  const desk = (gap: number, x = 5): Item => ({ id: 'a', sku: LIN, x, z: 3.7 - gap - 0.32, r: 0, fin: {} });
  const v = checkDesign(at([desk(0.6)]));
  assert.deepEqual(v.map(x => [x.rule, x.severity, x.key, x.columnId]), [['seat-wall', 'block', 'seat-wall:a:0', 'c1']], 'one entry: no narrow-walkway note for the same column');
  assert.ok(Math.abs(v[0].measured - 0.6) < 0.011);
  assert.equal(explain(v[0]), 'Leave 1.07 m (3′6″) behind a seat. This one is 0.60 m (2′) from the column.');
  assert.deepEqual(checkDesign(at([desk(0.6)], [])), [], 'no column, nothing to say');
  assert.deepEqual(checkDesign(at([desk(1.1)])), [], '1.10 m behind the seat is enough');
  // the column stands past the end of the desk, not behind the seat
  assert.deepEqual(checkDesign(at([desk(0.6, 5 + 0.25 + 1.2 + 1.0)])), []);
  // the piece in hand is checked the same way, so it turns amber and the toast names the column
  const w = at([]), d = desk(0.6);
  assert.deepEqual(checkPlacement(w, d, d.x, d.z, 0).map(x => x.columnId), ['c1']);
  // rules only warn: the column does not stop the desk from standing there
  assert.equal(blockedBy({ ...at([d]), rules: false }, d, d.x, d.z, 0), null);
});

test('a piece that pinches the walkway past a free-standing column is flagged', () => {
  const STORE = 'lhs-1200', p = PRODUCT[STORE];   // 1.2 × 0.444, nobody sits at it
  const at = (items: Item[]): World => { const pl = plan(); return { plan: pl, walls: deriveWalls(pl), items, fp: k => PRODUCT[k], rules: true }; };
  const beside = (gap: number): Item => ({ id: 'a', sku: STORE, x: 5, z: 3.7 - gap - p.d / 2, r: 0, fin: {} });
  const v = checkDesign(at([beside(0.6)]));
  assert.deepEqual(v.map(x => [x.rule, x.severity, x.key, x.columnId]), [['aisle', 'warn', 'aisle:a:c1', 'c1']]);
  assert.equal(explain(v[0]), 'Check: the walkway past the column is 0.60 m (2′); 0.90 m (2′11″) is the usual minimum.');
  assert.deepEqual(checkDesign(at([beside(0.1)])), [], 'a piece against the column leaves no walkway to check');
  assert.deepEqual(checkDesign(at([beside(1.0)])), []);
  // a column in a wall is part of the wall: a piece 0.6 m from it is not reported (walkways along walls are not measured)
  assert.deepEqual(checkDesign(at([{ id: 'a', sku: STORE, x: 10 - 0.2 - 0.6 - p.d / 2, z: 2, r: Math.PI / 2, fin: {} }])), []);
  // a chair is easy to move and is never reported
  assert.deepEqual(checkDesign(at([{ id: 'a', sku: PRODUCTS.find(q => q.tuck)!.sku, x: 5, z: 3.7 - 0.6 - 0.3, r: 0, fin: {} }])), []);
});

test('cables go round a column, never through it', () => {
  const DESK = 'cad-desk-1200x600', it = (id: string, x: number, z: number): Item => ({ id, sku: DESK, x, z, r: 0, fin: {} });
  const through = (path: [number, number, number][], c: Column) => path.some((q, i) => i > 0 && q[1] === path[i - 1][1]
    && Math.max(q[0], path[i - 1][0]) > c.x - c.w / 2 + 1e-6 && Math.min(q[0], path[i - 1][0]) < c.x + c.w / 2 - 1e-6 && Math.max(q[2], path[i - 1][2]) > c.z - c.d / 2 + 1e-6 && Math.min(q[2], path[i - 1][2]) < c.z + c.d / 2 - 1e-6);
  const square = (path: [number, number, number][]) => path.every((q, i) => i === 0 || Math.abs(q[0] - path[i - 1][0]) < 1e-9 || Math.abs(q[2] - path[i - 1][2]) < 1e-9);
  // a desk each side of the column, in line with it: the link between their floor boxes steps round the column
  const items = [it('a', 3, 4), it('b', 7, 4)];
  const straight = boxLinks({ plan: plan([]), items: [...items] } as unknown as Design);
  assert.equal(straight.length, 1); assert.equal(straight[0].path.length, 2); near(straight[0].length, 4);
  const round = boxLinks({ plan: plan(), items: [...items] } as unknown as Design);
  assert.equal(round.length, 1);
  assert.ok(!through(round[0].path, FREE) && square(round[0].path), JSON.stringify(round[0].path));
  assert.deepEqual([round[0].path[0], round[0].path.at(-1)], [straight[0].path[0], straight[0].path[1]], 'it still starts and ends at the two boxes');
  // out to the column's face and 0.1 m past it, twice: 4 m becomes 4.8 m
  assert.ok(Math.abs(round[0].length - (4 + 2 * (FREE.d / 2 + COLUMN_GAP))) < 1e-6, String(round[0].length));
  assert.ok(round[0].path.every(q => Math.abs(q[2] - 4) < 1e-9 || Math.abs(Math.abs(q[2] - 4) - (FREE.d / 2 + COLUMN_GAP)) < 1e-6));
  // a column where the corner of the route would be: the cable takes the other corner, and is no longer
  const corner: Column = { id: 'c5', x: 7, z: 2, w: 0.5, d: 0.5 }, far = [it('a', 3, 2), it('b', 7, 6)];
  const before = boxLinks({ plan: plan([]), items: [...far] } as unknown as Design)[0], after = boxLinks({ plan: plan([corner]), items: [...far] } as unknown as Design)[0];
  assert.deepEqual(before.path.map(q => [q[0], q[2]]), [[3, 2], [7, 2], [7, 6]]);
  assert.deepEqual(after.path.map(q => [q[0], q[2]]), [[3, 2], [3, 6], [7, 6]]);
  near(after.length, before.length);
  // every run of a design: feeds into the desks too
  for (const r of cableRuns({ plan: plan(), items: [...items, it('c', 5, 6.5)] } as unknown as Design)) assert.ok(!through(r.path, FREE) && square(r.path.slice(0, r.link ? undefined : -1)), JSON.stringify(r.path));
});

test('the walkthrough steps round a column and never stops in one', () => {
  const inBox = (x: number, z: number, c: Column, e: number) => Math.abs(x - c.x) < c.w / 2 + e && Math.abs(z - c.z) < c.d / 2 + e;
  // a straight walk through the column's middle gets a point beside it
  const pts = roundPillars([new THREE.Vector3(2, EYE, 4), new THREE.Vector3(8, EYE, 4)], [FREE], plan().rooms);
  assert.equal(pts.length, 3);
  assert.ok(Math.abs(pts[1].z - 4) >= FREE.d / 2 + 0.4 && Math.abs(pts[1].x - 5) < 1e-9 && pts[1].y === EYE, JSON.stringify(pts[1]));
  // a walk that passes well clear is left alone
  assert.equal(roundPillars([new THREE.Vector3(2, EYE, 6), new THREE.Vector3(8, EYE, 6)], [FREE], plan().rooms).length, 2);
  // the whole tour: the column stands at the very middle of the office, where the walk used to stop and look round
  const p = { ...plan(), openings: [...plan().openings, { id: 'out', kind: 'door' as const, hz: true, c: 8, u: 5, w: 1 }] };
  const tour = planTour(p, deriveWalls(p), [], () => undefined)!;
  assert.equal(tour.rooms, 2);
  for (const leg of tour.legs) {
    if (leg.kind === 'look') assert.ok(!inBox(leg.at.x, leg.at.z, FREE, 0.4), 'looks round from a clear spot');
    if (leg.kind === 'move') for (let k = 0; k <= 60; k++) { const q: THREE.Vector3 = leg.curve.getPointAt(k / 60); assert.ok(!inBox(q.x, q.z, FREE, 0.15), `walks clear of the column (${q.x.toFixed(2)}, ${q.z.toFixed(2)})`); }
  }
  // without the column the walk goes straight through that spot, so the test above means something
  const open = { ...p, columns: [] }, plain = planTour(open, deriveWalls(open), [], () => undefined)!;
  assert.ok(plain.legs.some(leg => leg.kind === 'move' && Array.from({ length: 61 }, (_, k) => leg.curve.getPointAt(k / 60)).some(q => inBox(q.x, q.z, FREE, 0.15))));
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
