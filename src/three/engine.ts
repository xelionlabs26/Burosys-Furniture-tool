import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { N8AOPass } from 'n8ao';
import { X } from '../catalog/builders.ts';
import { FINISHES } from '../catalog/finishes.ts';
import { PRODUCT, type Product } from '../catalog/products.ts';
import { blockedBy, resolveMove, snapTarget } from '../model/placement.ts';
import { explain, fmtLen, newRuleBreaks, openChecks, zonesFor, type Violation } from '../model/rules.ts';
import type { CablePoint, Design, Item, Plan } from '../model/types.ts';
import { planBounds } from '../model/walls.ts';
import { useStore, wallsOf, worldOf } from '../state/store.ts';
import { wipeMaterial } from './effects.ts';
import { Crowd, type Standing } from './crowd.ts';
import { isLite } from './lite.ts';
import { buildItem, disposeItem, loadModels, modelOf, onModelLoaded } from './models.ts';
import { LensPass, warmEnvironment } from './post.ts';
import { buildShell, PLINTH, type Shell } from './shell.ts';
import { PointLayer } from './points.ts';
import { CableLayer } from './cables.ts';
import { SpotLayer } from './spots.ts';
import { cablePoints, cableRuns } from '../model/cables.ts';
import { planTour, poseAt, type Tour } from './walkthrough.ts';
import { ZoneLayer, type FloorZone } from './zones.ts';
import { Tap } from '../device.ts';

/** a short note pinned to a spot on the floor: what a planning rule measures there */
export interface RuleMark { x: number; z: number; text: string; block: boolean }
export interface WalkState { active: boolean; playing: boolean; time: number; total: number; room: string; rate: number; fade: number; rooms: number }

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ACCENT = '#ff5733';   // Burosys accent orange
/** the daylight every design is shown in */
const LIGHT: Design['light'] = 'morning';
/** how much darker the scene gets while pieces are lit up from the Pieces list */
const DIM = 0.42;
const GHOST_OK = new THREE.MeshStandardMaterial({ color: '#f4efe6', transparent: true, opacity: 0.72, roughness: 0.9, depthWrite: false });
const GHOST_BAD = new THREE.MeshStandardMaterial({ color: '#d64a35', transparent: true, opacity: 0.55, roughness: 0.9, depthWrite: false });
/** a spot that is free but inside the planning guidance: the piece can go there, with a warning */
const GHOST_WARN = new THREE.MeshStandardMaterial({ color: '#e9a23b', transparent: true, opacity: 0.62, roughness: 0.9, depthWrite: false });

// The sun sits behind the model as seen from the default camera, so the walls that stay up
// throw their shadows across the floors towards the viewer.
// `lamp` is how far the electric light is turned up (ceiling lights in each room, and lamps), `env` the soft fill.
// `bg` is the sky behind the model and the haze it fades into, `base` the ground it stands on, `night` 0–1 cools the grade.
const LIGHTS = {
  morning: { dir: [0.62, 0.66, -0.36], sun: '#ffeed6', si: 4.0, sky: '#eef0fb', gnd: '#8f8272', hi: 0.5, bg: '#e9e4db', base: '#d8d2c7', lamp: 0, env: 0.38, night: 0 },
  noon: { dir: [0.22, 1, -0.3], sun: '#fffaf2', si: 4.0, sky: '#f1f4fb', gnd: '#9a9184', hi: 0.6, bg: '#ece8e1', base: '#dbd6cc', lamp: 0, env: 0.4, night: 0 },
  evening: { dir: [-0.66, 0.42, -0.6], sun: '#ffb06a', si: 3.8, sky: '#c9c6e2', gnd: '#7a6452', hi: 0.42, bg: '#e4d2c0', base: '#cdbba8', lamp: 0.3, env: 0.32, night: 0.12 },
  night: { dir: [-0.45, 0.8, 0.4], sun: '#8ea3e6', si: 0.45, sky: '#44538a', gnd: '#12151f', hi: 0.2, bg: '#121a2b', base: '#232c44', lamp: 1, env: 0.08, night: 1 },
} as const;

interface Cam { az: number; el: number; dist: number; tx: number; tz: number }
interface Light { dir: THREE.Vector3; sun: THREE.Color; si: number; sky: THREE.Color; gnd: THREE.Color; hi: number; bg: THREE.Color; base: THREE.Color; lamp: number; env: number; night: number }
const lightOf = (k: keyof typeof LIGHTS): Light => { const L = LIGHTS[k] ?? LIGHTS.morning; return { dir: new THREE.Vector3(...L.dir), sun: new THREE.Color(L.sun), si: L.si, sky: new THREE.Color(L.sky), gnd: new THREE.Color(L.gnd), hi: L.hi, bg: new THREE.Color(L.bg), base: new THREE.Color(L.base), lamp: L.lamp, env: L.env, night: L.night }; };
const copyLight = (l: Light): Light => ({ dir: l.dir.clone(), sun: l.sun.clone(), si: l.si, sky: l.sky.clone(), gnd: l.gnd.clone(), hi: l.hi, bg: l.bg.clone(), base: l.base.clone(), lamp: l.lamp, env: l.env, night: l.night });
type Drag =
  | { kind: 'orbit' | 'pan'; sx: number; sy: number; lx: number; ly: number; moved: boolean }
  | { kind: 'item'; id: string; sx: number; sy: number; ox: number; oz: number; moved: boolean }
  | { kind: 'look'; sx: number; sy: number; lx: number; ly: number; moved: boolean };

export class Engine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.5, 600);
  private composer: EffectComposer;
  private sun = new THREE.DirectionalLight('#fff', 3);
  private hemi = new THREE.HemisphereLight('#fff', '#999', 1);
  private fill = new THREE.DirectionalLight('#fff', 0.45);
  /** the ground the model stands on; it fades into the haze towards the horizon */
  private ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshStandardMaterial({ color: LIGHTS.morning.base, roughness: 0.96 }));
  private lens: LensPass;
  private itemsG = new THREE.Group();
  private shell: Shell | null = null;
  private shellOf: { plan?: Plan; floors?: Design['floors']; wall?: string } = {};
  private objs = new Map<string, { g: THREE.Group; sku: string; fin: string; still: boolean }>();
  /** the pieces standing still are drawn together by `crowd`; their own objects wait here, out of the scene, for picking */
  private crowd = new Crowd();
  private restingG = new THREE.Group();
  private crowdStale = true;
  /** something other than the camera changed, so the shadows have to be drawn again */
  private shade = true;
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
  private roomLights = new THREE.Group();
  /** tall pieces currently faded to glass: how far (0–1) and the see-through copies of their materials */
  private fades = new Map<string, { v: number; mats: Map<THREE.Material, THREE.Material> }>();
  /** where the pointer last touched the model, so a new finish can spread from there */
  private touched: { p: THREE.Vector3; at: number } | null = null;
  private camRate = 11;
  /** the walkthrough being played, if any; `look` is the extra turn of the head while the visitor drags */
  private walk: { tour: Tour; time: number; playing: boolean; rate: number; yaw: number; look: { yaw: number; pitch: number }; room: string; fade: number } | null = null;
  private walkFns = new Set<(s: WalkState) => void>();
  private intro = true;
  private introPlaying = false;
  private still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** where the last piece was placed, on screen: the next one shows only once the pointer moves away from it */
  private placedAt: { x: number; y: number } | null = null;
  private ghost: { g: THREE.Group; sku: string; x: number; z: number; r: number; ok: boolean; manual: boolean; shown: boolean; why: string | null; breaks: Violation[] } | null = null;
  private zones = new ZoneLayer();
  private points = new PointLayer();
  private pointsOf: { items?: Item[]; plan?: Plan } = {};
  /** the animated cable runs from the points to the desks, rebuilt when points, furniture or rooms change */
  private cables = new CableLayer();
  /** every copy of the product pointed at in the Pieces list, lit up */
  private spots = new SpotLayer();
  private spotOf: { sku: string | null; items?: Item[] } = { sku: null };
  private exposure = 1.04;
  private cablesOf: { items?: unknown; plan?: unknown } = {};
  /** a bright line along the foot of the selected wall */
  private wallMark = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: ACCENT }));
  private zoneKey = '';
  /** Alt held: the planning rules are set aside for this move */
  private alt = false;
  /** notes for the rules in play right now (the piece being placed, moved or selected) */
  marks: RuleMark[] = [];
  private cam: Cam = { az: -0.62, el: 0.72, dist: 40, tx: 0, tz: 0 };
  private goal: Cam = { ...this.cam };
  private radius = 12;
  private inset = 0;
  private insetB = 0;
  /** pixels of UI over the top edge (the phone's top bar) */
  private insetT = 0;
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
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.04;
    this.scene.background = new THREE.Color(LIGHTS.morning.bg);
    this.scene.fog = new THREE.Fog(LIGHTS.morning.bg, 80, 220);
    this.scene.environment = warmEnvironment(r); this.scene.environmentIntensity = LIGHTS.morning.env;
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.035; this.sun.shadow.radius = 5;
    this.fill.position.set(-14, 16, 18);
    this.ground.rotation.x = -Math.PI / 2; this.ground.position.y = -PLINTH; this.ground.receiveShadow = true;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.fill, this.ground, this.itemsG, this.crowd.group, this.roomLights, this.zones.group, this.points.group, this.cables.group, this.spots.group, this.wallMark);
    this.wallMark.visible = false;

    // scene with soft contact shadows → soft focus and grade → glow round bright lights → anti-aliasing → screen
    this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }));
    const ao = new N8AOPass(this.scene, this.camera, 4, 4);
    Object.assign(ao.configuration, { aoRadius: 1.8, distanceFalloff: 1.2, intensity: 4.2, color: new THREE.Color('#2b2016'), halfRes: true, depthAwareUpsampling: true, gammaCorrection: false });
    ao.setQualityMode('Medium');
    this.lens = new LensPass(() => (ao as unknown as { beautyRenderTarget?: THREE.WebGLRenderTarget }).beautyRenderTarget?.depthTexture ?? null);
    this.composer.addPass(ao); this.composer.addPass(this.lens); this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(4, 4), 0.22, 0.55, 1.1));
    this.composer.addPass(new SMAAPass()); this.composer.addPass(new OutputPass());

    const ro = new ResizeObserver(() => this.resize()); ro.observe(canvas); this.off.push(() => ro.disconnect());
    this.resize();
    const on = <K extends keyof HTMLElementEventMap>(k: K, fn: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => { canvas.addEventListener(k, fn as EventListener, o); this.off.push(() => canvas.removeEventListener(k, fn as EventListener)); };
    on('pointerdown', e => this.down(e)); on('pointermove', e => this.move(e)); on('pointerup', e => this.up(e)); on('pointercancel', e => this.up(e, true));
    on('pointerleave', () => { this.setHover(null); if (this.ghost && !this.drag) { this.ghost.shown = false; this.ghost.g.visible = false; this.syncZones(); this.dirty = true; } if (!this.drag) { this.points.ghost(null); this.dirty = true; } });
    on('wheel', e => this.wheel(e), { passive: false }); on('contextmenu', e => e.preventDefault());
    // a tap selects on pointerdown, and the piece's card can open right under the finger: stop the browser's click
    // that follows the tap, or it lands on that card (Delete, Copy, the chairs list)
    on('touchend', e => { if (e.cancelable) e.preventDefault(); }, { passive: false });

    this.off.push(useStore.subscribe(() => this.sync()));
    this.off.push(onModelLoaded(sku => {
      for (const [id, o] of this.objs) if (o.sku === sku) { this.dropObj(id); }
      // the piece being placed swaps its stand-in for the real model where it stands
      if (this.ghost?.sku === sku) { const { x, z, r, manual, shown } = this.ghost; this.setGhost(sku); Object.assign(this.ghost!, { r, manual }); if (shown) this.updateGhost(x, z); }
      this.sync();
    }));
    void loadModels();
    this.sync(true);
    const loop = () => { this.raf = requestAnimationFrame(loop); this.frame(); }; loop();
  }

  dispose() { cancelAnimationFrame(this.raf); this.off.forEach(f => f()); this.shell?.dispose(); this.crowd.dispose(); this.zones.dispose(); this.renderer.dispose(); }
  onFrame(fn: () => void) { this.frameFns.add(fn); return () => { this.frameFns.delete(fn); }; }
  /** pixels of UI covering the right, bottom and top edges: the model is centred in what remains */
  setInset(right: number, bottom = 0, top = 0) {
    const fresh = this.inset !== right || this.insetB !== bottom || this.insetT !== top; this.inset = right; this.insetB = bottom; this.insetT = top; this.resize();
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
    // walking: a natural eye-level lens, wider on a tall phone screen so rooms still fit
    if (this.walk) this.camera.fov = Math.min(100, this.camera.aspect >= 1 ? 62 : (2 * Math.atan(Math.tan((45 * Math.PI) / 180) / this.camera.aspect) * 180) / Math.PI);
    this.camera.setViewOffset(w, h, this.inset / 2, (this.insetB - this.insetT) / 2, w, h); this.camera.updateProjectionMatrix(); this.dirty = true;
  }
  /** the standard view of the whole plan */
  private home(): Cam { return this.fit(-0.62, 0.72); }
  private fitCam = new THREE.PerspectiveCamera();
  /**
   * The view from one angle that shows the whole plan as large as the part of the window the dock leaves free allows:
   * the plan's box (floor to wall tops) is put in the middle of that part, with a margin round it.
   */
  private fit(az: number, el: number): Cam {
    const d = useStore.getState().design, b = planBounds(d.plan), top = d.plan.height || 2.7, cam = this.fitCam;
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360), free = Math.max(0.4, (this.W - this.inset) / this.W), freeV = Math.max(0.4, (this.H - this.insetB - this.insetT) / this.H);
    let tx = (b.x0 + b.x1) / 2, tz = (b.z0 + b.z1) / 2, dist = Math.max(this.radius / (tanV * this.camera.aspect * free), (this.radius * 0.85) / (tanV * freeV)) * 1.22;
    cam.fov = this.camera.fov; cam.aspect = this.camera.aspect; cam.near = this.camera.near; cam.far = this.camera.far; cam.updateProjectionMatrix();
    const ce = Math.cos(el), se = Math.sin(el), v = new THREE.Vector3(), MARGIN = 0.9;
    for (let i = 0; i < 10; i++) {
      cam.position.set(tx + dist * ce * Math.sin(az), dist * se, tz + dist * ce * Math.cos(az)); cam.lookAt(tx, 0.4, tz); cam.updateMatrixWorld();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const x of [b.x0, b.x1]) for (const z of [b.z0, b.z1]) for (const y of [0, top]) { v.set(x, y, z).project(cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      if (![x0, x1, y0, y1].every(Number.isFinite)) break;
      // slide the target so the box sits in the middle, then step in or out until it fills the free part
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, right = cx * tanV * cam.aspect * dist, fwd = (cy * tanV * dist) / Math.max(0.3, se);
      tx += right * Math.cos(az) - fwd * Math.sin(az); tz += -right * Math.sin(az) - fwd * Math.cos(az);
      dist *= Math.max((x1 - x0) / 2 / (free * MARGIN), (y1 - y0) / 2 / (freeV * MARGIN), 0.05);
    }
    return { az, el, dist: clamp(dist, 3, this.radius * 9), tx, tz };
  }
  /** how far away a room of this size is looked at from */
  private reach(rad: number) {
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360), free = Math.max(0.4, (this.W - this.inset) / this.W), freeV = Math.max(0.4, (this.H - this.insetB - this.insetT) / this.H);
    return Math.max(rad / (tanV * this.camera.aspect * free), (rad * 0.85) / (tanV * freeV)) * 1.22;
  }
  recentre() { this.goal = this.home(); this.dirty = true; }
  /** bring a spot on the floor to the middle of the view, close enough to see what is wrong there */
  lookAt(x: number, z: number) { this.intro = false; this.goal = { ...this.goal, tx: x, tz: z, dist: Math.min(this.goal.dist, 16) }; this.dirty = true; }
  /** fly to one room, or back to the whole plan with null */
  focusRoom(id: string | null) {
    const r = useStore.getState().design.plan.rooms.find(q => q.id === id);
    if (!r) { this.goal = this.fit(this.goal.az, clamp(this.goal.el, 0.45, 1.2)); this.dirty = true; return; }
    const x0 = Math.min(...r.rects.map(q => q[0])), x1 = Math.max(...r.rects.map(q => q[2])), z0 = Math.min(...r.rects.map(q => q[1])), z1 = Math.max(...r.rects.map(q => q[3]));
    const rad = Math.max(2.5, Math.hypot(x1 - x0, z1 - z0) / 2);
    this.goal = { az: this.goal.az, el: clamp(this.goal.el, 0.55, 1.05), dist: Math.max(7, Math.min(this.reach(rad) * 1.15, this.home().dist)), tx: (x0 + x1) / 2, tz: (z0 + z1) / 2 }; this.dirty = true;
  }
  topView(on: boolean) { this.goal = on ? this.fit(0, 1.5) : this.home(); this.dirty = true; }
  get isTop() { return this.goal.el > 1.3; }
  private placeCamera() {
    const c = this.cam, ce = Math.cos(c.el);
    this.camera.position.set(c.tx + c.dist * ce * Math.sin(c.az), c.dist * Math.sin(c.el), c.tz + c.dist * ce * Math.cos(c.az));
    this.camera.lookAt(c.tx, 0.4, c.tz); this.camera.updateMatrixWorld();
  }
  /** focus the soft-focus pass on what the camera looks at; none at eye level, where everything near should be sharp */
  private setLens() {
    const u = this.lens.uniforms; u.uNear.value = this.camera.near; u.uFar.value = this.camera.far;
    u.uFocus.value = this.camera.position.distanceTo(new THREE.Vector3(this.cam.tx, 0.4, this.cam.tz)); u.uBlur.value = this.walk || this.still ? 0 : 1;
  }
  /** screen position of a point in the plan */
  project(x: number, y: number, z: number): { x: number; y: number } { const v = new THREE.Vector3(x, y, z).project(this.camera); return { x: (v.x * 0.5 + 0.5) * this.W, y: (-v.y * 0.5 + 0.5) * this.H }; }
  /** a picture without selection marks. `overview` frames the whole plan from the standard angle, whatever the current view. */
  snapshot(type = 'image/jpeg', q = 0.9, overview = false): string {
    const marks = [this.outline, this.hoverMesh, this.ghost?.g ?? null, this.wallMark, this.spots.group], was = marks.map(m => m?.visible);
    this.renderer.toneMappingExposure = this.exposure; this.points.fade(1);
    marks.forEach(m => { if (m) m.visible = false; });
    const keep = { cam: { ...this.cam }, inset: this.inset, insetB: this.insetB, insetT: this.insetT };
    if (overview) {
      this.inset = this.insetB = this.insetT = 0; this.camera.setViewOffset(this.W, this.H, 0, 0, this.W, this.H); this.camera.updateProjectionMatrix();
      this.cam = this.home(); this.placeCamera();
      this.shell?.update('cut', Math.sin(this.cam.az), Math.cos(this.cam.az), false, 1);
      for (const o of this.objs.values()) { o.g.position.y = 0; o.g.scale.setScalar(1); }
      for (const f of this.fades.values()) f.mats.forEach(m => { m.opacity = m.userData.full as number; });
    }
    this.shade = true; this.draw(); const url = this.canvas.toDataURL(type, q); this.shade = true;
    if (overview) {
      this.inset = keep.inset; this.insetB = keep.insetB; this.insetT = keep.insetT; this.cam = keep.cam;
      this.camera.setViewOffset(this.W, this.H, this.inset / 2, (this.insetB - this.insetT) / 2, this.W, this.H); this.camera.updateProjectionMatrix();
    }
    marks.forEach((m, i) => { if (m) m.visible = !!was[i]; }); this.dirty = true; return url;
  }
  /**
   * Apply a finish to whatever is under a screen point: a floor finish to that room's floor, a paint
   * to the walls, any other finish to the part of the piece it lands on. Returns a message when it does not fit.
   */
  dropFinish(finishId: string, clientX: number, clientY: number): string | null {
    const f = FINISHES[finishId], s = useStore.getState(); if (!f || !this.shell) return null;
    this.aim({ clientX, clientY });
    const shown = (o: THREE.Object3D | null) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    const hit = this.ray.intersectObjects([...this.near(), ...this.shell.floors, ...this.shell.walls], true).find(h => shown(h.object) && !(h.object as THREE.Mesh).userData.wiping);
    if (!hit) return 'Drop it on a floor, a wall or a piece of furniture';
    this.touched = { p: hit.point.clone(), at: performance.now() };
    const u = hit.object.userData, id = u.itemId as string | undefined;
    if (id) {
      const it = s.design.items.find(i => i.id === id), p = it && PRODUCT[it.sku]; if (!it || !p) return null;
      const takes = (k: string) => p.roles[k]?.options.includes(finishId), role = u.role && takes(u.role) ? (u.role as string) : Object.keys(p.roles).find(takes);
      if (!role) return `${p.name} does not come in ${f.name}`;
      if ((it.fin[role] ?? p.roles[role].def) !== finishId) s.setFinish(id, role, finishId);
      return null;
    }
    if (u.roomId) { if (f.group !== 'floor') return `${f.name} is not a floor finish`; if (s.design.floors[u.roomId] !== finishId) s.setFloor(u.roomId, finishId); s.selectRoom(u.roomId); return null; }
    if (u.wall) { if (f.group !== 'paint') return `${f.name} is not a wall colour`; if (s.design.wallFinish !== finishId) s.setWallFinish(finishId); return null; }
    return null;
  }
  /**
   * While zoomed in, tall pieces standing between the camera and the spot it looks at turn to glass,
   * so they do not hide what is behind them. Returns true while a fade is still in motion.
   */
  private updateFades(dt: number): boolean {
    const c = this.cam, s = useStore.getState(), zoomed = c.dist < Math.max(10, this.radius * 1.15) && c.el < 1.2;
    const dx = Math.sin(c.az), dz = Math.cos(c.az), reach = c.dist * Math.cos(c.el), slope = Math.tan(c.el), k = 1 - Math.exp(-dt * 10);
    let moving = false;
    for (const it of s.design.items) {
      const p = PRODUCT[it.sku], o = this.objs.get(it.id); if (!p || !o) continue;
      let want = 0;
      if (zoomed && p.h >= 1.1 && it.id !== s.sel && it.id !== this.lifted) {
        const vx = it.x - c.tx, vz = it.z - c.tz, along = vx * dx + vz * dz, aside = Math.abs(vx * dz - vz * dx), half = Math.max(p.w, p.d) / 2;
        // on the camera's side of the spot, close to the line of sight, and tall enough to reach it
        if (along > half * 0.5 + 0.35 && along < reach && aside < half + 0.8 && p.h + 0.25 > (along - half) * slope) want = 1;
      }
      let f = this.fades.get(it.id);
      if (!f && want) {
        let busy = false; o.g.traverse(m => { if (m.userData.wiping) busy = true; }); if (busy) continue;
        f = { v: 0, mats: new Map() };
        o.g.traverse(m => { const mesh = m as THREE.Mesh; if (!mesh.isMesh || Array.isArray(mesh.material)) return; let g = f!.mats.get(mesh.material); if (!g) { g = mesh.material.clone(); g.transparent = true; g.depthWrite = false; g.userData.full = mesh.material.opacity; f!.mats.set(mesh.material, g); } mesh.userData.solid = mesh.material; mesh.material = g; });
        this.fades.set(it.id, f);
      }
      if (!f) continue;
      f.v += (want - f.v) * k;
      if (!want && f.v < 0.02) {
        o.g.traverse(m => { const mesh = m as THREE.Mesh; if (mesh.isMesh && mesh.userData.solid) { mesh.material = mesh.userData.solid; delete mesh.userData.solid; } });
        f.mats.forEach(m => m.dispose()); this.fades.delete(it.id); moving = true; continue;
      }
      f.mats.forEach(m => { m.opacity = (m.userData.full as number) * (1 - 0.86 * f!.v); });
      if (Math.abs(want - f.v) > 0.01) moving = true;
    }
    return moving;
  }
  /* ───────── walkthrough ───────── */
  onWalk(fn: (s: WalkState) => void) { this.walkFns.add(fn); return () => { this.walkFns.delete(fn); }; }
  private walkState(): WalkState {
    const w = this.walk;
    return w ? { active: true, playing: w.playing, time: w.time, total: w.tour.total, room: w.room, rate: w.rate, fade: w.fade, rooms: w.tour.rooms } : { active: false, playing: false, time: 0, total: 0, room: '', rate: 1, fade: 0, rooms: 0 };
  }
  private emitWalk() { const s = this.walkState(); this.walkFns.forEach(fn => fn(s)); }
  /** Plan a walkthrough of the current design and start playing it. False when there is nothing to walk through. */
  startWalk(): boolean {
    const s = useStore.getState(), d = s.design;
    const tour = planTour(d.plan, wallsOf(d.plan), d.items, sku => PRODUCT[sku]);
    if (!tour) return false;
    s.select(null); s.setPlacing(null); s.setSpot(null); this.setHover(null); this.clearFades();
    this.walk = { tour, time: 0, playing: true, rate: 1, yaw: tour.yaw, look: { yaw: 0, pitch: 0 }, room: '', fade: 0 };
    this.shade = true; this.camera.near = 0.05; this.resize(); this.canvas.style.cursor = 'grab'; this.emitWalk(); return true;
  }
  stopWalk() {
    if (!this.walk) return;
    this.walk = null; if (this.shell) this.shell.ceiling.visible = false; this.shade = true; this.camera.near = 0.5; this.resize(); this.canvas.style.cursor = ''; this.dirty = true; this.emitWalk();
  }
  playWalk(on?: boolean) { const w = this.walk; if (!w) return; if (w.time >= w.tour.total && on !== false) w.time = 0; w.playing = on ?? !w.playing; this.emitWalk(); }
  setWalkRate(r: number) { if (this.walk) { this.walk.rate = r; this.emitWalk(); } }
  seekWalk(frac: number) { const w = this.walk; if (!w) return; w.time = clamp(frac, 0, 1) * w.tour.total; w.yaw = poseAt(w.tour, w.time).yaw; this.emitWalk(); }
  private clearFades() {
    for (const [id, f] of this.fades) {
      this.objs.get(id)?.g.traverse(m => { const mesh = m as THREE.Mesh; if (mesh.isMesh && mesh.userData.solid) { mesh.material = mesh.userData.solid; delete mesh.userData.solid; } });
      f.mats.forEach(m => m.dispose());
    }
    this.fades.clear();
  }
  private walkFrame(dt: number) {
    const w = this.walk!; let ended = false;
    if (w.playing) { w.time = Math.min(w.tour.total, w.time + dt * w.rate); if (w.time >= w.tour.total) { w.playing = false; ended = true; } }
    const p = poseAt(w.tour, w.time);
    w.yaw += Math.atan2(Math.sin(p.yaw - w.yaw), Math.cos(p.yaw - w.yaw)) * (1 - Math.exp(-dt * 4.5 * Math.max(1, w.rate)));
    // the head turns back to the path once the visitor lets go
    if (this.drag?.kind !== 'look') { const k = Math.exp(-dt * 1.6); w.look.yaw *= k; w.look.pitch *= k; }
    const yaw = w.yaw + w.look.yaw, pitch = -0.08 + w.look.pitch;
    this.camera.position.copy(p.pos);
    this.camera.lookAt(p.pos.x + Math.sin(yaw) * Math.cos(pitch), p.pos.y + Math.sin(pitch), p.pos.z + Math.cos(yaw) * Math.cos(pitch));
    this.camera.updateMatrixWorld();
    for (const t of [...this.tweens]) { this.shade = true; if (!t(dt)) this.tweens.delete(t); }
    if (this.shell) this.shell.ceiling.visible = true;
    if (this.shell?.update('up', Math.sin(yaw), Math.cos(yaw), false, this.still ? 1 : dt)) this.shade = true;
    this.draw(); this.dirty = false;
    const changed = p.room !== w.room || Math.abs(p.fade - w.fade) > 0.01 || ended || w.playing;
    w.room = p.room; w.fade = p.fade;
    this.frameFns.forEach(fn => fn());
    if (changed) this.emitWalk();
  }
  /** where the rotate handle of a piece sits on screen: just in front of it */
  handlePos(id: string): { x: number; y: number } | null {
    const it = useStore.getState().design.items.find(i => i.id === id), p = it && PRODUCT[it.sku]; if (!it || !p) return null;
    const k = p.d / 2 + 0.45; return this.project(it.x + Math.sin(it.r) * k, 0.02, it.z + Math.cos(it.r) * k);
  }
  /** the box round a piece as it shows on screen, its rotate handle included: the piece's card keeps clear of it */
  pieceBox(id: string): { x0: number; y0: number; x1: number; y1: number } | null {
    const it = useStore.getState().design.items.find(i => i.id === id), p = it && PRODUCT[it.sku]; if (!it || !p) return null;
    const c = Math.cos(it.r), s = Math.sin(it.r); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (q: { x: number; y: number }, pad: number) => { x0 = Math.min(x0, q.x - pad); y0 = Math.min(y0, q.y - pad); x1 = Math.max(x1, q.x + pad); y1 = Math.max(y1, q.y + pad); };
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0, p.h]) { const lx = sx * p.w / 2, lz = sz * p.d / 2; add(this.project(it.x + c * lx + s * lz, y, it.z - s * lx + c * lz), 0); }
    const h = this.handlePos(id); if (h) add(h, 19);
    return { x0, y0, x1, y1 };
  }
  /** turn a piece to face the pointer, in 15° steps unless `free` */
  rotateTo(id: string, clientX: number, clientY: number, free = false) {
    const s = useStore.getState(), it = s.design.items.find(i => i.id === id), p = this.floorPoint({ clientX, clientY }); if (!it || !p) return;
    if (Math.hypot(p.x - it.x, p.z - it.z) < 0.15) return;
    let r = Math.atan2(p.x - it.x, p.z - it.z); if (!free) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
    if (Math.abs(r - it.r) < 1e-6 || blockedBy(worldOf(s.design, false), it, it.x, it.z, r)) return;
    s.moveItem(id, it.x, it.z, r);
  }

  /* ───────── scene from state ───────── */
  private sync(first = false) {
    const s = useStore.getState(), d = s.design;
    if (this.shellOf.plan !== d.plan || this.shellOf.floors !== d.floors || this.shellOf.wall !== d.wallFinish) {
      const planChanged = this.shellOf.plan !== d.plan, was = this.shellOf;
      if (this.shell) { this.scene.remove(this.shell.group); this.shell.dispose(); }
      this.shell = buildShell(d.plan, wallsOf(d.plan), d.floors, d.wallFinish); this.scene.add(this.shell.group);
      this.shellOf = { plan: d.plan, floors: d.floors, wall: d.wallFinish };
      // only a wall's build changed (to a partition, or back): the walls stay as they stand
      const sameRooms = !!was.plan && was.plan.rooms === d.plan.rooms && was.plan.openings === d.plan.openings && was.plan.height === d.plan.height;
      if (planChanged && sameRooms) this.shell.update(s.wallMode, Math.sin(this.cam.az), Math.cos(this.cam.az), this.cam.el > 1.25, 1, s.selWall);
      if (planChanged) { if (!sameRooms) this.buildRoomLights(d.plan); }
      else {
        // only a finish changed: walls stay as they stand, and the new finish spreads across its surface
        this.shell.update(s.wallMode, Math.sin(this.cam.az), Math.cos(this.cam.az), this.cam.el > 1.25, 1, s.selWall);
        if (!this.still) {
          for (const r of d.plan.rooms) {
            const from = was.floors?.[r.id], to = d.floors[r.id]; if (!from || !to || from === to) continue;
            const x0 = Math.min(...r.rects.map(q => q[0])), x1 = Math.max(...r.rects.map(q => q[2])), z0 = Math.min(...r.rects.map(q => q[1])), z1 = Math.max(...r.rects.map(q => q[3]));
            this.wipe(this.shell.floors.filter(m => m.userData.roomId === r.id), to, from, this.touchOr(new THREE.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2), Math.hypot(x1 - x0, z1 - z0) / 2 + 0.5), Math.hypot(x1 - x0, z1 - z0) + 1);
          }
          if (was.wall && was.wall !== d.wallFinish) { const b = planBounds(d.plan); this.wipe(this.shell.walls, d.wallFinish, was.wall, this.touchOr(new THREE.Vector3((b.x0 + b.x1) / 2, 1.2, (b.z0 + b.z1) / 2), this.radius + 2), this.radius * 2 + 4, 1.1); }
        }
      }
      if (planChanged) {
        const b = planBounds(d.plan), rad = Math.max(4, Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2);
        if (first || Math.abs(rad - this.radius) > 0.01) { this.radius = rad; this.goal = this.home(); if (first) this.cam = { ...this.goal }; }
        const sc = this.sun.shadow.camera; sc.left = sc.bottom = -rad - 5; sc.right = sc.top = rad + 5; sc.near = 1; sc.far = rad * 6 + 60; sc.updateProjectionMatrix();
        const fog = this.scene.fog as THREE.Fog; fog.near = rad * 3 + 40; fog.far = rad * 8 + 120;
      }
    }
    // one daylight for every design: the light choice was taken out of the app (10 Dec), so an older design saved at night opens in daylight too
    if (LIGHT !== this.lightKey) {
      const to = lightOf(LIGHT); this.lightKey = LIGHT;
      if (this.lightTween) this.tweens.delete(this.lightTween);
      if (!this.light || this.still) this.light = to;
      else {   // the sun travels to its new place over about a second
        const cur = this.light, from = copyLight(cur); let t = 0;
        this.lightTween = dt => {
          t = Math.min(1, t + dt / 1.1); const e = t * t * (3 - 2 * t);
          cur.dir.lerpVectors(from.dir, to.dir, e); cur.sun.lerpColors(from.sun, to.sun, e); cur.sky.lerpColors(from.sky, to.sky, e); cur.gnd.lerpColors(from.gnd, to.gnd, e); cur.bg.lerpColors(from.bg, to.bg, e); cur.base.lerpColors(from.base, to.base, e); cur.night = from.night + (to.night - from.night) * e;
          cur.si = from.si + (to.si - from.si) * e; cur.hi = from.hi + (to.hi - from.hi) * e; cur.lamp = from.lamp + (to.lamp - from.lamp) * e; cur.env = from.env + (to.env - from.env) * e; this.applyLight(); return t < 1;
        };
        this.tweens.add(this.lightTween);
      }
    }
    this.applyLight();

    const seen = new Set<string>(), fresh: [THREE.Group, boolean][] = [];
    for (const it of d.items) {
      const p = PRODUCT[it.sku]; if (!p) continue; seen.add(it.id);
      const fin = JSON.stringify(it.fin); let o = this.objs.get(it.id);
      const existed = !!o, before: Record<string, string> | null = o && o.sku === it.sku && o.fin !== fin ? JSON.parse(o.fin) : null;
      if (o && (o.sku !== it.sku || o.fin !== fin)) { this.dropObj(it.id); o = undefined; }
      const built = !o;
      if (!o) {
        const g = buildItem(p, it.fin); g.userData.sku = it.sku; g.traverse(m => { m.userData.itemId = it.id; }); this.itemsG.add(g); o = { g, sku: it.sku, fin, still: false }; this.objs.set(it.id, o);
        if (p.lamp && this.itemsG.children.filter(c => c.userData.lamp).length < 6) { const l = new THREE.PointLight('#ffc58a', 0, 6, 1.8); l.position.set(p.lamp[0], p.lamp[1], p.lamp[2]); l.userData.strength = p.lamp[3]; g.add(l); g.userData.lamp = l; }
      }
      if (built || o.g.position.x !== it.x || o.g.position.z !== it.z || o.g.rotation.y !== it.r) {
        o.g.position.x = it.x; o.g.position.z = it.z; o.g.rotation.y = it.r;
        if (o.still) { o.g.updateMatrixWorld(true); this.crowdStale = true; }
      }
      if (built && !first && !this.still) {
        if (!before) fresh.push([o.g, !existed]);   // a new piece drops in
        else {                                  // a refinished part: the new finish spreads across it
          o.g.updateMatrixWorld(true); const size = Math.hypot(p.w, p.d, p.h);
          for (const k in p.roles) { const from = before[k] ?? p.roles[k].def, to = it.fin[k] ?? p.roles[k].def; if (from === to) continue; const meshes: THREE.Mesh[] = []; o.g.traverse(m => { if ((m as THREE.Mesh).isMesh && m.userData.role === k) meshes.push(m as THREE.Mesh); }); this.wipe(meshes, to, from, this.touchOr(new THREE.Vector3(it.x, p.h * 0.6, it.z), size), size + 0.4, 0.55); }
        }
      }
    }
    for (const id of [...this.objs.keys()]) if (!seen.has(id)) this.dropObj(id);
    // a whole office arriving at once just stands there: hundreds of pieces moving one by one would hold up the view
    if (fresh.length <= 24) for (const [g, isNew] of fresh) this.pop(g, isNew);

    this.applyLight();
    this.syncOutline(d.items.find(i => i.id === s.sel));
    this.syncHover(d.items.find(i => i.id === this.hoverId && i.id !== s.sel));
    if ((s.placing ?? '') !== (this.ghost?.sku ?? '')) this.setGhost(s.placing);
    this.canvas.style.cursor = s.placing ? 'crosshair' : '';
    // the floor boxes follow the desks: one under every desk or table, or under the middle of a set
    if (this.pointsOf.items !== d.items || this.pointsOf.plan !== d.plan) { this.pointsOf = { items: d.items, plan: d.plan }; this.points.set(cablePoints(d), null); }
    // lit pieces have the floor to themselves: the red cable runs and floor boxes come back when the lights go out
    this.cables.group.visible = s.cables && !s.spot;
    const c = this.cablesOf;
    if (this.cables.group.visible && (c.items !== d.items || c.plan !== d.plan)) {
      this.cablesOf = { items: d.items, plan: d.plan }; this.cables.set(cableRuns(d), null);
    }
    if (this.spotOf.sku !== s.spot || (s.spot && this.spotOf.items !== d.items)) {
      this.spotOf = { sku: s.spot, items: d.items };
      this.spots.pinScale = clamp(this.W / 1000, 0.7, 1);
      this.spots.set(s.spot ? d.items.filter(i => i.sku === s.spot && PRODUCT[i.sku]).map(i => { const p = PRODUCT[i.sku]; return { x: i.x, z: i.z, r: i.r, w: p.w, d: p.d, h: p.h }; }) : []);
    }
    this.syncWallMark();
    this.syncZones();
    this.dirty = this.shade = true;
  }
  /** the selected wall stands at full height (the shell sees to that) with a bright line along its foot */
  private syncWallMark() {
    const id = useStore.getState().selWall, seg = id ? wallsOf(useStore.getState().design.plan).find(w => w.id === id) : null, m = this.wallMark;
    m.visible = !!seg; if (!seg) return;
    const len = seg.a1 - seg.a0, t = seg.t + 0.1;
    m.scale.set(seg.hz ? len : t, 0.05, seg.hz ? t : len); m.position.set(seg.hz ? (seg.a0 + seg.a1) / 2 : seg.c, 0.03, seg.hz ? seg.c : (seg.a0 + seg.a1) / 2);
  }
  private dropObj(id: string) {
    const o = this.objs.get(id); if (!o) return;
    const f = this.fades.get(id); if (f) { f.mats.forEach(m => m.dispose()); this.fades.delete(id); }
    if (o.still) this.crowdStale = true;
    o.g.removeFromParent(); disposeItem(o.g); this.objs.delete(id);
  }
  /** the last point touched, if recent and within `reach` of where it would be used; otherwise the fallback */
  private touchOr(fallback: THREE.Vector3, reach: number): THREE.Vector3 {
    const t = this.touched; return t && performance.now() - t.at < 1500 && t.p.distanceTo(fallback) <= reach ? t.p.clone() : fallback;
  }
  /** let a new finish spread over `meshes` from `centre`, showing the old one until the front has passed */
  private wipe(meshes: THREE.Mesh[], toId: string, fromId: string, centre: THREE.Vector3, reach: number, seconds = 0.8) {
    if (!meshes.length || !FINISHES[toId] || !FINISHES[fromId]) return;
    const { mat, radius } = wipeMaterial(toId, fromId, centre), real = meshes.map(m => m.material); let t = 0;
    meshes.forEach(m => { m.material = mat; m.userData.wiping = true; });
    const pieces = new Set(meshes.map(m => this.objs.get(m.userData.itemId as string)?.g).filter(g => !!g)); pieces.forEach(g => { g.userData.busy = (g.userData.busy ?? 0) + 1; });
    this.tweens.add(dt => {
      t = Math.min(1, t + dt / seconds); radius.value = (t * t * (3 - 2 * t)) * (reach + 0.8);
      if (t < 1) return true;
      meshes.forEach((m, i) => { if (m.material === mat) m.material = real[i]; delete m.userData.wiping; }); pieces.forEach(g => { g.userData.busy--; }); mat.dispose(); this.dirty = true; return false;
    });
  }
  /** one or two ceiling lights per room, largest rooms first: they come on in the evening and at night */
  private buildRoomLights(plan: Plan) {
    this.roomLights.clear();
    const rooms = [...plan.rooms].map(r => ({ r, q: r.rects.reduce((a, c) => ((c[2] - c[0]) * (c[3] - c[1]) > (a[2] - a[0]) * (a[3] - a[1]) ? c : a)) })).sort((a, b) => (b.q[2] - b.q[0]) * (b.q[3] - b.q[1]) - (a.q[2] - a.q[0]) * (a.q[3] - a.q[1]));
    const y = Math.min(plan.height - 0.3, 2.5); let left = 9;
    for (const { q } of rooms) {
      if (left <= 0) break;
      const w = q[2] - q[0], d = q[3] - q[1], area = w * d, two = area > 30 && left >= 2, long = w >= d;
      for (const k of two ? [0.27, 0.73] : [0.5]) {
        const l = new THREE.PointLight('#ffd2a0', 0, Math.max(6, Math.sqrt(area) * 1.5), 1.9);
        l.position.set(long ? q[0] + w * k : q[0] + w / 2, y, long ? q[1] + d / 2 : q[1] + d * k); l.userData.strength = Math.min(two ? 24 : 15, 5 + area * (two ? 0.17 : 0.3)); this.roomLights.add(l); left--;
      }
    }
  }
  private applyLight() {
    const L = this.light; if (!L) return;
    this.scene.environmentIntensity = L.env; X.shade.emissiveIntensity = 0.15 + L.lamp * 2.4;
    // lights that are off are hidden, so daytime scenes do not pay for them
    this.roomLights.visible = L.lamp > 0.002;
    for (const l of this.roomLights.children as THREE.PointLight[]) l.intensity = (l.userData.strength as number) * L.lamp;
    for (const g of this.itemsG.children) { const l = g.userData.lamp as THREE.PointLight | undefined; if (l) l.intensity = (l.userData.strength as number) * (0.12 + L.lamp * 0.88); }
    const b = planBounds(useStore.getState().design.plan), cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, far = this.radius * 2 + 30;
    this.sun.color.copy(L.sun); this.sun.intensity = L.si; this.sun.target.position.set(cx, 0, cz);
    this.sun.position.set(cx + L.dir.x * far, L.dir.y * far, cz + L.dir.z * far);
    this.hemi.color.copy(L.sky); this.hemi.groundColor.copy(L.gnd); this.hemi.intensity = L.hi; (this.scene.background as THREE.Color).copy(L.bg);
    (this.scene.fog as THREE.Fog).color.copy(L.bg); (this.ground.material as THREE.MeshStandardMaterial).color.copy(L.base); this.ground.position.x = cx; this.ground.position.z = cz;
    this.lens.uniforms.uNight.value = L.night; this.exposure = 1.04 * (1 + 0.16 * L.night); this.renderer.toneMappingExposure = this.exposure * (1 - DIM * this.spots.level);
  }
  private pop(g: THREE.Group, isNew: boolean) {
    const from = isNew ? 0.55 : 0.94, dur = isNew ? 0.32 : 0.2; let t = 0; g.scale.setScalar(from); g.userData.busy = (g.userData.busy ?? 0) + 1;
    this.tweens.add(dt => { t = Math.min(1, t + dt / dur); const e = 1 - Math.pow(1 - t, 3), over = isNew ? 1 + Math.sin(t * Math.PI) * 0.07 : 1; g.scale.setScalar((from + (1 - from) * e) * over); if (t < 1) return true; g.scale.setScalar(1); g.userData.busy--; this.dirty = true; return false; });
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
    const s = useStore.getState(), bad = !!it && s.rules && openChecks(worldOf(s.design), s.design.ignoredChecks).some(v => v.severity === 'block' && (v.itemId === it.id || v.otherId === it.id));
    const key = it ? `${it.sku}${bad ? '!' : ''}` : '';
    if (key !== this.outlineKey) {
      if (this.outline) { this.scene.remove(this.outline); this.outline.geometry.dispose(); this.outline = null; }
      this.outlineKey = key;
      if (it) this.outline = this.ring(PRODUCT[it.sku], bad ? '#d6311f' : ACCENT, 0.95);
    }
    if (it && this.outline) { this.outline.position.set(it.x, 0.02, it.z); this.outline.rotation.y = it.r; }
  }

  /* ───────── placing a new piece ───────── */
  private setGhost(sku: string | null) {
    if (this.ghost) { this.scene.remove(this.ghost.g); disposeItem(this.ghost.g); this.ghost = null; }
    if (!sku || !PRODUCT[sku]) return;
    const g = buildItem(PRODUCT[sku], {}); g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = GHOST_OK; m.castShadow = false; } }); g.visible = false; this.scene.add(g);
    this.ghost = { g, sku, x: 0, z: 0, r: 0, ok: false, manual: false, shown: false, why: null, breaks: [] };
  }
  rotateGhost(dr: number) { if (!this.ghost) return; this.ghost.r += dr; this.ghost.manual = true; if (!this.placedAt) this.updateGhost(this.ghost.x, this.ghost.z); }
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
    // only walls, other pieces and the room's edge stop a piece; the planning guidance only warns
    const gh = this.ghost; if (!gh) return; const s = useStore.getState(), w = worldOf(s.design, false), probe = { id: '__ghost', sku: gh.sku };
    let r = gh.r; if (!gh.manual) { const f = this.faceSurface(gh.sku, x, z); if (f != null) r = f; }
    const t = snapTarget(w, probe, x, z, r, { walls: s.snap && !gh.manual, items: s.snap });
    const rr = gh.manual ? gh.r : t.r;
    const why = blockedBy(w, probe, t.x, t.z, rr);
    gh.x = t.x; gh.z = t.z; if (!gh.manual) gh.r = t.r;
    gh.why = why; gh.breaks = !why && s.rules ? newRuleBreaks(worldOf(s.design, true), probe, t.x, t.z, rr) : [];
    const ok = !why, paint = !ok ? GHOST_BAD : gh.breaks.length ? GHOST_WARN : GHOST_OK;
    gh.g.position.set(t.x, 0, t.z); gh.g.rotation.y = rr; gh.g.visible = gh.shown = true;
    gh.ok = ok;
    if (gh.g.userData.painted !== paint) { gh.g.userData.painted = paint; gh.g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.material = paint; }); }
    this.syncZones();
    this.dirty = true;
  }

  /* ───────── planning rules on the floor ───────── */
  /** Show the space the rules protect for the piece in hand: behind its seats, and in front of doors. */
  private syncZones() {
    const s = useStore.getState(), d = s.design, gh = this.ghost?.shown ? this.ghost : null, dragging = this.drag?.kind === 'item' && this.drag.moved;
    const it = gh ? null : d.items.find(i => i.id === s.sel);
    const key = !s.rules || this.walk || (!gh && !it) ? '' : gh ? `g${gh.sku}:${gh.x.toFixed(3)}:${gh.z.toFixed(3)}:${gh.g.rotation.y.toFixed(3)}:${gh.why}:${this.alt}` : `i${it!.id}:${it!.x.toFixed(3)}:${it!.z.toFixed(3)}:${it!.r.toFixed(3)}:${dragging}`;
    // the same piece in the same spot can still gain or lose a problem when something else changes
    const stamp = key && `${key}|${d.items.length}|${d.ignoredChecks?.length ?? 0}`;
    if (stamp === this.zoneKey && (!key || this.zoneItems === d.items || gh)) return;
    this.zoneKey = stamp; this.zoneItems = d.items;
    const zones: FloorZone[] = [], marks: RuleMark[] = [];
    if (key) {
      const w = worldOf(d, true);
      const breaks = gh ? gh.breaks : openChecks(w, d.ignoredChecks).filter(v => v.itemId === it!.id || v.otherId === it!.id);
      const z = gh ? zonesFor(w, { id: '__ghost', sku: gh.sku }, gh.x, gh.z, gh.g.rotation.y) : zonesFor(w, it!, it!.x, it!.z, it!.r);
      const seatBad = breaks.some(v => v.severity === 'block' && v.rule !== 'door' && (gh || v.itemId === it!.id));
      for (const p of z.seats) zones.push({ poly: p, kind: seatBad ? 'seat-bad' : 'seat' });
      // doors: while a piece is in hand, and for a standing piece that is in a door's way
      // only the doors near the piece, so the floor is not covered in stripes
      const cx = gh ? gh.x : it!.x, cz = gh ? gh.z : it!.z, near = (p: [number, number][]) => p.some(q => Math.hypot(q[0] - cx, q[1] - cz) < 3.5);
      if (gh || dragging || breaks.some(v => v.rule === 'door')) for (const p of z.doors) if (near(p)) zones.push({ poly: p, kind: 'door' });
      for (const v of breaks.slice(0, 4)) marks.push({ x: v.at[0], z: v.at[1], block: v.severity === 'block', text: v.rule === 'door' ? `Keep ${fmtLen(v.required)} clear` : v.rule === 'seat-door' ? 'Seat beside a door' : `${v.measured.toFixed(2)} m · needs ${fmtLen(v.required)}` });
    }
    this.zones.set(zones); this.marks = marks; this.dirty = true;
  }
  private zoneItems: Item[] | null = null;

  /* ───────── pointer ───────── */
  private aim(e: { clientX: number; clientY: number }) {
    const b = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), this.camera);
  }
  private floorPoint(e: { clientX: number; clientY: number }): THREE.Vector3 | null { this.aim(e); return this.ray.ray.intersectPlane(this.floor, new THREE.Vector3()); }
  private pickItem(e: PointerEvent): string | null {
    this.aim(e); const hit = this.ray.intersectObjects(this.near(), true)[0];
    return hit ? (hit.object.userData.itemId as string) ?? null : null;
  }
  private down(e: PointerEvent) {
    this.intro = false; this.camRate = 11; this.alt = e.altKey;
    this.canvas.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.walk) { this.drag = { kind: 'look', sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, moved: false }; this.canvas.style.cursor = 'grabbing'; return; }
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
    this.alt = e.altKey;
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const dg = this.drag, s = useStore.getState();
    if (this.walk) {
      if (dg?.kind !== 'look') return;
      if (Math.hypot(e.clientX - dg.sx, e.clientY - dg.sy) > 5) dg.moved = true;
      const lk = this.walk.look; lk.yaw -= (e.clientX - dg.lx) * 0.005; lk.pitch = clamp(lk.pitch - (e.clientY - dg.ly) * 0.004, -0.7, 0.6); dg.lx = e.clientX; dg.ly = e.clientY; return;
    }
    if (this.pointers.size === 2 && dg && dg.kind === 'pan') {
      const [a, b] = [...this.pointers.values()], dist = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (this.pinch > 0) this.goal.dist = clamp(this.goal.dist * (this.pinch / dist), 3, this.radius * 9); this.pinch = dist;
      this.pan(mx - dg.lx, my - dg.ly); dg.lx = mx; dg.ly = my; return;
    }
    if (!dg) { if (this.ghost) { if (this.awayFromPlaced(e)) { const p = this.floorPoint(e); if (p) this.updateGhost(p.x, p.z); } } else { const id = this.pickItem(e); this.setHover(id); this.canvas.style.cursor = id ? 'grab' : ''; } return; }
    const far = Math.hypot(e.clientX - dg.sx, e.clientY - dg.sy) > 5;
    if (dg.kind === 'item') {
      if (!dg.moved && !far) return;
      if (!dg.moved) { dg.moved = true; s.checkpoint(); const at = s.design.items.find(i => i.id === dg.id); this.dragFrom = at ? { x: at.x, z: at.z, r: at.r } : null; this.canvas.style.cursor = 'grabbing'; this.setHover(null); if (!this.still) { this.lifted = dg.id; this.tweens.add(this.liftTween); } }
      const it = s.design.items.find(i => i.id === dg.id), p = this.floorPoint(e); if (!it || !p) return;
      const w = worldOf(s.design, false), t = snapTarget(w, it, p.x + dg.ox, p.z + dg.oz, it.r, { walls: s.snap, items: s.snap }), m = resolveMove(w, it, t);
      if (m && (m.x !== it.x || m.z !== it.z || m.r !== it.r)) s.moveItem(it.id, m.x, m.z, m.r);
      return;
    }
    if (far) dg.moved = true;
    const dx = e.clientX - dg.lx, dy = e.clientY - dg.ly; dg.lx = e.clientX; dg.ly = e.clientY;
    if (dg.kind === 'pan') this.pan(dx, dy);
    else if (dg.moved) { this.goal.az -= dx * 0.006; this.goal.el = clamp(this.goal.el + dy * 0.005, 0.22, 1.5); this.dirty = true; }
    if (this.ghost && !dg.moved && this.awayFromPlaced(e)) { const p = this.floorPoint(e); if (p) this.updateGhost(p.x, p.z); }
  }
  /** false while the pointer is still on the piece it has just placed */
  private awayFromPlaced(e: PointerEvent): boolean {
    if (this.placedAt && Math.hypot(e.clientX - this.placedAt.x, e.clientY - this.placedAt.y) < 40) return false;
    this.placedAt = null; return true;
  }
  private up(e: PointerEvent, cancelled = false) {
    this.pointers.delete(e.pointerId); const dg = this.drag; this.pinch = 0;
    this.alt = e.altKey;
    // a pinch ends with one finger still down: carry on turning from where that finger is, not from the pinch's middle
    if (this.pointers.size === 1 && dg?.kind === 'pan') { const [f] = [...this.pointers.values()]; this.drag = { kind: 'orbit', sx: f.x, sy: f.y, lx: f.x, ly: f.y, moved: true }; return; }
    if (this.pointers.size) return; this.drag = null; this.lifted = null; this.syncZones();
    if (this.walk) { this.canvas.style.cursor = 'grab'; if (dg && !dg.moved && !cancelled) this.playWalk(); return; }
    this.canvas.style.cursor = useStore.getState().placing ? 'crosshair' : '';
    if (dg?.kind === 'item' && dg.moved) this.warnMoved(dg.id);
    if (!dg || cancelled || dg.moved) return;
    const s = useStore.getState();
    if (dg.kind === 'item') return;
    if (dg.kind === 'pan') { if (e.button === 2) { if (s.placing) s.setPlacing(null); } return; }
    if (this.ghost) {
      const p = this.floorPoint(e); if (p) this.updateGhost(p.x, p.z);
      const gh = this.ghost;
      if (gh.shown && gh.ok) {
        s.addItem(gh.sku, gh.x, gh.z, gh.g.rotation.y);
        if (gh.breaks[0]) s.say(`Placed. ${explain(gh.breaks[0])}`);
        // the next piece would stand on this one and show red; it appears again once the pointer moves on
        gh.shown = false; gh.g.visible = false; this.placedAt = { x: e.clientX, y: e.clientY }; this.syncZones(); this.dirty = true;
      }
      else s.say(gh.why === 'outside' ? 'Put it inside a room' : 'That spot is taken. Try a clear area inside a room.');
      return;
    }
    // a click on a wall selects it; on empty floor, the room under it
    this.aim(e); const shown = (o: THREE.Object3D | null) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    const hit = this.shell ? this.ray.intersectObjects([...this.shell.floors, ...this.shell.parts], false).find(h => shown(h.object)) : null;
    if (hit) this.touched = { p: hit.point.clone(), at: performance.now() };
    if (hit?.object.userData.segId) s.selectWall(hit.object.userData.segId as string);
    else if (hit) s.selectRoom(hit.object.userData.roomId as string);
    else { s.select(null); s.selectRoom(null); }
  }
  private dragFrom: { x: number; z: number; r: number } | null = null;
  /** a piece moved inside the planning guidance stays where it was put; say what to check */
  private warnMoved(id: string) {
    const s = useStore.getState(), from = this.dragFrom, it = s.design.items.find(i => i.id === id); this.dragFrom = null;
    if (!s.rules || !from || !it || (from.x === it.x && from.z === it.z)) return;
    const before = { ...s.design, items: s.design.items.map(i => i.id === id ? { ...i, ...from } : i) };
    const v = newRuleBreaks(worldOf(before, true), it, it.x, it.z, it.r)[0];
    if (v) s.say(`Moved. ${explain(v)}`);
  }
  private pan(dx: number, dy: number) {
    const k = (this.goal.dist * Math.tan((this.camera.fov * Math.PI) / 360) * 2) / this.H, c = Math.cos(this.goal.az), s = Math.sin(this.goal.az), f = 1 / Math.max(0.35, Math.sin(this.goal.el));
    this.goal.tx += (-dx * c - dy * s * f) * k; this.goal.tz += (dx * s - dy * c * f) * k;
    const b = planBounds(useStore.getState().design.plan), m = this.radius;
    this.goal.tx = clamp(this.goal.tx, b.x0 - m, b.x1 + m); this.goal.tz = clamp(this.goal.tz, b.z0 - m, b.z1 + m); this.dirty = true;
  }
  private wheel(e: WheelEvent) {
    e.preventDefault(); if (this.walk) return; this.intro = false; this.camRate = 11; const before = this.floorPoint(e);
    const f = Math.exp(clamp(e.deltaY, -120, 120) * (e.ctrlKey ? 0.01 : 0.0016)), d1 = clamp(this.goal.dist * f, 3, this.radius * 9), k = 1 - d1 / this.goal.dist;
    // keep the spot under the pointer in place while zooming
    if (before && Math.abs(k) > 1e-5) { this.goal.tx += (before.x - this.goal.tx) * k; this.goal.tz += (before.z - this.goal.tz) * k; }
    this.goal.dist = d1; this.dirty = true;
  }
  zoom(f: number) { this.goal.dist = clamp(this.goal.dist * f, 3, this.radius * 9); this.dirty = true; }

  /* ───────── loop ───────── */
  /** put a picture on the screen, with the shadows drawn again only when something in the scene has changed */
  private draw() {
    this.settle();
    this.crowd.update(this.camera, this.canvas.height);
    if (this.shade) { this.renderer.shadowMap.needsUpdate = true; this.shade = false; }
    this.setLens(); this.composer.render();
  }
  /** hand the pieces that stand still to the crowd, and take back those that move, fade, grow or change finish */
  private settle() {
    for (const [id, o] of this.objs) {
      const still = !o.g.userData.busy && !o.g.userData.lamp && id !== this.lifted && o.g.position.y === 0 && !this.fades.has(id);
      if (still === o.still) continue;
      o.still = still; (still ? this.restingG : this.itemsG).add(o.g); o.g.updateMatrixWorld(true); this.crowdStale = true;
    }
    if (!this.crowdStale) return;
    this.crowdStale = false; this.shade = true;
    const standing: Standing[] = [];
    for (const o of this.objs.values()) if (o.still) { const lite = isLite(modelOf(o.sku)); standing.push({ key: `${o.sku}|${o.fin}|${lite}`, g: o.g, lite }); }
    this.crowd.set(standing);
  }
  /** the pieces a ray can touch: those whose box it comes near, so not every model is searched */
  private near(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [], c = new THREE.Vector3();
    for (const o of this.objs.values()) { const p = PRODUCT[o.sku]; c.set(o.g.position.x, p.h / 2, o.g.position.z); if (this.ray.ray.distanceSqToPoint(c) <= (p.w * p.w + p.d * p.d + p.h * p.h) / 4 + 0.3) out.push(o.g); }
    return out;
  }
  private frame() {
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    if (this.walk) { this.walkFrame(dt); return; }
    const k = 1 - Math.exp(-dt * this.camRate), c = this.cam, g = this.goal; let moving = false;
    for (const key of ['az', 'el', 'dist', 'tx', 'tz'] as const) { const d = g[key] - c[key]; if (Math.abs(d) > 1e-4) { c[key] += d * k; moving = true; } else c[key] = g[key]; }
    if (!moving && this.introPlaying) { this.intro = this.introPlaying = false; this.camRate = 11; }
    let animating = false;
    for (const t of [...this.tweens]) { this.shade = true; if (t(dt)) animating = true; else this.tweens.delete(t); }
    if (this.cables.tick(dt)) animating = true;
    // while pieces are lit up, the rest of the scene is a little darker
    if (this.spots.tick(dt, this.still)) animating = true;
    this.renderer.toneMappingExposure = this.exposure * (1 - DIM * this.spots.level); this.points.fade(1 - this.spots.level);
    if ((moving || this.dirty || animating || this.fades.size) && this.updateFades(dt)) animating = true;
    if (!moving && !this.dirty && !animating && !this.wallsMoving) return;
    this.placeCamera();
    this.wallsMoving = this.shell?.update(useStore.getState().wallMode, Math.sin(c.az), Math.cos(c.az), c.el > 1.25, this.still ? 1 : dt, useStore.getState().selWall) ?? false;
    if (this.wallsMoving) this.shade = true;
    this.draw(); this.dirty = false;
    this.frameFns.forEach(fn => fn());
  }
}
