import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * Code-built stand-in models. Every piece is assembled from boxes, rounded boxes and cylinders,
 * sized in metres, with its origin on the floor at the centre of its footprint and its front on +z.
 * A real GLB dropped into public/models/<sku>.glb replaces the stand-in (see three/models.ts).
 */
export type Mats = Record<string, THREE.Material>;
type Opt = { rx?: number; ry?: number; rz?: number; noShadow?: boolean; seg?: number };

const std = (color: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...o });
export const X = {
  black: std('#1c1d1f', { roughness: 0.5, metalness: 0.3 }),
  dark: std('#3a3b3e', { roughness: 0.6 }),
  chrome: std('#c7cacf', { roughness: 0.25, metalness: 0.85 }),
  white: std('#efede8', { roughness: 0.6 }),
  fabric: std('#a9a8a5', { roughness: 0.95 }),
  glass: new THREE.MeshStandardMaterial({ color: '#bcd3da', roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.3, side: THREE.DoubleSide }),
  leaf: std('#2f6b3c', { roughness: 0.75 }),
  leaf2: std('#3f8049', { roughness: 0.75 }),
  soil: std('#3a2b20', { roughness: 1 }),
  board: std('#fbfbf9', { roughness: 0.25 }),
  screen: std('#101114', { roughness: 0.2 }),
  /** lamp shades: the engine raises the glow after dark */
  shade: new THREE.MeshStandardMaterial({ color: '#f1e7d2', emissive: '#ffc078', emissiveIntensity: 0.15, roughness: 0.9 }),
};

const TS = 0.9; // texture tiles per metre on furniture

export class Builder {
  g: THREE.Group; m: Mats;
  constructor(g: THREE.Group, m: Mats) { this.g = g; this.m = m; }

  private put(mesh: THREE.Mesh, x: number, y: number, z: number, o: Opt, parent: THREE.Object3D = this.g) {
    mesh.position.set(x, y, z);
    if (o.rx) mesh.rotation.x = o.rx; if (o.ry) mesh.rotation.y = o.ry; if (o.rz) mesh.rotation.z = o.rz;
    mesh.castShadow = !o.noShadow; mesh.receiveShadow = true; parent.add(mesh); return mesh;
  }
  /** box by centre x,z and base y */
  box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, o: Opt = {}, parent?: THREE.Object3D) {
    const g = new THREE.BoxGeometry(w, h, d); const uv = g.attributes.uv;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const k = f * 4 + i; uv.setXY(k, uv.getX(k) * dims[f][0] * TS, uv.getY(k) * dims[f][1] * TS); }
    return this.put(new THREE.Mesh(g, mat), x, y + h / 2, z, o, parent);
  }
  rbox(w: number, h: number, d: number, r: number, mat: THREE.Material, x = 0, y = 0, z = 0, o: Opt = {}, parent?: THREE.Object3D) {
    const g = new RoundedBoxGeometry(w, h, d, 3, Math.max(0.002, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001)));
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(w, d) * TS, uv.getY(i) * Math.max(h, Math.min(w, d)) * TS);
    return this.put(new THREE.Mesh(g, mat), x, y + h / 2, z, o, parent);
  }
  cyl(rt: number, rb: number, h: number, mat: THREE.Material, x = 0, y = 0, z = 0, o: Opt = {}, parent?: THREE.Object3D) {
    return this.put(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, o.seg ?? 24), mat), x, y + h / 2, z, o, parent);
  }
  group(x = 0, y = 0, z = 0, ry = 0, parent: THREE.Object3D = this.g) { const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; parent.add(g); return g; }
  legs4(w: number, d: number, h: number, mat: THREE.Material, t = 0.04, inset = 0.04, parent?: THREE.Object3D) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box(t, h, t, mat, sx * (w / 2 - inset), 0, sz * (d / 2 - inset), {}, parent);
  }
}

const TOP_T = 0.025, DESK_H = 0.74;

/* ───────── desks and workstations ───────── */

export function desk(b: Builder, p: { w: number; d: number; legs?: 'frame' | 'panel' | 'lift'; modesty?: boolean }) {
  const { w, d } = p, top = b.m.top, fr = b.m.frame ?? X.black;
  b.box(w, TOP_T, d, top, 0, DESK_H - TOP_T, 0);
  if (p.legs === 'panel') {
    for (const s of [-1, 1]) b.box(0.03, DESK_H - TOP_T, d - 0.06, top, s * (w / 2 - 0.05), 0, 0);
    b.box(w - 0.14, 0.42, 0.02, top, 0, 0.26, -d / 2 + 0.12);
  } else if (p.legs === 'lift') {
    for (const s of [-1, 1]) { b.box(0.08, 0.02, d - 0.1, fr, s * (w / 2 - 0.22), 0, 0); b.box(0.08, DESK_H - TOP_T - 0.02, 0.05, fr, s * (w / 2 - 0.22), 0.02, 0); b.box(0.06, 0.03, d - 0.16, fr, s * (w / 2 - 0.22), DESK_H - TOP_T - 0.03, 0); }
    b.box(w - 0.5, 0.05, 0.04, fr, 0, DESK_H - TOP_T - 0.08, 0);
    b.box(0.14, 0.02, 0.06, X.black, w / 2 - 0.2, DESK_H - TOP_T - 0.02, d / 2 - 0.04);
  } else {
    for (const s of [-1, 1]) { b.box(0.04, DESK_H - TOP_T, 0.04, fr, s * (w / 2 - 0.05), 0, d / 2 - 0.05); b.box(0.04, DESK_H - TOP_T, 0.04, fr, s * (w / 2 - 0.05), 0, -d / 2 + 0.05); b.box(0.04, 0.04, d - 0.14, fr, s * (w / 2 - 0.05), DESK_H - TOP_T - 0.04, 0); }
    b.box(w - 0.14, 0.04, 0.03, fr, 0, DESK_H - TOP_T - 0.04, -d / 2 + 0.05);
    if (p.modesty) b.box(w - 0.16, 0.3, 0.016, top, 0, 0.36, -d / 2 + 0.08);
  }
}

/** A bench of desks sharing legs: `n` seats along x, one row or two rows face to face with a screen between. */
export function bench(b: Builder, p: { n: number; rows: 1 | 2; sw?: number; sd?: number; screenH?: number }) {
  const sw = p.sw ?? 1.2, sd = p.sd ?? 0.6, w = p.n * sw, d = p.rows * sd, fr = b.m.frame ?? X.black, sh = p.screenH ?? 0.4;
  for (let r = 0; r < p.rows; r++) {
    const zc = p.rows === 2 ? (r ? sd / 2 + 0.005 : -sd / 2 - 0.005) : 0;
    b.box(w - 0.01, TOP_T, sd - 0.01, b.m.top, 0, DESK_H - TOP_T, zc);
  }
  for (let i = 0; i <= p.n; i++) {
    const x = -w / 2 + i * sw + (i === 0 ? 0.04 : i === p.n ? -0.04 : 0);
    b.box(0.05, 0.03, d - 0.08, fr, x, 0, 0); b.box(0.05, DESK_H - TOP_T - 0.03, 0.05, fr, x, 0.03, d / 2 - 0.1); b.box(0.05, DESK_H - TOP_T - 0.03, 0.05, fr, x, 0.03, -d / 2 + 0.1);
    b.box(0.05, 0.04, d - 0.08, fr, x, DESK_H - TOP_T - 0.04, 0);
  }
  const zs = p.rows === 2 ? 0 : -sd / 2 + 0.02;
  b.box(w - 0.1, 0.06, 0.12, fr, 0, DESK_H - TOP_T - 0.12, zs);                       // cable tray
  b.rbox(w - 0.06, sh, 0.028, 0.012, b.m.screen, 0, DESK_H - 0.02, zs);               // fabric screen
  if (p.rows === 2 || p.n > 1) for (let i = 0; i < p.n; i++) b.box(0.16, 0.012, 0.07, X.black, -w / 2 + (i + 0.5) * sw, DESK_H, zs + (p.rows === 2 ? 0 : 0.09));
}

/** Panel-based cubicles: `cols` × `rows` cells, each a desk enclosed by fabric partitions on three sides. */
export function cubicle(b: Builder, p: { cols: number; rows: 1 | 2; cw?: number; cd?: number; ph?: number }) {
  const cw = p.cw ?? 1.35, cd = p.cd ?? 0.75, ph = p.ph ?? 1.2, w = p.cols * cw, d = p.rows * cd, pt = 0.05, fr = b.m.frame ?? X.black;
  const panel = (pw: number, x: number, z: number, ry = 0) => {
    const g = b.group(x, 0, z, ry);
    b.box(pw, 0.08, pt, fr, 0, 0, 0, {}, g); b.rbox(pw - 0.01, ph - 0.1, pt - 0.008, 0.01, b.m.screen, 0, 0.08, 0, {}, g); b.box(pw, 0.02, pt + 0.004, fr, 0, ph - 0.02, 0, {}, g);
  };
  const spine = p.rows === 2 ? 0 : -d / 2 + pt / 2;
  panel(w, 0, spine);
  for (let i = 0; i <= p.cols; i++) {
    const x = -w / 2 + i * cw + (i === 0 ? pt / 2 : i === p.cols ? -pt / 2 : 0);
    if (p.rows === 2) panel(d - 0.02, x, 0, Math.PI / 2); else panel(cd - pt, x, pt / 2, Math.PI / 2);
  }
  for (let r = 0; r < p.rows; r++) for (let i = 0; i < p.cols; i++) {
    const x = -w / 2 + (i + 0.5) * cw, dir = p.rows === 2 ? (r ? 1 : -1) : 1, z0 = p.rows === 2 ? dir * (cd / 2) : 0;
    b.box(cw - pt - 0.02, TOP_T, cd - pt - 0.1, b.m.top, x, DESK_H - TOP_T, z0 + (p.rows === 2 ? dir * 0.0 : 0.03));
    b.box(0.4, 0.5, 0.45, b.m.top, x + cw / 2 - 0.28, 0.02, z0 + (p.rows === 2 ? 0 : 0.03));   // pedestal
    b.box(0.36, 0.006, 0.01, X.chrome, x + cw / 2 - 0.28, 0.4, z0 + dir * 0.23 + (p.rows === 2 ? 0 : 0.03));
  }
}

/* ───────── tables ───────── */

export function table(b: Builder, p: { w: number; d: number; shape?: 'rect' | 'round'; base?: 'panel' | 'legs' | 'disc' | 'cross' | 'trestle'; h?: number; power?: boolean; topT?: number }) {
  const h = p.h ?? DESK_H, tt = p.topT ?? 0.03, fr = b.m.frame ?? X.black, top = b.m.top;
  if (p.shape === 'round') b.cyl(p.w / 2, p.w / 2, tt, top, 0, h - tt, 0, { seg: 48 });
  else b.rbox(p.w, tt, p.d, 0.012, top, 0, h - tt, 0);
  const base = p.base ?? 'legs';
  if (base === 'disc') { b.cyl(Math.min(0.32, p.w * 0.3), Math.min(0.34, p.w * 0.32), 0.025, fr, 0, 0, 0, { seg: 32 }); b.cyl(0.04, 0.04, h - tt - 0.025, fr, 0, 0.025, 0, { seg: 14 }); b.cyl(0.14, 0.14, 0.015, fr, 0, h - tt - 0.015, 0); }
  else if (base === 'cross') { const l = Math.min(p.w, p.d) * 0.7; for (const ry of [Math.PI / 4, -Math.PI / 4]) b.box(l, 0.03, 0.07, fr, 0, 0, 0, { ry }); b.box(0.07, h - tt - 0.03, 0.07, fr, 0, 0.03, 0); b.box(0.3, 0.012, 0.3, fr, 0, h - tt - 0.012, 0); }
  else if (base === 'panel') { const n = p.w > 2.6 ? 2 : 1, off = n === 2 ? p.w * 0.3 : 0; for (const s of n === 2 ? [-1, 1] : [0]) { b.box(0.5, h - tt, p.d * 0.5, b.m.base ?? top, s * off, 0, 0); } if (n === 1) for (const s of [-1, 1]) b.box(0.08, h - tt, p.d * 0.55, b.m.base ?? top, s * p.w * 0.32, 0, 0); }
  else if (base === 'trestle') { for (const s of [-1, 1]) { const x = s * (p.w / 2 - 0.28); b.box(0.06, 0.03, p.d - 0.2, fr, x, 0, 0); b.box(0.06, h - tt - 0.03, 0.06, fr, x, 0.03, 0); b.box(0.06, 0.03, p.d - 0.3, fr, x, h - tt - 0.03, 0); } b.box(p.w - 0.56, 0.05, 0.04, fr, 0, h - tt - 0.1, 0); }
  else b.legs4(p.w, p.d, h - tt, fr, 0.05, 0.07);
  if (p.power) b.box(Math.min(0.5, p.w * 0.25), 0.006, 0.12, X.black, 0, h, 0);
}

/* ───────── seating ───────── */

function starBase(b: Builder, mat: THREE.Material, r = 0.3) {
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; const g = b.group(0, 0, 0, a); b.box(0.035, 0.03, r, mat, 0, 0.055, r / 2, {}, g); b.cyl(0.025, 0.025, 0.045, X.black, 0, 0.005, r - 0.01, { rz: Math.PI / 2, seg: 10 }, g); }
  b.cyl(0.03, 0.03, 0.05, mat, 0, 0.05, 0, { seg: 12 }); b.cyl(0.022, 0.022, 0.3, X.chrome, 0, 0.09, 0, { seg: 10 });
}

export function taskChair(b: Builder, p: { back: 'mid' | 'high'; headrest?: boolean; arms?: boolean; padded?: boolean }) {
  const base = b.m.frame ?? X.black, seat = b.m.seat, back = b.m.back ?? seat, pad = !!p.padded;
  starBase(b, base);
  b.box(0.2, 0.04, 0.2, X.black, 0, 0.38, 0);
  b.rbox(0.48, pad ? 0.1 : 0.07, 0.47, 0.035, seat, 0, 0.42, 0.01);
  const bh = p.back === 'high' ? 0.62 : 0.46;
  b.box(0.05, 0.3, 0.03, X.black, 0, 0.4, -0.24, { rx: -0.25 });
  b.rbox(0.46, bh, pad ? 0.085 : 0.04, 0.03, back, 0, 0.55, -0.25, { rx: -0.1 });
  if (p.headrest) { b.box(0.03, 0.12, 0.02, X.black, 0, 0.55 + bh, -0.3); b.rbox(0.28, 0.13, 0.06, 0.03, back, 0, 0.62 + bh, -0.3, { rx: -0.05 }); }
  if (p.arms !== false) for (const s of [-1, 1]) { b.box(0.03, 0.2, 0.03, X.black, s * 0.27, 0.44, 0); b.rbox(0.06, 0.03, 0.24, 0.012, pad ? seat : X.dark, s * 0.27, 0.64, 0); }
}

export function sideChair(b: Builder, p: { arms?: boolean; stool?: boolean; legs?: 'wood' | 'wire' }) {
  const fr = b.m.frame ?? X.black, sh = p.stool ? 0.75 : 0.45, w = p.stool ? 0.4 : 0.44;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.cyl(0.014, 0.018, sh, fr, sx * (w / 2 - 0.04), 0, sz * (w / 2 - 0.04), { seg: 8, rx: sz * -0.06, rz: sx * 0.06 });
  if (p.stool) { for (const sz of [-1, 1]) b.box(w - 0.1, 0.018, 0.018, fr, 0, 0.3, sz * (w / 2 - 0.06)); for (const sx of [-1, 1]) b.box(0.018, 0.018, w - 0.1, fr, sx * (w / 2 - 0.06), 0.3, 0); }
  b.rbox(w, 0.045, w, 0.02, b.m.seat, 0, sh, 0);
  const bh = p.stool ? 0.2 : 0.34;
  for (const sx of [-1, 1]) b.cyl(0.013, 0.013, bh + 0.06, fr, sx * (w / 2 - 0.05), sh + 0.03, -w / 2 + 0.04, { seg: 8, rx: -0.12 });
  b.rbox(w - 0.02, bh * 0.55, 0.03, 0.014, b.m.back ?? b.m.seat, 0, sh + bh * 0.55, -w / 2 + 0.005, { rx: -0.12 });
  if (p.arms) for (const sx of [-1, 1]) { b.cyl(0.012, 0.012, 0.2, fr, sx * (w / 2 - 0.02), sh + 0.02, 0.1, { seg: 8 }); b.box(0.03, 0.02, 0.32, fr, sx * (w / 2 - 0.02), sh + 0.22, -0.04); }
}

export function sofa(b: Builder, p: { seats: number; arms?: 'slab' | 'round' | 'none'; low?: boolean }) {
  const u = b.m.seat, legs = b.m.frame ?? X.black, sw = 0.62, aw = p.arms === 'none' ? 0 : 0.16, w = p.seats * sw + aw * 2, d = 0.86, sh = p.low ? 0.36 : 0.42;
  b.rbox(w, 0.2, d, 0.05, u, 0, 0.1, 0);
  b.rbox(w, 0.44, 0.2, 0.08, u, 0, 0.26, -d / 2 + 0.1);
  if (aw) for (const s of [-1, 1]) b.rbox(aw, p.arms === 'round' ? 0.34 : 0.4, d, p.arms === 'round' ? 0.08 : 0.04, u, s * (w / 2 - aw / 2), 0.22, 0);
  for (let i = 0; i < p.seats; i++) { const x = (i - (p.seats - 1) / 2) * sw; b.rbox(sw - 0.02, 0.14, d - 0.3, 0.05, u, x, sh - 0.12, 0.08); b.rbox(sw - 0.04, 0.34, 0.16, 0.07, b.m.back ?? u, x, sh + 0.02, -d / 2 + 0.26, { rx: -0.16 }); }
  b.legs4(w - 0.08, d - 0.08, 0.1, legs, 0.04, 0.04);
}

export function loungeChair(b: Builder, p: { style: 'tub' | 'shell' | 'club' }) {
  const u = b.m.seat, fr = b.m.frame ?? X.black;
  if (p.style === 'tub') {
    b.cyl(0.36, 0.3, 0.3, u, 0, 0.1, 0, { seg: 28 }); b.rbox(0.62, 0.1, 0.56, 0.05, u, 0, 0.36, 0.03);
    const back = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.37, 0.36, 28, 1, true, Math.PI * 0.62, Math.PI * 1.26), u); (u as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    back.position.set(0, 0.58, 0); back.castShadow = true; back.receiveShadow = true; b.g.add(back);
    b.cyl(0.3, 0.3, 0.1, fr, 0, 0, 0, { seg: 24 });
  } else if (p.style === 'shell') {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.cyl(0.014, 0.014, 0.4, fr, sx * 0.26, 0, sz * 0.26, { seg: 8, rx: sz * -0.14, rz: sx * 0.14 });
    b.rbox(0.62, 0.1, 0.6, 0.05, u, 0, 0.36, 0.02); b.rbox(0.62, 0.42, 0.1, 0.05, u, 0, 0.42, -0.27, { rx: -0.2 });
    for (const s of [-1, 1]) b.rbox(0.08, 0.18, 0.5, 0.035, u, s * 0.3, 0.44, 0);
  } else {
    b.rbox(0.78, 0.22, 0.78, 0.06, u, 0, 0.1, 0); b.rbox(0.78, 0.44, 0.2, 0.08, u, 0, 0.3, -0.29);
    for (const s of [-1, 1]) b.rbox(0.16, 0.36, 0.78, 0.06, u, s * 0.31, 0.24, 0);
    b.rbox(0.46, 0.13, 0.52, 0.05, u, 0, 0.3, 0.08); b.legs4(0.7, 0.7, 0.1, fr, 0.04, 0.04);
  }
}

export function pouf(b: Builder, p: { r: number; h: number; flared?: boolean }) {
  b.cyl(p.r * (p.flared ? 0.78 : 1), p.r * (p.flared ? 1.02 : 0.96), p.h - 0.06, b.m.seat, 0, 0, 0, { seg: 32 });
  const cap = new THREE.Mesh(new THREE.SphereGeometry(p.r * (p.flared ? 0.8 : 1), 32, 10, 0, Math.PI * 2, 0, Math.PI / 2), b.m.seat);
  cap.scale.y = 0.06 / (p.r * (p.flared ? 0.8 : 1)) * 1.2; cap.position.y = p.h - 0.065; cap.castShadow = true; cap.receiveShadow = true; b.g.add(cap);
}

/* ───────── storage and extras ───────── */

export function storage(b: Builder, p: { w: number; d: number; h: number; doors: number; kind?: 'cabinet' | 'pedestal' | 'locker' | 'open' }) {
  const body = b.m.body, fr = b.m.frame ?? X.black, { w, d, h } = p;
  b.box(w - 0.02, 0.05, d - 0.04, X.black, 0, 0, 0);
  if (p.kind === 'open') {
    for (const s of [-1, 1]) b.box(0.025, h - 0.05, d, body, s * (w / 2 - 0.0125), 0.05, 0);
    b.box(w, h - 0.05, 0.012, body, 0, 0.05, -d / 2 + 0.006);
    const n = Math.max(2, Math.round((h - 0.05) / 0.36)); for (let i = 0; i <= n; i++) b.box(w - 0.05, 0.022, d - 0.012, body, 0, 0.05 + i * ((h - 0.072) / n), 0.006);
    return;
  }
  b.box(w, h - 0.05, d, body, 0, 0.05, 0);
  if (p.kind === 'pedestal') { const n = 3; for (let i = 1; i < n; i++) b.box(w - 0.02, 0.005, 0.006, X.black, 0, 0.05 + i * (h - 0.05) / n, d / 2 + 0.001); for (let i = 0; i < n; i++) b.box(0.12, 0.012, 0.014, X.chrome, 0, 0.05 + (i + 0.72) * (h - 0.05) / n, d / 2 + 0.008); return; }
  const rows = p.kind === 'locker' ? Math.max(2, Math.round((h - 0.05) / 0.6)) : 1;
  for (let i = 1; i < p.doors; i++) b.box(0.006, h - 0.07, 0.006, X.black, -w / 2 + i * w / p.doors, 0.06, d / 2 + 0.001);
  for (let r = 1; r < rows; r++) b.box(w - 0.02, 0.006, 0.006, X.black, 0, 0.05 + r * (h - 0.05) / rows, d / 2 + 0.001);
  for (let r = 0; r < rows; r++) for (let i = 0; i < p.doors; i++) b.box(0.012, 0.1, 0.014, fr === X.black ? X.chrome : fr, -w / 2 + (i + 0.82) * w / p.doors, 0.05 + (r + 0.5) * (h - 0.05) / rows - 0.05, d / 2 + 0.008);
}

export function receptionDesk(b: Builder, p: { w: number; d: number }) {
  const { w, d } = p;
  b.box(w, 1.08, 0.06, b.m.front, 0, 0, d / 2 - 0.03); b.box(w + 0.04, 0.03, 0.3, b.m.top, 0, 1.08, d / 2 - 0.13);
  for (const s of [-1, 1]) b.box(0.05, 1.08, d - 0.06, b.m.front, s * (w / 2 - 0.025), 0, -0.03);
  b.box(w - 0.1, TOP_T, d - 0.14, b.m.top, 0, DESK_H - TOP_T, -0.06);
  b.box(w - 0.3, 0.012, 0.03, X.white, 0, 0.1, d / 2 + 0.002);
}

export function phoneBooth(b: Builder, p: { w: number; d: number; h: number }) {
  const { w, d, h } = p, sh = b.m.shell;
  b.box(w, 0.06, d, X.black, 0, 0, 0); b.box(w, 0.08, d, sh, 0, h - 0.08, 0);
  b.box(w, h - 0.14, 0.06, sh, 0, 0.06, -d / 2 + 0.03);
  for (const s of [-1, 1]) b.box(0.06, h - 0.14, d - 0.06, sh, s * (w / 2 - 0.03), 0.06, 0.03);
  b.box(w - 0.12, h - 0.14, 0.012, X.glass, 0, 0.06, d / 2 - 0.02, { noShadow: true });
  b.box(0.02, 0.5, 0.03, X.black, w / 2 - 0.14, 0.9, d / 2 + 0.005);
  b.rbox(w - 0.2, 0.08, 0.36, 0.03, b.m.seat ?? sh, 0, 0.42, -d / 2 + 0.26); b.box(w - 0.3, 0.02, 0.28, X.white, 0, 1.02, -d / 2 + 0.2);
}

export function planter(b: Builder, p: { r: number; h: number }) {
  b.cyl(p.r, p.r * 0.78, p.h * 0.36, b.m.pot ?? X.white, 0, 0, 0, { seg: 24 }); b.cyl(p.r * 0.92, p.r * 0.92, 0.02, X.soil, 0, p.h * 0.36 - 0.02, 0, { seg: 20 });
  b.cyl(0.018, 0.026, p.h * 0.4, X.soil, 0, p.h * 0.36, 0, { seg: 6 });
  const blobs: [number, number, number, number][] = [[0, 0.74, 0, 0.3], [0.16, 0.62, 0.08, 0.2], [-0.15, 0.66, -0.06, 0.21], [0.02, 0.9, -0.05, 0.19], [-0.05, 0.58, 0.17, 0.17]];
  blobs.forEach(([x, y, z, r], i) => { const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r * (p.r / 0.22), 1), i % 2 ? X.leaf : X.leaf2); m.position.set(x * (p.r / 0.22), y * p.h, z * (p.r / 0.22)); m.castShadow = true; b.g.add(m); });
}

export function whiteboard(b: Builder, p: { w: number; h: number }) {
  const fr = b.m.frame ?? X.chrome;
  for (const s of [-1, 1]) { b.box(0.04, 0.03, 0.5, fr, s * (p.w / 2 - 0.02), 0.06, 0); b.box(0.035, p.h - 0.09, 0.035, fr, s * (p.w / 2 - 0.02), 0.09, 0); for (const z of [-0.22, 0.22]) b.cyl(0.03, 0.03, 0.03, X.black, s * (p.w / 2 - 0.02), 0, z, { rz: Math.PI / 2, seg: 10 }); }
  b.box(p.w - 0.06, 1.05, 0.025, X.board, 0, p.h - 1.1, 0); b.box(p.w - 0.04, 0.02, 0.07, fr, 0, p.h - 1.12, 0.03);
}

export function floorLamp(b: Builder) {
  const fr = b.m.frame ?? X.black;
  b.cyl(0.16, 0.17, 0.025, fr, 0, 0, 0, { seg: 28 }); b.cyl(0.013, 0.013, 1.32, fr, 0, 0.025, 0, { seg: 8 });
  b.cyl(0.15, 0.2, 0.26, X.shade, 0, 1.3, 0, { seg: 28, noShadow: true });
}
