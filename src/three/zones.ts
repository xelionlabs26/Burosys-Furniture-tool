import * as THREE from 'three';

export type ZoneKind = 'seat' | 'seat-bad' | 'door';
export interface FloorZone { poly: [number, number][]; kind: ZoneKind }

/** diagonal stripes for the clear space at doors, so it reads as "keep clear" and not as a rug */
function stripes(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d')!; g.strokeStyle = '#fff'; g.lineWidth = 7;
  for (const o of [-32, 0, 32]) { g.beginPath(); g.moveTo(o, 32); g.lineTo(o + 32, 0); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

/** Flat areas drawn on the floor while a piece is placed or moved: the space behind seats, the clear space at doors. */
export class ZoneLayer {
  readonly group = new THREE.Group();
  private fills: Record<ZoneKind, THREE.MeshBasicMaterial>;
  private lines: Record<ZoneKind, THREE.LineBasicMaterial>;
  constructor() {
    const fill = (color: string, opacity: number, map?: THREE.Texture) => new THREE.MeshBasicMaterial({ color, opacity, map, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
    const line = (color: string, opacity: number) => new THREE.LineBasicMaterial({ color, opacity, transparent: true, depthWrite: false, depthTest: false });
    this.fills = { seat: fill('#1c1b19', 0.1), 'seat-bad': fill('#d64a35', 0.3), door: fill('#d64a35', 0.3, stripes()) };
    this.lines = { seat: line('#1c1b19', 0.4), 'seat-bad': line('#d64a35', 0.95), door: line('#d64a35', 0.55) };
    this.group.renderOrder = 8;
  }
  set(zones: FloorZone[]) {
    for (const c of [...this.group.children]) { this.group.remove(c); (c as THREE.Mesh).geometry.dispose(); }
    for (const z of zones) {
      const p = z.poly, y = 0.012, pos = new Float32Array(p.flatMap(q => [q[0], y, q[1]]));
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      // stripes keep their size whatever the size of the area: 0.5 m per repeat
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.flatMap(q => [q[0] * 2, q[1] * 2])), 2));
      g.setIndex(p.length === 4 ? [0, 1, 2, 0, 2, 3] : p.slice(1, -1).flatMap((_, i) => [0, i + 1, i + 2]));
      const m = new THREE.Mesh(g, this.fills[z.kind]); m.renderOrder = 8; this.group.add(m);
      const l = new THREE.LineLoop(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos.slice(), 3)), this.lines[z.kind]); l.renderOrder = 9; this.group.add(l);
    }
  }
  dispose() { this.set([]); for (const m of [...Object.values(this.fills), ...Object.values(this.lines)]) { (m as THREE.MeshBasicMaterial).map?.dispose(); m.dispose(); } }
}
