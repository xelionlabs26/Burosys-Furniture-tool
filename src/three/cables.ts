import * as THREE from 'three';
import type { CableRun } from '../model/cables.ts';

/** a cable into a desk is drawn this thick, a trunk line between floor boxes thicker; the moving pulses repeat every PULSE metres */
const R = 0.022, TRUNK = 0.045, PULSE = 0.6;

/** a red cable with a bright pulse; the texture repeats along the run and slides to show the flow */
let flowTex: THREE.CanvasTexture | null = null;
function texture(): THREE.CanvasTexture {
  if (flowTex) return flowTex;
  const c = document.createElement('canvas'); c.width = 128; c.height = 4; const g = c.getContext('2d')!;
  g.fillStyle = '#9e1f17'; g.fillRect(0, 0, 128, 4);
  const grad = g.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, 'rgba(255, 120, 90, 0)'); grad.addColorStop(0.5, 'rgba(255, 120, 90, 0.5)'); grad.addColorStop(0.82, 'rgba(255, 236, 220, 1)'); grad.addColorStop(1, 'rgba(255, 120, 90, 0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 4);
  flowTex = new THREE.CanvasTexture(c); flowTex.wrapS = THREE.RepeatWrapping; flowTex.colorSpace = THREE.SRGBColorSpace;
  return flowTex;
}

/** one run as a tube: straight legs joined by tight bends, with the texture laid out in metres along it */
function tube(run: CableRun, mat: THREE.Material, order = 2): THREE.Mesh {
  const path = new THREE.CurvePath<THREE.Vector3>(), pts = run.path.map(p => new THREE.Vector3(...p));
  const bend = 0.06;
  let from = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i], next = pts[i + 1];
    if (!next) { path.add(new THREE.LineCurve3(from, a)); break; }
    // round the corner at a: stop short of it, then curve through it
    const inDir = a.clone().sub(pts[i - 1]).normalize(), outDir = next.clone().sub(a).normalize();
    const k = Math.min(bend, a.distanceTo(pts[i - 1]) / 2, next.distanceTo(a) / 2);
    const p0 = a.clone().addScaledVector(inDir, -k), p1 = a.clone().addScaledVector(outDir, k);
    if (from.distanceTo(p0) > 1e-4) path.add(new THREE.LineCurve3(from, p0));
    path.add(new THREE.QuadraticBezierCurve3(p0, a, p1)); from = p1;
  }
  const geo = new THREE.TubeGeometry(path, Math.max(8, Math.ceil(run.length / 0.08)), run.link ? TRUNK : R, 6, false);
  // u runs 0–1 along the tube; stretch it to metres so the pulses are the same size on every run
  const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, (uv.getX(i) * run.length) / PULSE);
  const m = new THREE.Mesh(geo, mat); m.renderOrder = order; return m;
}

/** The cable runs, drawn when they are switched on or a cable point is being placed or is selected. */
export class CableLayer {
  group = new THREE.Group();
  private mat = new THREE.MeshBasicMaterial({ map: texture(), toneMapped: false });
  private faint = new THREE.MeshBasicMaterial({ map: texture(), toneMapped: false, transparent: true, opacity: 0.35 });
  /** drawn over everything, faintly: a run under a desk or behind a cabinet still shows, like the red pins */
  private through = new THREE.MeshBasicMaterial({ map: texture(), toneMapped: false, transparent: true, opacity: 0.3, depthTest: false, depthWrite: false });
  constructor() { this.group.visible = false; }
  /** draw these runs; with `focus`, the runs of that point stand out and the others are faint */
  set(runs: CableRun[], focus: string | null) {
    for (const c of this.group.children) (c as THREE.Mesh).geometry.dispose();
    this.group.clear();
    for (const r of runs) {
      const lit = !focus || r.point === focus;
      this.group.add(tube(r, lit ? this.mat : this.faint));
      if (lit) this.group.add(tube(r, this.through, 6));
    }
  }
  get active() { return this.group.visible && this.group.children.length > 0; }
  /** slide the pulses from the point towards the desks; true while there is something to animate */
  tick(dt: number): boolean { if (!this.active) return false; const t = texture(); t.offset.x = (t.offset.x - dt * 1.4) % 1; return true; }
}
