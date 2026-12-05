import type { CablePoint, Room } from './types.ts';
import { roomAt, type WallSeg } from './walls.ts';

/** how close to a wall a cable point is taken to be on it */
export const WALL_REACH = 0.3;
/** height of a wall point's plate above the floor */
export const RISER_Y = 0.3;

export type PointSpot = Pick<CablePoint, 'x' | 'z' | 'wall' | 'r'>;

/**
 * Where a cable point lands for a pointer position: on the face of a nearby wall (a riser),
 * otherwise on the floor on the 5 cm grid. Null outside every room.
 */
export function pointSpot(walls: WallSeg[], rooms: Room[], x: number, z: number): PointSpot | null {
  let best: (PointSpot & { d: number }) | null = null;
  for (const s of walls) {
    if (s.kind === 'glass') continue;   // nothing is fixed to a glass partition
    const along = s.hz ? x : z, across = s.hz ? z : x;
    if (along < s.a0 + 0.05 || along > s.a1 - 0.05 || s.ops.some(o => o.kind !== 'window' && along > o.s - 0.05 && along < o.s + o.w + 0.05)) continue;   // under a window is fine: the plate sits below the sill
    for (const sign of [1, -1]) {
      if (!s.rooms[sign > 0 ? 0 : 1]) continue;
      const face = s.c + (sign * s.t) / 2, d = (across - face) * sign;
      // on this side of the wall, or just inside its thickness
      if (d < -s.t / 2 - 0.01 || d > WALL_REACH || (best && Math.abs(d) >= best.d)) continue;
      const u = Math.round(along * 20) / 20;
      best = { d: Math.abs(d), wall: true, x: s.hz ? u : face, z: s.hz ? face : u, r: s.hz ? (sign > 0 ? 0 : Math.PI) : (sign > 0 ? Math.PI / 2 : -Math.PI / 2) };
    }
  }
  if (best) return { x: best.x, z: best.z, wall: true, r: best.r };
  const fx = Math.round(x * 20) / 20, fz = Math.round(z * 20) / 20;
  return roomAt(rooms, fx, fz) ? { x: fx, z: fz } : null;
}

/** points that are still inside a room, after the plan changed */
export const pointsInRooms = (points: CablePoint[] | undefined, rooms: Room[]): CablePoint[] =>
  (points ?? []).filter(p => roomAt(rooms, p.x + (p.wall ? Math.sin(p.r ?? 0) * 0.02 : 0), p.z + (p.wall ? Math.cos(p.r ?? 0) * 0.02 : 0)));
