import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCT, PRODUCTS } from '../src/catalog/products.ts';
import { openCad, readPlanContents, type CatalogItem } from '../src/ingest/cad/index.ts';
import { uid, type Design, type DrawingBoq, type Item, type Plan } from '../src/model/types.ts';
import { cleanDesign } from '../src/state/clean.ts';
import { fitDrawn, swapAll, swapDrawn } from '../src/state/drawn.ts';
import { useStore } from '../src/state/store.ts';
import { dxf, insert, line, rect } from './helpers/dxf.ts';

/* The review panel's swaps: a drawn piece furnished another way, and back. */

const catalog = PRODUCTS.filter(p => !p.hidden) as CatalogItem[];
const F = 'A-INT-FURN', W = 'A-WALL';
const CHAIR = { name: 'CH1', ents: [rect('0', 9.75, 9.75, 10.25, 10.25), line('0', 9.75, 9.7, 10.25, 9.7)] };
const ch = (x: number, y: number, rot = 0) => { const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); return insert(F, 'CH1', x - (10 * c - 10 * s), y - (10 * s + 10 * c), { rot }); };

/** a 20 × 12 m room with a tight row (three people on 2.4 m) and a row FLEXI seats, opened as Start.tsx opens it */
function opened(more: string[] = []): Design {
  const cad = openCad(dxf({ header: { $INSUNITS: 6 }, blocks: [CHAIR], ents: [
    rect(W, 0, 0, 20, 12), rect(W, -0.2, -0.2, 20.2, 12.2),
    rect(F, 1, 6, 3.4, 6.6), ch(1.4, 6.95, 180), ch(2.2, 6.95, 180), ch(3.0, 6.95, 180),
    rect(F, 8, 2, 10.4, 2.6), ch(8.6, 2.95, 180), ch(9.8, 2.95, 180), ...more,
  ] }));
  const a = cad.plans[0], toPlan = (x: number, y: number): [number, number] => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit];
  const { furniture: f } = readPlanContents(cad, a, catalog, toPlan);
  const plan: Plan = { height: 2.9, rooms: [{ id: 'r1', name: 'Office', type: 'open', rects: [[0, 0, 20, 12]] }], openings: [] };
  const items: Item[] = fitDrawn(f.items, plan).map(i => ({ id: uid('f'), ...i, fin: {} }));
  const boq: DrawingBoq = { file: 'office.dxf', lines: f.report.boq, blocks: f.report.blocks, alts: f.alts, chosen: { ...f.report.chosen } };
  return { plan, items, floors: {}, wallFinish: 'paint-white', light: 'morning', boq };
}
/** a design's pieces, without ids and finishes, in a fixed order */
const pieces = (d: Design) => d.items.map(i => `${i.src} ${i.sku} ${i.x.toFixed(3)} ${i.z.toFixed(3)} ${i.r.toFixed(3)}`).sort();
const tightOf = (d: Design) => Object.keys(d.boq!.chosen!).find(s => d.boq!.chosen![s] === 'drawn')!;

test('a tight row can be FLEXI instead, and back to the drawn size, exactly as imported', () => {
  const d = opened(), src = tightOf(d);
  assert.deepEqual(d.items.filter(i => i.src === src).map(i => i.sku).sort(), ['cad-desk-2400x600', 'echo', 'echo', 'echo']);
  const flexi = swapDrawn(d, src, 'flexi')!;
  assert.deepEqual(flexi.items.filter(i => i.src === src).map(i => i.sku).sort(), ['echo', 'echo', 'flexi-linear-2']);
  assert.equal(flexi.boq!.chosen![src], 'flexi');
  // the other row is untouched
  assert.deepEqual(pieces(flexi).filter(p => !p.startsWith(src + ' ')), pieces(d).filter(p => !p.startsWith(src + ' ')));
  const back = swapDrawn(flexi, src, 'drawn')!;
  assert.deepEqual(pieces(back), pieces(d));
  // removed: nothing for that drawn piece
  const gone = swapDrawn(d, src, 'removed')!;
  assert.equal(gone.items.filter(i => i.src === src).length, 0);
  assert.equal(swapDrawn(d, 'd99', 'flexi'), null, 'an unknown piece changes nothing');
});

test('a moved piece goes back to where it was drawn', () => {
  const d = opened(), src = tightOf(d);
  const moved = { ...d, items: d.items.map(i => i.src === src ? { ...i, x: i.x + 3, z: i.z + 2 } : i) };
  assert.deepEqual(pieces(swapDrawn(swapDrawn(moved, src, 'flexi')!, src, 'drawn')!), pieces(d));
});

test('"use FLEXI wherever it fits" and "keep everything as drawn"', () => {
  const d = opened();
  const flexi = swapAll(d, 'flexi');
  assert.ok(Object.values(flexi.boq!.chosen!).every(c => c === 'flexi'));
  assert.equal(flexi.items.filter(i => i.sku.startsWith('cad-')).length, 0);
  const drawn = swapAll(flexi, 'drawn');
  assert.equal(drawn.items.filter(i => i.sku === 'flexi-linear-2').length, 0);
  assert.equal(drawn.items.filter(i => i.sku.startsWith('cad-desk')).length, 2);
  assert.equal(swapAll(d, 'near'), d, 'nothing to do: the same design');
});

test('the store makes each swap one undo step', () => {
  const d = opened(), src = tightOf(d), s = useStore.getState();
  s.startPlan(d.plan, null, null, d.items, d.boq);
  const before = pieces(useStore.getState().design);
  useStore.getState().furnishDrawn(src, 'flexi');
  assert.notDeepEqual(pieces(useStore.getState().design), before);
  useStore.getState().undo();
  assert.deepEqual(pieces(useStore.getState().design), before);
  assert.equal(useStore.getState().design.boq!.chosen![src], 'drawn');
  useStore.getState().furnishAllDrawn('flexi'); useStore.getState().undo();
  assert.deepEqual(pieces(useStore.getState().design), before);
});

test('a saved design keeps its choices, and nothing it should not', () => {
  const d = swapDrawn(opened(), tightOf(opened()), 'flexi')!;
  const again = cleanDesign(JSON.parse(JSON.stringify(d)))!;
  assert.deepEqual(again.boq!.alts, d.boq!.alts);
  assert.deepEqual(again.boq!.chosen, d.boq!.chosen);
  assert.deepEqual(again.items.map(i => i.src).sort(), d.items.map(i => i.src).sort());
  // pieces named as no drawn piece is, ways with bad numbers, and odd keys are dropped
  const bad = JSON.parse(JSON.stringify(d));
  const [src] = Object.keys(bad.boq.alts);
  bad.boq.alts.d999 = bad.boq.alts[src]; bad.boq.alts.constructor = bad.boq.alts[src];
  bad.boq.alts[src].flexi[0].x = 'far'; bad.boq.chosen[src] = 'gold';
  bad.items[0].src = '<script>';
  const c = cleanDesign(bad)!;
  assert.ok(!Object.hasOwn(c.boq!.alts!, 'd999') && !Object.hasOwn(c.boq!.alts!, 'constructor'));
  assert.equal(c.boq!.alts![src].flexi, undefined);
  assert.ok(c.boq!.alts![src].drawn);
  assert.equal(c.boq!.chosen![src], undefined);
  assert.equal(c.items[0].src, undefined);
});

test('a row with an odd person a side: FLEXI with an end table is one way, the whole row as drawn the other', async () => {
  const { reviewOf } = await import('../src/quote/review.ts');
  // five a side on 6 × 1.2 m
  const d = opened([rect(F, 12, 8, 18, 9.2), ...[12.6, 13.8, 15.0, 16.2, 17.4].flatMap(x => [ch(x, 9.55, 180), ch(x, 7.65, 0)])]);
  const l = reviewOf(d).lines.find(q => q.seatsDrawn === 10)!;
  assert.equal(l.section, 'fits');
  assert.deepEqual(l.options.map(o => [o.choice, o.on, o.seats]), [['drawn', false, 10], ['flexi', true, 10]]);
  const mix = l.options[1];
  assert.equal(mix.title, '2 × FLEXI sharing workstation, 4 users + 1 × Table, 1200 × 1200 mm');
  assert.equal(mix.detail, '10 seats. The end table is at the drawn size, for the odd seat a side. Its price is on request.');
  // priced: the two workstations and the ten chairs; the end table is the one piece on request
  assert.equal(mix.price, 2 * PRODUCT['flexi-sharing-4'].price! + 10 * PRODUCT['echo'].price!); assert.equal(mix.request, 1);
  assert.equal(l.options[0].price, null); assert.equal(l.options[0].request, undefined);
  // as drawn and back again, exactly as it opened
  const src = l.srcs[0], drawn = swapDrawn(d, src, 'drawn')!;
  assert.deepEqual(drawn.items.filter(i => i.src === src).map(i => i.sku).sort(), ['cad-table-6000x1200', ...Array(10).fill('echo')]);
  assert.deepEqual(pieces(swapDrawn(drawn, src, 'flexi')!), pieces(d));
});

test('the panel lists each type of drawn piece with its ways, seats and prices', async () => {
  const { reviewOf, reviewSummary } = await import('../src/quote/review.ts');
  const d = opened(), r = reviewOf(d);
  assert.equal(r.seatsDrawn, 5); assert.equal(r.seatsPlaced, 5); assert.equal(r.asDrawn, 1);
  assert.equal(reviewSummary(r), '5 seats drawn, 5 placed. 1 row is shown at the drawn size.');
  const tight = r.lines.find(l => l.section === 'tight')!, fits = r.lines.find(l => l.section === 'fits')!;
  assert.deepEqual(tight.options.map(o => [o.choice, o.on]), [['drawn', true], ['flexi', false]]);
  assert.equal(tight.options[0].detail, '3 seats on a 2400 × 600 mm desk at the drawn size. Price on request.');
  assert.equal(tight.options[0].price, null);
  assert.equal(tight.options[1].title, '1 × FLEXI non-sharing workstation, 2 users');
  assert.equal(tight.options[1].detail, '2 seats. 1 person fewer than your drawing.');
  assert.ok(tight.options[1].price! > 0);
  assert.deepEqual(fits.options.map(o => [o.choice, o.on]), [['drawn', false], ['flexi', true]]);
  // after choosing FLEXI for the tight row, four of the five drawn seats are placed
  const { swapDrawn: swap } = await import('../src/state/drawn.ts');
  const after = reviewOf(swap(d, tight.srcs[0], 'flexi')!);
  assert.equal(reviewSummary(after), '5 seats drawn, 4 placed.');
});

test('the bill of quantities shows what is placed for each drawn piece now', async () => {
  const { boqNow, boqTotals } = await import('../src/quote/boq.ts');
  const d = opened(), src = tightOf(d), run = (b: DrawingBoq) => b.lines.filter(l => l.kind === 'run');
  const same = boqNow(d.boq!, d.items), counts = (b: DrawingBoq) => b.lines.map(l => [l.placed, l.fit, l.unseated ?? 0]);
  assert.deepEqual(counts(same), counts(d.boq!), 'nothing changed: the counts made when the drawing was opened');
  const now = boqNow(d.boq!, swapDrawn(d, src, 'flexi')!.items);
  assert.deepEqual(run(now).map(l => l.placed).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), [{ 'flexi-linear-2': 1 }, { 'flexi-linear-2': 1 }]);
  assert.equal(run(now).find(l => l.ids!.includes(src))!.unseated, 1);
  assert.equal(boqTotals(now).seatsPlaced, 4);
  // kind, size and quantity are the drawing's
  assert.deepEqual(now.lines.map(l => [l.kind, l.w, l.d, l.qty]), d.boq!.lines.map(l => [l.kind, l.w, l.d, l.qty]));
});
