/** All plan geometry is in metres. x runs left→right on the drawing, z runs top→bottom. */
export type Rect = [x0: number, z0: number, x1: number, z1: number];

export type RoomType =
  | 'open' | 'cabin' | 'meeting' | 'conference' | 'reception'
  | 'lounge' | 'pantry' | 'utility' | 'corridor';

export interface Room {
  id: string;
  name: string;
  type: RoomType;
  /** A room is a union of axis-aligned rectangles, so L- and T-shapes need no special case. */
  rects: Rect[];
}

/** open: two spaces meet with no wall between them (open-plan); nothing is built there */
export type OpeningKind = 'door' | 'glassdoor' | 'window' | 'glazing' | 'open';

export interface Opening {
  id: string;
  kind: OpeningKind;
  /** true: the wall runs along x at z = c. false: it runs along z at x = c. */
  hz: boolean;
  c: number;
  /** centre of the opening along the wall */
  u: number;
  w: number;
}

export interface Plan {
  /** ceiling height */
  height: number;
  rooms: Room[];
  openings: Opening[];
}

export interface Item {
  id: string;
  sku: string;
  x: number;
  z: number;
  /** rotation about the vertical axis, radians */
  r: number;
  /** finish chosen per role, e.g. { top: 'oak', frame: 'black' } */
  fin: Record<string, string>;
}

export type WallMode = 'cut' | 'up' | 'down';

export interface Design {
  plan: Plan;
  items: Item[];
  /** floor finish per room id */
  floors: Record<string, string>;
  wallFinish: string;
  light: 'morning' | 'noon' | 'evening' | 'night';
  /** layout-check entries the user chose to ignore (`Violation.key`) */
  ignoredChecks?: string[];
}

export const ROOM_TYPES: Record<RoomType, { label: string; floor: string; hue: string }> = {
  open: { label: 'Open office', floor: 'carpet-grey', hue: '#7d9bb5' },
  cabin: { label: 'Cabin', floor: 'carpet-charcoal', hue: '#9a86b8' },
  meeting: { label: 'Meeting room', floor: 'carpet-blue', hue: '#5fa39a' },
  conference: { label: 'Conference room', floor: 'wood-oak', hue: '#4f8f6b' },
  reception: { label: 'Reception', floor: 'stone-terrazzo', hue: '#c79a55' },
  lounge: { label: 'Lounge / breakout', floor: 'wood-oak', hue: '#c9805e' },
  pantry: { label: 'Pantry / café', floor: 'vinyl-light', hue: '#b9a35a' },
  utility: { label: 'Utility / store', floor: 'concrete', hue: '#8c8f94' },
  corridor: { label: 'Corridor', floor: 'vinyl-light', hue: '#a8a39a' },
};

export const OPENING_KINDS: Record<OpeningKind, { label: string; width: number }> = {
  door: { label: 'Door', width: 0.9 },
  glassdoor: { label: 'Glass door', width: 0.9 },
  window: { label: 'Window', width: 1.5 },
  glazing: { label: 'Glass partition', width: 2.4 },
  open: { label: 'Open (no wall)', width: 99 },
};

let seq = 0;
export const uid = (p = 'i') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
