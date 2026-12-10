import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FINISHES } from '../catalog/finishes.ts';
import { ROOM_TYPES, type GlassFilm, type Plan, type WallMode } from '../model/types.ts';
import { columnsOf, isGone, type WallSeg } from '../model/walls.ts';
import { materialFor } from './textures.ts';

const LOW = 1.1, STUB = 0.12, DOOR_H = 2.1, SILL = 0.9;
const frameMat = new THREE.MeshStandardMaterial({ color: '#2b2c30', roughness: 0.5, metalness: 0.3 });
const glassMat = new THREE.MeshStandardMaterial({ color: '#bfd6dd', roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.26, side: THREE.DoubleSide, depthWrite: false });
const plinthMat = new THREE.MeshStandardMaterial({ color: '#ebe5db', roughness: 0.92 });
const capMat = new THREE.MeshStandardMaterial({ color: '#f7f4ef', roughness: 0.9 });
const skirtMat = new THREE.MeshStandardMaterial({ color: '#d9d3c9', roughness: 0.6 });
const panelMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff6e8', emissiveIntensity: 1.6, roughness: 0.4 });
/** the floor plate stands on a plinth this deep, like an architect's model on its base */
export const PLINTH = 0.6;
const SKIRT = 0.09, SKIRT_OUT = 0.012;

/* ───────── partitions ───────── */
/** glass partition: track height, frame depth, corner post; gypsum partition: board thickness and joint spacing */
const TRACK = 0.045, GFRAME = 0.05, GPOST = 0.05, GYP_T = 0.075, GYP_JOINT = 1.2;
const jointMat = new THREE.MeshStandardMaterial({ color: '#5d6468', roughness: 0.5 });
/** the film is painted over this height; above it the glass is clear */
const FILM_H = 3.2;
/** frosted areas of each film, as [from, to] heights in metres */
const FILM_BANDS: Record<GlassFilm, [number, number][]> = {
  // as on the client's reference: a wide frosted band at sitting and standing eye level, fading out in four stripes above and below
  band: [[0.34, 0.38], [0.42, 0.46], [0.5, 0.54], [0.58, 0.62], [0.66, 1.95], [1.99, 2.03], [2.07, 2.11], [2.15, 2.19], [2.23, 2.27]],
  frost: [[0.05, FILM_H]],
  clear: [],
};
const films = new Map<GlassFilm, THREE.MeshStandardMaterial>();
function filmMat(film: GlassFilm): THREE.MeshStandardMaterial {
  let m = films.get(film); if (m) return m;
  const c = document.createElement('canvas'); c.width = 4; c.height = 2048; const g = c.getContext('2d')!, px = (y: number) => Math.round((1 - y / FILM_H) * c.height);
  g.fillStyle = 'rgba(188, 212, 220, 0.2)'; g.fillRect(0, 0, 4, c.height);
  for (const [a, b] of FILM_BANDS[film]) { g.clearRect(0, px(b), 4, px(a) - px(b)); g.fillStyle = 'rgba(250, 252, 252, 0.9)'; g.fillRect(0, px(b), 4, px(a) - px(b)); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  // frosted film scatters the light that falls on it, so it reads bright from both sides
  m = new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.35, metalness: 0, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.3, side: THREE.DoubleSide, depthWrite: false });
  films.set(film, m); return m;
}

/** A suspended office ceiling: 600 mm tiles in a light grid. */
let gridTex: THREE.Texture | null = null;
function ceilingGrid(): THREE.Texture {
  if (gridTex) return gridTex;
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  g.fillStyle = '#f6f5f1'; g.fillRect(0, 0, 128, 128);
  g.globalAlpha = 0.05; for (let i = 0; i < 900; i++) { g.fillStyle = i % 2 ? '#000' : '#fff'; g.fillRect((i * 37) % 128, (i * 61) % 128, 1, 1); }
  g.globalAlpha = 1; g.fillStyle = '#d4d1ca'; g.fillRect(0, 0, 128, 3); g.fillRect(0, 0, 3, 128);
  gridTex = new THREE.CanvasTexture(c); gridTex.wrapS = gridTex.wrapT = THREE.RepeatWrapping; gridTex.colorSpace = THREE.SRGBColorSpace; gridTex.anisotropy = 4;
  return gridTex;
}

/** k: the height variant wanted (0 full, 1 low, 2 stub); from: the one it is leaving; h: the height drawn right now */
interface WallView { seg: WallSeg; groups: [THREE.Group, THREE.Group, THREE.Group]; k: number; from: number; h: number }
interface Post { mesh: THREE.Mesh; skirt: THREE.Mesh; segs: number[]; glass: boolean }

export interface Shell {
  group: THREE.Group;
  floors: THREE.Mesh[];
  /** every painted wall mesh, including corner posts */
  walls: THREE.Mesh[];
  /** every mesh of every wall, tagged with `userData.segId`, for picking a wall */
  parts: THREE.Mesh[];
  /** how tall a wall stands right now (walls are lowered in the cut-away view) */
  wallHeight(segId: string): number;
  /** a ceiling over every room; hidden except at eye level, where its absence would show */
  ceiling: THREE.Group;
  /**
   * Set wall heights for a camera direction (unit vector in xz from the target towards the camera) and
   * move them a step towards it. `dt` is seconds since the last call; 1 or more jumps straight there.
   * `raise` is a wall that stands at full height whatever the mode: the selected one, so its build can be seen.
   * Returns true while walls are still moving.
   */
  update(mode: WallMode, cx: number, cz: number, topDown: boolean, dt: number, raise?: string | null): boolean;
  dispose(): void;
}

/** Floors, slab and walls for a plan. Each wall is built at three heights and the right one is shown per frame. */
export function buildShell(plan: Plan, walls: WallSeg[], floors: Record<string, string>, wallFinish: string): Shell {
  const group = new THREE.Group(), H = plan.height, wallMat = materialFor(wallFinish);
  const floorMeshes: THREE.Mesh[] = [], wallMeshes: THREE.Mesh[] = [], parts: THREE.Mesh[] = [];

  for (const room of plan.rooms) {
    const fin = FINISHES[floors[room.id]] ?? FINISHES[ROOM_TYPES[room.type].floor], tile = fin.tile ?? 1.5;
    for (const q of room.rects) {
      const w = q[2] - q[0], d = q[3] - q[1];
      const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2);
      const uv = g.attributes.uv, pos = g.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + q[0] + w / 2) / tile, (pos.getZ(i) + q[1] + d / 2) / tile);
      const m = new THREE.Mesh(g, materialFor(fin.id)); m.position.set(q[0] + w / 2, 0.003, q[1] + d / 2); m.receiveShadow = true; m.userData.roomId = room.id;
      group.add(m); floorMeshes.push(m);
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, PLINTH, d + 0.5), plinthMat); slab.position.set(q[0] + w / 2, -PLINTH / 2, q[1] + d / 2); slab.receiveShadow = true; slab.castShadow = true; group.add(slab);
    }
  }

  // corner posts fill the gap where walls of different thickness meet
  const key = (x: number, z: number) => `${Math.round(x * 100)}:${Math.round(z * 100)}`;
  // where only glass partitions meet, the post is a slim frame profile
  const verts = new Map<string, { x: number; z: number; t: number; segs: number[]; glass: boolean }>();
  // a removed wall (nothing built along it) leaves no post behind
  walls.forEach((s, i) => { if (isGone(s)) return; for (const a of [s.a0, s.a1]) { const x = s.hz ? a : s.c, z = s.hz ? s.c : a, k = key(x, z); const v = verts.get(k) ?? { x, z, t: 0, segs: [], glass: true }; v.t = Math.max(v.t, s.t); v.glass &&= s.kind === 'glass'; v.segs.push(i); verts.set(k, v); } });
  for (const v of verts.values()) if (v.glass) v.t = GPOST;
  const postAt = (s: WallSeg, a: number) => verts.get(s.hz ? key(a, s.c) : key(s.c, a))?.t ?? 0;

  const views: WallView[] = walls.map(seg => {
    const d0 = seg.a0 + postAt(seg, seg.a0) / 2, d1 = seg.a1 - postAt(seg, seg.a1) / 2;
    const make = (asked: number) => {
      // a partition that stops below the ceiling is never drawn taller than its own top
      const h = seg.top != null ? Math.min(asked, seg.top) : asked;
      const g = new THREE.Group();
      const box = (a0: number, a1: number, y0: number, y1: number, mat: THREE.Material, thick = seg.t, shadow = true) => {
        if (a1 - a0 < 0.005 || y1 - y0 < 0.005) return;
        const len = a1 - a0, m = new THREE.Mesh(new THREE.BoxGeometry(seg.hz ? len : thick, y1 - y0, seg.hz ? thick : len), mat);
        m.position.set(seg.hz ? (a0 + a1) / 2 : seg.c, (y0 + y1) / 2, seg.hz ? seg.c : (a0 + a1) / 2);
        m.castShadow = shadow; m.receiveShadow = true; g.add(m);
        m.userData.segId = seg.id; parts.push(m);
        if (mat === wallMat) { m.userData.wall = true; wallMeshes.push(m); }
      };
      const full = h >= H - 0.01, atTop = full || (seg.top != null && h >= seg.top - 0.001);
      /** a sheet of glass with its film; the film's bands sit at fixed heights whatever the wall's height */
      const sheet = (a0: number, a1: number, y0: number, y1: number, film: GlassFilm) => {
        if (a1 - a0 < 0.01 || y1 - y0 < 0.01) return;
        const geo = new THREE.PlaneGeometry(a1 - a0, y1 - y0), uv = geo.attributes.uv, pos = geo.attributes.position;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5, (pos.getY(i) + (y0 + y1) / 2) / FILM_H);
        if (!seg.hz) geo.rotateY(Math.PI / 2);
        const m = new THREE.Mesh(geo, filmMat(film)); m.position.set(seg.hz ? (a0 + a1) / 2 : seg.c, (y0 + y1) / 2, seg.hz ? seg.c : (a0 + a1) / 2);
        m.userData.segId = seg.id; parts.push(m); g.add(m);
      };
      /** a run of a glass partition: floor and head tracks in black aluminium, panes butt-jointed about every 1.1 m */
      const glassRun = (a0: number, a1: number, y0: number, y1: number) => {
        if (a1 - a0 < 0.02 || y1 - y0 < 0.02) return;
        const bot = y0 === 0 ? TRACK : y0, top = atTop && y1 >= h - 0.001 ? y1 - TRACK : y1;
        if (y0 === 0) box(a0, a1, 0, TRACK, frameMat, GFRAME);
        if (top < y1) box(a0, a1, top, y1, frameMat, GFRAME);
        sheet(a0, a1, bot, top, seg.film ?? 'band');
        const n = Math.round((a1 - a0) / 1.1);
        for (let i = 1; i < n; i++) { const x = a0 + (i / n) * (a1 - a0); box(x - 0.004, x + 0.004, bot, top, jointMat, 0.016, false); }
      };
      /** a run of a gypsum partition: painted board, thinner than a built wall, with a joint every 1.2 m and an aluminium skirting */
      const gypsumRun = (a0: number, a1: number, y0: number, y1: number) => {
        if (a1 - a0 < 0.005 || y1 - y0 < 0.005) return;
        box(a0, a1, y0, y1, wallMat, GYP_T);
        if (!full && y1 >= h - 0.001) box(a0, a1, y1, y1 + 0.004, capMat, GYP_T, false);
        if (y0 === 0 && h > 0.5) box(a0, a1, 0, 0.06, frameMat, GYP_T + 0.012, false);
        const n = Math.round((a1 - a0) / GYP_JOINT);
        for (let i = 1; i < n; i++) { const x = a0 + (i / n) * (a1 - a0); box(x - 0.003, x + 0.003, Math.max(y0, 0.06), y1, jointMat, GYP_T + 0.004, false); }
      };
      const solid = (a0: number, a1: number, y0: number, y1: number) => {
        if (seg.kind === 'glass') return glassRun(a0, a1, y0, y1);
        if (seg.kind === 'gypsum') return gypsumRun(a0, a1, y0, y1);
        box(a0, a1, y0, y1, wallMat);
        if (h < H - 0.01 && y1 >= h - 0.001) box(a0, a1, y1, y1 + 0.004, capMat, seg.t, false);
        if (y0 === 0 && h > 0.5) box(a0, a1, 0, SKIRT, skirtMat, seg.t + SKIRT_OUT * 2, false);
      };
      let cur = d0;
      for (const o of seg.ops) {
        // in a glass partition a window or glazed panel is just more of the glass
        if (seg.kind === 'glass' && (o.kind === 'window' || o.kind === 'glazing')) continue;
        const s = Math.max(o.s, d0), e = Math.min(o.s + o.w, d1);
        solid(cur, s, 0, h);
        if (o.kind === 'open') { cur = e; continue; }
        if (o.kind === 'door' || o.kind === 'glassdoor') {
          if (h > DOOR_H + 0.05) solid(s, e, DOOR_H, h);
          if (h >= DOOR_H) { box(s, s + 0.04, 0, DOOR_H, frameMat, seg.t + 0.03); box(e - 0.04, e, 0, DOOR_H, frameMat, seg.t + 0.03); box(s, e, DOOR_H - 0.04, DOOR_H, frameMat, seg.t + 0.03); if (o.kind === 'glassdoor') { if (seg.kind === 'glass') sheet(s + 0.04, e - 0.04, 0.02, DOOR_H - 0.04, seg.film ?? 'band'); else box(s + 0.04, e - 0.04, 0.02, DOOR_H - 0.04, glassMat, 0.012, false); } }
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
    return { seg, groups: [make(H), make(Math.min(LOW, H)), make(STUB)], k: -1, from: 0, h: 0 };
  });

  const posts: Post[] = [...verts.values()].map(v => {
    const g = new THREE.BoxGeometry(v.t, 1, v.t); g.translate(0, 0.5, 0);
    const mesh = new THREE.Mesh(g, v.glass ? frameMat : wallMat); mesh.position.set(v.x, 0, v.z); mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh);
    if (!v.glass) { mesh.userData.wall = true; wallMeshes.push(mesh); }
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(v.t + SKIRT_OUT * 2, SKIRT, v.t + SKIRT_OUT * 2), skirtMat); skirt.position.set(v.x, SKIRT / 2, v.z); skirt.receiveShadow = true; group.add(skirt);
    return { mesh, skirt, segs: v.segs, glass: v.glass };
  });

  // the building's columns, all in one mesh in the wall paint. Each is drawn a hair smaller than it is and stops a hair
  // under the wall tops, so a face that lies in a wall's face is hidden in the wall and does not flicker
  const cols = columnsOf(plan), COL_IN = 0.002, colTop = H - 0.003;
  const colMesh = (grow: number, h: number, mat: THREE.Material) => {
    const one = cols.map(c => new THREE.BoxGeometry(Math.max(0.02, c.w - COL_IN * 2) + grow, h, Math.max(0.02, c.d - COL_IN * 2) + grow).translate(c.x, h / 2, c.z));
    const m = new THREE.Mesh(mergeGeometries(one, false), mat); one.forEach(g => g.dispose()); m.receiveShadow = true; group.add(m); return m;
  };
  // drawn 1 m tall and scaled to its height; a skirting like the walls', and the walls' pale top when it is cut down
  const column = cols.length ? { body: colMesh(0, 1, wallMat), skirt: colMesh(SKIRT_OUT * 2, SKIRT, skirtMat), cap: colMesh(0, 0.004, capMat), h: -1 } : null;
  if (column) { column.body.castShadow = true; column.body.userData.wall = true; wallMeshes.push(column.body); }

  // the ceiling: grid tiles, and a 600 × 1200 light panel about every 2.4 m, kept clear of the walls
  const ceiling = new THREE.Group(); ceiling.visible = false;
  const ceilMat = new THREE.MeshStandardMaterial({ map: ceilingGrid(), color: '#ffffff', emissive: '#fbfaf6', emissiveIntensity: 0.22, emissiveMap: ceilingGrid(), roughness: 0.95, side: THREE.DoubleSide });
  const panels: THREE.Matrix4[] = [];
  for (const room of plan.rooms) for (const q of room.rects) {
    const w = q[2] - q[0], d = q[3] - q[1], g = new THREE.PlaneGeometry(w + 0.2, d + 0.2); g.rotateX(Math.PI / 2);
    const uv = g.attributes.uv, pos = g.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + q[0] + w / 2) / 0.6, (pos.getZ(i) + q[1] + d / 2) / 0.6);
    const m = new THREE.Mesh(g, ceilMat); m.position.set(q[0] + w / 2, H - 0.002, q[1] + d / 2); ceiling.add(m);
    const nx = Math.max(1, Math.round((w - 0.6) / 2.4)), nz = Math.max(1, Math.round((d - 0.6) / 2.4));
    if (w < 1.4 || d < 1.4) continue;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = q[0] + (w * (i + 0.5)) / nx, z = q[1] + (d * (j + 0.5)) / nz;
      panels.push(new THREE.Matrix4().makeTranslation(Math.round(x / 0.6) * 0.6, H - 0.006, Math.round(z / 0.6) * 0.6 + 0.3));
    }
  }
  const panelGeo = new THREE.PlaneGeometry(0.58, 1.18); panelGeo.rotateX(Math.PI / 2);
  const lights = new THREE.InstancedMesh(panelGeo, panelMat, Math.max(1, panels.length)); lights.count = panels.length;
  panels.forEach((m, i) => lights.setMatrixAt(i, m)); ceiling.add(lights);
  group.add(ceiling);

  const heights = [H, Math.min(LOW, H), STUB];
  return {
    group, floors: floorMeshes, walls: wallMeshes, parts, ceiling,
    wallHeight: id => views.find(v => v.seg.id === id)?.h ?? 0,
    update(mode, cx, cz, topDown, dt, raise) {
      const ease = dt >= 1 ? 1 : 1 - Math.exp(-dt * 9); let moving = false;
      // while a wall changes height it is drawn with the taller of the two variants, scaled down
      const shown = (v: WallView) => (heights[v.from] >= heights[v.k] ? v.from : v.k);
      for (const v of views) {
        const s = v.seg; let k = 0;
        if (mode === 'down') k = 2;
        else if (mode === 'cut') {
          if (s.ext) k = !topDown && (s.hz ? cz * s.nOut : cx * s.nOut) > 0.18 ? 2 : 0;
          else k = 1;
        }
        if (s.id === raise) k = 0;
        if (v.k < 0) { v.k = v.from = k; v.h = dt >= 1 ? heights[k] : 0; }   // first frame: walls rise from the floor
        else if (k !== v.k) { v.from = shown(v); v.k = k; }
        const target = heights[v.k];
        if (v.h !== target) { v.h += (target - v.h) * ease; if (Math.abs(target - v.h) < 0.012) { v.h = target; v.from = v.k; } else moving = true; }
        const d = shown(v);
        v.groups.forEach((g, i) => { g.visible = i === d; });
        v.groups[d].scale.y = Math.max(0.001, v.h / heights[d]);
      }
      if (column) {
        // columns stand at full height in the cut-away view, and go down only when the walls are all down
        const target = mode === 'down' ? STUB : colTop;
        if (column.h < 0) column.h = dt >= 1 ? target : 0;
        if (column.h !== target) { column.h += (target - column.h) * ease; if (Math.abs(target - column.h) < 0.012) column.h = target; else moving = true; }
        column.body.scale.y = Math.max(0.001, column.h); column.skirt.visible = column.h > 0.5;
        column.cap.visible = column.h < colTop - 0.01; column.cap.position.y = column.h;
      }
      for (const p of posts) { let h = 0.001; for (const i of p.segs) h = Math.max(h, views[i].h); p.mesh.scale.y = h; p.skirt.visible = h > 0.5 && !p.glass; }
      return moving;
    },
    dispose() { group.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); lights.dispose(); ceilMat.dispose(); },
  };
}
