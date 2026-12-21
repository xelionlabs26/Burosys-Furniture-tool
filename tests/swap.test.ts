import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCT } from '../src/catalog/products.ts';
import { blockedBy, type World } from '../src/model/placement.ts';
import { newRuleBreaks } from '../src/model/rules.ts';
import type { Design, Item, Plan } from '../src/model/types.ts';
import { deriveWalls } from '../src/model/walls.ts';
import { copiesOf, swapEvery, swapPiece, swapsFor } from '../src/state/swap.ts';

// one 10 × 8 m office, no doors
const plan: Plan = { height: 2.9, rooms: [{ id: 'A', name: 'Office', type: 'open', rects: [[0, 0, 10, 8]] }], openings: [] };
const world = (d: Design, rules: boolean): World => ({ plan: d.plan, walls: deriveWalls(d.plan), items: d.items, fp: sku => PRODUCT[sku], rules });
const design = (items: Item[]): Design => ({ plan, items, floors: {}, wallFinish: 'paint-white', light: 'morning' });
const at = (sku: string, x: number, z: number, r: number, id: string, fin: Record<string, string> = {}): Item => ({ id, sku, x, z, r, fin });
/** a piece with a chair at each of its places */
function seated(sku: string, x: number, z: number, r: number, id: string): Item[] {
  const p = PRODUCT[sku], c = Math.cos(r), s = Math.sin(r);
  return [at(sku, x, z, r, id), ...(p.slots ?? []).map(([lx, lz, lr], k) => at('echo', x + c * lx + s * lz, z - s * lx + c * lz, r + lr, `${id}c${k}`))];
}

test('a piece can be switched to the other products of its kind only', () => {
  assert.deepEqual(swapsFor('flexi-sharing-4').map(p => p.sku), ['flexi-linear-2']);
  for (const sku of ['flexi-sharing-4', 'echo', 'loop-meeting']) for (const p of swapsFor(sku)) {
    assert.equal(p.cat, PRODUCT[sku].cat); assert.ok(!p.hidden && !p.generic && p.sku !== sku);
  }
});

test('switching a 4-person workstation to a 2-person one keeps its spot, turn and finish, and re-seats its chairs', () => {
  const d = design([...seated('flexi-sharing-4', 5, 4, Math.PI / 2, 'w'), at('echo', 1, 1, 0, 'loose')]);
  d.items[0].fin = { top: 'lam-walnut', nope: 'x' };
  const top = PRODUCT['flexi-linear-2'].roles.top.options.includes('lam-walnut');
  const r = swapPiece(d, 'w', 'flexi-linear-2', world);
  assert.ok(r);
  const piece = r.design.items.find(i => i.id === 'w')!;
  assert.equal(piece.sku, 'flexi-linear-2');
  assert.equal(piece.x, 5); assert.equal(piece.z, 4); assert.equal(piece.r, Math.PI / 2);
  if (top) assert.equal(piece.fin.top, 'lam-walnut');
  assert.ok(!('nope' in piece.fin));
  assert.equal(r.chairs, 2);
  // the four old chairs are gone, the loose one stays, two new ones stand at the new places
  const chairs = r.design.items.filter(i => i.sku === 'echo');
  assert.equal(chairs.length, 3);
  assert.ok(chairs.some(c => c.id === 'loose'));
  assert.ok(!chairs.some(c => c.id.startsWith('wc')));
  // and switching back gives four places again
  const back = swapPiece(r.design, 'w', 'flexi-sharing-4', world)!;
  assert.equal(back.chairs, 4);
});

test('a switch that does not fit takes a free spot close by, or is refused', () => {
  // a 2-person desk with a cupboard right in front of where the deeper sharing desk would reach
  const d = design([at('flexi-linear-2', 5, 4, 0, 'w'), at('lhs-1200', 5, 4.85, 0, 's')]);
  const r = swapPiece(d, 'w', 'flexi-sharing-4', world);
  assert.ok(r);
  const piece = r.design.items.find(i => i.id === 'w')!;
  assert.ok(!blockedBy(world({ ...r.design, items: r.design.items.filter(i => i.id !== 'w') }, false), piece, piece.x, piece.z, piece.r));
  assert.ok(Math.hypot(piece.x - 5, piece.z - 4) <= 1);
  // boxed in on every side: nowhere to go
  const tight: Plan = { ...plan, rooms: [{ id: 'A', name: 'Nook', type: 'open', rects: [[0, 0, 2.7, 0.9]] }] };
  const t = { ...design([at('flexi-linear-2', 1.35, 0.45, 0, 'w')]), plan: tight };
  assert.equal(swapPiece(t, 'w', 'flexi-sharing-4', world), null);
});

test('planning guidance warns about a spot but never stops a piece going there', () => {
  // a 2-person desk with its seats 0.6 m from the south wall: free, but inside the 1.07 m behind a seat
  const d = design([]), probe = { id: 'new', sku: 'flexi-linear-2' }, z = 7.9 - 0.6 - 0.32, r = 0;
  assert.equal(blockedBy(world(d, false), probe, 5, z, r), null);
  assert.ok(newRuleBreaks(world(d, true), probe, 5, z, r).length > 0);
});

test('every copy of a piece changes in one step; one with no room stays as it was', () => {
  // three 4-person desks across the office with their chairs, and one 2-person desk in the nook room
  const two: Plan = { ...plan, rooms: [plan.rooms[0], { id: 'B', name: 'Nook', type: 'open', rects: [[10, 0, 12.7, 0.9]] }] };
  const d = { ...design([...seated('flexi-sharing-4', 2.5, 4, 0, 'a'), ...seated('flexi-sharing-4', 5.5, 4, 0, 'b'), ...seated('flexi-sharing-4', 8.5, 4, 0, 'c')]), plan: two };
  assert.deepEqual(copiesOf(d, 'flexi-sharing-4'), ['a', 'b', 'c']);
  assert.deepEqual(copiesOf(d, 'flexi-sharing-4', 'B'), []);
  const r = swapEvery(d, 'flexi-sharing-4', 'flexi-linear-2', world);
  assert.equal(r.changed, 3); assert.deepEqual(r.skipped, []);
  assert.equal(r.design.items.filter(i => i.sku === 'flexi-linear-2').length, 3);
  assert.equal(r.design.items.filter(i => i.sku === 'flexi-sharing-4').length, 0);
  // 2 chairs at each new desk, the old 4 at each gone
  assert.equal(r.chairs, 6); assert.equal(r.design.items.filter(i => i.sku === 'echo').length, 6);
  for (const it of r.design.items) assert.equal(blockedBy(world({ ...r.design, items: r.design.items.filter(i => i.id !== it.id) }, false), it, it.x, it.z, it.r), null, it.id);
  // back again, in one room only: the desk in the nook has no room to grow and is left as it is
  const nook = { ...r.design, items: [...r.design.items, at('flexi-linear-2', 11.35, 0.45, 0, 'n')] };
  const room = swapEvery(nook, 'flexi-linear-2', 'flexi-sharing-4', world, 'B');
  assert.equal(room.changed, 0); assert.deepEqual(room.skipped, ['n']); assert.equal(room.design, nook);
  const all = swapEvery(nook, 'flexi-linear-2', 'flexi-sharing-4', world);
  assert.equal(all.changed, 3); assert.deepEqual(all.skipped, ['n']);
});

test('changing every copy is quick on a large office', () => {
  // 120 two-person desks in rows, 240 chairs
  const big: Plan = { ...plan, rooms: [{ id: 'A', name: 'Floor', type: 'open', rects: [[0, 0, 40, 40]] }] };
  const items: Item[] = [];
  for (let row = 0; row < 12; row++) for (let k = 0; k < 10; k++) items.push(...seated('flexi-linear-2', 2 + k * 3.6, 2 + row * 3.2, 0, `w${row}-${k}`));
  const d = { ...design(items), plan: big }, t = performance.now();
  const r = swapEvery(d, 'flexi-linear-2', 'flexi-sharing-4', world);
  assert.equal(r.changed + r.skipped.length, 120);
  assert.ok(r.changed >= 100, `${r.changed} changed`);
  assert.ok(performance.now() - t < 4000, `${Math.round(performance.now() - t)} ms`);
});
