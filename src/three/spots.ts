import * as THREE from 'three';

/** one piece to light up: where it stands and its size, in metres */
export interface Spot { x: number; z: number; r: number; w: number; d: number; h: number }

/**
 * The colour of the lights: a blue that nothing else in the planner uses. The floor boxes and cable runs are red,
 * the selection and the brand are orange, the guidance is amber and green, and the floors are warm wood.
 */
export const SPOT_COLOR = '#1463ff';
/** brighter than the screen's white, so the lights keep their strength while the scene is dimmed, and bloom a little */
const HDR = 1.7;
const lit = () => new THREE.Color(SPOT_COLOR).multiplyScalar(HDR);
/** the dot of a pin: deeper than the lights, since the bright pin washes its colour out a little */
const PIN_BLUE = '#0a3df2';
let pinTex: THREE.Texture | null = null, haloTex: THREE.Texture | null = null, padTex: THREE.Texture | null = null;
/** a dot with a white rim and a dark edge, like a pin on a map: it stands out on light floors and on dark furniture */
function pinTexture(): THREE.Texture {
  if (pinTex) return pinTex;
  const c = document.createElement('canvas'); c.width = c.height = 96; const g = c.getContext('2d')!;
  g.beginPath(); g.arc(48, 48, 46, 0, Math.PI * 2); g.fillStyle = 'rgba(6, 22, 70, .55)'; g.fill();
  g.beginPath(); g.arc(48, 48, 42, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
  g.beginPath(); g.arc(48, 48, 33, 0, Math.PI * 2); g.fillStyle = PIN_BLUE; g.fill();
  pinTex = new THREE.CanvasTexture(c); pinTex.colorSpace = THREE.SRGBColorSpace; return pinTex;
}
/** a soft frame that fades outwards: the ripple on the floor round a piece */
function haloTexture(): THREE.Texture {
  if (haloTex) return haloTex;
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  g.shadowColor = '#ffffff'; g.shadowBlur = 14; g.strokeStyle = '#ffffff'; g.lineWidth = 7; g.strokeRect(24, 24, 80, 80);
  haloTex = new THREE.CanvasTexture(c); return haloTex;
}
/** the patch of light on the floor under a piece: filled, with a firm edge */
function padTexture(): THREE.Texture {
  if (padTex) return padTex;
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(255, 255, 255, .5)'; g.fillRect(4, 4, 120, 120); g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.strokeRect(4, 4, 120, 120);
  padTex = new THREE.CanvasTexture(c); return padTex;
}

const box = new THREE.BoxGeometry(1, 1, 1), pad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

/**
 * Every copy of one product lit up at once, so they can be counted and found in one look:
 * a blue box round each piece that breathes, a blue patch on the floor under it, a ripple that spreads from the
 * middle of the set outwards, and a pin above each piece that keeps its size on screen and shows through walls.
 * `level` (0 to 1) says how far the rest of the scene should be dimmed.
 */
export class SpotLayer {
  group = new THREE.Group();
  level = 0;
  /** smaller pins on a small screen (set by the engine before `set`) */
  pinScale = 1;
  private spots: Spot[] = [];
  /** how far each piece is from the middle of the set: the ripple reaches it later */
  private far: number[] = [];
  private t = 0;
  private glow: THREE.InstancedMesh | null = null;
  private through: THREE.InstancedMesh | null = null;
  private halo: THREE.InstancedMesh | null = null;
  private base: THREE.InstancedMesh | null = null;
  private pins: THREE.Points | null = null;
  private glowMat = new THREE.MeshBasicMaterial({ color: lit(), transparent: true, opacity: 0.5, depthWrite: false });
  private throughMat = new THREE.MeshBasicMaterial({ color: lit(), transparent: true, opacity: 0.16, depthTest: false, depthWrite: false });
  private haloMat = new THREE.MeshBasicMaterial({ map: haloTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  private baseMat = new THREE.MeshBasicMaterial({ map: padTexture(), color: lit(), transparent: true, depthWrite: false });
  private pinMat = new THREE.PointsMaterial({ map: pinTexture(), color: new THREE.Color(1.4, 1.4, 1.4), size: 18, sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false });

  get count() { return this.spots.length; }

  set(spots: Spot[]) {
    for (const m of [this.glow, this.through, this.halo, this.base]) if (m) { this.group.remove(m); m.dispose(); }
    if (this.pins) { this.group.remove(this.pins); this.pins.geometry.dispose(); }
    this.glow = this.through = this.halo = this.base = null; this.pins = null;
    this.spots = spots;
    const n = spots.length; if (!n) return;
    const cx = spots.reduce((s, p) => s + p.x, 0) / n, cz = spots.reduce((s, p) => s + p.z, 0) / n;
    this.far = spots.map(p => Math.hypot(p.x - cx, p.z - cz));
    this.glow = new THREE.InstancedMesh(box, this.glowMat, n); this.glow.renderOrder = 6;
    this.through = new THREE.InstancedMesh(box, this.throughMat, n); this.through.renderOrder = 7;
    this.halo = new THREE.InstancedMesh(pad, this.haloMat, n); this.halo.renderOrder = 5;
    this.base = new THREE.InstancedMesh(pad, this.baseMat, n); this.base.renderOrder = 4;
    // many copies: smaller pins, so a floor full of chairs is still a floor of single dots
    this.pinMat.size = (n > 150 ? 13 : n > 40 ? 16 : 20) * this.pinScale;
    this.pins = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)), this.pinMat); this.pins.renderOrder = 9;
    for (const m of [this.glow, this.through, this.halo, this.base, this.pins]) { m.frustumCulled = false; this.group.add(m); }
    this.place();
  }

  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private up = new THREE.Vector3(0, 1, 0); private c = new THREE.Color();
  private at = new THREE.Vector3(); private size = new THREE.Vector3();
  private place() {
    const { glow, through, halo, base, pins } = this; if (!glow || !through || !halo || !base || !pins) return;
    const pos = pins.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.spots.forEach((s, i) => {
      // a wave that starts in the middle of the set and travels outwards
      const wave = this.t * 3.2 - this.far[i] * 0.45, breathe = 0.5 + 0.5 * Math.sin(wave), ripple = ((this.t * 0.7 - this.far[i] * 0.06) % 1 + 1) % 1;
      this.q.setFromAxisAngle(this.up, s.r);
      const h = (s.h + 0.05) * (1 + 0.05 * breathe);
      this.m4.compose(this.at.set(s.x, h / 2, s.z), this.q, this.size.set(s.w + 0.07, h, s.d + 0.07));
      glow.setMatrixAt(i, this.m4); through.setMatrixAt(i, this.m4);
      this.m4.compose(this.at.set(s.x, 0.02, s.z), this.q, this.size.set(s.w + 0.32, 1, s.d + 0.32)); base.setMatrixAt(i, this.m4);
      const grow = 0.5 + ripple * 1.1;
      this.m4.compose(this.at.set(s.x, 0.03, s.z), this.q, this.size.set((s.w + grow) * 1.6, 1, (s.d + grow) * 1.6));
      halo.setMatrixAt(i, this.m4); halo.setColorAt(i, this.c.set(SPOT_COLOR).multiplyScalar((1 - ripple) * this.level * HDR));
      pos.setXYZ(i, s.x, s.h + 0.38 + 0.09 * Math.sin(wave), s.z);
    });
    glow.instanceMatrix.needsUpdate = through.instanceMatrix.needsUpdate = halo.instanceMatrix.needsUpdate = base.instanceMatrix.needsUpdate = pos.needsUpdate = true;
    if (halo.instanceColor) halo.instanceColor.needsUpdate = true;
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 3.2);
    this.glowMat.opacity = (0.4 + 0.2 * pulse) * this.level; this.throughMat.opacity = 0.16 * this.level; this.baseMat.opacity = (0.75 + 0.25 * pulse) * this.level; this.pinMat.opacity = this.level;
  }

  /** move the lights on; true while there is something to animate (also while the dimming fades out) */
  tick(dt: number, still = false): boolean {
    const goal = this.spots.length ? 1 : 0, was = this.level;
    if (goal === 0 && was === 0) return false;
    this.level = still ? goal : Math.max(0, Math.min(1, was + (goal ? dt : -dt) / 0.22));
    if (!still) this.t += dt;
    this.place();
    // with motion switched off the lights stand still: one frame is enough
    return still ? was !== this.level : goal === 1 || was > 0;
  }
}
