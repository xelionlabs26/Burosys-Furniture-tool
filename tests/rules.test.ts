import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCT, PRODUCTS } from '../src/catalog/products.ts';
import { polyDistance } from '../src/model/obb.ts';
import { blockedBy, freeSpotNear, resolveMove, type World } from '../src/model/placement.ts';
import { RULES, checkDesign, checkPlacement, explain, fmtLen, newRuleBreaks, openChecks, seatSidesOf, zonesFor } from '../src/model/rules.ts';
import type { Item, Opening, Plan } from '../src/model/types.ts';
import { deriveWalls } from '../src/model/walls.ts';

const near = (a: number, b: number, tol = 0.011) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

/*
 * A 10 × 8 m office (A) with a 4 × 8 m room (B) on its right.
 * Wall faces inside A: north z = 0.1, south z = 7.9, west x = 0.1, east (the wall to B) x = 9.95.
 * Doors: one between A and B at z = 4, one to the outside in A's south wall at x = 2.
 */
const DOORS: Opening[] = [{ id: 'dAB', kind: 'door', hz: false, c: 10, u: 4, w: 0.9 }, { id: 'dOut', kind: 'door', hz: true, c: 8, u: 2, w: 0.9 }];
const planOf = (openings = DOORS): Plan => ({ height: 2.9, rooms: [{ id: 'A', name: 'Office', type: 'open', rects: [[0, 0, 10, 8]] }, { id: 'B', name: 'Room', type: 'cabin', rects: [[10, 0, 14, 8]] }], openings });
let n = 0;
const item = (sku: string, x: number, z: number, r = 0, id = `i${++n}`): Item => ({ id, sku, x, z, r, fin: {} });
const world = (items: Item[], rules = true, plan = planOf()): World => ({ plan, walls: deriveWalls(plan), items, fp: sku => PRODUCT[sku], rules });
const rulesOf = (w: World) => checkDesign(w).map(v => v.rule);
const LIN = 'flexi-linear-2', SHARE = 'flexi-sharing-4', STORE = 'lhs-1200';   // 2.4 × 0.64 (seats on +z), 2.406 × 1.2 (both sides), 1.2 × 0.444

test('lengths are shown in metres and feet', () => {
  assert.equal(fmtLen(1.07), '1.07 m (3′6″)');
  assert.equal(fmtLen(1.83), '1.83 m (6′)');
  assert.equal(fmtLen(1.22), '1.22 m (4′)');
  assert.equal(fmtLen(0.9), '0.90 m (2′11″)');
  assert.equal(fmtLen(0.85), '0.85 m (2′9″)');
});

test('seat sides come from the chair places; an L-shaped desk states its own', () => {
  assert.deepEqual(seatSidesOf(PRODUCT[LIN]), [{ a: [-1.2, 0.32], b: [1.2, 0.32], n: [0, 1] }]);
  assert.deepEqual(seatSidesOf(PRODUCT[SHARE]).map(s => s.n), [[0, 1], [0, -1]]);
  assert.deepEqual(seatSidesOf(PRODUCT['loop-cabin']), [{ a: [-0.47, -0.14], b: [0.9, -0.14], n: [0, 1] }]);
  // a meeting table seats people on all four sides
  assert.deepEqual(seatSidesOf(PRODUCT['loop-meeting']).map(s => s.n.join()).sort(), ['-1,0', '0,-1', '0,1', '1,0']);
  assert.deepEqual(seatSidesOf(PRODUCT['echo']), []);
  assert.deepEqual(seatSidesOf(PRODUCT[STORE]), []);
  // no desk or table with chair places may slip past the rules
  for (const p of PRODUCTS) if (RULES.appliesTo.includes(p.cat) && p.slots?.length && !p.round) assert.ok(seatSidesOf(p).length > 0, `${p.sku} has a seat side`);
  // a chair place inside the outline, with nothing declared: an edge is assumed in front of the chair
  const odd = seatSidesOf({ w: 2, d: 2, cat: 'desks', slots: [[0.3, 0.2, Math.PI]] });
  assert.equal(odd.length, 1); assert.deepEqual(odd[0].n, [0, 1]);
  near(odd[0].a[0], -0.05, 1e-9); near(odd[0].b[0], 0.65, 1e-9); near(odd[0].a[1], 0, 1e-9);
});

test('a seat needs 1.07 m to the wall behind it', () => {
  // seat edge at z = 7.4, the south wall face at 7.9
  let v = checkDesign(world([item(LIN, 6, 7.08)]));
  assert.equal(v.length, 1);
  assert.equal(v[0].rule, 'seat-wall'); assert.equal(v[0].severity, 'block'); near(v[0].measured, 0.5); assert.equal(v[0].required, 1.07);
  assert.equal(explain(v[0]), 'Leave 1.07 m (3′6″) behind a seat. This one is 0.50 m (1′8″) from the wall.');
  // 1.10 m: fine. Exactly 1.07 m: fine.
  assert.deepEqual(checkDesign(world([item(LIN, 6, 7.9 - 1.1 - 0.32)])), []);
  assert.deepEqual(checkDesign(world([item(LIN, 6, 7.9 - 1.07 - 0.32)])), []);
  // the wall behind the desk's back, or beside its end, is no problem
  assert.deepEqual(checkDesign(world([item(LIN, 1.32, 0.44)])), []);
});

test('the seat side turns with the piece', () => {
  // turned a quarter: people face −x and have the wall to room B behind them (face at x = 9.95)
  let v = checkDesign(world([item(LIN, 9.95 - 0.5 - 0.32, 1.4, Math.PI / 2)]));
  assert.deepEqual(v.map(x => x.rule), ['seat-wall']); near(v[0].measured, 0.5);
  // turned half round: the north wall (face at z = 0.1) is behind them
  v = checkDesign(world([item(LIN, 5, 0.1 + 0.5 + 0.32, Math.PI)]));
  assert.deepEqual(v.map(x => x.rule), ['seat-wall']); near(v[0].measured, 0.5);
  // the same spots are fine for a desk that backs onto the wall instead
  assert.deepEqual(checkDesign(world([item(LIN, 5, 0.1 + 0.34)])), []);
});

test('a sharing desk has seats on both sides', () => {
  assert.deepEqual(checkDesign(world([item(SHARE, 5, 4)])), []);
  assert.deepEqual(rulesOf(world([item(SHARE, 5, 0.1 + 0.6 + 0.6)])), ['seat-wall']);
  assert.deepEqual(rulesOf(world([item(SHARE, 5, 7.9 - 0.6 - 0.6)])), ['seat-wall']);
});

test('rows back to back need 1.83 m between the desk edges', () => {
  // A's people look north; B is turned round, so the two rows sit back to back
  const a = item(LIN, 5, 3, 0, 'a'), b = (gap: number) => item(LIN, 5, 3.32 + gap + 0.32, Math.PI, 'b');
  const v = checkDesign(world([a, b(1.4)]));
  assert.equal(v.length, 1);
  assert.equal(v[0].rule, 'back-to-back'); assert.equal(v[0].severity, 'block'); near(v[0].measured, 1.4); assert.equal(v[0].key, 'back-to-back:a:b');
  assert.equal(explain(v[0]), 'Back-to-back desks need 1.83 m (6′) between them. These are 1.40 m (4′7″) apart.');
  assert.deepEqual(checkDesign(world([a, b(1.9)])), []);
  assert.deepEqual(checkDesign(world([a, b(1.83)])), []);
  // rows that only just pass each other sideways (5 cm) are not back to back
  assert.deepEqual(checkDesign(world([item(LIN, 4, 3, 0, 'a'), item(LIN, 4 + 2.4 - 0.05, 3.32 + 1.4 + 0.32, Math.PI, 'b')])), []);
});

test('nothing may stand in the 1.07 m behind a seat', () => {
  // two desks facing the same way, the second one's back 1.00 m behind the first one's seat edge
  const a = item(LIN, 5, 3, 0, 'a'), v = checkDesign(world([a, item(LIN, 5, 3.32 + 1.0 + 0.32, 0, 'b')]));
  assert.equal(v.length, 1);
  assert.equal(v[0].rule, 'seat-piece'); assert.equal(v[0].itemId, 'a'); assert.equal(v[0].otherId, 'b'); near(v[0].measured, 1.0);
  assert.deepEqual(checkDesign(world([a, item(LIN, 5, 3.32 + 1.1 + 0.32, 0, 'b')])), []);
  // chairs move, so a chair behind a seat is not a problem
  assert.deepEqual(checkDesign(world([a, item('echo', 5, 3.32 + 0.5)])), []);
});

test('placing a piece also checks the seats it would crowd', () => {
  const a = item(LIN, 5, 3, 0, 'a'), w = world([a]);
  const v = checkPlacement(w, { id: 'new', sku: STORE }, 5, 3.32 + 0.5 + 0.222, 0);
  assert.deepEqual(v.map(x => [x.rule, x.itemId, x.otherId]), [['seat-piece', 'a', 'new']]);
  near(v[0].measured, 0.5);
  assert.equal(blockedBy(w, { id: 'new', sku: STORE }, 5, 3.32 + 0.5 + 0.222, 0), 'rule');
  assert.equal(blockedBy(w, { id: 'new', sku: STORE }, 5, 3.32 + 1.1 + 0.222, 0), null);
  assert.equal(blockedBy({ ...w, rules: false }, { id: 'new', sku: STORE }, 5, 3.32 + 0.5 + 0.222, 0), null);
});

test('doors keep 1.22 m clear, on every side that has a room', () => {
  // three clear spaces: both sides of the door between the rooms, and inside the door to the outside
  assert.equal(zonesFor(world([]), null).doors.length, 3);
  const at = (x: number, z: number, r: number) => checkDesign(world([item(STORE, x, z, r, 's')]));
  let v = at(9.95 - 0.5 - 0.222, 4, Math.PI / 2);
  assert.deepEqual(v.map(x => [x.rule, x.severity, x.openingId]), [['door', 'block', 'dAB']]); near(v[0].measured, 0.5);
  assert.equal(explain(v[0]), 'Keep 1.22 m (4′) clear in front of doors.');
  v = at(10.05 + 0.5 + 0.222, 4, Math.PI / 2);
  assert.deepEqual(v.map(x => x.rule), ['door']);
  assert.deepEqual(at(9.95 - 1.5 - 0.222, 4, Math.PI / 2), []);
  assert.deepEqual(at(2, 7.9 - 0.5 - 0.222, 0).map(x => [x.rule, x.openingId]), [['door', 'dOut']]);
  // beside the door, past the 0.3 m margin: fine
  assert.deepEqual(at(9.95 - 0.222, 4.45 + 0.3 + 0.6 + 0.02, Math.PI / 2), []);
  // a chair counts only where the door itself swings
  assert.deepEqual(rulesOf(world([item('echo', 2, 7.9 - 0.6)])), ['door']);
  assert.deepEqual(rulesOf(world([item('echo', 2, 7.9 - 0.95 - 0.3)])), []);
  assert.deepEqual(rulesOf(world([item(STORE, 2, 7.9 - 0.95 - 0.222)])), ['door']);
});

test('the clear depth at a door is never less than its leaf', () => {
  const depth = (w: number) => { const z = zonesFor(world([], true, planOf([{ id: 'd', kind: 'door', hz: true, c: 8, u: 5, w }])), null).doors[0].map(p => p[1]); return Math.max(...z) - Math.min(...z); };
  near(depth(0.9), 1.22);
  near(depth(1.3), 1.3);      // one wide leaf swings 1.3 m
  near(depth(1.8), 1.22);     // a pair of 0.9 m leaves
  // windows and open sides have no clear space
  assert.equal(zonesFor(world([], true, planOf([{ id: 'w', kind: 'window', hz: true, c: 8, u: 5, w: 1.5 }])), null).doors.length, 0);
});

test('a seat right beside a door is flagged, not blocked', () => {
  // people face −x with their backs to the wall to room B; the desk ends 0.3 m before the door's clear space
  const v = checkDesign(world([item(LIN, 8.85 - 0.32, 3.25 - 0.3 - 1.2, Math.PI / 2, 'a')]));
  assert.deepEqual(v.map(x => [x.rule, x.severity, x.openingId]), [['seat-door', 'warn', 'dAB']]);
  assert.equal(blockedBy(world([]), { id: 'a', sku: LIN }, 8.85 - 0.32, 3.25 - 0.3 - 1.2, Math.PI / 2), null);
  assert.deepEqual(checkDesign(world([item(LIN, 8.85 - 0.32, 3.25 - 0.7 - 1.2, Math.PI / 2)])), []);
});

test('a gap too narrow to walk through is flagged', () => {
  // storage behind the desk's back (the desk's back edge is at z = 3.68)
  const w = (gap: number) => world([item(LIN, 5, 4, 0, 'a'), item(STORE, 5, 3.68 - gap - 0.222, 0, 'b')]);
  const v = checkDesign(w(0.6));
  assert.deepEqual(v.map(x => [x.rule, x.severity, x.key]), [['aisle', 'warn', 'aisle:a:b']]); near(v[0].measured, 0.6);
  assert.equal(explain(v[0]), 'Check: the walkway here is 0.60 m (2′); 0.90 m (2′11″) is the usual minimum.');
  assert.deepEqual(checkDesign(w(0.02)), [], 'pieces pushed together are one group');
  assert.deepEqual(checkDesign(w(0.2)), [], 'a small gap is not a walkway');
  assert.deepEqual(checkDesign(w(1.0)), []);
});

test('with the rules on, a dragged desk stops at the limit and clicks onto it', () => {
  const a = item(LIN, 6, 5, 0, 'a'), w = world([a]);
  // 9 cm short of the limit: it settles with its seat edge exactly 1.07 m from the wall
  let m = resolveMove(w, a, { x: 6, z: 7.9 - 0.98 - 0.32, r: 0 })!;
  near(m.z + 0.32, 7.9 - 1.07, 0.006); assert.equal(m.x, 6);
  // far past the limit: it does not go there (it stays, or slides along one axis only)
  m = resolveMove(w, a, { x: 6.5, z: 7.4, r: 0 })!;
  assert.deepEqual(m, { x: 6.5, z: 5, r: 0 });
  // rules off (or Alt held): it goes where it is put, and the layout check lists it
  const free = { ...w, rules: false };
  m = resolveMove(free, a, { x: 6, z: 7.9 - 0.5 - 0.32, r: 0 })!;
  near(m.z, 7.08);
  assert.deepEqual(rulesOf(world([{ ...a, z: m.z }])), ['seat-wall']);
});

test('a piece that already breaks a rule can be moved, as long as it does not get worse', () => {
  // imported 0.5 m from the wall
  const a = item(LIN, 6, 7.9 - 0.5 - 0.32, 0, 'a'), w = world([a]);
  assert.equal(newRuleBreaks(w, a, a.x + 1, a.z, 0).length, 0, 'sliding along the wall is allowed');
  assert.equal(newRuleBreaks(w, a, a.x, a.z - 0.3, 0).length, 0, 'moving away from the wall is allowed');
  assert.equal(newRuleBreaks(w, a, a.x, a.z + 0.2, 0).length, 1, 'moving closer is not');
  assert.equal(blockedBy(w, a, a.x, a.z - 0.3, 0), null);
  // a new piece gets no such allowance
  assert.equal(newRuleBreaks(w, { id: 'new', sku: LIN }, 2, a.z, 0).length > 0, true);
});

test('a copy lands where it breaks no rule', () => {
  const a = item(LIN, 5, 3, 0, 'a'), w = world([a]);
  // straight behind the seat would be the first choice; it is refused, so the next choice is taken
  const spot = freeSpotNear(w, { id: 'c', sku: LIN }, a.x, a.z, 0, [[0, 0.69], [2.4, 0]])!;
  assert.deepEqual(spot, { x: 7.4, z: 3 });
});

test('ignored entries leave the list but stay known', () => {
  const w = world([item(LIN, 6, 7.08, 0, 'a'), item(LIN, 2, 4, 0, 'b'), item(STORE, 2, 3.68 - 0.6 - 0.222, 0, 'c')]);
  const all = checkDesign(w);
  assert.deepEqual(all.map(v => v.rule), ['seat-wall', 'aisle'], 'blocking rules come first');
  assert.deepEqual(openChecks(w, [all[0].key]).map(v => v.rule), ['aisle']);
  assert.deepEqual(openChecks(w, []).length, 2);
  assert.deepEqual(openChecks(w, ['seat-wall:gone:0']).length, 2);
});

test('distance between shapes', () => {
  const sq = (x: number, z: number, s = 1): [number, number][] => [[x, z], [x + s, z], [x + s, z + s], [x, z + s]];
  near(polyDistance(sq(0, 0), sq(3, 0)), 2, 1e-9);
  near(polyDistance(sq(0, 0), sq(2, 2)), Math.SQRT2, 1e-9);
  assert.equal(polyDistance(sq(0, 0), sq(0.5, 0.5)), 0);
  assert.equal(polyDistance(sq(0, 0, 4), sq(1, 1)), 0, 'one inside the other');
  near(polyDistance([[0, 2], [5, 2]], sq(1, 0)), 1, 1e-9);
  assert.equal(polyDistance([[0, 0.5], [5, 0.5]], sq(1, 0)), 0, 'a line through a shape');
});

test('checking a placement is fast enough to run on every pointer move', () => {
  // 300 desks on a big floor
  const big: Plan = { height: 2.9, rooms: [{ id: 'A', name: 'Hall', type: 'open', rects: [[0, 0, 80, 60]] }], openings: [{ id: 'd', kind: 'door', hz: true, c: 60, u: 40, w: 1.8 }] };
  const items: Item[] = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) items.push(item(i % 3 ? LIN : SHARE, 2 + rnd() * 76, 2 + rnd() * 56, Math.floor(rnd() * 4) * Math.PI / 2));
  const w = world(items, true, big);
  checkPlacement(w, items[0], 40, 30, 0);   // builds the scene once
  const t = performance.now(), N = 200;
  for (let i = 0; i < N; i++) newRuleBreaks(w, items[i % 300], 2 + rnd() * 76, 2 + rnd() * 56, 0);
  const each = (performance.now() - t) / N;
  assert.ok(each < 5, `${each.toFixed(2)} ms per check`);
  assert.ok(checkDesign(w).length > 0);
});

test('a wall that runs past the end of a desk is not a wall behind the seat', () => {
  // seats on the south side, the desk's east end 5 cm into the room's east wall: only the wall behind counts
  const far = checkDesign(world([item(LIN, 10 - 0.05 - 1.2 + 0.1, 1.5, 0, 'a')]));
  assert.deepEqual(far.filter(v => v.rule === 'seat-wall'), []);
  const close = checkDesign(world([item(LIN, 10 - 0.05 - 1.2 + 0.1, 7.9 - 0.6 - 0.32, 0, 'a')])).filter(v => v.rule === 'seat-wall');
  assert.equal(close.length, 1); near(close[0].measured, 0.6);
});

test('a cabin table fits a 3 × 3 m cabin with its door in a corner', () => {
  // the client's small-office drawing (8 Dec): a 3.00 × 2.95 m cabin beside the open office,
  // its 0.88 m door at the top of the wall it shares with the office
  const plan: Plan = { height: 2.9, rooms: [
    { id: 'c1', name: 'Cabin 1', type: 'cabin', rects: [[0, 0, 3, 2.975]] },
    { id: 'c2', name: 'Cabin 2', type: 'cabin', rects: [[0, 2.975, 3, 5.95]] },
    { id: 'o', name: 'Open office', type: 'open', rects: [[3, 0, 9, 5.95]] },
  ], openings: [{ id: 'd2', kind: 'door', hz: false, c: 3, u: 3.5, w: 0.88 }] };
  const w = world([], true, plan), spots: string[] = [];
  for (let x = 0.5; x <= 2.5; x += 0.05) for (let z = 3.5; z <= 5.5; z += 0.05) for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2])
    if (!blockedBy(w, { id: 'new', sku: 'loop-cabin' }, x, z, r)) spots.push(`${x.toFixed(2)},${z.toFixed(2)},${r.toFixed(2)}`);
  assert.ok(spots.length > 0, 'the LOOP cabin table has somewhere to stand');
  // and the clear space inside the cabin is still kept: nothing stands right in front of the door
  assert.equal(blockedBy(w, { id: 'new', sku: STORE }, 2.7, 3.7, Math.PI / 2), 'rule');
});
