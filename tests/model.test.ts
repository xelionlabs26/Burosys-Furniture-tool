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
  assert.deepEqual(plan.rooms[0].rects[0], [0, 0, 10, 8]);        // 500/1000 × 20 m wide, 800/1000 × 10 m tall
  assert.deepEqual(plan.rooms[1].rects[0], [10, 0, 16, 4]);
  const walls = deriveWalls(plan);
  assert.equal(walls.flatMap(w => w.ops).length, 2);
  assert.equal(detectedToPlan(d, 2000, 1000, 40).plan.rooms[0].rects[0][2], 20, 'a known CAD width overrides the estimate');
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
