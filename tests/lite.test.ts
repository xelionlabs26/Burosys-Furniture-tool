import test from 'node:test';
import assert from 'node:assert/strict';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { areasOf, isWrapped, lighter, reduced, STEPS, wayOf, type Part } from '../src/three/simplify.ts';
import { stepFor } from '../src/three/lite.ts';

/** a part made of several shapes, as a loaded model has it: every face with its own points */
function part(...shapes: THREE.BufferGeometry[]): Part {
  const at: number[] = [], dir: number[] = [], uv: number[] = [], ix: number[] = [];
  for (const g of shapes) { const n = at.length / 3; at.push(...g.attributes.position.array); dir.push(...g.attributes.normal.array); uv.push(...g.attributes.uv.array); for (const i of g.index!.array) ix.push(i + n); }
  return { at: Float32Array.from(at), dir: Float32Array.from(dir), uv: Float32Array.from(uv), ix: Uint32Array.from(ix), scale: 1 };
}
const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const area = (p: { ix: ArrayLike<number>; at: ArrayLike<number> }) => areasOf(p.ix, p.at).reduce((a, b) => a + b, 0);

test('the lightest copy that cannot be told apart is chosen by its size on screen', () => {
  assert.equal(stepFor(2000), 0, 'right in front of it: the full model');
  assert.equal(stepFor(300), 1);
  assert.equal(stepFor(80), 2);
  assert.equal(stepFor(15), 3, 'a whole large office');
});

test('a desk with screws keeps its top and loses its screws from afar', async () => {
  await MeshoptSimplifier.ready;
  const screws = Array.from({ length: 60 }, (_, i) => new THREE.CylinderGeometry(0.003, 0.003, 0.006, 24).translate(-0.5 + i * 0.017, 0.7, 0));
  const p = part(box(1.2, 0.025, 0.6, 0, 0.74), ...screws), copies = lighter(p, MeshoptSimplifier);
  assert.equal(copies.length, STEPS.length);
  let last = p.ix.length;
  for (const c of copies) { assert.ok(c); if (c === 'same') continue; assert.ok(c.ix.length <= last); last = c.ix.length; assert.ok(area(c) >= 1.5, 'the top is whole'); }
  assert.ok(last <= 60, `a box and little else is left (${last / 3} triangles)`);
});

test('a thin lid keeps both faces, each lit from its own side', async () => {
  await MeshoptSimplifier.ready;
  const p = part(box(0.4, 0.001, 0.12)), copies = lighter(p, MeshoptSimplifier);
  for (const c of copies) {
    assert.ok(c); if (c === 'same') continue;
    assert.ok(area(c) > 0.09, 'top and bottom are both there');
    const way = wayOf(c); assert.ok(way.every(v => v > 0), 'no corner is lit from the wrong side');
  }
});

test('a grille of thin slats does not open into a hole', async () => {
  await MeshoptSimplifier.ready;
  const p = part(...Array.from({ length: 20 }, (_, i) => box(0.9, 0.002, 0.004, 0, 0, i * 0.008))), [a, b] = lighter(p, MeshoptSimplifier);
  for (const c of [a, b]) { assert.ok(c); if (c !== 'same') assert.ok(area(c) > area(p) * 0.4); }
});

test('a face drawn inside out in the model stays as the model shows it', () => {
  const g = new THREE.PlaneGeometry(1, 1), p = part(g); p.dir.forEach((v, i) => { p.dir[i] = -v; });
  const c = reduced(p, p.ix, wayOf(p));
  assert.equal(c.at.length, 12); assert.ok([0, 1, 2, 3].every(i => c.dir[i * 3 + 2] === -1));
});

test('a corner left with the direction of a face that went takes that of its own', () => {
  const g = new THREE.PlaneGeometry(1, 1), p = part(g), way = wayOf(p); p.dir[2] = -1;
  const c = reduced(p, p.ix, way); assert.ok(Array.from({ length: c.dir.length / 3 }, (_, i) => c.dir[i * 3 + 2]).every(z => z === 1));
});

test('a picture wrapped round a part is told from a texture that repeats, and does not smear', async () => {
  await MeshoptSimplifier.ready;
  // a round cushion in strips: strips that touch take their fabric from far-apart places in one picture
  const g = new THREE.SphereGeometry(0.2, 48, 32).toNonIndexed(), uv = g.attributes.uv.array;
  for (let i = 0; i < uv.length; i += 6) { const strip = Math.floor((uv[i + 1] + uv[i + 3] + uv[i + 5]) / 3 * 8) % 2; for (const k of [0, 2, 4]) uv[i + k] = Math.min(1, Math.max(0, uv[i + k])) * 0.2 + strip * 0.8; }
  g.setIndex([...Array(g.attributes.position.count).keys()]);
  const p = part(mergeVertices(g)), widest = (c: { ix: ArrayLike<number>; uv: Float32Array | null }) => { let w = 0; for (let i = 0; i < c.ix.length; i += 3) { const u: number[] = [0, 1, 2].map(q => c.uv![c.ix[i + q] * 2]); w = Math.max(w, Math.max(...u) - Math.min(...u)); } return w; };
  assert.ok(isWrapped(p.uv!)); assert.ok(!isWrapped(p.uv!.map(v => v * 4)));
  const smeared = (wrapped: boolean) => lighter({ ...p, wrapped }, MeshoptSimplifier).some(c => c && c !== 'same' && widest(c) > 0.5);
  assert.ok(smeared(false), 'without the seams the strips run into each other'); assert.ok(!smeared(true));
});
