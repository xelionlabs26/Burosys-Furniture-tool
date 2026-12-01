import * as B from './builders.ts';
import { FABRICS, FRAMES, LEATHERS, MESHES, TOPS, WOODS } from './finishes.ts';

/**
 * THE CATALOGUE. This is the one file to edit when products, prices or sizes change.
 *
 * Names and prices: taken from burosys.com/quick-office on 30 Nov 2026. The site calls them
 * "indicative, before taxes and delivery". `price: null` means the site says "On request",
 * or the piece is a generic planning item that is not listed on the site (`generic: true`).
 *
 * Sizes: the site publishes no dimensions, so w/d/h below are typical values for that kind of
 * piece. Replace them with the real ones; collisions and the 3D footprint follow automatically.
 *
 * 3D: each product has a code-built stand-in. To use a real model, add public/models/<sku>.glb
 * and list the sku in public/models/manifest.json.
 */
export type CategoryId = 'workstations' | 'desks' | 'tables' | 'task' | 'exec' | 'cafe' | 'lounge' | 'storage' | 'extras';
export const CATEGORIES: { id: CategoryId; label: string }[] = [
  { id: 'workstations', label: 'Workstations' }, { id: 'desks', label: 'Desks' }, { id: 'tables', label: 'Tables' },
  { id: 'task', label: 'Task chairs' }, { id: 'exec', label: 'Executive' }, { id: 'cafe', label: 'Café' },
  { id: 'lounge', label: 'Lounge' }, { id: 'storage', label: 'Storage' }, { id: 'extras', label: 'Extras' },
];

export interface Role { label: string; options: string[]; def: string }
/** local x, local z, rotation: where a chair goes and which way it faces */
export type Slot = [x: number, z: number, r: number];

export interface Product {
  sku: string;
  name: string;
  cat: CategoryId;
  /** INR, before GST and delivery. null = price on request */
  price: number | null;
  /** path on burosys.com, when the piece is listed there */
  slug?: string;
  generic?: boolean;
  note?: string;
  lead?: string;
  w: number; d: number; h: number;
  /** people this piece seats (chairs: 1; tables: places around it) */
  seats?: number;
  slots?: Slot[];
  wall?: boolean;      // backs onto walls
  tuck?: boolean;      // a chair: may slide under a surface
  surface?: boolean;   // a desk or table: chairs may slide under it
  round?: boolean;
  /** a lamp: where its light sits (x, y, z) and how strong it is after dark */
  lamp?: [x: number, y: number, z: number, strength: number];
  roles: Record<string, Role>;
  build: (b: B.Builder) => void;
}

const role = (label: string, options: string[], def = options[0]): Role => ({ label, options, def });
const TOP = (def = 'lam-oak') => role('Top', TOPS, def);
const FRAME = (def = 'met-black') => role('Frame', FRAMES, def);
const SCREEN = (def = 'fab-slate') => role('Screen fabric', FABRICS, def);
const Q = '3 weeks', CUSTOM = 'about 6 weeks';

const sideSlots = (w: number, d: number, n: number, both: boolean, gap = 0.2): Slot[] => {
  const out: Slot[] = [], step = w / n;
  for (let i = 0; i < n; i++) { const x = -w / 2 + (i + 0.5) * step; out.push([x, d / 2 + gap, Math.PI]); if (both) out.push([x, -d / 2 - gap, 0]); }
  return out;
};
const tableSlots = (w: number, d: number, perSide: number, ends: boolean): Slot[] =>
  [...sideSlots(w - (ends ? 0.3 : 0), d, perSide, true, 0.22), ...(ends ? [[w / 2 + 0.22, 0, -Math.PI / 2], [-w / 2 - 0.22, 0, Math.PI / 2]] as Slot[] : [])];
const roundSlots = (dia: number, n: number): Slot[] =>
  Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [Math.sin(a) * (dia / 2 + 0.2), Math.cos(a) * (dia / 2 + 0.2), a + Math.PI] as Slot; });

const list: Product[] = [];
const add = (p: Product) => list.push(p);

/* ───────── workstations ───────── */
for (const [n, label, slug] of [[2, '2 Seat', 'fabric-partition-cubicle-2-seat'], [3, '3 Seat Run', 'fabric-partition-cubicle-3-seat-run']] as const)
  add({ sku: `cubicle-${n}`, name: `Fabric Partition Cubicle — ${label}`, cat: 'workstations', price: null, slug, lead: CUSTOM, w: n * 1.35, d: 0.75, h: 1.2, seats: n, wall: true, surface: true,
    slots: sideSlots(n * 1.35, 0.75, n, false, 0.18), roles: { top: TOP('lam-white'), screen: SCREEN(), frame: FRAME('met-silver') }, build: b => B.cubicle(b, { cols: n, rows: 1 }) });
add({ sku: 'cubicle-4', name: 'Fabric Partition Cubicle — 4 Seat Cluster', cat: 'workstations', price: null, slug: 'fabric-partition-cubicle-4-seat-cluster', lead: CUSTOM, w: 2.7, d: 1.5, h: 1.2, seats: 4, surface: true,
  slots: sideSlots(2.7, 1.5, 2, true, 0.18), roles: { top: TOP('lam-white'), screen: SCREEN(), frame: FRAME('met-silver') }, build: b => B.cubicle(b, { cols: 2, rows: 2 }) });
add({ sku: 'bench-2', name: 'Linear workstation, 2 seat', cat: 'workstations', price: null, generic: true, w: 2.4, d: 0.6, h: 1.12, seats: 2, wall: true, surface: true,
  slots: sideSlots(2.4, 0.6, 2, false), roles: { top: TOP(), screen: SCREEN('fab-graphite'), frame: FRAME('met-white') }, build: b => B.bench(b, { n: 2, rows: 1 }) });
for (const n of [2, 3, 4])
  add({ sku: `bench-${n * 2}`, name: `Bench workstation, ${n * 2} seat`, cat: 'workstations', price: null, generic: true, w: n * 1.2, d: 1.2, h: 1.12, seats: n * 2, surface: true,
    slots: sideSlots(n * 1.2, 1.2, n, true), roles: { top: TOP(), screen: SCREEN('fab-teal'), frame: FRAME('met-white') }, build: b => B.bench(b, { n, rows: 2 }) });

/* ───────── desks ───────── */
add({ sku: 'desk-staff', name: 'Staff desk, 1200', cat: 'desks', price: null, generic: true, w: 1.2, d: 0.6, h: 0.74, seats: 1, wall: true, surface: true, slots: sideSlots(1.2, 0.6, 1, false),
  roles: { top: TOP(), frame: FRAME() }, build: b => B.desk(b, { w: 1.2, d: 0.6, modesty: true }) });
add({ sku: 'desk-manager', name: 'Manager desk, 1500', cat: 'desks', price: null, generic: true, w: 1.5, d: 0.75, h: 0.74, seats: 1, surface: true, slots: sideSlots(1.5, 0.75, 1, false),
  roles: { top: TOP('lam-walnut'), frame: FRAME() }, build: b => B.desk(b, { w: 1.5, d: 0.75, modesty: true }) });
add({ sku: 'desk-exec', name: 'Executive desk, 1800', cat: 'desks', price: null, generic: true, w: 1.8, d: 0.9, h: 0.74, seats: 1, surface: true, slots: [[0, 0.9 / 2 + 0.22, Math.PI]],
  roles: { top: TOP('lam-walnut') }, build: b => B.desk(b, { w: 1.8, d: 0.9, legs: 'panel' }) });
add({ sku: 'hat-frame', name: 'Height Adjustable Frame only', cat: 'desks', price: 15000, slug: 'height-adjustable-frame-only', lead: Q, note: 'Frame only. Shown with a 1500 × 750 top; the top is quoted separately.', w: 1.5, d: 0.75, h: 0.74, seats: 1, surface: true,
  slots: sideSlots(1.5, 0.75, 1, false), roles: { top: TOP('lam-white'), frame: FRAME('met-white') }, build: b => B.desk(b, { w: 1.5, d: 0.75, legs: 'lift' }) });

/* ───────── tables ───────── */
add({ sku: 'compact-meeting', name: 'Compact Meeting Table', cat: 'tables', price: null, slug: 'compact-meeting-table', lead: CUSTOM, note: 'Made to size, 4 to 6 seats.', w: 1.8, d: 0.9, h: 0.74, seats: 6, surface: true,
  slots: tableSlots(1.8, 0.9, 2, true), roles: { top: role('Top', ['lam-walnut', 'lam-oak', 'lam-white']), frame: FRAME() }, build: b => B.table(b, { w: 1.8, d: 0.9, base: 'trestle', power: true }) });
add({ sku: 'boardroom-walnut', name: 'Custom Boardroom Table — Walnut', cat: 'tables', price: null, slug: 'custom-boardroom-table-walnut', lead: CUSTOM, note: 'Custom built; shown at 3600 × 1200.', w: 3.6, d: 1.2, h: 0.75, seats: 12, surface: true,
  slots: tableSlots(3.6, 1.2, 5, true), roles: { top: role('Top', ['lam-walnut', 'lam-oak']), base: role('Base', ['lam-black', 'lam-walnut']) }, build: b => B.table(b, { w: 3.6, d: 1.2, base: 'panel', power: true, topT: 0.04 }) });
add({ sku: 'boardroom-marble', name: 'Custom Boardroom Table — Marble', cat: 'tables', price: null, slug: 'custom-boardroom-table-marble', lead: CUSTOM, note: 'Custom built; shown at 3600 × 1200.', w: 3.6, d: 1.2, h: 0.75, seats: 12, surface: true,
  slots: tableSlots(3.6, 1.2, 5, true), roles: { top: role('Top', ['lam-marble']), base: role('Base', ['lam-black', 'lam-walnut']) }, build: b => B.table(b, { w: 3.6, d: 1.2, base: 'panel', power: true, topT: 0.04 }) });
const STAND = 'Stand only. Shown with a top at its maximum size; the top is quoted separately.';
add({ sku: 'stand-kx36', name: 'Titan (KX36) table stand, top up to Ø1500', cat: 'tables', price: 29500, slug: 'kx36', lead: Q, note: STAND, w: 1.5, d: 1.5, h: 0.74, seats: 6, surface: true, round: true,
  slots: roundSlots(1.5, 6), roles: { top: TOP('lam-oak'), frame: FRAME() }, build: b => B.table(b, { w: 1.5, d: 1.5, shape: 'round', base: 'cross' }) });
add({ sku: 'stand-kt22', name: 'Tandem (KT22) table stand, top up to 900 × 2100', cat: 'tables', price: 16000, slug: 'kt22', lead: Q, note: STAND, w: 2.1, d: 0.9, h: 0.74, seats: 8, surface: true,
  slots: tableSlots(2.1, 0.9, 3, true), roles: { top: TOP('lam-oak'), frame: FRAME() }, build: b => B.table(b, { w: 2.1, d: 0.9, base: 'trestle' }) });
add({ sku: 'stand-ur30', name: 'Atlas (UR30) table stand, top up to 900 × 900', cat: 'tables', price: 40500, slug: 'ur30', lead: Q, note: STAND, w: 0.9, d: 0.9, h: 0.74, seats: 4, surface: true,
  slots: tableSlots(0.9, 0.9, 1, true), roles: { top: TOP('lam-white'), frame: FRAME() }, build: b => B.table(b, { w: 0.9, d: 0.9, base: 'disc' }) });

/* ───────── task chairs ───────── */
const task = (sku: string, name: string, price: number, slug: string, o: Parameters<typeof B.taskChair>[1], mesh = true) =>
  add({ sku, name, cat: 'task', price, slug, lead: Q, w: 0.62, d: 0.62, h: o.back === 'high' ? (o.headrest ? 1.3 : 1.12) : 0.98, seats: 1, tuck: true,
    roles: { seat: role('Seat', FABRICS, 'fab-graphite'), back: mesh ? role('Back', MESHES) : role('Back', FABRICS, 'fab-graphite'), frame: FRAME() }, build: b => B.taskChair(b, o) });
task('fit-all-hb', 'FIT ALL HB', 7600, 'fit-all-hb', { back: 'high' });
task('bravo', 'BRAVO', 8000, 'bravo', { back: 'mid' });
task('echo', 'ECHO', 12500, 'echo', { back: 'mid' });
task('winner-mb', 'WINNER MB', 14750, 'winner-mb', { back: 'mid' });
task('optima-hb', 'OPTIMA HB', 21000, 'optima-hb', { back: 'high', headrest: true });
task('q88-hb', 'Apex HB (Q88)', 27500, 'q88-hb', { back: 'high', headrest: true });

/* ───────── executive chairs ───────── */
const exec = (sku: string, name: string, price: number, slug: string, o: Parameters<typeof B.taskChair>[1], frame = 'met-silver') =>
  add({ sku, name, cat: 'exec', price, slug, lead: Q, w: 0.66, d: 0.66, h: o.headrest ? 1.32 : o.back === 'high' ? 1.18 : 1.0, seats: 1, tuck: true,
    roles: { seat: role('Upholstery', LEATHERS), frame: FRAME(frame) }, build: b => B.taskChair(b, { ...o, padded: true }) });
exec('posh-hb', 'POSH HB', 8100, 'posh-hb', { back: 'high' }, 'met-black');
exec('bond-hb', 'BOND HB', 31000, 'bond-hb', { back: 'high' });
exec('austin-hb', 'AUSTIN HB', 34500, 'austin-hb', { back: 'high' });
exec('winster-hb', 'WINSTER HB', 95000, 'winster-hb', { back: 'high', headrest: true });
exec('freedom-fg', 'FREEDOM HEADREST (F/G)', 211000, 'freedom-headrest-f-g', { back: 'high', headrest: true });

/* ───────── café ───────── */
const cafe = (sku: string, name: string, price: number, slug: string, o: Parameters<typeof B.sideChair>[1]) =>
  add({ sku, name, cat: 'cafe', price, slug, lead: Q, w: o.stool ? 0.42 : 0.46, d: o.stool ? 0.42 : 0.48, h: o.stool ? 1.0 : 0.8, seats: 1, tuck: true,
    roles: { seat: role('Seat', [...WOODS, ...FABRICS], 'lam-oak'), frame: role('Frame', [...WOODS, ...FRAMES], 'lam-oak') }, build: b => B.sideChair(b, o) });
cafe('cane', 'CANE W/O ARMS', 2600, 'cane-w-o-arms', {});
cafe('bistro-arms', 'BISTRO WITH ARMS', 4000, 'bistro-with-arms', { arms: true });
cafe('wishbone', 'WISHBONE', 28000, 'wishbone', { arms: true });
cafe('woody-barstool', 'WOODY BARSTOOL', 10250, 'woody-barstool', { stool: true });
add({ sku: 'stand-ur22', name: 'Circlet (UR22) table stand, top up to Ø800', cat: 'cafe', price: 25500, slug: 'ur22', lead: Q, note: STAND, w: 0.8, d: 0.8, h: 0.74, seats: 3, surface: true, round: true,
  slots: roundSlots(0.8, 3), roles: { top: TOP('lam-white'), frame: FRAME() }, build: b => B.table(b, { w: 0.8, d: 0.8, shape: 'round', base: 'disc' }) });
add({ sku: 'stand-gs22', name: 'Squire (GS22) table stand, top up to 750 × 750', cat: 'cafe', price: 12000, slug: 'gs22', lead: Q, note: STAND, w: 0.75, d: 0.75, h: 0.74, seats: 4, surface: true,
  slots: tableSlots(0.75, 0.75, 1, true), roles: { top: TOP('lam-oak'), frame: FRAME() }, build: b => B.table(b, { w: 0.75, d: 0.75, base: 'disc' }) });
add({ sku: 'alto-z218', name: 'Alto (Z-218) bar-height table', cat: 'cafe', price: 12000, slug: 'z-218', lead: Q, w: 0.7, d: 0.7, h: 1.05, seats: 2, surface: true, round: true,
  slots: roundSlots(0.7, 2), roles: { top: TOP('lam-walnut'), frame: FRAME() }, build: b => B.table(b, { w: 0.7, d: 0.7, shape: 'round', base: 'disc', h: 1.05 }) });

/* ───────── lounge ───────── */
const sofa = (sku: string, name: string, price: number, slug: string, o: Parameters<typeof B.sofa>[1], def: string) => {
  const w = o.seats * 0.62 + (o.arms === 'none' ? 0 : 0.32);
  add({ sku, name, cat: 'lounge', price, slug, lead: Q, w, d: 0.86, h: 0.8, seats: o.seats, wall: true,
    roles: { seat: role('Upholstery', FABRICS, def), frame: role('Legs', [...FRAMES, 'lam-oak', 'lam-walnut']) }, build: b => B.sofa(b, o) });
};
sofa('futon', 'FUTON', 20500, 'futon', { seats: 2, arms: 'none', low: true }, 'fab-light');
sofa('tokyo', 'TOKYO', 31000, 'tokyo', { seats: 2, arms: 'slab' }, 'fab-slate');
sofa('aero', 'AERO', 38000, 'aero', { seats: 3, arms: 'round' }, 'fab-sand');
sofa('liberty', 'LIBERTY', 68000, 'liberty', { seats: 3, arms: 'slab' }, 'fab-moss');
const lounge = (sku: string, name: string, price: number, slug: string, style: 'tub' | 'shell' | 'club', def: string) =>
  add({ sku, name, cat: 'lounge', price, slug, lead: Q, w: style === 'club' ? 0.8 : 0.72, d: style === 'club' ? 0.8 : 0.72, h: 0.8, seats: 1,
    roles: { seat: role('Upholstery', FABRICS, def), frame: FRAME() }, build: b => B.loungeChair(b, { style }) });
lounge('flow', 'FLOW', 6500, 'flow', 'shell', 'fab-ochre');
lounge('alex-fixed', 'ALEX FIXED', 9800, 'alex-fixed', 'tub', 'fab-teal');
lounge('louis', 'LOUIS', 11000, 'lous', 'club', 'fab-rust');
add({ sku: 'albert', name: 'ALBERT pouf', cat: 'lounge', price: 7000, slug: 'albert', lead: Q, w: 0.5, d: 0.5, h: 0.42, seats: 1, round: true, roles: { seat: role('Upholstery', FABRICS, 'fab-moss') }, build: b => B.pouf(b, { r: 0.25, h: 0.42, flared: true }) });
add({ sku: 'kenzi', name: 'KENZI pouf', cat: 'lounge', price: 12000, slug: 'kenzi', lead: Q, w: 0.6, d: 0.6, h: 0.4, seats: 1, round: true, roles: { seat: role('Upholstery', FABRICS, 'fab-rust') }, build: b => B.pouf(b, { r: 0.3, h: 0.4 }) });
const coffee = (sku: string, name: string, price: number, slug: string, w: number, d: number, round: boolean, base: 'disc' | 'legs' | 'cross', def: string) =>
  add({ sku, name, cat: 'lounge', price, slug, lead: Q, w, d, h: 0.42, round, roles: { top: role('Top', [...TOPS, 'lam-marble'], def), frame: FRAME() }, build: b => B.table(b, { w, d, shape: round ? 'round' : 'rect', base, h: 0.42 }) });
coffee('stilt-322', 'Stilt (322) coffee table', 6000, '322', 0.6, 0.6, true, 'legs', 'lam-oak');
coffee('piper-299s', 'Piper (299S-1) coffee table', 6600, '299s', 0.5, 0.5, true, 'disc', 'lam-black');
coffee('pebble-922b', 'Pebble (922B) coffee table', 14500, '922b-table', 1.0, 0.55, false, 'legs', 'lam-walnut');
coffee('halo-009', 'Halo (009) coffee table', 44000, '009', 0.9, 0.9, true, 'cross', 'lam-marble');

/* ───────── storage (planning items, not listed on the site) ───────── */
const store = (sku: string, name: string, w: number, d: number, h: number, doors: number, kind: 'cabinet' | 'pedestal' | 'locker' | 'open', wall = true) =>
  add({ sku, name, cat: 'storage', price: null, generic: true, w, d, h, wall, roles: { body: role('Body', TOPS, kind === 'locker' ? 'lam-grey' : 'lam-white') }, build: b => B.storage(b, { w, d, h, doors, kind }) });
store('pedestal', 'Mobile pedestal, 3 drawer', 0.4, 0.5, 0.6, 1, 'pedestal', false);
store('cab-low', 'Low storage cabinet, 900', 0.9, 0.45, 0.75, 2, 'cabinet');
store('cab-tall', 'Tall storage cabinet, 900', 0.9, 0.45, 1.95, 2, 'cabinet');
store('shelf-open', 'Open shelving, 900', 0.9, 0.35, 1.8, 1, 'open');
store('lockers', 'Locker bank, 9 door', 0.9, 0.5, 1.8, 3, 'locker');

/* ───────── extras (planning items, not listed on the site) ───────── */
add({ sku: 'reception-desk', name: 'Reception counter, 2400', cat: 'extras', price: null, generic: true, w: 2.4, d: 0.8, h: 1.1, seats: 1, surface: true,
  slots: [[0, -0.8 / 2 - 0.2, 0]], roles: { front: role('Front', [...TOPS, 'lam-marble'], 'lam-walnut'), top: TOP('lam-white') }, build: b => B.receptionDesk(b, { w: 2.4, d: 0.8 }) });
add({ sku: 'phone-booth', name: 'Phone booth, single', cat: 'extras', price: null, generic: true, w: 1.0, d: 1.0, h: 2.2, seats: 1, wall: true,
  roles: { shell: role('Shell', [...FABRICS, 'lam-white', 'lam-black'], 'fab-graphite'), seat: role('Seat', FABRICS, 'fab-ochre') }, build: b => B.phoneBooth(b, { w: 1, d: 1, h: 2.2 }) });
add({ sku: 'whiteboard', name: 'Mobile whiteboard, 1500', cat: 'extras', price: null, generic: true, w: 1.5, d: 0.5, h: 1.85, roles: { frame: FRAME('met-silver') }, build: b => B.whiteboard(b, { w: 1.5, h: 1.85 }) });
add({ sku: 'planter', name: 'Floor planter', cat: 'extras', price: null, generic: true, w: 0.5, d: 0.5, h: 1.4, round: true, roles: { pot: role('Pot', ['lam-white', 'lam-black', 'lam-grey', 'fab-rust']) }, build: b => B.planter(b, { r: 0.22, h: 1.4 }) });

add({ sku: 'floor-lamp', name: 'Floor lamp', cat: 'extras', price: null, generic: true, w: 0.42, d: 0.42, h: 1.58, round: true, lamp: [0, 1.25, 0, 20], roles: { frame: FRAME() }, build: b => B.floorLamp(b) });

export const PRODUCTS: Product[] = list;
export const PRODUCT: Record<string, Product> = Object.fromEntries(list.map(p => [p.sku, p]));
/** Add a product found in the models folder (see docs/ADDING-PRODUCTS.md). */
export function registerProduct(p: Product) { if (PRODUCT[p.sku]) return; list.push(p); PRODUCT[p.sku] = p; }
/** chair places round a rectangular table: along both long sides, then the ends */
export function autoSlots(w: number, d: number, seats: number): Slot[] {
  const long = w >= d, L = long ? w : d, S = long ? d : w, ends = seats >= 6 && L > 1.6 ? 2 : 0, perSide = Math.ceil((seats - ends) / 2);
  let out = sideSlots(L - (ends ? 0.3 : 0), S, perSide, true, 0.22).slice(0, seats - ends);
  if (ends) out.push([L / 2 + 0.22, 0, -Math.PI / 2], [-L / 2 - 0.22, 0, Math.PI / 2]);
  if (!long) out = out.map(([x, z, r]) => [z, -x, r + Math.PI / 2] as Slot);
  return out;
}
export const defaultFinish = (p: Product): Record<string, string> => Object.fromEntries(Object.entries(p.roles).map(([k, r]) => [k, r.def]));
export const SITE = 'https://www.burosys.com';
