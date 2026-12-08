import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockedBy, snapTarget, type Footprint } from '../src/model/placement.ts';
import { detectedToPlan, regularize, samplePlan, scalePlan, type DetectedPlan } from '../src/model/planTools.ts';
import type { Plan } from '../src/model/types.ts';
import { deriveWalls, planArea } from '../src/model/walls.ts';

const two: Plan = { height: 2.9, rooms: [
  { id: 'a', name: 'A', type: 'open', rects: [[0, 0, 6, 4]] },
  { id: 'b', name: 'B', type: 'cabin', rects: [[6, 0, 10, 4]] },
], openings: [{ id: 'd1', kind: 'door', hz: false, c: 6, u: 2, w: 0.9 }, { id: 'w1', kind: 'window', hz: true, c: 0, u: 3, w: 1.5 }] };

test('walls: shared edge becomes one interior wall, outline is exterior', () => {
  const w = deriveWalls(two);
  const interior = w.filter(s => !s.ext);
  assert.equal(interior.length, 1);
  assert.deepEqual([interior[0].hz, interior[0].c, interior[0].a0, interior[0].a1], [false, 6, 0, 4]);
  assert.equal(w.filter(s => s.ext).length, 6); // top and bottom are split where the neighbour changes
  assert.equal(interior[0].ops.length, 1);
  assert.equal(w.find(s => s.hz && s.c === 0 && s.a0 === 0)!.ops[0].kind, 'window');
  const top = w.find(s => s.hz && s.c === 0 && s.a0 === 0)!; assert.equal(top.nOut, -1);
});

test('walls: a door fits on a short wall (a toilet cubicle), and keeps 0.2 m of wall each side on a long one', () => {
  const door = (len: number) => {
    const plan: Plan = { height: 2.9, rooms: [{ id: 'a', name: 'A', type: 'open', rects: [[0, 0, 6, 4]] }, { id: 'c', name: 'C', type: 'utility', rects: [[0, 4, len, 5.2]] }], openings: [{ id: 'd', kind: 'door', hz: true, c: 4, u: len / 2, w: 0.6 }] };
    return deriveWalls(plan).find(s => s.hz && s.c === 4 && s.a0 === 0)!.ops[0];
  };
  const short = door(0.75);
  assert.ok(Math.abs(short.w - 0.55) < 1e-9 && Math.abs(short.s - 0.1) < 1e-9, 'a 0.6 m door on a 0.75 m wall is 0.55 m wide');
  const long = door(1.2);
  assert.ok(Math.abs(long.w - 0.6) < 1e-9 && Math.abs(long.s - 0.3) < 1e-9);
  assert.equal(door(0.55), undefined, 'no room for a door at all');
});

test('walls: an L-shaped room has no wall between its two rectangles', () => {
  const L: Plan = { height: 2.9, rooms: [{ id: 'l', name: 'L', type: 'open', rects: [[0, 0, 6, 3], [0, 3, 3, 6]] }], openings: [] };
  const w = deriveWalls(L);
  assert.ok(w.every(s => s.ext));
  assert.ok(!w.some(s => s.hz && s.c === 3 && s.a0 < 3 && s.a1 <= 3), 'no wall along the seam');
  assert.equal(planArea(L), 27);
});

test('regularize: nearly-aligned edges are pulled together so rooms share a wall', () => {
  const messy: Plan = { height: 2.9, rooms: [
    { id: 'a', name: 'A', type: 'open', rects: [[0.03, 0.02, 5.96, 4.04]] },
    { id: 'b', name: 'B', type: 'cabin', rects: [[6.07, -0.03, 10.01, 3.97]] },
  ], openings: [{ id: 'd', kind: 'door', hz: false, c: 6.1, u: 2, w: 0.9 }] };
  const clean = regularize(messy);
  assert.equal(deriveWalls(clean).filter(s => !s.ext).length, 1);
  assert.equal(clean.openings.length, 1);
  assert.equal(Math.min(...clean.rooms.flatMap(r => r.rects.map(q => q[0]))), 0);
});

test('detectedToPlan: image units become metres and openings land on walls', () => {
  const d: DetectedPlan = { image_width_m: 20, scale_basis: 'dimension', scale_confidence: 'high', notes: '',
    rooms: [{ name: 'Open office', type: 'open', rects: [{ x0: 100, y0: 100, x1: 600, y1: 900 }] }, { name: 'Cabin', type: 'cabin', rects: [{ x0: 600, y0: 100, x1: 900, y1: 500 }] }],
    openings: [{ kind: 'door', x: 600, y: 300, width: 45, orientation: 'vertical' }, { kind: 'window', x: 350, y: 100, width: 100, orientation: 'horizontal' }] };
  const { plan, widthM } = detectedToPlan(d, 2000, 1000);
  assert.equal(widthM, 20);
  // rooms keep their place on the drawing: 100/1000 of 20 m = 2 m in, 100/1000 of 10 m = 1 m down
  assert.deepEqual(plan.rooms[0].rects[0], [2, 1, 12, 9]);
  assert.deepEqual(plan.rooms[1].rects[0], [12, 1, 18, 5]);
  const walls = deriveWalls(plan);
  assert.equal(walls.flatMap(w => w.ops).length, 2);
  assert.equal(detectedToPlan(d, 2000, 1000, 40).plan.rooms[0].rects[0][2], 24, 'a known CAD width overrides the estimate');
});

test('scalePlan keeps door widths and scales everything else', () => {
  const s = scalePlan(two, 2);
  assert.deepEqual(s.rooms[1].rects[0], [12, 0, 20, 8]);
  assert.equal(s.openings[0].w, 0.9); assert.equal(s.openings[1].w, 3);
});

test('placement: walls, other pieces and the outside block; chairs tuck under desks', () => {
  const fps: Record<string, Footprint> = { desk: { w: 1.2, d: 0.6, surface: true, wall: true }, chair: { w: 0.6, d: 0.6, tuck: true }, cab: { w: 0.9, d: 0.45 } };
  const world = { plan: two, walls: deriveWalls(two), items: [{ id: '1', sku: 'desk', x: 3, z: 2, r: 0, fin: {} }], fp: (k: string) => fps[k] };
  assert.equal(blockedBy(world, { id: 'n', sku: 'cab' }, 3, 2.2, 0), 'item');
  assert.equal(blockedBy(world, { id: 'n', sku: 'chair' }, 3, 2.4, 0), null);
  assert.equal(blockedBy(world, { id: 'n', sku: 'cab' }, 6, 2, 0), 'wall');
  assert.equal(blockedBy(world, { id: 'n', sku: 'cab' }, 12, 2, 0), 'outside');
  assert.equal(blockedBy(world, { id: 'n', sku: 'cab' }, 8, 2, 0), null);
  const snap = snapTarget(world, { id: 'n', sku: 'desk' }, 1.5, 0.5, 0, { walls: true, items: true });
  assert.ok(Math.abs(snap.z - (0.1 + 0.3 + 0.02)) < 1e-9, 'back sits against the top wall');
  assert.equal(snap.r, 0);
});

test('sample office derives cleanly', () => {
  const p = samplePlan(), w = deriveWalls(p);
  assert.equal(planArea(p), 280);
  assert.equal(w.flatMap(s => s.ops).length, p.openings.length, 'every opening sits on a wall');
});

/* ───────── corrections applied to a plan reading ───────── */
import { scaleFromLabels, snapToWalls, wallMask, type Gray } from '../src/ingest/refine.ts';
import { fillGaps, resolveOverlaps } from '../src/model/planTools.ts';
import type { Room } from '../src/model/types.ts';

/** a white 400×300 image with 8 px black walls: outline 40..360 × 40..260 and a partition at x = 200 */
function drawing(): Gray {
  const w = 400, h = 300, d = new Uint8Array(w * h).fill(250);
  const box = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d[y * w + x] = 20; };
  box(36, 36, 364, 44); box(36, 256, 364, 264); box(36, 36, 44, 264); box(356, 36, 364, 264); box(196, 36, 204, 264);
  for (let x = 60; x < 340; x += 7) for (let y = 120; y < 122; y++) d[y * w + x] = 20;   // thin dashes, like text or furniture
  return { w, h, d };
}

test('wall mask finds thick walls and ignores thin strokes', () => {
  const m = wallMask(drawing())!;
  assert.equal(m.thick, 8);
  assert.equal(m.mask[40 * 400 + 100], 1);
  assert.equal(m.mask[121 * 400 + 60], 0);
});

test('snapping moves rough room edges onto the wall centres', () => {
  const g = drawing(), n = (x: number, y: number) => ({ x: (x / 400) * 1000, y: (y / 300) * 1000 });
  const rect = (x0: number, y0: number, x1: number, y1: number) => { const a = n(x0, y0), b = n(x1, y1); return { x0: a.x, y0: a.y, x1: b.x, y1: b.y }; };
  const det: DetectedPlan = { image_width_m: 10, scale_basis: '', scale_confidence: 'low', notes: '', openings: [], rooms: [
    { name: 'A', type: 'open', rects: [rect(48, 33, 192, 268)] }, { name: 'B', type: 'cabin', rects: [rect(210, 46, 352, 250)] }] };
  const { det: out, snapped } = snapToWalls(det, g);
  assert.equal(snapped, 8);
  const px = (q: { x0: number; y0: number; x1: number; y1: number }) => [q.x0 * 0.4, q.y0 * 0.3, q.x1 * 0.4, q.y1 * 0.3].map(v => Math.round(v * 2) / 2);
  assert.deepEqual(px(out.rooms[0].rects[0]), [40, 40, 200, 260]);
  assert.deepEqual(px(out.rooms[1].rects[0]), [200, 40, 360, 260]);
});

test('scale from printed room sizes', () => {
  // a 4 m × 5.5 m room (clear) drawn 200 × 260 units on a 1000 × 1000 image of equal sides
  const det: DetectedPlan = { image_width_m: 99, scale_basis: '', scale_confidence: 'low', notes: '', openings: [], rooms: [
    { name: 'A', type: 'open', label_size_m: { a: 4, b: 5.5 }, rects: [{ x0: 100, y0: 100, x1: 300, y1: 360 }] },
    { name: 'B', type: 'open', label_size_m: { a: 9, b: 9 }, rects: [{ x0: 400, y0: 100, x1: 500, y1: 600 }] }] };   // proportions disagree: ignored
  const W = scaleFromLabels(det, 1000, 1000)!;
  // the clear area (half a 0.15 m wall off each side) matches the printed 4 × 5.5 m
  assert.ok(Math.abs((W * 0.2 - 0.15) * (W * 0.26 - 0.15) - 22) < 0.01, `width ${W}`);
  assert.equal(scaleFromLabels({ ...det, rooms: [det.rooms[1]] }, 1000, 1000), null);
});

test('overlapping rooms: the corridor gives way', () => {
  const rooms: Room[] = [{ id: 'c', name: 'Corridor', type: 'corridor', rects: [[0, 0, 2, 6]] }, { id: 'b', name: 'Bed', type: 'cabin', rects: [[1, 0, 5, 3]] }];
  const out = resolveOverlaps(rooms);
  assert.deepEqual(out.find(r => r.id === 'b')!.rects, [[1, 0, 5, 3]]);
  const c = out.find(r => r.id === 'c')!; assert.equal(c.rects.reduce((s, q) => s + (q[2] - q[0]) * (q[3] - q[1]), 0), 12 - 3);
});

test('missed corridor is recreated; space open to the outside is left alone', () => {
  const rooms: Room[] = [
    { id: 'a', name: 'A', type: 'open', rects: [[0, 0, 4, 6]] }, { id: 'b', name: 'B', type: 'cabin', rects: [[5.5, 0, 9, 6]] },
    { id: 't', name: 'Top', type: 'meeting', rects: [[4, 0, 5.5, 1]] }, { id: 'u', name: 'Bottom', type: 'utility', rects: [[4, 5, 5.5, 6]] },
    { id: 'l', name: 'Wing', type: 'cabin', rects: [[0, 6, 4, 9]] }];
  const out = fillGaps(rooms);
  const corr = out.filter(r => r.type === 'corridor');
  assert.equal(corr.length, 1);
  assert.deepEqual(corr[0].rects, [[4, 1, 5.5, 5]]);
  assert.equal(out.length, rooms.length + 1, 'the notch beside the wing (x 4–9, z 6–9) is outside, not a room');
  // a sliver joins its neighbour instead of becoming a room
  const sliver = fillGaps([{ id: 'a', name: 'A', type: 'open', rects: [[0, 0, 4, 3]] }, { id: 'b', name: 'B', type: 'open', rects: [[4.2, 0, 8, 3]] },
    { id: 't', name: 'T', type: 'open', rects: [[4, 0, 4.2, 1]] }, { id: 'u', name: 'U', type: 'open', rects: [[4, 2, 4.2, 3]] }]);
  assert.equal(sliver.length, 4);
});

test('an open side builds no wall and does not block furniture', () => {
  const p: Plan = { ...two, openings: [{ id: 'o', kind: 'open', hz: false, c: 6, u: 2, w: 4 }] };
  const inner = deriveWalls(p).find(s => !s.ext)!;
  assert.deepEqual([inner.ops[0].kind, inner.ops[0].s, inner.ops[0].w], ['open', 0, 4]);
  const fps: Record<string, Footprint> = { cab: { w: 0.9, d: 0.45 } };
  assert.equal(blockedBy({ plan: p, walls: deriveWalls(p), items: [], fp: k => fps[k] }, { id: 'n', sku: 'cab' }, 6, 2, 0), null);
});

test('a displaced reading is slid back onto its walls before snapping', () => {
  const g = drawing(), n = (x0: number, y0: number, x1: number, y1: number) => ({ x0: x0 / 0.4, y0: y0 / 0.3, x1: x1 / 0.4, y1: y1 / 0.3 });
  // the right shape, but 45 px left and 38 px up: more than edge snapping alone can reach
  const off = (q: [number, number, number, number]) => n(q[0] - 45, q[1] - 38, q[2] - 45, q[3] - 38);
  const det: DetectedPlan = { image_width_m: 10, scale_basis: '', scale_confidence: 'low', notes: '', rooms: [
    { name: 'A', type: 'open', rects: [off([42, 41, 198, 258])] }, { name: 'B', type: 'cabin', rects: [off([202, 43, 357, 262])] }],
    openings: [{ kind: 'door', x: (200 - 45) / 0.4, y: (150 - 38) / 0.3, width: 30, orientation: 'vertical' }] };
  const out = snapToWalls(det, g);
  assert.ok(Math.abs(out.shift[0] - 45) <= 4 && Math.abs(out.shift[1] - 38) <= 4, `shift ${out.shift}`);
  const px = (q: { x0: number; y0: number; x1: number; y1: number }) => [q.x0 * 0.4, q.y0 * 0.3, q.x1 * 0.4, q.y1 * 0.3].map(Math.round);
  assert.deepEqual(px(out.det.rooms[0].rects[0]), [40, 40, 200, 260]);
  assert.deepEqual(px(out.det.rooms[1].rects[0]), [200, 40, 360, 260]);
  assert.ok(Math.abs(out.det.openings[0].x * 0.4 - 200) <= 4, 'openings move with the rooms');
  // a reading already in place is not moved
  assert.deepEqual(snapToWalls({ ...det, rooms: [{ name: 'A', type: 'open', rects: [n(42, 41, 198, 258)] }, { name: 'B', type: 'cabin', rects: [n(202, 43, 357, 262)] }] }, g).shift, [0, 0]);
});

/* ───────── walkthrough ───────── */
import { planTour, poseAt, EYE } from '../src/three/walkthrough.ts';

test('walkthrough: enters by the outside door, goes through the inner door, looks round both rooms', () => {
  const p: Plan = { ...two, openings: [...two.openings, { id: 'in', kind: 'door', hz: true, c: 4, u: 2, w: 0.9 }] };
  const tour = planTour(p, deriveWalls(p), [], () => undefined)!;
  assert.equal(tour.rooms, 2);
  assert.deepEqual(tour.legs.map(l => l.kind), ['move', 'look', 'move', 'look']);
  assert.ok(Math.abs(tour.start.x - 2) < 1e-6 && tour.start.z < 4 && tour.start.z > 2.5, 'starts just inside the front door');
  assert.equal(tour.start.y, EYE);
  const mid = poseAt(tour, tour.legs[0].dur + tour.legs[1].dur + tour.legs[2].dur * 0.5);
  assert.ok(mid.pos.x > 3 && mid.pos.x < 9, 'walks across towards the cabin');
  const end = poseAt(tour, tour.total);
  assert.ok(end.pos.x > 6 && end.pos.x < 10, 'ends in the cabin');
});

test('walkthrough: a room no door reaches is visited after a fade', () => {
  const p: Plan = { ...two, openings: [] };
  const tour = planTour(p, deriveWalls(p), [], () => undefined)!;
  assert.equal(tour.rooms, 2);
  assert.ok(tour.legs.some(l => l.kind === 'cut'));
  assert.equal(planTour({ height: 2.9, rooms: [], openings: [] }, [], [], () => undefined), null);
});

test('auto chair places round a table', async () => {
  const { autoSlots } = await import('../src/catalog/products.ts');
  assert.equal(autoSlots(1.8, 0.9, 6).length, 6);
  assert.equal(autoSlots(1.2, 0.8, 4).length, 4);
  // a table drawn the long way along its depth puts its chairs along the long sides too
  const deep = autoSlots(0.9, 1.8, 4); assert.ok(deep.every(([x, z]) => Math.abs(x) > 0.4 || Math.abs(z) > 0.85));
});

import { clearOfWalls } from '../src/model/planTools.ts';
test('clearOfWalls: a desk drawn into the wall steps back to its face, and its chairs come with it', () => {
  // one 6 × 4 m room: the outside wall is 0.2 m thick on the room's edge, so its inner face is at x = 0.1
  const plan: Plan = { height: 3, rooms: [{ id: 'a', name: 'Office', type: 'open', rects: [[0, 0, 6, 4]] }], openings: [] };
  const sizes: Record<string, { w: number; d: number; tuck?: boolean; surface?: boolean }> = { desk: { w: 1.2, d: 0.6, surface: true }, chair: { w: 0.6, d: 0.6, tuck: true }, store: { w: 1.2, d: 0.45 } };
  const items = [
    { sku: 'desk', x: 0.3, z: 2, r: Math.PI / 2 },   // turned: 0.6 across, so its back edge is at x = 0, 0.1 into the wall
    { sku: 'chair', x: 1.0, z: 2, r: -Math.PI / 2 },
    { sku: 'store', x: 0.62, z: 0.25, r: 0 },         // in the corner: into the top wall and the left one
    { sku: 'store', x: 3, z: 2, r: 0 },               // in the middle of the room: left alone
  ];
  const out = clearOfWalls(items, plan, s => sizes[s]);
  assert.ok(Math.abs(out[0].x - 0.405) < 1e-9, `desk at ${out[0].x}`); assert.equal(out[0].z, 2);
  assert.ok(Math.abs(out[1].x - (1.0 + 0.105)) < 1e-9, 'the chair moved with its desk');
  assert.ok(Math.abs(out[2].x - 0.705) < 1e-9 && Math.abs(out[2].z - 0.33) < 1e-9, `store at ${out[2].x}, ${out[2].z}`);
  assert.deepEqual(out[3], items[3]);
  assert.equal(items[0].x, 0.3, 'the input is not changed');
});

test('clearOfWalls: a piece drawn across a wall, or too deep in it, is left as drawn', () => {
  const plan: Plan = { height: 3, rooms: [{ id: 'a', name: 'A', type: 'open', rects: [[0, 0, 3, 4]] }, { id: 'b', name: 'B', type: 'open', rects: [[3, 0, 6, 4]] }], openings: [] };
  const items = [{ sku: 'store', x: 3, z: 2, r: 0 }, { sku: 'store', x: 1.5, z: 4, r: Math.PI / 2 }];
  const out = clearOfWalls(items, plan, () => ({ w: 1.2, d: 0.45 }));
  assert.deepEqual(out[0], items[0]);
  // turned, it reaches 0.6 m past the room's edge at z = 4: more than the 0.4 m it may move
  assert.deepEqual(out[1], items[1]);
});
