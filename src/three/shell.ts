import * as THREE from 'three';
import { FINISHES } from '../catalog/finishes.ts';
import { ROOM_TYPES, type Plan, type WallMode } from '../model/types.ts';
import { planBounds, type WallSeg } from '../model/walls.ts';
import { materialFor } from './textures.ts';

const LOW = 1.1, STUB = 0.12, DOOR_H = 2.1, SILL = 0.9;
const frameMat = new THREE.MeshStandardMaterial({ color: '#2b2c30', roughness: 0.5, metalness: 0.3 });
const glassMat = new THREE.MeshStandardMaterial({ color: '#bfd6dd', roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.26, side: THREE.DoubleSide, depthWrite: false });
const slabMat = new THREE.MeshStandardMaterial({ color: '#c9c3b8', roughness: 0.9 });
const capMat = new THREE.MeshStandardMaterial({ color: '#f6f3ee', roughness: 0.9 });

interface WallView { seg: WallSeg; full: THREE.Group; low: THREE.Group; stub: THREE.Group; shown: number }
interface Post { mesh: THREE.Mesh; segs: number[] }

export interface Shell {
  group: THREE.Group;
  floors: THREE.Mesh[];
  /** show the right wall heights for a camera direction (unit vector in xz from the target towards the camera) */
  update(mode: WallMode, cx: number, cz: number, topDown: boolean): void;
  dispose(): void;
}

/** Floors, slab and walls for a plan. Each wall is built at three heights and the right one is shown per frame. */
export function buildShell(plan: Plan, walls: WallSeg[], floors: Record<string, string>, wallFinish: string): Shell {
  const group = new THREE.Group(), H = plan.height, wallMat = materialFor(wallFinish);
  const floorMeshes: THREE.Mesh[] = [];

  for (const room of plan.rooms) {
    const fin = FINISHES[floors[room.id]] ?? FINISHES[ROOM_TYPES[room.type].floor], tile = fin.tile ?? 1.5;
    for (const q of room.rects) {
      const w = q[2] - q[0], d = q[3] - q[1];
      const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2);
      const uv = g.attributes.uv, pos = g.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + q[0] + w / 2) / tile, (pos.getZ(i) + q[1] + d / 2) / tile);
      const m = new THREE.Mesh(g, materialFor(fin.id)); m.position.set(q[0] + w / 2, 0.003, q[1] + d / 2); m.receiveShadow = true; m.userData.roomId = room.id;
      group.add(m); floorMeshes.push(m);
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, 0.25, d + 0.22), slabMat); slab.position.set(q[0] + w / 2, -0.125, q[1] + d / 2); slab.receiveShadow = true; slab.castShadow = true; group.add(slab);
    }
  }

  // corner posts fill the gap where walls of different thickness meet
  const key = (x: number, z: number) => `${Math.round(x * 100)}:${Math.round(z * 100)}`;
  const verts = new Map<string, { x: number; z: number; t: number; segs: number[] }>();
  walls.forEach((s, i) => { for (const a of [s.a0, s.a1]) { const x = s.hz ? a : s.c, z = s.hz ? s.c : a, k = key(x, z); const v = verts.get(k) ?? { x, z, t: 0, segs: [] }; v.t = Math.max(v.t, s.t); v.segs.push(i); verts.set(k, v); } });
  const postAt = (s: WallSeg, a: number) => verts.get(s.hz ? key(a, s.c) : key(s.c, a))!.t;

  const views: WallView[] = walls.map(seg => {
    const d0 = seg.a0 + postAt(seg, seg.a0) / 2, d1 = seg.a1 - postAt(seg, seg.a1) / 2;
    const make = (h: number) => {
      const g = new THREE.Group();
      const box = (a0: number, a1: number, y0: number, y1: number, mat: THREE.Material, thick = seg.t, shadow = true) => {
        if (a1 - a0 < 0.005 || y1 - y0 < 0.005) return;
        const len = a1 - a0, m = new THREE.Mesh(new THREE.BoxGeometry(seg.hz ? len : thick, y1 - y0, seg.hz ? thick : len), mat);
        m.position.set(seg.hz ? (a0 + a1) / 2 : seg.c, (y0 + y1) / 2, seg.hz ? seg.c : (a0 + a1) / 2);
        m.castShadow = shadow; m.receiveShadow = true; g.add(m);
      };
      const solid = (a0: number, a1: number, y0: number, y1: number) => { box(a0, a1, y0, y1, wallMat); if (h < H - 0.01 && y1 >= h - 0.001) box(a0, a1, y1, y1 + 0.004, capMat, seg.t, false); };
      let cur = d0;
      for (const o of seg.ops) {
        const s = Math.max(o.s, d0), e = Math.min(o.s + o.w, d1);
        solid(cur, s, 0, h);
        if (o.kind === 'open') { cur = e; continue; }
        if (o.kind === 'door' || o.kind === 'glassdoor') {
          if (h > DOOR_H + 0.05) solid(s, e, DOOR_H, h);
          if (h >= DOOR_H) { box(s, s + 0.04, 0, DOOR_H, frameMat, seg.t + 0.03); box(e - 0.04, e, 0, DOOR_H, frameMat, seg.t + 0.03); box(s, e, DOOR_H - 0.04, DOOR_H, frameMat, seg.t + 0.03); if (o.kind === 'glassdoor') box(s + 0.04, e - 0.04, 0.02, DOOR_H - 0.04, glassMat, 0.012, false); }
          box(s, e, 0, 0.012, frameMat, seg.t + 0.01, false);
        } else if (o.kind === 'window') {
          solid(s, e, 0, Math.min(SILL, h));
          if (h > SILL + 0.05) { const top = Math.min(DOOR_H, h); box(s, e, SILL, top, glassMat, 0.012, false); box(s, e, SILL, SILL + 0.03, frameMat, seg.t + 0.03); if (h >= DOOR_H) box(s, e, DOOR_H - 0.03, DOOR_H, frameMat, seg.t + 0.03); box(s, s + 0.03, SILL, top, frameMat, seg.t + 0.03); box(e - 0.03, e, SILL, top, frameMat, seg.t + 0.03); }
          if (h > DOOR_H + 0.05) solid(s, e, DOOR_H, h);
        } else {
          box(s, e, 0, 0.05, frameMat, Math.min(seg.t, 0.08));
          if (h > 0.2) { box(s, e, 0.05, h - (h >= H - 0.01 ? 0.05 : 0), glassMat, 0.012, false); if (h >= H - 0.01) box(s, e, h - 0.05, h, frameMat, Math.min(seg.t, 0.08)); const n = Math.max(1, Math.round((e - s) / 1.2)); for (let i = 0; i <= n; i++) { const x = s + (i / n) * (e - s); box(Math.max(s, x - 0.02), Math.min(e, x + 0.02), 0.05, h, frameMat, 0.05, false); } }
        }
        cur = e;
      }
      solid(cur, d1, 0, h);
      group.add(g); return g;
    };
    return { seg, full: make(H), low: make(Math.min(LOW, H)), stub: make(STUB), shown: -1 };
  });

  const posts: Post[] = [...verts.values()].map(v => {
    const g = new THREE.BoxGeometry(v.t, 1, v.t); g.translate(0, 0.5, 0);
    const mesh = new THREE.Mesh(g, wallMat); mesh.position.set(v.x, 0, v.z); mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh);
    return { mesh, segs: v.segs };
  });

  const b = planBounds(plan);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.ShadowMaterial({ color: '#3a2c1e', opacity: 0.22 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set((b.x0 + b.x1) / 2, -0.25, (b.z0 + b.z1) / 2); ground.receiveShadow = true; group.add(ground);

  const heights = [H, Math.min(LOW, H), STUB];
  return {
    group, floors: floorMeshes,
    update(mode, cx, cz, topDown) {
      for (const v of views) {
        const s = v.seg; let k = 0;
        if (mode === 'down') k = 2;
        else if (mode === 'cut') {
          if (s.ext) k = !topDown && (s.hz ? cz * s.nOut : cx * s.nOut) > 0.18 ? 2 : 0;
          else k = 1;
        }
        if (k !== v.shown) { v.shown = k; v.full.visible = k === 0; v.low.visible = k === 1; v.stub.visible = k === 2; }
      }
      for (const p of posts) { let h = STUB; for (const i of p.segs) h = Math.max(h, heights[views[i].shown]); p.mesh.scale.y = h; }
    },
    dispose() { group.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); (ground.material as THREE.Material).dispose(); },
  };
}
