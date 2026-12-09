import { create } from 'zustand';
import { PRODUCT } from '../catalog/products.ts';
import { STYLE, applyStyle, finishAt } from '../catalog/styles.ts';
import { blockedBy, freeSpotNear, type World } from '../model/placement.ts';
import { explain, newRuleBreaks } from '../model/rules.ts';
import { samplePlan } from '../model/planTools.ts';
import { pointsInRooms, type PointSpot } from '../model/points.ts';
import { ROOM_TYPES, uid, type Design, type DrawingBoq, type DrawnChoice, type GlassFilm, type Item, type Plan, type Profile, type WallKind, type WallMode } from '../model/types.ts';
import { deriveWalls, orphanPartitions, roomAt, withWallKind, withoutWall, type WallSeg } from '../model/walls.ts';
import { TOUCH } from '../device.ts';
import { cleanDesign, cleanProfile } from './clean.ts';
import { swapAll, swapDrawn } from './drawn.ts';

export interface Background { url: string; wPx: number; hPx: number; mPerPx: number; name: string; scaleKnown: boolean }
export type Stage = 'start' | 'plan' | 'studio';

const KEY = 'burosys.planner.v1';
/** the visitor's answers about their team: kept apart from the design, so they outlive "start over" */
const PROFILE_KEY = 'burosys.planner.profile';
const emptyDesign = (): Design => ({ plan: { height: 2.9, rooms: [], openings: [] }, items: [], floors: {}, wallFinish: 'paint-white', light: 'morning' });

const wallCache = new WeakMap<Plan, WallSeg[]>();
export function wallsOf(plan: Plan): WallSeg[] { let w = wallCache.get(plan); if (!w) { w = deriveWalls(plan); wallCache.set(plan, w); } return w; }
export const fp = (sku: string) => PRODUCT[sku];
/** the design as the placement code sees it; `rules` says whether the planning rules apply (the setting, unless given) */
export const worldOf = (d: Design, rules: boolean = useStore.getState().rules): World => ({ plan: d.plan, walls: wallsOf(d.plan), items: d.items, fp, rules });

interface State {
  stage: Stage;
  design: Design;
  bg: Background | null;
  planNote: string | null;
  sel: string | null;
  selRoom: string | null;
  /** the selected wall (a `WallSeg.id`) and cable point */
  selWall: string | null;
  selPoint: string | null;
  placing: string | null;
  /** the cable-point tool is on: a click drops a point */
  placingPoint: boolean;
  wallMode: WallMode;
  snap: boolean;
  /** planning rules on: clearances behind seats, between back-to-back rows and at doors are kept */
  rules: boolean;
  /** the cable runs from the red points to the desks are shown (also while a point is placed or selected) */
  cables: boolean;
  chairSku: string;
  toast: { text: string; n: number } | null;
  past: string[];
  future: string[];

  setStage(s: Stage): void;
  say(text: string): void;
  /** `items`: furniture read from the customer's CAD layout, already on the plan */
  startPlan(plan: Plan, bg: Background | null, note: string | null, items?: Item[], boq?: DrawingBoq): void;
  scaleItems(f: number): void;
  loadSample(): void;
  /** note what the visitor told us about their team (never an undo step) */
  setProfile(patch: Partial<Profile>): void;
  /** put the whole office in a look: floors, wall paint and furniture finishes */
  chooseStyle(id: string): void;
  /** open a design saved with a quotation (the QR code on the PDF); false when it cannot be used */
  openSaved(design: unknown): boolean;
  setPlan(plan: Plan, history?: boolean): void;
  setBg(bg: Background | null): void;
  enterStudio(): void;
  reset(): void;

  select(id: string | null): void;
  selectRoom(id: string | null): void;
  selectWall(id: string | null): void;
  selectPoint(id: string | null): void;
  setPlacing(sku: string | null): void;
  setPlacingPoint(on: boolean): void;
  /** build a wall as a glass or gypsum partition, or back as a plain wall (null) */
  setWallKind(segId: string, kind: WallKind | null, film?: GlassFilm, top?: number | null): void;
  /** take one wall away (open-plan), with its doors, windows and partition; undo brings it back */
  removeWall(segId: string): void;
  addPoint(p: PointSpot): string;
  movePoint(id: string, p: PointSpot): void;
  removePoint(id: string): void;
  setWallMode(m: WallMode): void;
  toggleSnap(): void;
  toggleRules(): void;
  toggleCables(): void;
  /** hide one layout-check entry for good (or bring them all back) */
  ignoreCheck(key: string | null): void;

  checkpoint(): void;
  addItem(sku: string, x: number, z: number, r: number): string;
  /** the review panel: furnish one drawn piece another way, or every one that can be, in one undo step */
  furnishDrawn(src: string | string[], choice: DrawnChoice): void;
  furnishAllDrawn(choice: Exclude<DrawnChoice, 'removed'>): void;
  moveItem(id: string, x: number, z: number, r: number): void;
  rotateItem(id: string, dr: number): void;
  removeItem(id: string): void;
  duplicateItem(id: string): void;
  addChairs(id: string, chairSku?: string): void;
  setFinish(id: string, role: string, finish: string, all?: boolean): void;
  setFloor(roomId: string, finish: string, all?: boolean): void;
  setWallFinish(finish: string): void;
  setLight(l: Design['light']): void;
  clearItems(): void;
  undo(): void;
  redo(): void;
}

/** a design that was stored (in this browser, or with a quotation), made safe and ready to use; null when it has no rooms */
const revive = (d: unknown): Design | null => cleanDesign(d);
function load(): { design: Design; stage: Stage } | null {
  try {
    const design = revive(JSON.parse(localStorage.getItem(KEY) || 'null')?.design);
    if (design) return { design, stage: 'studio' };
  } catch { /* unreadable autosave: start fresh */ }
  return null;
}
const saved = typeof localStorage !== 'undefined' ? load() : null;
function loadProfile(): Profile | undefined {
  try { return cleanProfile(JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(PROFILE_KEY)) || 'null')); } catch { return undefined; }
}
/** a design with the answers given so far; its floors, paint and pieces are put in the chosen look, if there is one */
const withProfile = (d: Design, profile: Profile | undefined): Design => { const out = profile ? { ...d, profile } : d; return profile?.style && STYLE[profile.style] ? applyStyle(out, profile.style) : out; };

/** nothing selected and no tool in hand */
const NONE = { sel: null, selRoom: null, selWall: null, selPoint: null, placing: null, placingPoint: false } as const;

export const useStore = create<State>((set, get) => {
  const save = () => { try { const { design, stage } = get(); if (stage === 'studio') localStorage.setItem(KEY, JSON.stringify({ design })); } catch { /* storage full or blocked */ } };
  const saveProfile = () => { try { const p = get().design.profile; if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch { /* storage full or blocked */ } };
  /** an earlier state of the design, with the answers about the team as they are now: undo never takes an answer back */
  const earlier = (json: string): Design => { const d = JSON.parse(json) as Design, now = get().design.profile; return now ? { ...d, profile: { ...now, style: d.profile?.style } } : d; };
  /** apply a change to the design; `history` records an undo step first */
  const edit = (fn: (d: Design) => Design, history = true) => {
    set(s => ({ design: fn(s.design), past: history ? [...s.past.slice(-79), JSON.stringify(s.design)] : s.past, future: history ? [] : s.future }));
    save();
  };
  /** a floor for every room: the one it has, else the look's floor for that kind of room, else the usual one */
  const defaultsFor = (plan: Plan, floors: Record<string, string>, style: string | undefined = get().design.profile?.style) =>
    Object.fromEntries(plan.rooms.map(r => [r.id, floors[r.id] ?? (style ? STYLE[style]?.floors[r.type] : undefined) ?? ROOM_TYPES[r.type].floor]));

  return {
    stage: saved ? saved.stage : 'start',
    design: saved ? saved.design : { ...emptyDesign(), profile: loadProfile() },
    bg: null, planNote: null, sel: null, selRoom: null, selWall: null, selPoint: null, placing: null, placingPoint: false, wallMode: 'cut', snap: true, rules: true, cables: false, chairSku: 'echo', toast: null, past: [], future: [],

    setStage: stage => { set({ stage, ...NONE }); save(); },
    say: text => set(s => ({ toast: { text, n: (s.toast?.n ?? 0) + 1 } })),
    startPlan: (plan, bg, note, items = [], boq) => set({ design: withProfile({ ...emptyDesign(), plan, items, floors: defaultsFor(plan, {}), ...(boq ? { boq } : {}) }, get().design.profile), bg, planNote: note, stage: 'plan', past: [], future: [], ...NONE }),
    scaleItems: f => set(s => ({ design: { ...s.design, items: s.design.items.map(i => ({ ...i, x: i.x * f, z: i.z * f })), ...(s.design.points ? { points: s.design.points.map(p => ({ ...p, x: p.x * f, z: p.z * f })) } : {}),
      ...(s.design.boq ? { boq: { ...s.design.boq, lines: s.design.boq.lines.map(l => l.at ? { ...l, at: l.at.map(([x, z]) => [x * f, z * f] as [number, number]) } : l) } } : {}) } })),
    loadSample: () => { const plan = samplePlan(); set({ design: withProfile({ ...emptyDesign(), plan, floors: defaultsFor(plan, {}) }, get().design.profile), bg: null, planNote: null, stage: 'studio', past: [], future: [], ...NONE }); save(); },
    setProfile: patch => { edit(d => ({ ...d, profile: { ...d.profile, ...patch } }), false); saveProfile(); },
    chooseStyle: id => {
      const s = STYLE[id]; if (!s) return;
      // before there is a plan the look is only noted; the plan opens in it
      if (!get().design.plan.rooms.length) { get().setProfile({ style: id }); return; }
      edit(d => applyStyle(d, id)); saveProfile(); get().say(`Your office is now in the ${s.name} look. Undo brings the old colours back.`);
    },
    openSaved: given => {
      const d = revive(given); if (!d) return false;
      set({ design: { ...emptyDesign(), ...d, floors: defaultsFor(d.plan, d.floors ?? {}, d.profile?.style), profile: { ...get().design.profile, ...d.profile, style: d.profile?.style } }, bg: null, planNote: null, stage: 'studio', past: [], future: [], ...NONE }); save();
      return true;
    },
    setPlan: (plan, history = true) => edit(d => ({ ...d, plan, floors: defaultsFor(plan, d.floors) }), history),
    setBg: bg => set({ bg }),
    enterStudio: () => {
      // furniture left outside every room after the plan changed is removed
      // so are cable points, and partitions whose wall is gone
      edit(d => {
        const lost = new Set(orphanPartitions(d.plan).map(p => p.id)), plan = lost.size ? { ...d.plan, partitions: d.plan.partitions!.filter(p => !lost.has(p.id)) } : d.plan;
        return { ...d, plan, floors: defaultsFor(plan, d.floors), items: d.items.filter(i => roomAt(plan.rooms, i.x, i.z)), ...(d.points ? { points: pointsInRooms(d.points, plan.rooms) } : {}) };
      }, false);
      set({ stage: 'studio', ...NONE }); save();
    },
    reset: () => {
      try { localStorage.removeItem(KEY); } catch { /* ignore */ }
      set({ stage: 'start', design: { ...emptyDesign(), profile: get().design.profile }, bg: null, planNote: null, ...NONE, past: [], future: [] });
      // a tab left open keeps running the version it loaded; starting over is the moment to pick up the current one
      if (typeof location !== 'undefined') location.reload();
    },

    select: id => set({ ...NONE, sel: id, placing: id ? null : get().placing, placingPoint: id ? false : get().placingPoint }),
    selectRoom: id => set({ ...NONE, selRoom: id, placing: get().placing, placingPoint: get().placingPoint }),
    selectWall: id => set({ ...NONE, selWall: id }),
    selectPoint: id => set({ ...NONE, selPoint: id }),
    setPlacingPoint: on => { set({ ...NONE, placingPoint: on }); if (on) get().say(TOUCH ? 'Tap the floor for a floor box, or near a wall for a wall point. Tap Cable point again to finish.' : 'Click the floor for a floor box, or close to a wall for a wall point. Esc finishes.'); },
    setWallKind: (segId, kind, film, top) => {
      const seg = wallsOf(get().design.plan).find(w => w.id === segId); if (!seg) return;
      edit(d => ({ ...d, plan: withWallKind(d.plan, seg, kind, film, top) }));
    },
    removeWall: segId => {
      const seg = wallsOf(get().design.plan).find(w => w.id === segId); if (!seg) return;
      edit(d => ({ ...d, plan: withoutWall(d.plan, seg) }));
      set({ selWall: null }); get().say('Wall removed. Undo brings it back.');
    },
    addPoint: p => { const id = uid('c'); edit(d => ({ ...d, points: [...(d.points ?? []), { id, ...p }] })); return id; },
    movePoint: (id, p) => edit(d => ({ ...d, points: (d.points ?? []).map(q => q.id === id ? { id, ...p } : q) }), false),
    removePoint: id => { edit(d => ({ ...d, points: (d.points ?? []).filter(q => q.id !== id) })); if (get().selPoint === id) set({ selPoint: null }); },
    setPlacing: sku => { set({ ...NONE, placing: sku }); if (sku && PRODUCT[sku].tuck) set({ chairSku: sku }); },
    setWallMode: wallMode => set({ wallMode }),
    toggleSnap: () => set(s => ({ snap: !s.snap })),
    toggleCables: () => set(s => ({ cables: !s.cables })),
    toggleRules: () => { set(s => ({ rules: !s.rules })); get().say(get().rules ? 'Planning rules on' : 'Planning rules off: pieces can go anywhere'); },
    ignoreCheck: key => edit(d => ({ ...d, ignoredChecks: key ? [...new Set([...(d.ignoredChecks ?? []), key])] : [] }), false),

    checkpoint: () => set(s => ({ past: [...s.past.slice(-79), JSON.stringify(s.design)], future: [] })),
    furnishDrawn: (src, choice) => {
      let d: Design | null = get().design;
      for (const s of typeof src === 'string' ? [src] : src) d = d && swapDrawn(d, s, choice);
      if (!d) return;
      edit(() => d); const sel = get().sel; if (sel && !d.items.some(i => i.id === sel)) set({ sel: null });
    },
    furnishAllDrawn: choice => {
      const d = swapAll(get().design, choice); if (d === get().design) return;
      edit(() => d); const sel = get().sel; if (sel && !d.items.some(i => i.id === sel)) set({ sel: null });
    },
    addItem: (sku, x, z, r) => { const id = uid('f'); edit(d => ({ ...d, items: [...d.items, { id, sku, x, z, r, fin: finishAt(d, PRODUCT[sku], x, z) }] })); return id; },
    moveItem: (id, x, z, r) => edit(d => ({ ...d, items: d.items.map(i => i.id === id ? { ...i, x, z, r } : i) }), false),
    rotateItem: (id, dr) => {
      const d = get().design, it = d.items.find(i => i.id === id); if (!it) return;
      const r = Math.atan2(Math.sin(it.r + dr), Math.cos(it.r + dr));
      const w = worldOf(d), why = blockedBy(w, it, it.x, it.z, r);
      if (why) { const v = why === 'rule' ? newRuleBreaks(w, it, it.x, it.z, r)[0] : null; get().say(v ? `Turning it here breaks a planning rule. ${explain(v)}` : 'No room to turn it here'); return; }
      edit(dd => ({ ...dd, items: dd.items.map(i => i.id === id ? { ...i, r } : i) }));
    },
    removeItem: id => { edit(d => ({ ...d, items: d.items.filter(i => i.id !== id) })); if (get().sel === id) set({ sel: null }); },
    duplicateItem: id => {
      const d = get().design, it = d.items.find(i => i.id === id); if (!it) return;
      const p = PRODUCT[it.sku], c = Math.cos(it.r), s = Math.sin(it.r), step = p.w + (p.tuck ? 0.08 : 0);
      const along = (k: number): [number, number] => [c * step * k, -s * step * k], across = (k: number): [number, number] => [s * (p.d + 0.05) * k, c * (p.d + 0.05) * k];
      const copy = { id: uid('f'), sku: it.sku };
      const spot = freeSpotNear(worldOf(d), copy, it.x, it.z, it.r, [along(1), along(-1), across(1), across(-1)]);
      if (!spot) { get().say('No free space for a copy'); return; }
      edit(dd => ({ ...dd, items: [...dd.items, { ...it, ...copy, ...spot, fin: { ...it.fin } }] })); set({ sel: copy.id });
    },
    addChairs: (id, chairSku) => {
      const d = get().design, it = d.items.find(i => i.id === id); if (!it) return;
      const p = PRODUCT[it.sku], chair = PRODUCT[chairSku ?? get().chairSku] ?? PRODUCT['echo']; if (!p.slots) return;
      const c = Math.cos(it.r), s = Math.sin(it.r), added: Item[] = [];
      for (const [lx, lz, lr] of p.slots) {
        const x = it.x + c * lx + s * lz, z = it.z - s * lx + c * lz, r = it.r + lr;
        const cand = { id: uid('f'), sku: chair.sku };
        if (blockedBy({ ...worldOf(d), items: [...d.items, ...added] }, cand, x, z, r)) continue;
        added.push({ ...cand, x, z, r, fin: finishAt(d, chair, x, z) });
      }
      if (!added.length) { get().say('No free seats around this piece'); return; }
      edit(dd => ({ ...dd, items: [...dd.items, ...added] }));
      get().say(`${added.length} × ${chair.name} added`);
    },
    setFinish: (id, role, finish, all) => edit(d => { const src = d.items.find(i => i.id === id); return { ...d, items: d.items.map(i => (i.id === id || (all && src && i.sku === src.sku)) ? { ...i, fin: { ...i.fin, [role]: finish } } : i) }; }),
    setFloor: (roomId, finish, all) => edit(d => ({ ...d, floors: all ? Object.fromEntries(d.plan.rooms.map(r => [r.id, finish])) : { ...d.floors, [roomId]: finish } })),
    setWallFinish: wallFinish => edit(d => ({ ...d, wallFinish })),
    setLight: light => edit(d => ({ ...d, light }), false),
    clearItems: () => { edit(d => ({ ...d, items: [] })); set({ sel: null }); },
    undo: () => { const { past, design, future } = get(); if (!past.length) return; set({ design: earlier(past[past.length - 1]), past: past.slice(0, -1), future: [JSON.stringify(design), ...future], sel: null, selPoint: null }); save(); },
    redo: () => { const { past, design, future } = get(); if (!future.length) return; set({ design: earlier(future[0]), future: future.slice(1), past: [...past, JSON.stringify(design)], sel: null, selPoint: null }); save(); },
  };
});
