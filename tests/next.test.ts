// Fewer steps on screen (approved 23 Dec): when a CAD drawing opens straight in 3D, the one next step the bar offers,
// and "Try another style", which takes back what we placed and nothing the customer added.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCT, cadProduct } from '../src/catalog/products.ts';
import { samplePlan } from '../src/model/planTools.ts';
import { checkDesign } from '../src/model/rules.ts';
import type { Design, DrawingBoq, Item } from '../src/model/types.ts';
import { deriveWalls, roomAt } from '../src/model/walls.ts';
import { forSaving } from '../src/quote/saved.ts';
import { cleanDesign } from '../src/state/clean.ts';
import { emptyRooms, furnishAgain, takeBack } from '../src/state/furnish.ts';
import { atDrawnSize, nextStep, opensIn3D } from '../src/state/next.ts';
import { swapsFor, swapPiece } from '../src/state/swap.ts';

const world = (d: Design, rules: boolean) => ({ plan: d.plan, walls: deriveWalls(d.plan), items: d.items, fp: (s: string) => PRODUCT[s], rules });
const office = (): Design => ({ plan: samplePlan(), items: [], floors: {}, wallFinish: 'paint-white', light: 'morning' });
const furnish = (d: Design, style = 'warm-minimal') => { const r = furnishAgain(d, style, world); assert.ok(r); return r; };

test('a drawing that reads cleanly opens in 3D; one with no outer walls or no door opens in the floor plan', () => {
  const plan = samplePlan();
  assert.equal(opensIn3D(plan, false), true);
  assert.equal(opensIn3D(plan, true), false, 'we drew the boundary: the customer has to check it');
  assert.equal(opensIn3D({ ...plan, openings: plan.openings.filter(o => o.kind === 'window') }, false), false, 'no door found');
  assert.equal(opensIn3D({ ...plan, rooms: [] }, false), false);
});

test('one next step at a time, and none once it is closed', () => {
  const d = office();
  assert.equal(nextStep(d)!.title, 'This office is empty.');
  assert.equal(nextStep({ ...d, nextOff: ['empty'] }), null);
  const f = furnish(d), n = nextStep(f)!;
  assert.equal(n.step, 'after'); assert.match(n.title, /^Furnished in Warm Minimal: desks for \d+ people\.$/); assert.equal(n.text, 'Undo takes it back.');
  assert.equal(nextStep({ ...f, nextOff: ['after'] }), null, 'rooms still empty are ones we tried');
  // everything we placed was deleted: there is nothing to say about it any more
  assert.equal(nextStep({ ...f, items: [] }), null);
  assert.equal(nextStep({ ...f, items: [], furnished: undefined })!.step, 'empty', 'Remove all furniture starts over');
});

test('drawn pieces priced on request come before the empty rooms, and only those our range has a product for', () => {
  const d = office(), r = d.plan.rooms[0].rects[0], x = (r[0] + r[2]) / 2, z = (r[1] + r[3]) / 2, sku = 'cad-desk-1900x800'; assert.ok(cadProduct(sku));
  const items: Item[] = ['d0', 'd1', 'd2'].map((src, i) => ({ id: `i${i}`, sku, x: x + i * 0.1, z, r: 0, fin: {}, src }));
  const seed = [{ sku, x, z, r: 0 }], near = [{ sku: 'loop-cabin', x, z, r: 0 }];
  const boq: DrawingBoq = { file: 'a.dxf', lines: [], blocks: [], alts: { d0: { drawn: seed, near }, d1: { drawn: seed }, d2: { drawn: seed, near } }, chosen: { d0: 'drawn', d1: 'drawn', d2: 'near' } };
  const drawn = { ...d, items, boq };
  assert.equal(atDrawnSize(drawn), 1, 'd1 has no product of ours, d2 is switched already');
  assert.equal(nextStep(drawn)!.title, '1 piece is at the drawn size, priced on request.');
  const after = nextStep({ ...drawn, nextOff: ['drawing'] })!;
  assert.equal(after.step, 'empty'); assert.match(after.title, /^\d+ rooms are still empty\.$/);
});

test('try another style takes back what we placed, and keeps what the customer added', () => {
  const first = furnish(office()), open = first.plan.rooms.find(r => r.type === 'open')!;
  // a storage unit of the customer's own in a room we furnished, and a copy of one of our chairs
  const ours = first.items.find(i => PRODUCT[i.sku].tuck)!, q = open.rects[0];
  const mine: Item[] = [{ id: 'mine-1', sku: 'zara-1', x: q[0] + 0.7, z: q[1] + 0.7, r: 0, fin: {} }, { ...ours, id: 'mine-2', x: q[2] - 0.5, z: q[3] - 0.5 }];
  const d = { ...first, items: [...first.items.filter(i => Math.hypot(i.x - mine[0].x, i.z - mine[0].z) > 1.5 && Math.hypot(i.x - mine[1].x, i.z - mine[1].z) > 1.5), ...mine] };
  const next = furnish(d, 'tech-bold'), ids = new Set(next.items.map(i => i.id));
  for (const m of mine) assert.deepEqual(next.items.find(i => i.id === m.id), m, 'stays exactly as it was');
  assert.equal(first.items.some(i => ids.has(i.id)), false, 'nothing of the first furnishing is left');
  assert.ok(next.items.filter(i => roomAt(next.plan.rooms, i.x, i.z)?.id === open.id).length > 10, 'the room with a piece of the customer in it is furnished again, round it');
  assert.equal(next.furnished!.style, 'tech-bold'); assert.equal(next.furnished!.ids.length, next.items.length - 2);
  const added = new Set(next.furnished!.ids);
  assert.deepEqual(checkDesign(world(next, true)).filter(v => added.has(v.itemId)), [], 'and what we add still keeps the planning guidance');
});

test('a desk we placed that was switched to another product goes too, with the chairs put at it', () => {
  const f = furnish(office()), desk = f.items.find(i => PRODUCT[i.sku].cat === 'workstations' && swapsFor(i.sku).length)!;
  const s = swapPiece(f, desk.id, swapsFor(desk.sku)[0].sku, world); assert.ok(s && s.chairs > 0);
  assert.deepEqual(takeBack(s.design).items, []);
  assert.equal(emptyRooms(takeBack(s.design)).length, emptyRooms(office()).length);
});

test('a design kept in the browser remembers what we placed; a saved quotation does not', () => {
  const f = { ...furnish(office()), nextOff: ['after' as const] }, back = cleanDesign(JSON.parse(JSON.stringify(f)))!;
  assert.deepEqual(back.furnished, f.furnished); assert.deepEqual(back.nextOff, ['after']);
  // damaged: pieces that are not there, a style we do not have, a step we do not know
  const odd = cleanDesign({ ...f, furnished: { ...f.furnished, ids: ['gone', f.items[0].id, 7], rooms: ['constructor'], seats: 'x' }, nextOff: ['toString', 'empty'] })!;
  assert.deepEqual(odd.furnished!.ids, [f.items[0].id]); assert.deepEqual(odd.furnished!.rooms, []); assert.equal(odd.furnished!.seats, 0); assert.deepEqual(odd.nextOff, ['empty']);
  assert.equal(cleanDesign({ ...f, furnished: { ...f.furnished, style: 'constructor' } })!.furnished, undefined);
  const saved = forSaving(f); assert.equal('furnished' in saved || 'nextOff' in saved, false);
});

test('the team size: the bar says where we stopped, or how many fit', () => {
  const f = furnish({ ...office(), profile: { size: '1-10' } }), n = nextStep(f)!;
  assert.ok(f.furnished!.seats <= 10); assert.match(n.text, /^We stopped at \d+ for your team of 1–10\. There is room for \d+\.$/);
  assert.match(nextStep(furnish({ ...office(), profile: { size: '51-100' } }))!.text, /^(Only \d+ fit; your team is 51–100\.|We stopped)/);
});
