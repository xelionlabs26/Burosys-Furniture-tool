import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regularize, scalePlan } from '../src/model/planTools.ts';
import type { Design, Plan } from '../src/model/types.ts';
import { deriveWalls, orphanPartitions, withWallKind } from '../src/model/walls.ts';
import { partitionLines } from '../src/quote/quote.ts';

// an office 10 × 8 m with a 4 × 8 m room beside it, and a door between them at z = 4
const plan = (): Plan => ({
  height: 3,
  rooms: [{ id: 'A', name: 'Office', type: 'open', rects: [[0, 0, 10, 8]] }, { id: 'B', name: 'Cabin', type: 'cabin', rects: [[10, 0, 14, 8]] }],
  openings: [{ id: 'd', kind: 'door', hz: false, c: 10, u: 4, w: 0.9 }],
});
const between = (p: Plan) => deriveWalls(p).find(w => !w.hz && w.c === 10)!;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);

test('a wall becomes a glass partition and back, and only that wall', () => {
  let p = plan(); const seg = between(p);
  assert.equal(seg.kind, undefined);
  p = withWallKind(p, seg, 'glass');
  let walls = deriveWalls(p);
  assert.deepEqual(walls.filter(w => w.kind).map(w => [w.id, w.kind, w.film]), [[seg.id, 'glass', 'band']]);
  // the door stays in the partition, and the wall keeps its thickness for placing furniture
  assert.equal(between(p).ops.length, 1); assert.equal(between(p).t, seg.t);
  // a new film replaces the old one rather than adding a second partition
  p = withWallKind(p, between(p), 'glass', 'clear');
  assert.equal(p.partitions!.length, 1); assert.equal(between(p).film, 'clear');
  p = withWallKind(p, between(p), 'gypsum');
  assert.equal(between(p).kind, 'gypsum'); assert.equal(between(p).film, undefined);
  p = withWallKind(p, between(p), null);
  walls = deriveWalls(p);
  assert.deepEqual(p.partitions, []); assert.ok(walls.every(w => !w.kind));
});

test('a partition follows its wall when the plan is scaled or cleaned, and is dropped when the wall is gone', () => {
  const p = withWallKind(plan(), between(plan()), 'glass', 'frost');
  const big = scalePlan(p, 2);
  assert.equal(deriveWalls(big).find(w => w.kind)!.c, 20);
  assert.equal(deriveWalls(regularize(p, 0.18, false)).filter(w => w.kind === 'glass').length, 1);
  assert.deepEqual(orphanPartitions(p), []);
  // without the cabin there is no wall between the rooms any more
  const alone = { ...p, rooms: p.rooms.slice(0, 1) };
  assert.equal(deriveWalls(alone).find(w => !w.hz && w.c === 10)!.kind, 'glass');   // still the office's east wall
  const moved = { ...p, rooms: [{ ...p.rooms[0], rects: [[0, 0, 9, 8]] as [number, number, number, number][] }] };
  assert.equal(orphanPartitions(moved).length, 1);
});

test('partitions are quoted by the running metre', () => {
  let p = plan(); p = withWallKind(p, between(p), 'glass');
  const north = deriveWalls(p).find(w => w.hz && w.c === 0 && w.a0 === 0)!;
  p = withWallKind(p, north, 'gypsum');
  const lines = partitionLines({ plan: p } as Design);
  assert.deepEqual(lines.map(l => [l.name, l.qtyText]), [['Glass partition', '8.0 m'], ['Gypsum partition', '10.0 m']]);
  assert.match(lines[0].finish, /Frosted band/); assert.match(lines[0].note, /8\.0 m run × 3\.0 m high = 24\.0 sq m/);
});

test('a partition can stop below the ceiling, keeps its height through changes, and is quoted at that height', () => {
  let p = withWallKind(plan(), between(plan()), 'glass', 'band', 2.1);
  assert.equal(between(p).top, 2.1); assert.equal(p.partitions![0].top, 2.1);
  // a new film or kind keeps the height; null takes it back up to the ceiling
  p = withWallKind(p, between(p), 'glass', 'clear'); assert.equal(between(p).top, 2.1);
  p = withWallKind(p, between(p), 'gypsum'); assert.equal(between(p).top, 2.1);
  const lines = partitionLines({ plan: p } as Design);
  assert.equal(lines.length, 1); assert.match(lines[0].finish, /stops at 2\.1 m/); assert.match(lines[0].note, /× 2\.1 m high = 16\.8 sq m/);
  p = withWallKind(p, between(p), 'gypsum', undefined, null); assert.equal(between(p).top, undefined); assert.equal(p.partitions![0].top, undefined);
  assert.match(partitionLines({ plan: p } as Design)[0].note, /× 3\.0 m high/);
  // a height at or above the ceiling is just a full-height partition
  p = withWallKind(p, between(p), 'glass', undefined, 3.2); assert.equal(between(p).top, undefined);
});

test('floor boxes follow the desks: one under each desk or table, one in the middle of desks that stand together', async () => {
  const { cablePoints, cableRuns, CABLE_Y } = await import('../src/model/cables.ts');
  // flexi-linear-2 is 2.4 × 0.64 m; loop-cabin 1.8 × 1.82 m
  const d = {
    plan: plan(),
    items: [
      { id: 'w1', sku: 'flexi-linear-2', x: 3, z: 2, r: 0, fin: {} },
      { id: 'w2', sku: 'flexi-linear-2', x: 5.4, z: 2, r: 0, fin: {} },   // end to end with w1: one set
      { id: 'w3', sku: 'flexi-linear-2', x: 4.2, z: 2.64, r: 0, fin: {} }, // back to back with both: the same set
      { id: 'w4', sku: 'flexi-linear-2', x: 3, z: 6, r: 0, fin: {} },     // on its own
      { id: 'c1', sku: 'loop-cabin', x: 12, z: 4, r: Math.PI / 2, fin: {} },
      { id: 'c2', sku: 'loop-cabin', x: 9, z: 6.9, r: 0, fin: {} },       // close to the cabin's table, but in the office
      { id: 'ch', sku: 'echo', x: 3, z: 3, r: 0, fin: {} },
    ],
  } as unknown as Design;
  const pts = cablePoints(d);
  assert.equal(pts.length, 4, 'chairs need no box; the three desks together share one');
  const at = (x: number, z: number) => assert.ok(pts.some(p => Math.abs(p.x - x) < 1e-6 && Math.abs(p.z - z) < 1e-6), `a box at ${x}, ${z}`);
  at(4.2, (1.68 + 2.96) / 2); at(3, 6); at(12, 4); at(9, 6.9);
  const all = cableRuns(d), runs = all.filter(r => !r.link), by = new Map(runs.map(r => [r.item, r]));
  assert.deepEqual([...by.keys()].sort(), ['c1', 'c2', 'w1', 'w2', 'w3', 'w4'], 'desks and tables, not chairs');
  // the boxes are joined into one network: two links in the office, and the cabin's box through the door
  const links = all.filter(r => r.link);
  assert.equal(links.length, 4);
  assert.deepEqual([...new Set(links.flatMap(l => [l.point, l.item]))].filter(id => !id.startsWith('door-')).sort(), pts.map(p => p.id).sort(), 'the links reach every box');
  const door = links.filter(l => l.point === 'door-d' || l.item === 'door-d');
  assert.equal(door.length, 2, 'one link on each side of the door');
  for (const l of door) {
    // the leg at the door crosses its wall straight, along x, at the door's place along the wall
    const end = l.point === 'door-d' ? [l.path[0], l.path[1]] : [l.path[l.path.length - 1], l.path[l.path.length - 2]];
    near(end[0][0], 10); near(end[0][2], 4); near(end[1][2], 4);
  }
  assert.ok(door.some(l => l.point === 'p-c1' || l.item === 'p-c1') && door.some(l => l.point === 'p-c2' || l.item === 'p-c2'), 'the office side starts at the box nearest the door');
  for (const l of links) {
    assert.ok(l.path.every(q => q[1] === CABLE_Y), 'links lie on the floor');
    for (let i = 1; i < l.path.length; i++) assert.equal(l.path[i].filter((v, k) => Math.abs(v - l.path[i - 1][k]) > 1e-9).length, 1);
  }
  assert.equal(by.get('w1')!.point, by.get('w2')!.point); assert.equal(by.get('w1')!.point, by.get('w3')!.point);
  assert.notEqual(by.get('c1')!.point, by.get('c2')!.point, 'a wall between them: two boxes');
  for (const r of runs) {
    // every leg is straight along one axis, and the run ends up inside the desk
    for (let i = 1; i < r.path.length; i++) assert.equal(r.path[i].filter((v, k) => Math.abs(v - r.path[i - 1][k]) > 1e-9).length, 1);
    const end = r.path[r.path.length - 1], it = d.items.find(i => i.id === r.item)!;
    near(end[0], it.x); near(end[2], it.z); assert.ok(end[1] > 0.5); near(r.path[0][1], CABLE_Y);
  }
  // a lone table's box is under its middle: the cable just rises into it
  assert.equal(by.get('w4')!.path.length, 2);
  // moving a desk moves its box
  const moved = cablePoints({ ...d, items: d.items.map(i => i.id === 'w4' ? { ...i, x: 6 } : i) });
  assert.ok(moved.some(p => p.x === 6 && p.z === 6));
  assert.deepEqual(cablePoints({ ...d, items: [] }), []);
});

test('one wall can be removed: nothing is built there, its door and partition go with it, and undo brings it back', async () => {
  const { isGone, withoutWall } = await import('../src/model/walls.ts');
  const { useStore, worldOf } = await import('../src/state/store.ts');
  const { blockedBy } = await import('../src/model/placement.ts');
  const { cleanDesign } = await import('../src/state/clean.ts');
  const p0 = withWallKind(plan(), between(plan()), 'glass');
  const p = withoutWall(p0, between(p0));
  assert.ok(isGone(between(p)), 'nothing built along the wall');
  assert.deepEqual(p.openings.map(o => o.kind), ['open'], 'the door went with it');
  assert.equal(p.partitions, undefined, 'and so did the partition');
  assert.equal(deriveWalls(p).filter(w => isGone(w)).length, 1, 'only that wall');
  // an outer wall can go too
  const outer = deriveWalls(plan()).find(w => w.ext && w.hz && w.c === 0 && w.a0 === 0)!;
  assert.ok(isGone(deriveWalls(withoutWall(plan(), outer)).find(w => w.id === outer.id)!));
  // furniture may stand where the wall was, and a saved design keeps it removed
  const d: Design = { plan: p, items: [], floors: {}, wallFinish: 'paint-white', light: 'morning' };
  const fp = (sku: string) => sku === 'cab' ? { w: 1.2, d: 0.6 } : null;
  assert.equal(blockedBy({ ...worldOf(d, false), fp } as never, { id: 'n', sku: 'cab' }, 10, 2, 0), null);
  assert.equal(blockedBy({ ...worldOf({ ...d, plan: plan() }, false), fp } as never, { id: 'n', sku: 'cab' }, 10, 2, 0), 'wall');
  assert.ok(isGone(between(cleanDesign(JSON.parse(JSON.stringify(d)))!.plan)));
  // in the store: one undo step, and the wall is no longer selected
  const s = useStore.getState();
  s.startPlan(plan(), null, null); s.enterStudio(); s.selectWall(between(plan()).id);
  useStore.getState().removeWall(between(plan()).id);
  assert.ok(isGone(between(useStore.getState().design.plan))); assert.equal(useStore.getState().selWall, null);
  useStore.getState().undo();
  assert.ok(!isGone(between(useStore.getState().design.plan)));
});

test('floor boxes in different rooms are joined through the doorways, and only through them', async () => {
  const { boxLinks } = await import('../src/model/cables.ts');
  // three rooms in a row: A | B | C, doors A–B at z = 2 and B–C at z = 5; desks in A and C only
  const rooms: Plan['rooms'] = [
    { id: 'A', name: 'A', type: 'open', rects: [[0, 0, 5, 8]] }, { id: 'B', name: 'B', type: 'open', rects: [[5, 0, 8, 8]] }, { id: 'C', name: 'C', type: 'open', rects: [[8, 0, 13, 8]] },
  ];
  const items = [{ id: 'a', sku: 'flexi-linear-2', x: 2, z: 4, r: 0, fin: {} }, { id: 'c', sku: 'flexi-linear-2', x: 11, z: 4, r: 0, fin: {} }];
  const doors: Plan['openings'] = [{ id: 'ab', kind: 'door', hz: false, c: 5, u: 2, w: 0.9 }, { id: 'bc', kind: 'door', hz: false, c: 8, u: 5, w: 0.9 }];
  const links = boxLinks({ plan: { height: 3, rooms, openings: doors }, items } as unknown as Design);
  assert.deepEqual(links.map(l => `${l.point}>${l.item}`), ['p-a>door-ab', 'door-ab>door-bc', 'door-bc>p-c'], 'through B, door to door');
  // from door to door across B: out of one door along x, along z, and into the other along x
  assert.deepEqual(links[1].path.map(q => [q[0], q[2]]), [[5, 2], [6.5, 2], [6.5, 5], [8, 5]]);
  // no door between the rooms: two networks, no link
  assert.equal(boxLinks({ plan: { height: 3, rooms, openings: [] }, items: [...items] } as unknown as Design).length, 0);
  // a door to the outside joins nothing
  assert.equal(boxLinks({ plan: { height: 3, rooms, openings: [{ id: 'out', kind: 'door', hz: true, c: 8, u: 2, w: 0.9 }] }, items: [...items] } as unknown as Design).length, 0);
});
