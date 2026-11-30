import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Builder } from '../catalog/builders.ts';
import { PRODUCT, type Product } from '../catalog/products.ts';
import { materialFor } from './textures.ts';

/**
 * Real product models. public/models/manifest.json lists the skus that have a GLB next to it:
 *   { "models": ["austin-hb", "bench-4"] }   →   public/models/austin-hb.glb, …
 * A listed model replaces the code-built stand-in as soon as it has loaded. It is scaled to the
 * catalogue footprint (w × d) and stood on the floor, so collisions and the quote stay in step.
 * A mesh whose material is named after a finish role ("top", "seat", "frame" …) follows the finish picker.
 */
const loaded = new Map<string, THREE.Group>();
const listeners = new Set<(sku: string) => void>();
export const onModelLoaded = (fn: (sku: string) => void) => { listeners.add(fn); return () => listeners.delete(fn); };

let started = false;
export async function loadModels(base = import.meta.env.BASE_URL) {
  if (started) return; started = true;
  let skus: string[] = [];
  try { const r = await fetch(`${base}models/manifest.json`); if (r.ok) skus = ((await r.json()).models ?? []).filter((s: string) => PRODUCT[s]); } catch { return; }
  const loader = new GLTFLoader();
  for (const sku of skus) loader.load(`${base}models/${sku}.glb`, gltf => {
    const p = PRODUCT[sku], src = gltf.scene, box = new THREE.Box3().setFromObject(src), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const s = Math.min(p.w / Math.max(size.x, 1e-6), p.d / Math.max(size.z, 1e-6));
    src.position.set(-c.x * s, -box.min.y * s, -c.z * s); src.scale.setScalar(s);
    const g = new THREE.Group(); g.add(src);
    g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    loaded.set(sku, g); listeners.forEach(fn => fn(sku));
  }, undefined, () => console.warn(`Model for ${sku} could not be loaded; keeping the stand-in.`));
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
