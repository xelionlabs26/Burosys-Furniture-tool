import * as THREE from 'three';
import { isWrapped, STEPS, type Copy, type Part } from './simplify.ts';

/**
 * Lighter copies of the product models, made in the browser when a model has loaded, in a background thread.
 *
 * The models come from SketchUp and hold every screw: a FLEXI desk is 113 000 triangles. From across a room most
 * of them are smaller than a pixel. A lighter copy is the same shape to within `STEPS` metres, usually with a tenth
 * of the triangles or fewer. The engine draws the copy whose difference is too small to see from where the camera is (`stepFor`).
 */
export { STEPS } from './simplify.ts';
/** the most a copy may differ from the full model on screen, in pixels of the display */
const SEEN = 0.8;

/** 0 for the full model, 1 to 3 for the lighter copies: the lightest whose difference cannot be seen at this many pixels a metre */
export function stepFor(pxPerMetre: number): number {
  let k = 0; while (k < STEPS.length && STEPS[k] * pxPerMetre <= SEEN) k++; return k;
}

/** a part at each step, the full one first; null where nothing of it is left to see */
export type Levels = (THREE.BufferGeometry | null)[];
const made = new WeakMap<THREE.BufferGeometry, Levels>(), ready = new WeakSet<THREE.Object3D>();
export const levelsOf = (g: THREE.BufferGeometry) => made.get(g);
/** whether a model has its lighter copies; without them it is drawn in full from any distance */
export const isLite = (model: THREE.Object3D | undefined) => !!model && ready.has(model);

let worker: Worker | null = null, jobs = 0;
const waiting = new Map<number, (copies: Copy[][] | null) => void>();
function ask(parts: Part[]): Promise<Copy[][] | null> {
  const failed = (why: unknown) => { console.warn('Lighter copies could not be made:', why); for (const done of waiting.values()) done(null); waiting.clear(); };
  if (!worker) {
    worker = new Worker(new URL('./lite.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; copies?: Copy[][]; error?: string }>) => { const { id, copies, error } = e.data; if (error) console.warn('Lighter copies could not be made:', error); waiting.get(id)?.(copies ?? null); waiting.delete(id); };
    worker.onerror = e => failed(e.message);
  }
  const id = ++jobs;
  return new Promise(res => { waiting.set(id, res); worker!.postMessage({ id, parts }); });
}

/**
 * Make the lighter copies of a model. It is done before the model is first shown: drawing a large office in full detail
 * even once would hold everything up. When it cannot be done the model is used as it is.
 */
export async function makeLite(model: THREE.Object3D): Promise<void> {
  try {
    model.updateMatrixWorld(true);
    const parts: Part[] = [], shapes: THREE.BufferGeometry[] = []; let usable = true;
    model.traverse(o => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const g = m.geometry, at = g.attributes.position?.array, dir = g.attributes.normal?.array, uv = g.attributes.uv?.array;
      if (Array.isArray(m.material) || !g.index || !(at instanceof Float32Array) || !(dir instanceof Float32Array) || (uv && !(uv instanceof Float32Array)) || g.attributes.position.itemSize !== 3) { usable = false; return; }
      shapes.push(g); parts.push({ at, dir, uv: (uv as Float32Array) ?? null, ix: new Uint32Array(g.index.array), scale: m.matrixWorld.getMaxScaleOnAxis(), wrapped: !!(m.material as THREE.MeshStandardMaterial).map && !!uv && isWrapped(uv) });
    });
    if (!usable || !parts.length || typeof Worker === 'undefined') return;
    const copies = await ask(parts); if (!copies) return;
    copies.forEach((list, i) => {
      const levels: Levels = [shapes[i]]; for (const c of list) levels.push(c === 'same' ? levels[levels.length - 1] : c && shapeOf(c)); made.set(shapes[i], levels);
    });
    ready.add(model);
  } catch (err) { console.warn('Lighter copies could not be made:', err); }
}
function shapeOf(c: Exclude<Copy, 'same' | null>): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(c.at, 3)); g.setAttribute('normal', new THREE.BufferAttribute(c.dir, 3));
  if (c.uv) g.setAttribute('uv', new THREE.BufferAttribute(c.uv, 2)); g.setIndex(new THREE.BufferAttribute(c.ix, 1)); return g;
}
