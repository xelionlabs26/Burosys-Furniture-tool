import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Builder } from '../catalog/builders.ts';
import { FINISHES } from '../catalog/finishes.ts';
import { autoSlots, CATEGORIES, PRODUCT, registerProduct, type CategoryId, type Product, type Role } from '../catalog/products.ts';
import { materialFor } from './textures.ts';

/**
 * Real product models, from the models folder (public/models). See docs/ADDING-PRODUCTS.md.
 *
 * Every <name>.glb in the folder is picked up when the site is built; nothing has to be listed by hand.
 *  - If <name> is the sku of a catalogue product, the model replaces that product's stand-in.
 *  - Otherwise it becomes a new product. A <name>.json next to it can give its name, category, price,
 *    size and finish options; without one it is listed under Extras, priced on request.
 * A model is turned to its rotate_deg, stood on the floor, centred, and scaled to the product's
 * footprint, so collisions and the quotation stay in step. A mesh whose material is named after a
 * finish role ("top", "seat", "frame", or a name given in the .json) follows the finish picker.
 */
export interface ProductInfo {
  name?: string; category?: string; price?: number | null; size_mm?: [number, number, number];
  seats?: number; against_wall?: boolean; chair?: boolean; table?: boolean;
  lead_time?: string; note?: string; rotate_deg?: number; finishes?: Record<string, string[]>;
}
interface Entry { sku: string; file: string; product?: ProductInfo }

const loaded = new Map<string, THREE.Group>();
const listeners = new Set<(sku: string) => void>();
/** called when a model has loaded, and when a new product from the models folder has been added */
export const onModelLoaded = (fn: (sku: string) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const emit = (sku: string) => listeners.forEach(fn => fn(sku));

/** the scale that turns a model's units into metres: furniture is between about 25 cm and 8 m */
function toMetres(maxDim: number): number {
  for (const f of [1, 0.001, 0.01, 0.0254]) { const m = maxDim * f; if (m >= 0.25 && m <= 8) return f; }
  return 1;
}
const pretty = (s: string) => s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, c => c.toUpperCase());

const METAL = /metal|alumin|silver|chrome|steel|rvs|corrog/i, GLASS = /glass|translucent/i;

/**
 * Exporters such as SimLab's (used from SketchUp) give every material a metalness of 0.5, which makes
 * laminate and fabric look like dull metal, and cut glass out instead of showing it see-through.
 * Such materials are reset by name: metals stay metallic, glass turns see-through, the rest go matt.
 */
function fixMaterial(m: THREE.Material) {
  const s = m as THREE.MeshStandardMaterial; if (!s.isMeshStandardMaterial) return;
  const glass = GLASS.test(s.name) || s.opacity < 0.99;
  if (glass) { s.transparent = true; s.opacity = Math.min(s.opacity, 0.35); s.alphaTest = 0; s.depthWrite = false; s.metalness = 0; s.roughness = 0.1; return; }
  if (Math.abs(s.metalness - 0.5) < 0.001) {
    const metal = METAL.test(s.name); s.metalness = metal ? 0.7 : 0; s.roughness = metal ? 0.35 : 0.62;
  }
  // a cut-out mask on an image without transparency only costs time
  if (s.alphaTest > 0 && !(s.map && (s.map.format === THREE.RGBAFormat) && /png/i.test((s.map.userData as { mimeType?: string }).mimeType ?? ''))) s.alphaTest = 0;
}

/**
 * One mesh per material, with every part's placement baked in. SketchUp models arrive as hundreds of
 * small parts; drawn one by one they would slow the planner down as soon as a few pieces are placed.
 */
function mergeParts(scene: THREE.Object3D): THREE.Group {
  scene.updateMatrixWorld(true);
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>(), out = new THREE.Group(), keep: THREE.Mesh[] = [];
  scene.traverse(o => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    if (Array.isArray(m.material) || (m as THREE.SkinnedMesh).isSkinnedMesh) { keep.push(m); return; }
    fixMaterial(m.material);
    let g = m.geometry.clone(); g.applyMatrix4(m.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    if (m.matrixWorld.determinant() < 0) { const ix = g.index!.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
    if (!g.attributes.normal) g.computeVertexNormals();
    const list = groups.get(m.material) ?? []; list.push(g); groups.set(m.material, list);
  });
  for (const [mat, list] of groups) {
    // parts without texture coordinates get empty ones, so they merge with parts that have them
    if (list.some(g => g.attributes.uv)) for (const g of list) if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const merged = mergeGeometries(list, false); list.forEach(g => g.dispose());
    if (merged) { const mesh = new THREE.Mesh(merged, mat); mesh.name = mat.name; out.add(mesh); }
  }
  for (const m of keep) { const c = m.clone(); m.matrixWorld.decompose(c.position, c.quaternion, c.scale); out.add(c); }
  return out;
}

/** a model, turned and stood at the origin, scaled so its footprint is w × d (or to metres when no size is known) */
function prepare(scene: THREE.Object3D, rotateDeg: number, size?: { w: number; d: number }): { g: THREE.Group; w: number; d: number; h: number } {
  const turn = new THREE.Group(); turn.rotation.y = (rotateDeg * Math.PI) / 180; turn.add(scene);
  const holder = new THREE.Group(); holder.add(turn); holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder), sz = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const s = size ? Math.min(size.w / Math.max(sz.x, 1e-6), size.d / Math.max(sz.z, 1e-6)) : toMetres(Math.max(sz.x, sz.y, sz.z));
  turn.position.set(-c.x, -box.min.y, -c.z); holder.scale.setScalar(s);
  holder.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  const g = new THREE.Group(); g.add(holder);
  return { g, w: sz.x * s, d: sz.z * s, h: sz.y * s };
}

function newProduct(sku: string, info: ProductInfo, dims: { w: number; d: number; h: number }): Product {
  const cat = (CATEGORIES.some(c => c.id === info.category) ? info.category : 'extras') as CategoryId;
  const roles: Record<string, Role> = {};
  for (const [mat, ids] of Object.entries(info.finishes ?? {})) {
    const options = (Array.isArray(ids) ? ids : []).filter(id => FINISHES[id]);
    if (options.length) roles[mat] = { label: pretty(mat), options, def: options[0] };
  }
  const seats = info.seats ?? (info.chair ? 1 : undefined);
  return {
    sku, name: info.name?.trim() || pretty(sku), cat, price: typeof info.price === 'number' && info.price > 0 ? info.price : null,
    lead: info.lead_time, note: info.note, w: dims.w, d: dims.d, h: dims.h, seats,
    wall: !!info.against_wall, tuck: !!info.chair, surface: !!info.table,
    slots: info.table && seats ? autoSlots(dims.w, dims.d, seats) : undefined,
    roles,
    // only used if the model cannot be shown: a plain block of the right size
    build: b => { b.box(dims.w, dims.h, dims.d, materialFor('lam-grey')); },
  };
}

let started = false;
export async function loadModels(base = import.meta.env.BASE_URL) {
  if (started) return; started = true;
  let entries: Entry[] = [];
  try {
    const r = await fetch(`${base}models/manifest.json`, { cache: 'no-cache' }); if (!r.ok) return;
    const raw = (await r.json()).models ?? [];
    // older manifests listed skus only
    entries = raw.map((e: string | Entry) => (typeof e === 'string' ? { sku: e, file: `${e}.glb` } : e)).filter((e: Entry) => e && e.sku && e.file);
  } catch { return; }
  if (!entries.length) return;
  const draco = new DRACOLoader().setDecoderPath(`${base}draco/`);
  const loader = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
  await Promise.all(entries.map(async e => {
    try {
      const gltf = await loader.loadAsync(`${base}models/${encodeURIComponent(e.file)}`);
      const scene = mergeParts(gltf.scene);
      const info = e.product ?? {}, known = PRODUCT[e.sku];
      const mm = Array.isArray(info.size_mm) && info.size_mm.length >= 2 && info.size_mm.every(v => typeof v === 'number' && v > 0) ? info.size_mm : null;
      if (known) {
        // a real model for a catalogue product; its .json may correct the details
        if (mm) { known.w = mm[0] / 1000; known.d = mm[1] / 1000; if (mm[2]) known.h = mm[2] / 1000; }
        if (info.name) known.name = info.name; if (typeof info.price === 'number') known.price = info.price > 0 ? info.price : null;
        if (info.lead_time) known.lead = info.lead_time; if (info.note) known.note = info.note;
        const { g, h } = prepare(scene, info.rotate_deg ?? 0, { w: known.w, d: known.d }); if (!mm?.[2]) known.h = h;
        // finish options only for the parts the model names: a model with its own colours offers none
        const names = new Set<string>(); g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !Array.isArray(m.material)) names.add(m.material.name); });
        for (const k of Object.keys(known.roles)) if (!names.has(k)) delete known.roles[k];
        loaded.set(e.sku, g);
      } else {
        const { g, w, d, h } = prepare(scene, info.rotate_deg ?? 0, mm ? { w: mm[0] / 1000, d: mm[1] / 1000 } : undefined);
        loaded.set(e.sku, g); registerProduct(newProduct(e.sku, info, { w, d, h }));
      }
      emit(e.sku);
    } catch (err) { console.warn(`models/${e.file} could not be loaded:`, err); }
  }));
  draco.dispose();
}

export function buildItem(p: Product, fin: Record<string, string>): THREE.Group {
  const g = new THREE.Group();
  const mats: Record<string, THREE.Material> = {};
  for (const k in p.roles) mats[k] = materialFor(fin[k] ?? p.roles[k].def);
  const real = loaded.get(p.sku);
  if (real) {
    const copy = real.clone(true);
    copy.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !Array.isArray(m.material) && mats[m.material.name]) m.material = mats[m.material.name]; });
    g.add(copy);
  } else p.build(new Builder(g, mats));
  // which finish role each mesh shows, so a finish can be dropped on, or wiped across, just that part
  g.traverse(o => { const m = o as THREE.Mesh; if (!m.isMesh) return; for (const k in mats) if (m.material === mats[k]) { m.userData.role = k; break; } });
  return g;
}

export function disposeItem(g: THREE.Group) { g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !loaded.has(g.userData.sku)) m.geometry.dispose(); }); }

export interface ThumbJob { key: string; product: Product; fin: Record<string, string> }
/** Pictures of pieces, rendered from the same models that go into the scene, in the finishes given. */
export async function renderThumbs(jobs: ThumbJob[], onEach: (key: string, url: string) => void) {
  const W = 240, H = 180, canvas = document.createElement('canvas');
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setSize(W, H, false); r.setPixelRatio(1.5); r.toneMapping = THREE.ACESFilmicToneMapping; r.setClearAlpha(0);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(22, W / H, 0.1, 80);
  scene.add(new THREE.HemisphereLight('#ffffff', '#b4ada1', 2.2));
  const key = new THREE.DirectionalLight('#fff', 2.6); key.position.set(-3, 6, 5); scene.add(key);
  const box = new THREE.Box3(), c = new THREE.Vector3(), sz = new THREE.Vector3(), dir = new THREE.Vector3(0.62, 0.5, 0.85).normalize();
  for (let i = 0; i < jobs.length; i++) {
    const p = jobs[i].product, g = buildItem(p, jobs[i].fin); scene.add(g);
    box.setFromObject(g); box.getCenter(c); box.getSize(sz);
    cam.position.copy(c).addScaledVector(dir, (sz.length() / 2) / Math.sin((11 * Math.PI) / 180) * 1.02); cam.lookAt(c);
    r.render(scene, cam); onEach(jobs[i].key, canvas.toDataURL('image/png'));
    scene.remove(g); g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    if (i % 6 === 5) await new Promise(res => setTimeout(res, 0));
  }
  r.dispose(); r.forceContextLoss();
}
