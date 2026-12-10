import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCT } from '../src/catalog/products.ts';
import { samplePlan } from '../src/model/planTools.ts';
import type { Design } from '../src/model/types.ts';
import { buildQuote } from '../src/quote/quote.ts';
import { cleanDesign, cleanProfile } from '../src/state/clean.ts';

const desk = Object.values(PRODUCT).find(p => p.surface && !p.round)!;
const good = (): Design => {
  const plan = { ...samplePlan(), partitions: [{ id: 'p1', hz: false, c: 6, u: 2, kind: 'glass' as const, film: 'band' as const }] };
  return {
    plan, items: [{ id: 'i1', sku: desk.sku, x: 12, z: 4, r: 0, fin: { top: 'lam-oak' } }],
    floors: Object.fromEntries(plan.rooms.map(r => [r.id, 'carpet-grey'])), wallFinish: 'paint-white', light: 'noon',
    profile: { industry: 'legal', style: 'corporate-classic' }, ignoredChecks: ['k1'],
  };
};

test('a design in good order comes through unchanged', () => {
  const d = good(); d.items[0].fin = { top: Object.keys(PRODUCT[desk.sku].roles).length ? PRODUCT[desk.sku].roles[Object.keys(PRODUCT[desk.sku].roles)[0]].def : 'paint-white' };
  assert.deepEqual(cleanDesign(JSON.parse(JSON.stringify(d))), d);
});

test('names every JavaScript object has never reach the planner as a product, finish, look or id', () => {
  for (const bad of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    const raw = JSON.parse(JSON.stringify({ ...good(), wallFinish: bad, light: bad, profile: { style: bad, industry: bad, motive: bad } }));
    raw.items.push({ id: bad, sku: bad, x: 1, z: 1, r: 0, fin: { [bad]: bad, top: bad } });
    raw.floors[raw.plan.rooms[0].id] = bad; raw.plan.rooms[0].type = bad; raw.plan.rooms[1].id = bad;
    const d = cleanDesign(raw)!;
    assert.equal(d.items.length, 1, bad);
    assert.deepEqual(d.profile, {}); assert.equal(d.wallFinish, 'paint-white'); assert.equal(d.light, 'morning');
    assert.equal(d.plan.rooms[0].type, 'open'); assert.notEqual(d.plan.rooms[1].id, bad);
    assert.ok(Object.values(d.floors).every(f => f !== bad));
    assert.doesNotThrow(() => buildQuote(d));
  }
  assert.deepEqual(cleanProfile({ style: 'constructor', industry: 'technology', website: 'example.com', skipped: true }), { industry: 'technology', website: 'example.com', skipped: true });
  // the newer answers: only ids the chat offers, each space once
  assert.deepEqual(cleanProfile({ size: '26-50', work: 'hybrid', when: 'month', spaces: ['meeting', 'meeting', 'toString', 7, 'pantry'] }), { size: '26-50', work: 'hybrid', spaces: ['meeting', 'pantry'], when: 'month' });
  assert.deepEqual(cleanProfile({ size: 'huge', work: 'constructor', when: 5, spaces: 'meeting' }), {});
});

test('a design saved by an older planner, or damaged, is repaired', () => {
  const raw = JSON.parse(JSON.stringify(good()));
  delete raw.floors; delete raw.plan.openings; delete raw.plan.height; delete raw.items[0].fin; delete raw.items[0].r; delete raw.light; delete raw.wallFinish;
  raw.plan.rooms[0].rects = []; raw.plan.rooms[1].rects.push([5, 5, 4, 4], [1, 2, 3]);
  raw.items.push({ id: 'i1', sku: desk.sku, x: 2, z: 2 }, { sku: desk.sku, x: 'NaN', z: 1 }, { sku: desk.sku, x: 1e9, z: 1 }, null, 'x', { sku: 'stand-kx36', x: 1, z: 1 });
  raw.points = [{ id: 'c1', x: 10, z: 3 }, { x: null, z: 1 }];
  const d = cleanDesign(raw)!;
  assert.equal(d.plan.rooms.length, good().plan.rooms.length - 1, 'a room with no area is left out');
  assert.equal(d.plan.rooms[0].rects.length, good().plan.rooms[1].rects.length, 'broken rectangles are left out');
  assert.deepEqual(d.plan.openings, []); assert.equal(d.plan.height, 2.9);
  assert.equal(d.items.length, 2, 'pieces with no place, a place far off, or a retired product are left out');
  assert.deepEqual(d.items[0].fin, {}); assert.equal(d.items[0].r, 0);
  assert.notEqual(d.items[0].id, d.items[1].id, 'ids are made unique');
  assert.deepEqual(Object.keys(d.floors).sort(), d.plan.rooms.map(r => r.id).sort(), 'every room has a floor');
  assert.equal(Object.hasOwn(d, 'points'), false, 'cable points placed by hand in an older planner are dropped: the floor boxes follow the desks'); assert.equal(d.wallFinish, 'paint-white'); assert.equal(d.light, 'morning');
});

test('a piece whose product is not known yet stays: products from the models folder arrive after start-up', () => {
  const raw = { ...good(), items: [{ id: 'n1', sku: 'new-chair-2027', x: 3, z: 3, r: 0, fin: {} }] };
  assert.equal(cleanDesign(raw)!.items[0].sku, 'new-chair-2027');
});

test('nothing usable is no design', () => {
  for (const v of [null, undefined, 'x', 42, [], {}, { plan: {} }, { plan: { rooms: [{ rects: [[0, 0, 0, 5]] }] } }]) assert.equal(cleanDesign(v), null);
});
