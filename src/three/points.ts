import * as THREE from 'three';
import { RISER_Y, type PointSpot } from '../model/points.ts';
import type { CablePoint } from '../model/types.ts';

const RED = '#e5261c';
const plateMat = new THREE.MeshStandardMaterial({ color: '#3a3d42', roughness: 0.45, metalness: 0.6 });
const dotMat = new THREE.MeshStandardMaterial({ color: RED, emissive: RED, emissiveIntensity: 0.9, roughness: 0.4, side: THREE.DoubleSide });
/**
 * A red dot with a white rim that keeps its size on screen and shows through furniture, like a pin on a map:
 * the points can be found from across the whole office, and a floor box under a desk is still in reach.
 */
let pinTex: THREE.Texture | null = null;
function pinMat(opacity: number): THREE.SpriteMaterial {
  if (!pinTex) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
    g.beginPath(); g.arc(32, 32, 29, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
    g.beginPath(); g.arc(32, 32, 22, 0, Math.PI * 2); g.fillStyle = RED; g.fill();
    pinTex = new THREE.CanvasTexture(c); pinTex.colorSpace = THREE.SRGBColorSpace;
  }
  return new THREE.SpriteMaterial({ map: pinTex, sizeAttenuation: false, depthTest: false, depthWrite: false, transparent: true, opacity });
}
const pin = pinMat(0.95), pinGhost = pinMat(0.6);
/** the pin's size as a share of the view: about 14 px on a laptop screen, larger when selected */
const PIN = 0.0088;
const ringMat = new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const ghostMat = new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const floorPlate = new THREE.BoxGeometry(0.22, 0.012, 0.22), wallPlate = new THREE.BoxGeometry(0.13, 0.2, 0.02), stem = new THREE.BoxGeometry(0.014, RISER_Y - 0.1, 0.014);
const dot = new THREE.CircleGeometry(0.07, 28), ring = new THREE.RingGeometry(0.13, 0.165, 40);
const flat = new THREE.Euler(-Math.PI / 2, 0, 0);

/** one marker: a floor box (red dot on a steel plate), or a plate on the wall with a stem down to the floor */
function marker(p: PointSpot, id: string | null, selected: boolean, ghost = false): THREE.Group {
  const g = new THREE.Group(); g.position.set(p.x, 0, p.z); g.rotation.y = p.wall ? p.r ?? 0 : 0;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, lie: boolean, order = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); if (lie) m.rotation.copy(flat); m.renderOrder = order; m.userData.pointId = id; g.add(m); return m;
  };
  const addPin = (y: number, z: number) => { const sp = new THREE.Sprite(ghost ? pinGhost : pin); sp.position.set(0, y, z); sp.scale.setScalar(PIN * (selected ? 1.45 : 1)); sp.renderOrder = 8; sp.userData.pointId = id; g.add(sp); };
  if (p.wall) {
    if (!ghost) { add(wallPlate, plateMat, 0, RISER_Y, 0.011, false).castShadow = true; add(stem, dotMat, 0, (RISER_Y - 0.1) / 2, 0.008, false); }
    add(dot, ghost ? ghostMat : dotMat, 0, RISER_Y, 0.023, false);
    addPin(RISER_Y, 0.03);
    if (selected || ghost) add(ring, ghost ? ghostMat : ringMat, 0, RISER_Y, 0.025, false, 7);
  } else {
    if (!ghost) add(floorPlate, plateMat, 0, 0.009, 0, false).receiveShadow = true;
    add(dot, ghost ? ghostMat : dotMat, 0, 0.018, 0, true);
    addPin(0.03, 0);
    if (selected || ghost) add(ring, ghost ? ghostMat : ringMat, 0, 0.022, 0, true, 7);
  }
  return g;
}

/** The cable junction points of a design, and the one being placed. */
export class PointLayer {
  group = new THREE.Group();
  private marks = new THREE.Group();
  private ghostG: THREE.Group | null = null;
  constructor() { this.group.add(this.marks); }
  set(points: CablePoint[], selected: string | null) { this.marks.clear(); for (const p of points) this.marks.add(marker(p, p.id, p.id === selected)); }
  /** 1 shows the points, 0 hides them: they step back while pieces are lit up in the Pieces tab */
  fade(k: number) { pin.opacity = 0.95 * k; pinGhost.opacity = 0.6 * k; this.group.visible = k > 0.03; }
  /** the point that would be dropped here; null hides it */
  ghost(p: PointSpot | null) { if (this.ghostG) { this.group.remove(this.ghostG); this.ghostG = null; } if (p) { this.ghostG = marker(p, null, false, true); this.group.add(this.ghostG); } }
  /** everything a click can land on */
  get pickable(): THREE.Object3D[] { return this.marks.children; }
}
