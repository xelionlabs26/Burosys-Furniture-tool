import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointSpot, pointsInRooms } from '../src/model/points.ts';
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

test('a cable point lands on the floor, or on a wall when it is close to one', () => {
  const p = plan(), walls = deriveWalls(p), at = (x: number, z: number) => pointSpot(walls, p.rooms, x, z);
  assert.deepEqual(at(5.02, 3.98), { x: 5, z: 4 });
  assert.equal(at(-2, 4), null); assert.equal(at(5, 9), null);
  // near the north wall (outer, 0.2 m thick): onto its inside face, facing into the room
  let s = at(5.02, 0.3)!; assert.equal(s.wall, true); near(s.x, 5); near(s.z, 0.1); near(s.r!, 0);
  // either side of the wall between the rooms
  s = at(9.8, 2)!; near(s.x, 9.95); near(s.r!, -Math.PI / 2);
  s = at(10.2, 2)!; near(s.x, 10.05); near(s.r!, Math.PI / 2);
  // not across a doorway: the point stays on the floor
  assert.deepEqual(at(9.8, 4), { x: 9.8, z: 4 });
  // and nothing is fixed to a glass partition
  const g = withWallKind(p, between(p), 'glass');
  assert.equal(pointSpot(deriveWalls(g), g.rooms, 9.8, 2)!.wall, undefined);
});

test('cable points outside the rooms are dropped when the plan changes', () => {
  const p = plan(), pts = [{ id: 'a', x: 5, z: 4 }, { id: 'b', x: 12, z: 4 }, { id: 'c', x: 10.05, z: 2, wall: true, r: Math.PI / 2 }];
  assert.deepEqual(pointsInRooms(pts, p.rooms).map(q => q.id), ['a', 'b', 'c']);
  assert.deepEqual(pointsInRooms(pts, p.rooms.slice(0, 1)).map(q => q.id), ['a']);
  assert.deepEqual(pointsInRooms(undefined, p.rooms), []);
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

test('cable runs: each desk is fed from its nearest point in the same room, along the floor and up into the desk', async () => {
  const { cableRuns, CABLE_Y } = await import('../src/model/cables.ts');
  const d = {
    plan: plan(),
    items: [
      { id: 'w1', sku: 'flexi-linear-2', x: 3, z: 2, r: 0, fin: {} },
      { id: 'w2', sku: 'flexi-linear-2', x: 7, z: 6, r: 0, fin: {} },
      { id: 'c1', sku: 'loop-cabin', x: 12, z: 6, r: 0, fin: {} },
      { id: 'ch', sku: 'echo', x: 3, z: 3, r: 0, fin: {} },
    ],
    // a floor box in the office, and a wall point in the cabin facing into it (−x)
    points: [{ id: 'f', x: 4, z: 4 }, { id: 'w', x: 13.95, z: 2, wall: true, r: -Math.PI / 2 }],
  } as unknown as Design;
  const runs = cableRuns(d), by = new Map(runs.map(r => [r.item, r]));
  assert.deepEqual([...by.keys()].sort(), ['c1', 'w1', 'w2'], 'desks and tables, not chairs');
  // the cabin's own wall point feeds the cabin table, though the office floor box is nearer as the crow flies
  assert.equal(by.get('w1')!.point, 'f'); assert.equal(by.get('w2')!.point, 'f'); assert.equal(by.get('c1')!.point, 'w');
  for (const r of runs) {
    // every leg is straight along one axis, and the run ends up inside the desk
    for (let i = 1; i < r.path.length; i++) assert.equal(r.path[i].filter((v, k) => Math.abs(v - r.path[i - 1][k]) > 1e-9).length, 1);
    const end = r.path[r.path.length - 1], it = d.items.find(i => i.id === r.item)!;
    near(end[0], it.x); near(end[2], it.z); assert.ok(end[1] > 0.5);
    assert.ok(r.path.slice(0, -1).some(p => p[1] === CABLE_Y), 'runs along the floor');
  }
  // the wall point's cable first comes down its stem
  assert.ok(by.get('c1')!.path[0][1] > by.get('c1')!.path[1][1]);
  assert.deepEqual(cableRuns({ ...d, points: [] }), []);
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
