import { create } from 'zustand';
import { PRODUCT } from '../catalog/products.ts';
import { STYLE, applyStyle, finishAt } from '../catalog/styles.ts';
import { blockedBy, freeSpotNear, inColumn, type World } from '../model/placement.ts';
import { explain, newRuleBreaks } from '../model/rules.ts';
import { samplePlan } from '../model/planTools.ts';
import { ROOM_TYPES, uid, type Design, type DrawingBoq, type DrawnChoice, type GlassFilm, type Item, type NextStep, type Plan, type Profile, type WallKind, type WallMode } from '../model/types.ts';
import { deriveWalls, orphanPartitions, roomAt, withWallKind, withoutWall, type WallSeg } from '../model/walls.ts';
import { TOUCH } from '../device.ts';
import { cleanDesign, cleanProfile } from './clean.ts';
import { swapAll, swapDrawn } from './drawn.ts';
import { furnishAgain } from './furnish.ts';
import { swapEvery, swapPiece } from './swap.ts';

export interface Background { url: string; wPx: number; hPx: number; mPerPx: number; name: string; scaleKnown: boolean }
export type Stage = 'start' | 'plan' | 'studio';
/** what was read from a CAD file that opened straight in 3D: the note on the view. `check`: pieces with no clear place where they are drawn */
export interface Read { rooms: number; doors: number; pieces: number; check: number }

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
  /** the note about the CAD file just opened, until it is closed or the floor plan is looked at */
  read: Read | null;
  sel: string | null;
  selRoom: string | null;
  /** the selected wall (a `WallSeg.id`) */
  selWall: string | null;
  placing: string | null;
  wallMode: WallMode;
  snap: boolean;
  /** planning rules on: clearances behind seats, between back-to-back rows and at doors are kept */
  rules: boolean;
  /** the cable runs from the floor boxes to the desks are shown */
  cables: boolean;
  /** the product whose every copy is lit up in 3D (from the Pieces list), or null */
  spot: string | null;
  chairSku: string;
  toast: { text: string; n: number } | null;
  past: string[];
  future: string[];

  setStage(s: Stage): void;
  say(text: string): void;
  /** `items`: furniture read from the customer's CAD layout, already on the plan. With `read` it opens in 3D, else in the 2D editor */
  startPlan(plan: Plan, bg: Background | null, note: string | null, items?: Item[], boq?: DrawingBoq, read?: Read): void;
  closeRead(): void;
  /** "Not now" on the bar that offers the next step (never an undo step) */
  closeNext(step: NextStep): void;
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
  setPlacing(sku: string | null): void;
  /** build a wall as a glass or gypsum partition, or back as a plain wall (null) */
  setWallKind(segId: string, kind: WallKind | null, film?: GlassFilm, top?: number | null): void;
  /** take one wall away (open-plan), with its doors, windows and partition; undo brings it back */
  removeWall(segId: string): void;
  setWallMode(m: WallMode): void;
  toggleSnap(): void;
  toggleRules(): void;
  toggleCables(): void;
  setSpot(sku: string | null): void;
  /** hide one layout-check entry for good (or bring them all back) */
  ignoreCheck(key: string | null): void;

  checkpoint(): void;
  /** the new piece's id; a spot in a column is moved to the nearest free one, or refused ('' comes back) */
  addItem(sku: string, x: number, z: number, r: number): string;
  /** the review panel: furnish one drawn piece another way, or every one that can be, in one undo step */
  furnishDrawn(src: string | string[], choice: DrawnChoice): void;
  furnishAllDrawn(choice: Exclude<DrawnChoice, 'removed'>): void;
  moveItem(id: string, x: number, z: number, r: number): void;
  rotateItem(id: string, dr: number): void;
  /** the piece as another product of its kind, where it stands, with its chairs moved to the new places */
  swapItem(id: string, sku: string): void;
  /** every copy of `sku`, in the whole office or one room, as product `to`, in one undo step */
  swapAllOf(sku: string, to: string, roomId?: string | null): void;
  /**
   * "Furnish this office for me": every empty room furnished in a design style, the style's colours on the whole office; one
   * undo step. Done again, it takes back what it placed before and nothing else. False when no room could be furnished.
   */
  furnishIn(styleId: string): boolean;
  removeItem(id: string): void;
  duplicateItem(id: string): void;
  addChairs(id: string, chairSku?: string): void;
  setFinish(id: string, role: string, finish: string, all?: boolean): void;
  setFloor(roomId: string, finish: string, all?: boolean): void;
  setWallFinish(finish: string): void;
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
const NONE = { sel: null, selRoom: null, selWall: null, placing: null } as const;

export const useStore = create<State>((set, get) => {
  const save = () => { try { const { design, stage } = get(); if (stage === 'studio') localStorage.setItem(KEY, JSON.stringify({ design })); } catch { /* storage full or blocked */ } };
  const saveProfile = () => { try { const p = get().design.profile; if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch { /* storage full or blocked */ } };
  /** an earlier state of the design, with the answers about the team, and the steps closed, as they are now: undo never takes an answer back */
  const earlier = (json: string): Design => { const d = JSON.parse(json) as Design, now = get().design.profile; return { ...d, nextOff: get().design.nextOff, ...(now ? { profile: { ...now, style: d.profile?.style } } : {}) }; };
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
    bg: null, planNote: null, read: null, sel: null, selRoom: null, selWall: null, placing: null, wallMode: 'cut', snap: true, rules: true, cables: false, spot: null, chairSku: 'echo', toast: null, past: [], future: [],

    // looking at the floor plan is what the note about the drawing asks for, so the note is done with
    setStage: stage => { set({ stage, read: null, ...NONE }); save(); },
    say: text => set(s => ({ toast: { text, n: (s.toast?.n ?? 0) + 1 } })),
    startPlan: (plan, bg, note, items = [], boq, read) => {
      set({ design: withProfile({ ...emptyDesign(), plan, items, floors: defaultsFor(plan, {}), ...(boq ? { boq } : {}) }, get().design.profile), bg, planNote: note, read: read ?? null, stage: 'plan', past: [], future: [], ...NONE });
      if (read) get().enterStudio();
    },
    closeRead: () => set({ read: null }),
    closeNext: step => edit(d => ({ ...d, nextOff: [...new Set([...(d.nextOff ?? []), step])] }), false),
    scaleItems: f => set(s => ({ design: { ...s.design, items: s.design.items.map(i => ({ ...i, x: i.x * f, z: i.z * f })),
      ...(s.design.boq ? { boq: { ...s.design.boq, lines: s.design.boq.lines.map(l => l.at ? { ...l, at: l.at.map(([x, z]) => [x * f, z * f] as [number, number]) } : l) } } : {}) } })),
    loadSample: () => { const plan = samplePlan(); set({ design: withProfile({ ...emptyDesign(), plan, floors: defaultsFor(plan, {}) }, get().design.profile), bg: null, planNote: null, read: null, stage: 'studio', past: [], future: [], ...NONE }); save(); },
    setProfile: patch => { edit(d => ({ ...d, profile: { ...d.profile, ...patch } }), false); saveProfile(); },
    chooseStyle: id => {
      const s = STYLE[id]; if (!s) return;
      // before there is a plan the look is only noted; the plan opens in it
      if (!get().design.plan.rooms.length) { get().setProfile({ style: id }); return; }
      edit(d => applyStyle(d, id)); saveProfile(); get().say(`Your office is now in the ${s.name} style. Undo brings the old colours back.`);
    },
    openSaved: given => {
      const d = revive(given); if (!d) return false;
      set({ design: { ...emptyDesign(), ...d, floors: defaultsFor(d.plan, d.floors ?? {}, d.profile?.style), profile: { ...get().design.profile, ...d.profile, style: d.profile?.style } }, bg: null, planNote: null, read: null, stage: 'studio', past: [], future: [], ...NONE }); save();
      return true;
    },
    setPlan: (plan, history = true) => edit(d => ({ ...d, plan, floors: defaultsFor(plan, d.floors) }), history),
    setBg: bg => set({ bg }),
    enterStudio: () => {
      // furniture left outside every room after the plan changed is removed
      // so are partitions whose wall is gone
      edit(d => {
        const lost = new Set(orphanPartitions(d.plan).map(p => p.id)), plan = lost.size ? { ...d.plan, partitions: d.plan.partitions!.filter(p => !lost.has(p.id)) } : d.plan;
        return { ...d, plan, floors: defaultsFor(plan, d.floors), items: d.items.filter(i => roomAt(plan.rooms, i.x, i.z)) };
      }, false);
      set({ stage: 'studio', ...NONE }); save();
    },
    reset: () => {
      try { localStorage.removeItem(KEY); } catch { /* ignore */ }
      set({ stage: 'start', design: { ...emptyDesign(), profile: get().design.profile }, bg: null, planNote: null, read: null, ...NONE, past: [], future: [] });
      // a tab left open keeps running the version it loaded; starting over is the moment to pick up the current one
      if (typeof location !== 'undefined') location.reload();
    },

    select: id => set({ ...NONE, sel: id, placing: id ? null : get().placing }),
    selectRoom: id => set({ ...NONE, selRoom: id, placing: get().placing }),
    selectWall: id => set({ ...NONE, selWall: id }),
    setWallKind: (segId, kind, film, top) => {
      const seg = wallsOf(get().design.plan).find(w => w.id === segId); if (!seg) return;
      edit(d => ({ ...d, plan: withWallKind(d.plan, seg, kind, film, top) }));
    },
    removeWall: segId => {
      const seg = wallsOf(get().design.plan).find(w => w.id === segId); if (!seg) return;
      edit(d => ({ ...d, plan: withoutWall(d.plan, seg) }));
      set({ selWall: null }); get().say('Wall removed. Undo brings it back.');
    },
    setPlacing: sku => { set({ ...NONE, placing: sku }); if (sku && PRODUCT[sku].tuck) set({ chairSku: sku }); },
    setWallMode: wallMode => set({ wallMode }),
    toggleSnap: () => set(s => ({ snap: !s.snap })),
    toggleCables: () => set(s => ({ cables: !s.cables })),
    setSpot: sku => { if (get().spot !== sku) set({ spot: sku }); },
    toggleRules: () => { set(s => ({ rules: !s.rules })); get().say(get().rules ? 'Planning guidance on' : 'Planning guidance off: no clearance warnings'); },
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
    swapItem: (id, sku) => {
      const d = get().design, it = d.items.find(i => i.id === id), p = PRODUCT[sku]; if (!it || !p) return;
      const r = swapPiece(d, id, sku, worldOf);
      if (!r) { get().say(`No room for ${p.name} here. Move the piece first.`); return; }
      edit(() => r.design);
      const v = get().rules ? r.breaks[0] : undefined;
      get().say(`Switched to ${p.name}${r.chairs ? ` with ${r.chairs} chair${r.chairs > 1 ? 's' : ''}` : ''}.${v ? ' ' + explain(v) : ''}`);
    },
    swapAllOf: (sku, to, roomId) => {
      const from = PRODUCT[sku], p = PRODUCT[to]; if (!from || !p) return;
      const r = swapEvery(get().design, sku, to, worldOf, roomId);
      if (!r.changed) { get().say(`No room for ${p.name} where ${r.skipped.length > 1 ? 'they stand' : 'it stands'}. Move ${r.skipped.length > 1 ? 'them' : 'it'} first.`); return; }
      edit(() => r.design); const sel = get().sel; if (sel && !r.design.items.some(i => i.id === sel)) set({ sel: null });
      const n = r.skipped.length;
      get().say(`Changed ${r.changed} to ${p.name}${r.chairs ? ` with ${r.chairs} chair${r.chairs > 1 ? 's' : ''}` : ''}.${n ? ` ${n} did not fit and ${n > 1 ? 'stay' : 'stays'} as ${from.name}.` : ''}`);
    },
    furnishIn: id => {
      if (!Object.hasOwn(STYLE, id)) return false;
      const d = furnishAgain(get().design, id, worldOf);
      if (!d) { get().say('There is no empty room we can furnish. Clear a room first, or add pieces from the list.'); return false; }
      edit(() => applyStyle(d, id)); saveProfile(); set({ sel: null });
      return true;
    },
    addItem: (sku, x, z, r) => {
      const id = uid('f'), d0 = get().design;
      // a piece never lands in a column, however it was added: it takes the nearest free spot, or is not placed
      if (inColumn(d0.plan, PRODUCT[sku], x, z, r)) {
        const spot = freeSpotNear(worldOf(d0, false), { id, sku }, x, z, r, []);
        if (!spot) { get().say('That spot is taken. Try a clear area inside a room.'); return ''; }
        x = spot.x; z = spot.z;
      }
      edit(d => ({ ...d, items: [...d.items, { id, sku, x, z, r, fin: finishAt(d, PRODUCT[sku], x, z) }] })); return id;
    },
    moveItem: (id, x, z, r) => edit(d => ({ ...d, items: d.items.map(i => i.id === id ? { ...i, x, z, r } : i) }), false),
    rotateItem: (id, dr) => {
      const d = get().design, it = d.items.find(i => i.id === id); if (!it) return;
      const r = Math.atan2(Math.sin(it.r + dr), Math.cos(it.r + dr));
      // only walls and other pieces stop a turn; planning guidance only warns
      if (blockedBy(worldOf(d, false), it, it.x, it.z, r)) { get().say('No room to turn it here'); return; }
      const v = get().rules ? newRuleBreaks(worldOf(d, true), it, it.x, it.z, r)[0] : undefined;
      edit(dd => ({ ...dd, items: dd.items.map(i => i.id === id ? { ...i, r } : i) }));
      if (v) get().say(`Turned. ${explain(v)}`);
    },
    removeItem: id => { edit(d => ({ ...d, items: d.items.filter(i => i.id !== id) })); if (get().sel === id) set({ sel: null }); },
    duplicateItem: id => {
      const d = get().design, it = d.items.find(i => i.id === id); if (!it) return;
      const p = PRODUCT[it.sku], c = Math.cos(it.r), s = Math.sin(it.r), step = p.w + (p.tuck ? 0.08 : 0);
      const along = (k: number): [number, number] => [c * step * k, -s * step * k], across = (k: number): [number, number] => [s * (p.d + 0.05) * k, c * (p.d + 0.05) * k];
      const copy = { id: uid('f'), sku: it.sku };
      // a spot that keeps the planning guidance if there is one close by, else any free spot
      const prefer = [along(1), along(-1), across(1), across(-1)];
      const spot = freeSpotNear(worldOf(d), copy, it.x, it.z, it.r, prefer) ?? freeSpotNear(worldOf(d, false), copy, it.x, it.z, it.r, prefer);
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
        if (blockedBy({ ...worldOf(d, false), items: [...d.items, ...added] }, cand, x, z, r)) continue;
        added.push({ ...cand, x, z, r, fin: finishAt(d, chair, x, z) });
      }
      if (!added.length) { get().say('No free seats around this piece'); return; }
      edit(dd => ({ ...dd, items: [...dd.items, ...added] }));
      get().say(`${added.length} × ${chair.name} added`);
    },
    setFinish: (id, role, finish, all) => edit(d => { const src = d.items.find(i => i.id === id); return { ...d, items: d.items.map(i => (i.id === id || (all && src && i.sku === src.sku)) ? { ...i, fin: { ...i.fin, [role]: finish } } : i) }; }),
    setFloor: (roomId, finish, all) => edit(d => ({ ...d, floors: all ? Object.fromEntries(d.plan.rooms.map(r => [r.id, finish])) : { ...d.floors, [roomId]: finish } })),
    setWallFinish: wallFinish => edit(d => ({ ...d, wallFinish })),
    clearItems: () => { edit(d => ({ ...d, items: [], furnished: undefined })); set({ sel: null }); },
    undo: () => { const { past, design, future } = get(); if (!past.length) return; set({ design: earlier(past[past.length - 1]), past: past.slice(0, -1), future: [JSON.stringify(design), ...future], sel: null }); save(); },
    redo: () => { const { past, design, future } = get(); if (!future.length) return; set({ design: earlier(future[0]), future: future.slice(1), past: [...past, JSON.stringify(design)], sel: null }); save(); },
  };
});
