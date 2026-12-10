import * as B from './builders.ts';
import { FABRICS, FRAMES, MESHES, TOPS } from './finishes.ts';

/**
 * THE CATALOGUE. This is the one file to edit when products, prices or sizes change.
 *
 * Products, sizes and prices come from the Burosys test package sheet (December 2026); prices are
 * in INR before GST and delivery. Each product shows its real model from public/models/<sku>.glb
 * when there is one, otherwise a code-built stand-in of the right size.
 */
export type CategoryId = 'workstations' | 'desks' | 'tables' | 'task' | 'exec' | 'cafe' | 'lounge' | 'storage' | 'extras';
/** the tabs shown, in order; a tab with no products is hidden */
export const CATEGORIES: { id: CategoryId; label: string }[] = [
  { id: 'workstations', label: 'Workstations' }, { id: 'desks', label: 'Cabin tables' }, { id: 'tables', label: 'Meeting tables' },
  { id: 'task', label: 'Chairs' }, { id: 'exec', label: 'Executive' }, { id: 'cafe', label: 'Café' },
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
  /** a planning piece: Burosys confirms the model and price */
  generic?: boolean;
  /** not offered in the catalogue (pieces made to the size drawn in a customer's CAD layout) */
  hidden?: boolean;
  /** where the desk top's centre sits in the product's frame (x, z), when the top is not the whole footprint */
  topAt?: [x: number, z: number];
  note?: string;
  lead?: string;
  w: number; d: number; h: number;
  /** people this piece seats (chairs: 1; tables: places around it) */
  seats?: number;
  slots?: Slot[];
  /** where people sit, when the chair places cannot say (a chair inside the outline of an L-shaped piece): see `seatSidesOf` in model/rules.ts */
  seatSides?: { a: [x: number, z: number]; b: [x: number, z: number]; n: [x: number, z: number] }[];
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

const sideSlots = (w: number, d: number, n: number, both: boolean, gap = 0.2): Slot[] => {
  const out: Slot[] = [], step = w / n;
  for (let i = 0; i < n; i++) { const x = -w / 2 + (i + 0.5) * step; out.push([x, d / 2 + gap, Math.PI]); if (both) out.push([x, -d / 2 - gap, 0]); }
  return out;
};
const tableSlots = (w: number, d: number, perSide: number, ends: boolean): Slot[] =>
  [...sideSlots(w - (ends ? 0.3 : 0), d, perSide, true, 0.22), ...(ends ? [[w / 2 + 0.22, 0, -Math.PI / 2], [-w / 2 - 0.22, 0, Math.PI / 2]] as Slot[] : [])];
const list: Product[] = [];
const add = (p: Product) => list.push(p);

/*
 * The Burosys test package (sheet "Test Package for Nitish", December 2026): 12 products with their
 * Burosys SKU, size and price. Prices are per piece, except workstations, which the sheet prices
 * per user; a workstation here is the whole cluster, so its price is users × the per-user price.
 * Each product's model is public/models/<sku>.glb; without one, the code-built stand-in below is shown.
 */
const code = (sku: string, extra = '') => `Burosys SKU ${sku}${extra ? ` · ${extra}` : ''}`;
const PER_USER = (users: number, each: number) => `${users} users × ₹${each.toLocaleString('en-IN')}`;

/* ───────── workstations ───────── */
add({ sku: 'flexi-sharing-4', name: 'FLEXI sharing workstation, 4 users', cat: 'workstations', price: 4 * 13000,
  note: code('WFLX-LNR-SH-PB-1200-F', `1200 × 600 per user, linear sharing · ${PER_USER(4, 13000)}`),
  w: 2.406, d: 1.2, h: 1.171, seats: 4, surface: true, slots: sideSlots(2.406, 1.2, 2, true),
  roles: { top: TOP('lam-oak'), screen: SCREEN('fab-graphite'), frame: FRAME('met-white') }, build: b => B.bench(b, { n: 2, rows: 2 }) });
add({ sku: 'flexi-linear-2', name: 'FLEXI non-sharing workstation, 2 users', cat: 'workstations', price: 2 * 21200,
  note: code('WFLX-LNR-NSH-PB-1200-F', `1200 × 600 per user, linear · ${PER_USER(2, 21200)}`),
  w: 2.4, d: 0.64, h: 1.17, seats: 2, wall: true, surface: true, slots: sideSlots(2.4, 0.64, 2, false),
  roles: { top: TOP('lam-oak'), screen: SCREEN('fab-graphite'), frame: FRAME('met-white') }, build: b => B.bench(b, { n: 2, rows: 1 }) });

/* ───────── cabin and meeting tables ───────── */
add({ sku: 'loop-cabin', name: 'LOOP cabin table with side unit', cat: 'desks', price: 81100,
  note: code('CBLP-RST-PB-1800x750+1800', '1800 × 750 table with an 1800 side unit'),
  w: 1.8, d: 1.82, h: 0.776, seats: 1, surface: true, slots: [[0.2, 0.36, Math.PI]], topAt: [0, -0.515],
  // the person sits at the front edge of the 750-deep top, beside the side unit
  seatSides: [{ a: [-0.47, -0.14], b: [0.9, -0.14], n: [0, 1] }],
  roles: { top: TOP('lam-grey'), frame: FRAME('met-black') }, build: b => {
    // the table at the back, the user's side at the front, the side unit along its left end
    B.desk(new B.Builder(b.group(0, 0, -0.515), b.m), { w: 1.8, d: 0.75 });
    b.box(0.43, 0.72, 1.8, b.m.top, -0.685, 0, 0);
  } });
add({ sku: 'loop-meeting', name: 'LOOP meeting table, medium', cat: 'tables', price: 14300,
  note: code('MTLP-MD-PB-2400-1200', '2400 × 1200, two access flaps'),
  w: 2.4, d: 1.2, h: 0.75, seats: 8, surface: true, slots: tableSlots(2.4, 1.2, 3, true),
  roles: { top: TOP('lam-walnut'), frame: FRAME('met-black') }, build: b => B.table(b, { w: 2.4, d: 1.2, base: 'legs', power: true }) });

/* ───────── seating ───────── */
add({ sku: 'echo', name: 'ECHO task chair', cat: 'task', price: 12500, note: code('BS-ECHO', 'grey frame, 585 × 480 × 920–1000'),
  w: 0.646, d: 0.619, h: 0.981, seats: 1, tuck: true,
  roles: { seat: role('Seat', FABRICS, 'fab-graphite'), back: role('Back', MESHES), frame: FRAME('met-silver') }, build: b => B.taskChair(b, { back: 'mid' }) });
add({ sku: 'zara-3', name: 'ZARA sofa, 3 seater', cat: 'lounge', price: 92500, note: code('BS-ZARA', '6.5 ft, fabric up to ₹300/m'),
  w: 1.98, d: 0.9, h: 0.82, seats: 3, wall: true,
  roles: {}, build: b => B.sofa(new B.Builder(b.g, { seat: B.X.fabric }), { seats: 3, arms: 'round' }) });
add({ sku: 'zara-1', name: 'ZARA armchair, 1 seater', cat: 'lounge', price: 44000, note: code('BS-ZARA', 'single seater with arms, fabric up to ₹500/m'),
  w: 0.95, d: 0.9, h: 0.82, seats: 1,
  roles: { seat: role('Upholstery', FABRICS, 'fab-light') }, build: b => B.sofa(b, { seats: 1, arms: 'round' }) });
add({ sku: 'corse-016', name: 'Corse (016) centre table set', cat: 'lounge', price: 75000, note: code('BS-016', 'wood and metal centre table set'),
  w: 1.1, d: 0.65, h: 0.42, roles: { top: role('Top', [...TOPS, 'lam-marble'], 'lam-walnut'), frame: FRAME() }, build: b => B.table(b, { w: 1.1, d: 0.65, base: 'legs', h: 0.42 }) });
add({ sku: 'pebble-922b', name: 'Pebble (922B) side table', cat: 'lounge', price: 14500, note: code('BS-922B-TABLE', 'wood and metal side table'),
  w: 0.5, d: 0.5, h: 0.55, round: true, roles: { top: role('Top', [...TOPS, 'lam-marble'], 'lam-walnut'), frame: FRAME() }, build: b => B.table(b, { w: 0.5, d: 0.5, shape: 'round', base: 'disc', h: 0.55 }) });

/* ───────── storage ───────── */
const store = (sku: string, name: string, price: number, note: string, w: number, d: number, h: number, doors: number, kind: 'cabinet' | 'pedestal', wall = true) =>
  add({ sku, name, cat: 'storage', price, note, w, d, h, wall, roles: { body: role('Body', TOPS, 'lam-white') }, build: b => B.storage(b, { w, d, h, doors, kind }) });
store('dp-3', 'DP drawer pedestal, 3 drawer', 7000, code('STR-DP-PB-685 x 450 x 450-STD', 'H685 × D450 × W450, central locking'), 0.45, 0.492, 0.685, 1, 'pedestal', false);
store('lhs-1200', 'LHS low-height storage, 1200', 19200, code('STR-LHS-PB-1200 x 400 x 1200-STD', '1200 × 400 × 1200, 3 shutters, 2 shelves'), 1.2, 0.444, 1.2, 3, 'cabinet');
store('fhs-800', 'FHS full-height storage, 800', 28800, code('STR-FHS-PB-800 x 400 x 2400-STD', '800 × 400 × 2400, 2+2 shutters, 2+2 shelves'), 0.8, 0.444, 2.4, 2, 'cabinet');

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
/**
 * Planning pieces at the size drawn in a customer's CAD layout, for shapes nothing in the catalogue
 * is close to. The sku carries everything, so a saved design can rebuild them:
 * cad-desk-2000x610, cad-table-3200x1220, cad-round-1320, cad-store-910x430-low | -full.
 */
export function cadProduct(sku: string): Product | null {
  if (PRODUCT[sku]) return PRODUCT[sku];
  const m = /^cad-(desk|table|round|store|counter)-(\d{2,5})(?:x(\d{2,5}))?(?:-(low|full))?$/.exec(sku); if (!m) return null;
  const w = +m[2] / 1000, d = +(m[3] ?? m[2]) / 1000, size = m[3] ? `${m[2]} × ${m[3]}` : `Ø ${m[2]}`;
  const base = { sku, price: null, generic: true, hidden: true, w, d, note: 'Sized from your CAD layout. Burosys will suggest the closest model.' };
  let p: Product;
  if (m[1] === 'store') { const h = m[4] === 'full' ? 2.1 : 0.9; p = { ...base, name: `${m[4] === 'full' ? 'Full-height' : 'Low'} storage, ${size} mm`, cat: 'storage', h, wall: true, roles: { body: role('Body', TOPS, 'lam-white') }, build: b => B.storage(b, { w, d, h, doors: Math.max(1, Math.round(w / 0.45)), kind: 'cabinet' }) }; }
  else if (m[1] === 'counter') p = { ...base, name: `Counter, ${size} mm`, cat: 'storage', h: 0.9, roles: { body: role('Body', TOPS, 'lam-white') }, build: b => B.storage(b, { w, d, h: 0.9, doors: Math.max(1, Math.round(w / 0.6)), kind: 'cabinet' }) };
  else if (m[1] === 'round') p = { ...base, name: `Round table, ${size} mm`, cat: 'tables', h: 0.75, round: true, surface: true, roles: { top: TOP('lam-walnut'), frame: FRAME() }, build: b => B.table(b, { w, d, shape: 'round', base: 'disc' }) };
  else if (m[1] === 'table') p = { ...base, name: `Table, ${size} mm`, cat: 'tables', h: 0.75, surface: true, roles: { top: TOP('lam-walnut'), frame: FRAME() }, build: b => B.table(b, { w, d, base: w > 2.6 ? 'panel' : 'legs' }) };
  else p = { ...base, name: `Desk, ${size} mm`, cat: 'desks', h: 0.75, surface: true, roles: { top: TOP('lam-oak'), frame: FRAME('met-white') }, build: b => B.desk(b, { w, d, modesty: true }) };
  registerProduct(p); return p;
}
export const defaultFinish = (p: Product): Record<string, string> => Object.fromEntries(Object.entries(p.roles).map(([k, r]) => [k, r.def]));
export const SITE = 'https://www.burosys.com';
