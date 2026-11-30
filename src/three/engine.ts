import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { N8AOPass } from 'n8ao';
import { PRODUCT, type Product } from '../catalog/products.ts';
import { blockedBy, resolveMove, snapTarget } from '../model/placement.ts';
import type { Design, Item, Plan } from '../model/types.ts';
import { planBounds } from '../model/walls.ts';
import { useStore, wallsOf, worldOf } from '../state/store.ts';
import { buildItem, disposeItem, loadModels, onModelLoaded } from './models.ts';
import { buildShell, type Shell } from './shell.ts';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ACCENT = '#d2622a';
const GHOST_OK = new THREE.MeshStandardMaterial({ color: '#f4efe6', transparent: true, opacity: 0.72, roughness: 0.9, depthWrite: false });
const GHOST_BAD = new THREE.MeshStandardMaterial({ color: '#d64a35', transparent: true, opacity: 0.55, roughness: 0.9, depthWrite: false });

// The sun sits behind the model as seen from the default camera, so the walls that stay up
// throw their shadows across the floors towards the viewer.
const LIGHTS = {
  morning: { dir: [0.62, 0.66, -0.36], sun: '#fff0db', si: 4.2, sky: '#e9eeff', gnd: '#a89c8c', hi: 0.55, bg: '#ebe6dd' },
  noon: { dir: [0.22, 1, -0.3], sun: '#ffffff', si: 4.2, sky: '#eef3ff', gnd: '#b3ab9f', hi: 0.66, bg: '#edeae4' },
  evening: { dir: [-0.66, 0.42, -0.6], sun: '#ffb877', si: 4.0, sky: '#c6caea', gnd: '#85715f', hi: 0.46, bg: '#e6d6c6' },
} as const;

interface Cam { az: number; el: number; dist: number; tx: number; tz: number }
interface Light { dir: THREE.Vector3; sun: THREE.Color; si: number; sky: THREE.Color; gnd: THREE.Color; hi: number; bg: THREE.Color }
const lightOf = (k: keyof typeof LIGHTS): Light => { const L = LIGHTS[k] ?? LIGHTS.morning; return { dir: new THREE.Vector3(...L.dir), sun: new THREE.Color(L.sun), si: L.si, sky: new THREE.Color(L.sky), gnd: new THREE.Color(L.gnd), hi: L.hi, bg: new THREE.Color(L.bg) }; };
const copyLight = (l: Light): Light => ({ dir: l.dir.clone(), sun: l.sun.clone(), si: l.si, sky: l.sky.clone(), gnd: l.gnd.clone(), hi: l.hi, bg: l.bg.clone() });
type Drag =
  | { kind: 'orbit' | 'pan'; sx: number; sy: number; lx: number; ly: number; moved: boolean }
  | { kind: 'item'; id: string; sx: number; sy: number; ox: number; oz: number; moved: boolean };

export class Engine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.5, 600);
  private composer: EffectComposer;
  private sun = new THREE.DirectionalLight('#fff', 3);
  private hemi = new THREE.HemisphereLight('#fff', '#999', 1);
  private fill = new THREE.DirectionalLight('#fff', 0.22);
  private itemsG = new THREE.Group();
  private shell: Shell | null = null;
  private shellOf: { plan?: Plan; floors?: Design['floors']; wall?: string } = {};
  private objs = new Map<string, { g: THREE.Group; sku: string; fin: string }>();
  private outline: THREE.Mesh | null = null;
  private outlineKey = '';
  private hoverMesh: THREE.Mesh | null = null;
  private hoverId: string | null = null;
  /** running animations: each returns true while it still has work to do */
  private tweens = new Set<(dt: number) => boolean>();
  private wallsMoving = false;
  private lifted: string | null = null;
  private light: Light | null = null;
  private lightKey = '';
  private lightTween: ((dt: number) => boolean) | null = null;
  private camRate = 11;
  private intro = true;
  private introPlaying = false;
  private still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private ghost: { g: THREE.Group; sku: string; x: number; z: number; r: number; ok: boolean; manual: boolean; shown: boolean } | null = null;
  private cam: Cam = { az: -0.62, el: 0.72, dist: 40, tx: 0, tz: 0 };
  private goal: Cam = { ...this.cam };
  private radius = 12;
  private inset = 0;
  private insetB = 0;
  private dirty = true;
  private raf = 0;
  private drag: Drag | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private ray = new THREE.Raycaster();
  private floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private frameFns = new Set<() => void>();
  private off: (() => void)[] = [];
  private last = performance.now();
  private W = 1; private H = 1;

  constructor(private canvas: HTMLCanvasElement) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.12;
    this.scene.background = new THREE.Color(LIGHTS.morning.bg);
    const pm = new THREE.PMREMGenerator(r); this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; this.scene.environmentIntensity = 0.2; pm.dispose();
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03; this.sun.shadow.radius = 3;
    this.fill.position.set(14, 16, 18);
    this.scene.add(this.sun, this.sun.target, this.hemi, this.fill, this.itemsG);

    this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }));
    const ao = new N8AOPass(this.scene, this.camera, 4, 4);
    Object.assign(ao.configuration, { aoRadius: 1.3, distanceFalloff: 1.1, intensity: 3.2, color: new THREE.Color('#2a2018'), halfRes: true, depthAwareUpsampling: true, gammaCorrection: false });
    ao.setQualityMode('Medium');
    this.composer.addPass(ao); this.composer.addPass(new SMAAPass()); this.composer.addPass(new OutputPass());

    const ro = new ResizeObserver(() => this.resize()); ro.observe(canvas); this.off.push(() => ro.disconnect());
    this.resize();
    const on = <K extends keyof HTMLElementEventMap>(k: K, fn: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => { canvas.addEventListener(k, fn as EventListener, o); this.off.push(() => canvas.removeEventListener(k, fn as EventListener)); };
    on('pointerdown', e => this.down(e)); on('pointermove', e => this.move(e)); on('pointerup', e => this.up(e)); on('pointercancel', e => this.up(e, true));
    on('pointerleave', () => { this.setHover(null); if (this.ghost && !this.drag) { this.ghost.shown = false; this.ghost.g.visible = false; this.dirty = true; } });
    on('wheel', e => this.wheel(e), { passive: false }); on('contextmenu', e => e.preventDefault());

    this.off.push(useStore.subscribe(() => this.sync()));
    this.off.push(onModelLoaded(sku => { for (const [id, o] of this.objs) if (o.sku === sku) { this.dropObj(id); } this.sync(); }));
    void loadModels();
    this.sync(true);
    const loop = () => { this.raf = requestAnimationFrame(loop); this.frame(); }; loop();
  }

  dispose() { cancelAnimationFrame(this.raf); this.off.forEach(f => f()); this.shell?.dispose(); this.renderer.dispose(); }
  onFrame(fn: () => void) { this.frameFns.add(fn); return () => { this.frameFns.delete(fn); }; }
  /** pixels of UI covering the right and bottom edges: the model is centred in what remains */
  setInset(right: number, bottom = 0) {
    const fresh = this.inset !== right || this.insetB !== bottom; this.inset = right; this.insetB = bottom; this.resize();
    if (!fresh) return;
    this.goal = this.home();
    // the first view sweeps in from further out and round the side
    if (this.intro && !this.still) { this.cam = { ...this.goal, az: this.goal.az - 0.75, el: this.goal.el + 0.16, dist: this.goal.dist * 1.4 }; this.camRate = 2.4; this.introPlaying = true; }
    else this.cam = { ...this.goal };
  }

  /* ───────── view ───────── */
  private resize() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1, dpr = Math.min(devicePixelRatio || 1, 2);
    this.W = w; this.H = h;
    this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h, false); this.composer.setPixelRatio(dpr); this.composer.setSize(w, h);
    this.camera.aspect = w / h; const base = (30 * Math.PI) / 180, a0 = 16 / 9;
    this.camera.fov = ((this.camera.aspect >= a0 ? base : 2 * Math.atan((Math.tan(base / 2) * a0) / this.camera.aspect)) * 180) / Math.PI;
    this.camera.setViewOffset(w, h, this.inset / 2, this.insetB / 2, w, h); this.camera.updateProjectionMatrix(); this.dirty = true;
  }
  /** the view that frames the whole plan in the part of the window the dock leaves free */
  private home(): Cam {
    const b = planBounds(useStore.getState().design.plan), tanV = Math.tan((this.camera.fov * Math.PI) / 360), free = Math.max(0.4, (this.W - this.inset) / this.W), freeV = Math.max(0.4, (this.H - this.insetB) / this.H);
    const dist = Math.max(this.radius / (tanV * this.camera.aspect * free), (this.radius * 0.85) / (tanV * freeV)) * 1.22;
    return { az: -0.62, el: 0.72, dist, tx: (b.x0 + b.x1) / 2, tz: (b.z0 + b.z1) / 2 };
  }
  recentre() { this.goal = this.home(); this.dirty = true; }
  /** fly to one room, or back to the whole plan with null */
  focusRoom(id: string | null) {
    const r = useStore.getState().design.plan.rooms.find(q => q.id === id), h = this.home();
    if (!r) { this.goal = { ...h, az: this.goal.az, el: Math.min(this.goal.el, 1.2) }; this.dirty = true; return; }
    const x0 = Math.min(...r.rects.map(q => q[0])), x1 = Math.max(...r.rects.map(q => q[2])), z0 = Math.min(...r.rects.map(q => q[1])), z1 = Math.max(...r.rects.map(q => q[3]));
    const rad = Math.max(2.5, Math.hypot(x1 - x0, z1 - z0) / 2);
    this.goal = { az: this.goal.az, el: clamp(this.goal.el, 0.55, 1.05), dist: Math.max(7, (h.dist * rad) / this.radius * 1.15), tx: (x0 + x1) / 2, tz: (z0 + z1) / 2 }; this.dirty = true;
  }
  topView(on: boolean) { const h = this.home(); this.goal = on ? { ...h, az: 0, el: 1.5, dist: h.dist * 0.86 } : h; this.dirty = true; }
  get isTop() { return this.goal.el > 1.3; }
  private placeCamera() {
    const c = this.cam, ce = Math.cos(c.el);
    this.camera.position.set(c.tx + c.dist * ce * Math.sin(c.az), c.dist * Math.sin(c.el), c.tz + c.dist * ce * Math.cos(c.az));
    this.camera.lookAt(c.tx, 0.4, c.tz); this.camera.updateMatrixWorld();
  }
  /** screen position of a point in the plan */
  project(x: number, y: number, z: number): { x: number; y: number } { const v = new THREE.Vector3(x, y, z).project(this.camera); return { x: (v.x * 0.5 + 0.5) * this.W, y: (-v.y * 0.5 + 0.5) * this.H }; }
  /** a picture without selection marks. `overview` frames the whole plan from the standard angle, whatever the current view. */
  snapshot(type = 'image/jpeg', q = 0.9, overview = false): string {
    const marks = [this.outline, this.hoverMesh, this.ghost?.g ?? null], was = marks.map(m => m?.visible);
    marks.forEach(m => { if (m) m.visible = false; });
    const keep = { cam: { ...this.cam }, inset: this.inset, insetB: this.insetB };
    if (overview) {
      this.inset = this.insetB = 0; this.camera.setViewOffset(this.W, this.H, 0, 0, this.W, this.H); this.camera.updateProjectionMatrix();
      this.cam = this.home(); this.placeCamera();
      this.shell?.update('cut', Math.sin(this.cam.az), Math.cos(this.cam.az), false, 1);
      for (const o of this.objs.values()) { o.g.position.y = 0; o.g.scale.setScalar(1); }
    }
    this.composer.render(); const url = this.canvas.toDataURL(type, q);
    if (overview) {
      this.inset = keep.inset; this.insetB = keep.insetB; this.cam = keep.cam;
      this.camera.setViewOffset(this.W, this.H, this.inset / 2, this.insetB / 2, this.W, this.H); this.camera.updateProjectionMatrix();
    }
    marks.forEach((m, i) => { if (m) m.visible = !!was[i]; }); this.dirty = true; return url;
  }
  /** where the rotate handle of a piece sits on screen: just in front of it */
  handlePos(id: string): { x: number; y: number } | null {
    const it = useStore.getState().design.items.find(i => i.id === id), p = it && PRODUCT[it.sku]; if (!it || !p) return null;
    const k = p.d / 2 + 0.45; return this.project(it.x + Math.sin(it.r) * k, 0.02, it.z + Math.cos(it.r) * k);
  }
  /** turn a piece to face the pointer, in 15° steps unless `free` */
  rotateTo(id: string, clientX: number, clientY: number, free = false) {
    const s = useStore.getState(), it = s.design.items.find(i => i.id === id), p = this.floorPoint({ clientX, clientY }); if (!it || !p) return;
    if (Math.hypot(p.x - it.x, p.z - it.z) < 0.15) return;
    let r = Math.atan2(p.x - it.x, p.z - it.z); if (!free) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
    if (Math.abs(r - it.r) < 1e-6 || blockedBy(worldOf(s.design), it, it.x, it.z, r)) return;
    s.moveItem(id, it.x, it.z, r);
  }

  /* ───────── scene from state ───────── */
  private sync(first = false) {
    const s = useStore.getState(), d = s.design;
    if (this.shellOf.plan !== d.plan || this.shellOf.floors !== d.floors || this.shellOf.wall !== d.wallFinish) {
      const planChanged = this.shellOf.plan !== d.plan;
      if (this.shell) { this.scene.remove(this.shell.group); this.shell.dispose(); }
      this.shell = buildShell(d.plan, wallsOf(d.plan), d.floors, d.wallFinish); this.scene.add(this.shell.group);
      this.shellOf = { plan: d.plan, floors: d.floors, wall: d.wallFinish };
      if (planChanged) {
        const b = planBounds(d.plan), rad = Math.max(4, Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2);
        if (first || Math.abs(rad - this.radius) > 0.01) { this.radius = rad; this.goal = this.home(); if (first) this.cam = { ...this.goal }; }
        const sc = this.sun.shadow.camera; sc.left = sc.bottom = -rad - 3; sc.right = sc.top = rad + 3; sc.near = 1; sc.far = rad * 6 + 60; sc.updateProjectionMatrix();
      }
    }
    if (d.light !== this.lightKey) {
      const to = lightOf(d.light); this.lightKey = d.light;
      if (this.lightTween) this.tweens.delete(this.lightTween);
      if (!this.light || this.still) this.light = to;
      else {   // the sun travels to its new place over about a second
        const cur = this.light, from = copyLight(cur); let t = 0;
        this.lightTween = dt => {
          t = Math.min(1, t + dt / 1.1); const e = t * t * (3 - 2 * t);
          cur.dir.lerpVectors(from.dir, to.dir, e); cur.sun.lerpColors(from.sun, to.sun, e); cur.sky.lerpColors(from.sky, to.sky, e); cur.gnd.lerpColors(from.gnd, to.gnd, e); cur.bg.lerpColors(from.bg, to.bg, e);
          cur.si = from.si + (to.si - from.si) * e; cur.hi = from.hi + (to.hi - from.hi) * e; this.applyLight(); return t < 1;
        };
        this.tweens.add(this.lightTween);
      }
    }
    this.applyLight();

    const seen = new Set<string>();
    for (const it of d.items) {
      const p = PRODUCT[it.sku]; if (!p) continue; seen.add(it.id);
      const fin = JSON.stringify(it.fin); let o = this.objs.get(it.id);
      const existed = !!o;
      if (o && (o.sku !== it.sku || o.fin !== fin)) { this.dropObj(it.id); o = undefined; }
      if (!o) {
        const g = buildItem(p, it.fin); g.userData.sku = it.sku; g.traverse(m => { m.userData.itemId = it.id; }); this.itemsG.add(g); o = { g, sku: it.sku, fin }; this.objs.set(it.id, o);
        if (!first && !this.still) this.pop(g, !existed);   // a new piece drops in; a refinished one gives a small pulse
      }
      o.g.position.x = it.x; o.g.position.z = it.z; o.g.rotation.y = it.r;
    }
    for (const id of [...this.objs.keys()]) if (!seen.has(id)) this.dropObj(id);

    this.syncOutline(d.items.find(i => i.id === s.sel));
    this.syncHover(d.items.find(i => i.id === this.hoverId && i.id !== s.sel));
    if ((s.placing ?? '') !== (this.ghost?.sku ?? '')) this.setGhost(s.placing);
    this.canvas.style.cursor = s.placing ? 'crosshair' : '';
    this.dirty = true;
  }
  private dropObj(id: string) { const o = this.objs.get(id); if (!o) return; this.itemsG.remove(o.g); disposeItem(o.g); this.objs.delete(id); }
  private applyLight() {
    const L = this.light; if (!L) return;
    const b = planBounds(useStore.getState().design.plan), cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, far = this.radius * 2 + 30;
    this.sun.color.copy(L.sun); this.sun.intensity = L.si; this.sun.target.position.set(cx, 0, cz);
    this.sun.position.set(cx + L.dir.x * far, L.dir.y * far, cz + L.dir.z * far);
    this.hemi.color.copy(L.sky); this.hemi.groundColor.copy(L.gnd); this.hemi.intensity = L.hi; (this.scene.background as THREE.Color).copy(L.bg);
  }
  private pop(g: THREE.Group, isNew: boolean) {
    const from = isNew ? 0.55 : 0.94, dur = isNew ? 0.32 : 0.2; let t = 0; g.scale.setScalar(from);
    this.tweens.add(dt => { t = Math.min(1, t + dt / dur); const e = 1 - Math.pow(1 - t, 3), over = isNew ? 1 + Math.sin(t * Math.PI) * 0.07 : 1; g.scale.setScalar((from + (1 - from) * e) * over); return t < 1; });
  }
  /** the piece being dragged floats a little above the floor and settles when let go */
  private liftTween = (dt: number) => {
    let active = !!this.lifted; const k = 1 - Math.exp(-dt * 18);
    for (const [id, o] of this.objs) { const ty = id === this.lifted ? 0.1 : 0, y = o.g.position.y; if (Math.abs(ty - y) > 0.002) { o.g.position.y = y + (ty - y) * k; active = true; } else o.g.position.y = ty; }
    return active;
  };
  private ring(p: Product, color: string, opacity: number, t = 0.035): THREE.Mesh {
    const hw = p.w / 2 + 0.06, hd = p.d / 2 + 0.06;
    const sh = new THREE.Shape([new THREE.Vector2(-hw, -hd), new THREE.Vector2(hw, -hd), new THREE.Vector2(hw, hd), new THREE.Vector2(-hw, hd)]);
    sh.holes.push(new THREE.Path([new THREE.Vector2(-hw + t, -hd + t), new THREE.Vector2(-hw + t, hd - t), new THREE.Vector2(hw - t, hd - t), new THREE.Vector2(hw - t, -hd + t)]));
    const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity })); m.renderOrder = 10; this.scene.add(m); return m;
  }
  private setHover(id: string | null) {
    if (id === this.hoverId) return; this.hoverId = id;
    const s = useStore.getState(); this.syncHover(s.design.items.find(i => i.id === id && i.id !== s.sel)); this.dirty = true;
  }
  private syncHover(it: Item | undefined) {
    if (this.hoverMesh) { this.scene.remove(this.hoverMesh); this.hoverMesh.geometry.dispose(); this.hoverMesh = null; }
    if (!it || this.drag?.kind === 'item') return;
    this.hoverMesh = this.ring(PRODUCT[it.sku], '#1c1b19', 0.45, 0.022); this.hoverMesh.position.set(it.x, 0.02, it.z); this.hoverMesh.rotation.y = it.r;
  }

  private syncOutline(it: Item | undefined) {
    const key = it ? `${it.sku}` : '';
    if (key !== this.outlineKey) {
      if (this.outline) { this.scene.remove(this.outline); this.outline.geometry.dispose(); this.outline = null; }
      this.outlineKey = key;
      if (it) this.outline = this.ring(PRODUCT[it.sku], ACCENT, 0.95);
    }
    if (it && this.outline) { this.outline.position.set(it.x, 0.02, it.z); this.outline.rotation.y = it.r; }
  }

  /* ───────── placing a new piece ───────── */
  private setGhost(sku: string | null) {
    if (this.ghost) { this.scene.remove(this.ghost.g); disposeItem(this.ghost.g); this.ghost = null; }
    if (!sku || !PRODUCT[sku]) return;
    const g = buildItem(PRODUCT[sku], {}); g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = GHOST_OK; m.castShadow = false; } }); g.visible = false; this.scene.add(g);
    this.ghost = { g, sku, x: 0, z: 0, r: 0, ok: false, manual: false, shown: false };
  }
  rotateGhost(dr: number) { if (!this.ghost) return; this.ghost.r += dr; this.ghost.manual = true; this.updateGhost(this.ghost.x, this.ghost.z); }
  /** turn a chair towards the desk or table it is being put at */
  private faceSurface(sku: string, x: number, z: number): number | null {
    if (!PRODUCT[sku].tuck) return null;
    let best: { d: number; r: number } | null = null;
    for (const it of useStore.getState().design.items) {
      const p = PRODUCT[it.sku]; if (!p?.surface) continue;
      const dx = x - it.x, dz = z - it.z, c = Math.cos(it.r), s = Math.sin(it.r), lx = dx * c - dz * s, lz = dx * s + dz * c;
      const ex = Math.abs(lx) - p.w / 2, ez = Math.abs(lz) - p.d / 2, dist = Math.max(ex, ez);
      if (dist > 0.7 || (best && dist >= best.d)) continue;
      const r = p.round ? Math.atan2(it.x - x, it.z - z) : it.r + (ez >= ex ? (lz > 0 ? Math.PI : 0) : (lx > 0 ? -Math.PI / 2 : Math.PI / 2));
      best = { d: dist, r };
    }
    return best ? best.r : null;
  }
  private updateGhost(x: number, z: number) {
    const gh = this.ghost; if (!gh) return; const s = useStore.getState(), w = worldOf(s.design), probe = { id: '__ghost', sku: gh.sku };
    let r = gh.r; if (!gh.manual) { const f = this.faceSurface(gh.sku, x, z); if (f != null) r = f; }
    const t = snapTarget(w, probe, x, z, r, { walls: s.snap && !gh.manual, items: s.snap });
    gh.x = t.x; gh.z = t.z; if (!gh.manual) gh.r = t.r; const rr = gh.manual ? gh.r : t.r;
    const ok = !blockedBy(w, probe, t.x, t.z, rr);
    gh.g.position.set(t.x, 0, t.z); gh.g.rotation.y = rr; gh.g.visible = gh.shown = true;
    if (ok !== gh.ok || !gh.g.userData.painted) { gh.ok = ok; gh.g.userData.painted = true; gh.g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.material = ok ? GHOST_OK : GHOST_BAD; }); }
    this.dirty = true;
  }

  /* ───────── pointer ───────── */
  private aim(e: { clientX: number; clientY: number }) {
    const b = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), this.camera);
  }
  private floorPoint(e: { clientX: number; clientY: number }): THREE.Vector3 | null { this.aim(e); return this.ray.ray.intersectPlane(this.floor, new THREE.Vector3()); }
  private pickItem(e: PointerEvent): string | null {
    this.aim(e); const hit = this.ray.intersectObjects(this.itemsG.children, true)[0];
    return hit ? (hit.object.userData.itemId as string) ?? null : null;
  }
  private down(e: PointerEvent) {
    this.intro = false; this.camRate = 11;
    this.canvas.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) { const [a, b] = [...this.pointers.values()]; this.pinch = Math.hypot(a.x - b.x, a.y - b.y); this.drag = { kind: 'pan', sx: (a.x + b.x) / 2, sy: (a.y + b.y) / 2, lx: (a.x + b.x) / 2, ly: (a.y + b.y) / 2, moved: true }; return; }
    const s = useStore.getState(), base = { sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, moved: false };
    if (e.button === 2 || e.button === 1 || e.shiftKey) { this.drag = { kind: 'pan', ...base }; return; }
    if (!s.placing) {
      const id = this.pickItem(e);
      if (id) { const it = s.design.items.find(i => i.id === id), p = this.floorPoint(e); if (it && p) { s.select(id); this.drag = { kind: 'item', id, sx: e.clientX, sy: e.clientY, ox: it.x - p.x, oz: it.z - p.z, moved: false }; return; } }
    }
    this.drag = { kind: 'orbit', ...base };
  }
  private move(e: PointerEvent) {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const dg = this.drag, s = useStore.getState();
    if (this.pointers.size === 2 && dg && dg.kind === 'pan') {
      const [a, b] = [...this.pointers.values()], dist = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (this.pinch > 0) this.goal.dist = clamp(this.goal.dist * (this.pinch / dist), 3, this.radius * 9); this.pinch = dist;
      this.pan(mx - dg.lx, my - dg.ly); dg.lx = mx; dg.ly = my; return;
    }
    if (!dg) { if (this.ghost) { const p = this.floorPoint(e); if (p) this.updateGhost(p.x, p.z); } else { const id = this.pickItem(e); this.setHover(id); this.canvas.style.cursor = id ? 'grab' : ''; } return; }
    const far = Math.hypot(e.clientX - dg.sx, e.clientY - dg.sy) > 5;
    if (dg.kind === 'item') {
      if (!dg.moved && !far) return;
      if (!dg.moved) { dg.moved = true; s.checkpoint(); this.canvas.style.cursor = 'grabbing'; this.setHover(null); if (!this.still) { this.lifted = dg.id; this.tweens.add(this.liftTween); } }
      const it = s.design.items.find(i => i.id === dg.id), p = this.floorPoint(e); if (!it || !p) return;
      const w = worldOf(s.design), t = snapTarget(w, it, p.x + dg.ox, p.z + dg.oz, it.r, { walls: s.snap, items: s.snap }), m = resolveMove(w, it, t);
      if (m && (m.x !== it.x || m.z !== it.z || m.r !== it.r)) s.moveItem(it.id, m.x, m.z, m.r);
      return;
    }
    if (far) dg.moved = true;
    const dx = e.clientX - dg.lx, dy = e.clientY - dg.ly; dg.lx = e.clientX; dg.ly = e.clientY;
    if (dg.kind === 'pan') this.pan(dx, dy);
    else if (dg.moved) { this.goal.az -= dx * 0.006; this.goal.el = clamp(this.goal.el + dy * 0.005, 0.22, 1.5); this.dirty = true; }
    if (this.ghost && !dg.moved) { const p = this.floorPoint(e); if (p) this.updateGhost(p.x, p.z); }
  }
  private up(e: PointerEvent, cancelled = false) {
    this.pointers.delete(e.pointerId); const dg = this.drag; this.pinch = 0;
    if (this.pointers.size) return; this.drag = null; this.lifted = null; this.canvas.style.cursor = useStore.getState().placing ? 'crosshair' : '';
    if (!dg || cancelled || dg.moved) return;
    const s = useStore.getState();
    if (dg.kind === 'item') return;
    if (dg.kind === 'pan') { if (s.placing && e.button === 2) s.setPlacing(null); return; }
    if (this.ghost) {
      const p = this.floorPoint(e); if (p) this.updateGhost(p.x, p.z);
      const gh = this.ghost;
      if (gh.shown && gh.ok) { s.addItem(gh.sku, gh.x, gh.z, gh.g.rotation.y); this.updateGhost(gh.x, gh.z); }
      else s.say('That spot is taken — try a clear area inside a room');
      return;
    }
    // a click on empty floor selects the room under it
    this.aim(e); const hit = this.shell ? this.ray.intersectObjects(this.shell.floors, false)[0] : null;
    if (hit) s.selectRoom(hit.object.userData.roomId as string); else { s.select(null); s.selectRoom(null); }
  }
  private pan(dx: number, dy: number) {
    const k = (this.goal.dist * Math.tan((this.camera.fov * Math.PI) / 360) * 2) / this.H, c = Math.cos(this.goal.az), s = Math.sin(this.goal.az), f = 1 / Math.max(0.35, Math.sin(this.goal.el));
    this.goal.tx += (-dx * c - dy * s * f) * k; this.goal.tz += (dx * s - dy * c * f) * k;
    const b = planBounds(useStore.getState().design.plan), m = this.radius;
    this.goal.tx = clamp(this.goal.tx, b.x0 - m, b.x1 + m); this.goal.tz = clamp(this.goal.tz, b.z0 - m, b.z1 + m); this.dirty = true;
  }
  private wheel(e: WheelEvent) {
    e.preventDefault(); this.intro = false; this.camRate = 11; const before = this.floorPoint(e);
    const f = Math.exp(clamp(e.deltaY, -120, 120) * (e.ctrlKey ? 0.01 : 0.0016)), d1 = clamp(this.goal.dist * f, 3, this.radius * 9), k = 1 - d1 / this.goal.dist;
    // keep the spot under the pointer in place while zooming
    if (before && Math.abs(k) > 1e-5) { this.goal.tx += (before.x - this.goal.tx) * k; this.goal.tz += (before.z - this.goal.tz) * k; }
    this.goal.dist = d1; this.dirty = true;
  }
  zoom(f: number) { this.goal.dist = clamp(this.goal.dist * f, 3, this.radius * 9); this.dirty = true; }

  /* ───────── loop ───────── */
  private frame() {
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    const k = 1 - Math.exp(-dt * this.camRate), c = this.cam, g = this.goal; let moving = false;
    for (const key of ['az', 'el', 'dist', 'tx', 'tz'] as const) { const d = g[key] - c[key]; if (Math.abs(d) > 1e-4) { c[key] += d * k; moving = true; } else c[key] = g[key]; }
    if (!moving && this.introPlaying) { this.intro = this.introPlaying = false; this.camRate = 11; }
    let animating = false;
    for (const t of [...this.tweens]) { if (t(dt)) animating = true; else this.tweens.delete(t); }
    if (!moving && !this.dirty && !animating && !this.wallsMoving) return;
    this.placeCamera();
    this.wallsMoving = this.shell?.update(useStore.getState().wallMode, Math.sin(c.az), Math.cos(c.az), c.el > 1.25, this.still ? 1 : dt) ?? false;
    this.composer.render(); this.dirty = false;
    this.frameFns.forEach(fn => fn());
  }
}
