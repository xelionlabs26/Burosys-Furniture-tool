import * as THREE from 'three';
import type { Column, Item, Plan, Room } from '../model/types.ts';
import { columnsOf, roomAt, type WallSeg } from '../model/walls.ts';

/**
 * An automatic walkthrough of a plan, at eye height, played live in the 3D view.
 *
 * It starts inside the entrance (or in the largest room when no entrance is drawn), walks from room to
 * room through the doors and open boundaries between them, and stops in each room to look around.
 * Rooms that no door reaches are visited after a short fade. Nothing is rendered ahead of time: the
 * camera simply follows the planned path.
 */
export const EYE = 1.55;
const SPEED = 1.15;          // metres per second, a slow walk
const LOOK = 3.4;            // seconds spent looking round each room
const CUT = 1.1;             // seconds for a fade between rooms that no door joins

export type Leg =
  | { kind: 'move'; curve: THREE.CatmullRomCurve3; len: number; dur: number; room: string; next: string }
  | { kind: 'look'; at: THREE.Vector3; yaw0: number; yaw1: number; dur: number; room: string }
  | { kind: 'cut'; to: THREE.Vector3; yaw: number; dur: number; room: string };

export interface Tour { legs: Leg[]; total: number; start: THREE.Vector3; yaw: number; rooms: number }

interface Link { a: string; b: string; p: [number, number]; n: [number, number]; w: number }

type Footprint = (sku: string) => { w: number; d: number; h: number } | undefined;

/** heading of a direction in the floor plane: 0 looks along +z, π/2 along +x */
export const yawOf = (dx: number, dz: number) => Math.atan2(dx, dz);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** the walk keeps this far from a column's corners */
const COLUMN_CLEAR = 0.4;

/**
 * A walk in straight stretches, led round the building's columns: where a stretch would pass through
 * one, or brush it, a point is added beside the column, on the side the walk is already nearer to
 * (the other side when that one is not in a room). The curve through the points then bends round it.
 */
export function roundPillars(pts: THREE.Vector3[], cols: Column[], rooms: Room[]): THREE.Vector3[] {
  if (!cols.length || pts.length < 2) return pts;
  const out: THREE.Vector3[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz), add: { t: number; p: THREE.Vector3 }[] = [];
    if (len > 0.3) for (const c of cols) {
      const t = ((c.x - a.x) * dx + (c.z - a.z) * dz) / (len * len);
      if (t <= 0 || t >= 1) continue;
      const px = a.x + dx * t, pz = a.z + dz * t, r = Math.hypot(c.w, c.d) / 2 + COLUMN_CLEAR;
      // only when the walk comes inside the column's outline, grown by the room a person needs
      if (Math.abs(px - c.x) >= c.w / 2 + COLUMN_CLEAR || Math.abs(pz - c.z) >= c.d / 2 + COLUMN_CLEAR) continue;
      // step aside, at right angles to the walk, away from the column's middle
      const nx = -dz / len, nz = dx / len, side = (px - c.x) * nx + (pz - c.z) * nz >= 0 ? 1 : -1;
      for (const k of [side, -side]) {
        const x = c.x + nx * r * k, z = c.z + nz * r * k;
        if (!roomAt(rooms, x, z) || cols.some(o => o !== c && Math.abs(x - o.x) < o.w / 2 + 0.2 && Math.abs(z - o.z) < o.d / 2 + 0.2)) continue;
        add.push({ t, p: new THREE.Vector3(x, a.y, z) }); break;
      }
    }
    out.push(...add.sort((p, q) => p.t - q.t).map(w => w.p), b);
  }
  return out;
}

/** A clear spot to stand in a room: away from walls, columns and furniture, not far from the middle. */
function standPoint(room: Room, items: Item[], fp: Footprint, rooms: Room[], cols: Column[]): [number, number] {
  const q = room.rects.reduce((a, c) => ((c[2] - c[0]) * (c[3] - c[1]) > (a[2] - a[0]) * (a[3] - a[1]) ? c : a));
  const cx = (q[0] + q[2]) / 2, cz = (q[1] + q[3]) / 2;
  const obstacles = items.map(it => { const f = fp(it.sku); return f ? { x: it.x, z: it.z, r: Math.hypot(f.w, f.d) / 2 * 0.85, tall: f.h > 1.3 } : null }).filter(Boolean) as { x: number; z: number; r: number; tall: boolean }[];
  // a column is in the way like a tall piece: nobody stands in one, or with one right in front of them
  for (const c of cols) obstacles.push({ x: c.x, z: c.z, r: Math.hypot(c.w, c.d) / 2, tall: true });
  let best: [number, number] = [cx, cz], bestScore = -Infinity;
  const inset = Math.min(0.6, (q[2] - q[0]) / 3, (q[3] - q[1]) / 3), step = 0.25;
  // never in a column or hard against one, unless the room has no other spot
  for (const keepOff of [COLUMN_CLEAR, -1]) if (bestScore === -Infinity) for (let x = q[0] + inset; x <= q[2] - inset + 1e-6; x += step) for (let z = q[1] + inset; z <= q[3] - inset + 1e-6; z += step) {
    if (roomAt(rooms, x, z)?.id !== room.id) continue;
    if (keepOff > 0 && cols.some(c => Math.abs(x - c.x) < c.w / 2 + keepOff && Math.abs(z - c.z) < c.d / 2 + keepOff)) continue;
    let clear = Math.min(x - q[0], q[2] - x, z - q[1], q[3] - z);
    for (const o of obstacles) clear = Math.min(clear, Math.hypot(x - o.x, z - o.z) - o.r - (o.tall ? 0.4 : 0));
    const score = Math.min(clear, 1.6) - 0.18 * Math.hypot(x - cx, z - cz);
    if (score > bestScore) { bestScore = score; best = [x, z]; }
  }
  return best;
}

/** Plan a walkthrough of the whole plan. Returns null when there is nothing to walk through. */
export function planTour(plan: Plan, walls: WallSeg[], items: Item[], fp: Footprint): Tour | null {
  const rooms = plan.rooms.filter(r => r.rects.length);
  if (!rooms.length) return null;
  const byId = new Map(rooms.map(r => [r.id, r]));

  // doors and open boundaries between two rooms; doors in outer walls are entrance candidates
  const links: Link[] = [], entrances: { room: string; p: [number, number]; inward: [number, number]; w: number }[] = [];
  for (const s of walls) for (const o of s.ops) {
    if (o.kind !== 'door' && o.kind !== 'glassdoor' && o.kind !== 'open') continue;
    const along = o.s + o.w / 2, p: [number, number] = s.hz ? [along, s.c] : [s.c, along], n: [number, number] = s.hz ? [0, 1] : [1, 0];
    const [plus, minus] = s.rooms;
    if (plus && minus) links.push({ a: plus, b: minus, p, n, w: o.w });
    else if (o.kind !== 'open') { const room = plus ?? minus!, sign = plus ? 1 : -1; entrances.push({ room, p, inward: [n[0] * sign, n[1] * sign], w: o.w }); }
  }
  const nbrs = new Map<string, Link[]>();
  for (const l of links) for (const id of [l.a, l.b]) { const list = nbrs.get(id) ?? []; if (!list.some(x => (x.a === l.a && x.b === l.b) || (x.a === l.b && x.b === l.a))) list.push(l); nbrs.set(id, list); }

  const cols = columnsOf(plan);
  const stand = new Map(rooms.map(r => [r.id, standPoint(r, items, fp, rooms, cols)]));
  const area = (r: Room) => r.rects.reduce((s, q) => s + (q[2] - q[0]) * (q[3] - q[1]), 0);
  const entrance = entrances.sort((a, b) => (byId.get(b.room)!.type === 'reception' ? 1 : 0) - (byId.get(a.room)!.type === 'reception' ? 1 : 0) || b.w - a.w)[0];

  // a point a little way into room `id` from a link
  const side = (l: Link, id: string, k = 0.75): [number, number] => { const s = id === l.a ? 1 : -1; return [l.p[0] + l.n[0] * k * s, l.p[1] + l.n[1] * k * s]; };
  const v = (p: [number, number]) => new THREE.Vector3(p[0], EYE, p[1]);

  const legs: Leg[] = [];
  const visited = new Set<string>();
  let path: THREE.Vector3[] = [], pathRoom = '';
  const name = (id: string) => byId.get(id)?.name ?? '';
  const flush = (next: string) => {
    const pts = path.filter((p, i) => i === 0 || p.distanceTo(path[i - 1]) > 0.05);
    if (pts.length >= 2) {
      const curve = new THREE.CatmullRomCurve3(roundPillars(pts, cols, rooms), false, 'centripetal'), len = curve.getLength();
      legs.push({ kind: 'move', curve, len, dur: len / SPEED, room: name(pathRoom), next: name(next) });
    }
    path = pts.length ? [pts[pts.length - 1]] : [];
  };
  const headingAt = (from: THREE.Vector3, to: THREE.Vector3) => yawOf(to.x - from.x, to.z - from.z);
  const look = (id: string, nextDir: number | null) => {
    const at = path[path.length - 1].clone(), prev = legs[legs.length - 1];
    const arrive = prev?.kind === 'move' ? (() => { const t = prev.curve.getTangentAt(1); return yawOf(t.x, t.z); })() : prev?.kind === 'look' ? prev.yaw1 : prev?.kind === 'cut' ? prev.yaw : 0;
    legs.push({ kind: 'look', at, yaw0: arrive, yaw1: nextDir ?? arrive + Math.PI * 0.9, dur: LOOK, room: name(id) });
  };

  // depth-first through the rooms; the walk ends at the last new room instead of walking back
  type Step = { from: string; to: string; link: Link; fresh: boolean };
  const dfs = (id: string, out: Step[]) => {
    visited.add(id);
    const list = (nbrs.get(id) ?? []).slice().sort((a, b) => { const sp = stand.get(id)!; return Math.hypot(a.p[0] - sp[0], a.p[1] - sp[1]) - Math.hypot(b.p[0] - sp[0], b.p[1] - sp[1]); });
    for (const l of list) {
      const other = l.a === id ? l.b : l.a;
      if (visited.has(other)) continue;
      out.push({ from: id, to: other, link: l, fresh: true });
      dfs(other, out);
      out.push({ from: other, to: id, link: l, fresh: false });
    }
  };

  let first = true, startPos = new THREE.Vector3(), startYaw = 0;
  while (visited.size < rooms.length) {
    // where this part of the tour begins
    let root: string;
    if (first && entrance && byId.has(entrance.room)) root = entrance.room;
    else root = rooms.filter(r => !visited.has(r.id)).sort((a, b) => (b.type === 'reception' ? 1 : 0) - (a.type === 'reception' ? 1 : 0) || area(b) - area(a))[0].id;
    const sp = stand.get(root)!;
    if (first) {
      if (entrance && entrance.room === root) {
        const inside: [number, number] = [entrance.p[0] + entrance.inward[0] * 0.9, entrance.p[1] + entrance.inward[1] * 0.9];
        startPos = v(inside); startYaw = yawOf(entrance.inward[0], entrance.inward[1]);
        path = [startPos.clone(), v(sp)];
      } else { startPos = v(sp); startYaw = 0; path = [startPos.clone()]; }
      first = false;
    } else {
      flush(root);
      const to = v(sp);
      legs.push({ kind: 'cut', to, yaw: legs.length && legs[legs.length - 1].kind === 'look' ? (legs[legs.length - 1] as { yaw1: number }).yaw1 : 0, dur: CUT, room: name(root) });
      path = [to];
    }
    pathRoom = root;

    const steps: Step[] = [];
    dfs(root, steps);
    while (steps.length && !steps[steps.length - 1].fresh) steps.pop();   // no walking back at the end

    // the first room: look round before leaving
    const firstStep = steps[0];
    flush(root);
    look(root, firstStep ? headingAt(v(sp), v(side(firstStep.link, root))) : null);

    for (let i = 0; i < steps.length; i++) {
      const st = steps[i], l = st.link;
      path.push(v(side(l, st.from)), v(l.p), v(side(l, st.to)), v(stand.get(st.to)!));
      pathRoom = st.from;
      if (st.fresh) {
        flush(st.to); pathRoom = st.to;
        const nx = steps[i + 1];
        look(st.to, nx ? headingAt(v(stand.get(st.to)!), v(side(nx.link, st.to))) : null);
      }
    }
  }
  flush(pathRoom);
  if (!legs.length) return null;
  // the look at the very end turns slowly instead of sweeping back
  const last = legs[legs.length - 1]; if (last.kind === 'look') { last.yaw1 = last.yaw0 + Math.PI * 0.75; last.dur = LOOK * 1.3; }
  return { legs, total: legs.reduce((s, l) => s + l.dur, 0), start: startPos, yaw: startYaw, rooms: visited.size };
}

/** Camera pose at `time` seconds into a tour. `yaw` is the heading to look along. */
export function poseAt(tour: Tour, time: number): { pos: THREE.Vector3; yaw: number; fade: number; room: string; leg: number } {
  let t = Math.max(0, Math.min(time, tour.total)), i = 0;
  for (; i < tour.legs.length - 1 && t > tour.legs[i].dur; i++) t -= tour.legs[i].dur;
  const leg = tour.legs[i], k = Math.min(1, t / Math.max(leg.dur, 1e-6)), ease = k * k * (3 - 2 * k);
  if (leg.kind === 'move') {
    const u = Math.min(1, t * SPEED / leg.len), pos = leg.curve.getPointAt(u);
    // look ahead along the path, so the camera turns into corners before reaching them
    // past the end of the leg, keep looking along the direction it finishes in
    const want = u * leg.len + 1.6, tan = leg.curve.getTangentAt(1);
    const a = want <= leg.len ? leg.curve.getPointAt(want / leg.len) : leg.curve.getPointAt(1).addScaledVector(tan, want - leg.len);
    const dx = a.x - pos.x, dz = a.z - pos.z;
    return { pos, yaw: Math.hypot(dx, dz) > 1e-3 ? yawOf(dx, dz) : yawOf(tan.x, tan.z), fade: 0, room: u < 0.55 ? leg.room : leg.next, leg: i };
  }
  if (leg.kind === 'look') {
    const span = wrap(leg.yaw1 - leg.yaw0);
    // turn towards the way out, with a wider sweep across the room on the way
    return { pos: leg.at, yaw: leg.yaw0 + span * ease + Math.sin(Math.PI * k) * 0.95, fade: 0, room: leg.room, leg: i };
  }
  // fade out, jump, fade in
  const prev = tour.legs[i - 1], from = prev ? poseAt(tour, tour.legs.slice(0, i).reduce((s, l) => s + l.dur, 0) - 1e-3) : null;
  const fade = k < 0.5 ? k * 2 : (1 - k) * 2;
  return k < 0.5 && from ? { ...from, fade, leg: i } : { pos: leg.to, yaw: leg.yaw, fade, room: leg.room, leg: i };
}
