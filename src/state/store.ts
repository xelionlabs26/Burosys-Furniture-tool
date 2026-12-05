import { create } from 'zustand';
import { PRODUCT, cadProduct, defaultFinish } from '../catalog/products.ts';
import { blockedBy, freeSpotNear, type World } from '../model/placement.ts';
import { explain, newRuleBreaks } from '../model/rules.ts';
import { samplePlan } from '../model/planTools.ts';
import { ROOM_TYPES, uid, type Design, type Item, type Plan, type WallMode } from '../model/types.ts';
import { deriveWalls, roomAt, type WallSeg } from '../model/walls.ts';

export interface Background { url: string; wPx: number; hPx: number; mPerPx: number; name: string; scaleKnown: boolean }
export type Stage = 'start' | 'plan' | 'studio';

const KEY = 'burosys.planner.v1';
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
  placing: string | null;
  wallMode: WallMode;
  snap: boolean;
  /** planning rules on: clearances behind seats, between back-to-back rows and at doors are kept */
  rules: boolean;
  chairSku: string;
  toast: { text: string; n: number } | null;
  past: string[];
  future: string[];

  setStage(s: Stage): void;
  say(text: string): void;
  /** `items`: furniture read from the customer's CAD layout, already on the plan */
  startPlan(plan: Plan, bg: Background | null, note: string | null, items?: Item[]): void;
  scaleItems(f: number): void;
  loadSample(): void;
  setPlan(plan: Plan, history?: boolean): void;
  setBg(bg: Background | null): void;
  enterStudio(): void;
  reset(): void;

  select(id: string | null): void;
  selectRoom(id: string | null): void;
  setPlacing(sku: string | null): void;
  setWallMode(m: WallMode): void;
  toggleSnap(): void;
  toggleRules(): void;
  /** hide one layout-check entry for good (or bring them all back) */
  ignoreCheck(key: string | null): void;

  checkpoint(): void;
  addItem(sku: string, x: number, z: number, r: number): string;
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

const RETIRED = new Set(('cubicle-2 cubicle-3 cubicle-4 bench-2 bench-4 bench-6 bench-8 desk-staff desk-manager desk-exec hat-frame compact-meeting boardroom-walnut ' +
  'boardroom-marble stand-kx36 stand-kt22 stand-ur30 fit-all-hb bravo winner-mb optima-hb q88-hb posh-hb bond-hb austin-hb winster-hb freedom-fg cane ' +
  'bistro-arms wishbone woody-barstool stand-ur22 stand-gs22 alto-z218 futon tokyo aero liberty flow alex-fixed louis albert kenzi stilt-322 piper-299s ' +
  'halo-009 pedestal cab-low cab-tall shelf-open lockers reception-desk phone-booth whiteboard planter floor-lamp').split(' '));
function load(): { design: Design; stage: Stage } | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && s.design && Array.isArray(s.design.plan?.rooms) && s.design.plan.rooms.length) {
      // pieces whose product is not (yet) known stay: products from the models folder register a moment after start-up.
      // Pieces from the catalogue before the Burosys test package (December 2026) are dropped.
      const items = Array.isArray(s.design.items) ? s.design.items.filter((i: { sku?: string }) => i && typeof i.sku === 'string' && !RETIRED.has(i.sku)) : [];
      // pieces sized from a CAD layout are rebuilt from their sku
      for (const i of items) if (i.sku.startsWith('cad-')) cadProduct(i.sku);
      return { design: { ...s.design, items }, stage: 'studio' };
    }
  } catch { /* unreadable autosave: start fresh */ }
  return null;
}
const saved = typeof localStorage !== 'undefined' ? load() : null;

export const useStore = create<State>((set, get) => {
  const save = () => { try { const { design, stage } = get(); if (stage === 'studio') localStorage.setItem(KEY, JSON.stringify({ design })); } catch { /* storage full or blocked */ } };
  /** apply a change to the design; `history` records an undo step first */
  const edit = (fn: (d: Design) => Design, history = true) => {
    set(s => ({ design: fn(s.design), past: history ? [...s.past.slice(-79), JSON.stringify(s.design)] : s.past, future: history ? [] : s.future }));
    save();
  };
  const defaultsFor = (plan: Plan, floors: Record<string, string>) =>
    Object.fromEntries(plan.rooms.map(r => [r.id, floors[r.id] ?? ROOM_TYPES[r.type].floor]));

  return {
    stage: saved ? saved.stage : 'start',
    design: saved ? saved.design : emptyDesign(),
    bg: null, planNote: null, sel: null, selRoom: null, placing: null, wallMode: 'cut', snap: true, rules: true, chairSku: 'echo', toast: null, past: [], future: [],

    setStage: stage => { set({ stage, sel: null, placing: null }); save(); },
    say: text => set(s => ({ toast: { text, n: (s.toast?.n ?? 0) + 1 } })),
    startPlan: (plan, bg, note, items = []) => set({ design: { ...emptyDesign(), plan, items, floors: defaultsFor(plan, {}) }, bg, planNote: note, stage: 'plan', past: [], future: [], sel: null, selRoom: null, placing: null }),
    scaleItems: f => set(s => ({ design: { ...s.design, items: s.design.items.map(i => ({ ...i, x: i.x * f, z: i.z * f })) } })),
    loadSample: () => { const plan = samplePlan(); set({ design: { ...emptyDesign(), plan, floors: defaultsFor(plan, {}) }, bg: null, planNote: null, stage: 'studio', past: [], future: [], sel: null, selRoom: null }); save(); },
    setPlan: (plan, history = true) => edit(d => ({ ...d, plan, floors: defaultsFor(plan, d.floors) }), history),
    setBg: bg => set({ bg }),
    enterStudio: () => {
      // furniture left outside every room after the plan changed is removed
      edit(d => ({ ...d, floors: defaultsFor(d.plan, d.floors), items: d.items.filter(i => roomAt(d.plan.rooms, i.x, i.z)) }), false);
      set({ stage: 'studio', sel: null, selRoom: null, placing: null }); save();
    },
    reset: () => {
      try { localStorage.removeItem(KEY); } catch { /* ignore */ }
      set({ stage: 'start', design: emptyDesign(), bg: null, planNote: null, sel: null, selRoom: null, placing: null, past: [], future: [] });
      // a tab left open keeps running the version it loaded; starting over is the moment to pick up the current one
      if (typeof location !== 'undefined') location.reload();
    },

    select: id => set({ sel: id, selRoom: null, placing: id ? null : get().placing }),
    selectRoom: id => set({ selRoom: id, sel: null }),
    setPlacing: sku => { set({ placing: sku, sel: null }); if (sku && PRODUCT[sku].tuck) set({ chairSku: sku }); },
    setWallMode: wallMode => set({ wallMode }),
    toggleSnap: () => set(s => ({ snap: !s.snap })),
    toggleRules: () => { set(s => ({ rules: !s.rules })); get().say(get().rules ? 'Planning rules on' : 'Planning rules off: pieces can go anywhere'); },
    ignoreCheck: key => edit(d => ({ ...d, ignoredChecks: key ? [...new Set([...(d.ignoredChecks ?? []), key])] : [] }), false),

    checkpoint: () => set(s => ({ past: [...s.past.slice(-79), JSON.stringify(s.design)], future: [] })),
    addItem: (sku, x, z, r) => { const id = uid('f'); edit(d => ({ ...d, items: [...d.items, { id, sku, x, z, r, fin: defaultFinish(PRODUCT[sku]) }] })); return id; },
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
        added.push({ ...cand, x, z, r, fin: defaultFinish(chair) });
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
    undo: () => { const { past, design, future } = get(); if (!past.length) return; set({ design: JSON.parse(past[past.length - 1]), past: past.slice(0, -1), future: [JSON.stringify(design), ...future], sel: null }); save(); },
    redo: () => { const { past, design, future } = get(); if (!future.length) return; set({ design: JSON.parse(future[0]), future: future.slice(1), past: [...past, JSON.stringify(design)], sel: null }); save(); },
  };
});
