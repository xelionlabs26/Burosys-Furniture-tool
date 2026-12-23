import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { levelsOf, stepFor, STEPS, type Levels } from './lite.ts';

/** a piece standing still: `key` is its product and finishes, `g` the object it is made of, `lite` whether its model has lighter copies */
export interface Standing { key: string; g: THREE.Object3D; lite: boolean }

interface Rig { local: THREE.Matrix4; at: THREE.InstancedBufferAttribute[] }
interface Part { mesh: THREE.InstancedMesh; level: number }
interface Flock {
  room: number; n: number; lite: boolean;
  /** where each copy stands, 16 numbers each, and the middle of its box */
  stand: Float32Array; mid: Float32Array; centre: THREE.Vector3; radius: number;
  rigs: Rig[]; parts: Part[]; shades: THREE.InstancedMesh[];
}

const LEVELS = STEPS.length + 1;
/** a shadow is thrown by the same faces as the full model's: by its back faces, or by both where a part is seen from both sides */
const shadeMats = [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })];
const m4 = new THREE.Matrix4(), placed = new THREE.Matrix4(), v3 = new THREE.Vector3(), ball = new THREE.Sphere(), frustum = new THREE.Frustum();

/**
 * All the pieces that stand still, drawn together: every copy of a product in the same finishes goes to the graphics
 * card in one go, at a level of detail that suits its distance, and copies outside the view are left out.
 * 500 desks and chairs cost a few hundred draw calls instead of fifteen thousand. Shadows are drawn from a light copy.
 * A piece that moves, fades or changes finish is taken out by the engine and drawn by itself until it is done.
 */
export class Crowd {
  group = new THREE.Group();
  private flocks = new Map<string, Flock>();

  /** the pieces that stand still now */
  set(pieces: Standing[]) {
    const by = new Map<string, Standing[]>();
    for (const p of pieces) { const l = by.get(p.key); if (l) l.push(p); else by.set(p.key, [p]); }
    for (const [key, f] of this.flocks) { const n = by.get(key)?.length ?? 0; if (!n || n > f.room) this.drop(key); }
    for (const [key, gs] of by) {
      let f = this.flocks.get(key); if (!f) this.flocks.set(key, f = this.build(gs[0].g, gs[0].lite, Math.ceil(gs.length * 1.25) + 2));
      f.n = gs.length;
      gs.forEach(({ g }, i) => {
        g.updateMatrix(); g.matrix.toArray(f!.stand, i * 16); v3.copy(f!.centre).applyMatrix4(g.matrix).toArray(f!.mid, i * 3);
        for (const s of f!.shades) s.setMatrixAt(i, g.matrix);
      });
      for (const s of f.shades) s.instanceMatrix.needsUpdate = true;
    }
  }

  /** choose what to draw for this camera; `height` is the picture's height in pixels */
  update(cam: THREE.PerspectiveCamera, height: number) {
    frustum.setFromProjectionMatrix(m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const k = height / (2 * Math.tan((cam.fov * Math.PI) / 360)), counts = new Array<number>(LEVELS);
    for (const f of this.flocks.values()) {
      counts.fill(0);
      for (let i = 0; i < f.n; i++) {
        ball.center.fromArray(f.mid, i * 3); ball.radius = f.radius; if (!frustum.intersectsSphere(ball)) continue;
        const lv = !f.lite ? 0 : stepFor(k / Math.max(0.1, cam.position.distanceTo(ball.center) - f.radius)), j = counts[lv]++;
        m4.fromArray(f.stand, i * 16);
        for (const r of f.rigs) { const a = r.at[lv].array as Float32Array; placed.multiplyMatrices(m4, r.local).toArray(a, j * 16); }
      }
      for (const r of f.rigs) r.at.forEach((a, lv) => { if (!counts[lv]) return; a.clearUpdateRanges(); a.addUpdateRange(0, counts[lv] * 16); a.needsUpdate = true; });
      for (const p of f.parts) { p.mesh.count = counts[p.level]; p.mesh.visible = counts[p.level] > 0; }
    }
  }

  private build(g: THREE.Object3D, lite: boolean, room: number): Flock {
    const rigs = new Map<string, Rig>(), parts: Part[] = [], box = new THREE.Box3(), shapes: THREE.BufferGeometry[][] = [[], []];
    g.traverse(o => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      // a stand-in or a planning piece is simple as it is: one version for every distance
      const levels: Levels = (lite && levelsOf(m.geometry)) || [m.geometry];
      const local = new THREE.Matrix4(); for (let q: THREE.Object3D | null = m; q && q !== g; q = q.parent) { q.updateMatrix(); local.premultiply(q.matrix); }
      const key = local.elements.map(v => v.toFixed(6)).join();
      let rig = rigs.get(key); if (!rig) rigs.set(key, rig = { local, at: Array.from({ length: LEVELS }, () => new THREE.InstancedBufferAttribute(new Float32Array(room * 16), 16).setUsage(THREE.DynamicDrawUsage)) });
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!.clone().applyMatrix4(local));
      levels.forEach((geo, level) => {
        if (!geo) return;
        const mesh = new THREE.InstancedMesh(geo, m.material, 0); mesh.instanceMatrix = rig!.at[level];
        mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.visible = false; this.group.add(mesh); parts.push({ mesh, level });
      });
      const dark = levels[levels.length === 1 ? 0 : 2]; if (m.castShadow && dark) shapes[!Array.isArray(m.material) && m.material.side === THREE.FrontSide ? 0 : 1].push(shadeShape(dark, local));
    });
    const shades: THREE.InstancedMesh[] = [];
    shapes.forEach((list, side) => {
      const solid = list.length ? mergeGeometries(list, false) : null; list.forEach(q => q.dispose()); if (!solid) return;
      const s = new THREE.InstancedMesh(solid, shadeMats[side], room), flock = () => [...this.flocks.values()].find(f => f.shades.includes(s));
      s.frustumCulled = false; s.castShadow = true; s.count = 0; this.group.add(s); shades.push(s);
      // it only throws the shadow: outside the shadow pass there are no copies of it to draw
      s.onBeforeShadow = () => { s.count = flock()?.n ?? 0; }; s.onAfterShadow = () => { s.count = 0; };
    });
    return { room, n: 0, lite, stand: new Float32Array(room * 16), mid: new Float32Array(room * 3), centre: box.getCenter(new THREE.Vector3()), radius: box.getSize(new THREE.Vector3()).length() / 2, rigs: [...rigs.values()], parts, shades };
  }
  private drop(key: string) {
    const f = this.flocks.get(key); if (!f) return; this.flocks.delete(key);
    for (const p of f.parts) { this.group.remove(p.mesh); p.mesh.dispose(); }
    for (const s of f.shades) { this.group.remove(s); s.dispose(); s.geometry.dispose(); }
  }
  dispose() { for (const k of [...this.flocks.keys()]) this.drop(k); }
}

/** only the points a light copy uses, in the piece's own frame: all of a piece's parts then throw their shadow as one shape */
function shadeShape(g: THREE.BufferGeometry, local: THREE.Matrix4): THREE.BufferGeometry {
  const pos = g.attributes.position, ix = g.index?.array ?? [...Array(pos.count).keys()], seen = new Map<number, number>(), at: number[] = [], out: number[] = [];
  for (let i = 0; i < ix.length; i++) { let j = seen.get(ix[i]); if (j === undefined) { j = seen.size; seen.set(ix[i], j); at.push(pos.getX(ix[i]), pos.getY(ix[i]), pos.getZ(ix[i])); } out.push(j); }
  const s = new THREE.BufferGeometry(); s.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); s.setIndex(out); return s.applyMatrix4(local);
}
