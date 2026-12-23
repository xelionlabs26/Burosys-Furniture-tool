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

/** what a wall is built as when it is not a plain wall */
export type WallKind = 'glass' | 'gypsum';
/** the film on a glass partition: a frosted band with clear stripes above and below it, all frosted, or none */
export type GlassFilm = 'band' | 'frost' | 'clear';
/**
 * A wall built as a partition. Walls are derived from the rooms and have no identity of their own,
 * so a partition is pinned to its wall by a point on it: the wall along x at z = c (or along z at x = c) that passes u.
 */
export interface Partition {
  id: string;
  hz: boolean;
  c: number;
  u: number;
  kind: WallKind;
  film?: GlassFilm;
  /** where the partition stops, in metres from the floor; none means it runs up to the ceiling */
  top?: number;
}

/**
 * A column of the building: a pillar from floor to ceiling, as a box along the plan's axes.
 * `x`, `z` is its middle; `w` runs along x and `d` along z, in metres. It is part of the building, not furniture.
 */
export interface Column {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface Plan {
  /** ceiling height */
  height: number;
  rooms: Room[];
  openings: Opening[];
  partitions?: Partition[];
  /** the building's columns, read from a CAD drawing */
  columns?: Column[];
}

/** Where power and data come in: a floor box, or a riser on a wall (`wall` set, `r` the way it faces). */
export interface CablePoint {
  id: string;
  x: number;
  z: number;
  wall?: boolean;
  r?: number;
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
  /** the drawn piece it was placed for (e.g. "d17"), when it came from the customer's drawing */
  src?: string;
}

export type WallMode = 'cut' | 'up' | 'down';

/** what the visitor told us about their team (the chat while the plan is read), and the look they chose */
export interface Profile {
  /** ids from `src/catalog/styles.ts`: INDUSTRIES, MOTIVES, STYLES */
  industry?: string;
  motive?: string;
  /** ids from TEAM_SIZES, WORK_STYLES, SPACES and MOVE_TIMES in `styles.ts` */
  size?: string;
  work?: string;
  spaces?: string[];
  when?: string;
  /** the company's website, as typed */
  website?: string;
  style?: string;
  /** the visitor closed the questions: do not offer them again */
  skipped?: boolean;
}

export interface Design {
  plan: Plan;
  items: Item[];
  /** floor finish per room id */
  floors: Record<string, string>;
  wallFinish: string;
  light: 'morning' | 'noon' | 'evening' | 'night';
  /** layout-check entries the user chose to ignore (`Violation.key`) */
  ignoredChecks?: string[];
  /** the team's answers and chosen look; kept when a new plan is opened */
  profile?: Profile;
  /** the bill of quantities of the CAD layout this design was started from */
  boq?: DrawingBoq;
  /** what "Furnish this office for me" placed, so "Try another style" can take back that and nothing else */
  furnished?: FurnishedBy;
  /** the next steps the customer has closed ("Not now") */
  nextOff?: NextStep[];
}

/** The last time "Furnish this office for me" ran on this design. */
export interface FurnishedBy {
  /** the design style it was furnished in */
  style: string;
  /** the pieces it placed; a piece the customer adds or copies is never in here */
  ids: string[];
  /** the rooms it furnished */
  rooms: string[];
  /** people it gave a desk */
  seats: number;
  /** the team size it stopped at ("26-50"), and how many the office would seat with no limit */
  size?: string; room?: number;
}
/** what the bar on the 3D view offers next */
export type NextStep = 'drawing' | 'empty' | 'after';

/** what a line of the drawing's bill of quantities is */
export type BoqKind = 'chair' | 'run' | 'sharing' | 'cabin' | 'meeting' | 'round' | 'desk' | 'table' | 'counter' | 'storage' | 'sofa' | 'tall' | 'other';
/** One type of furniture as drawn in a CAD layout, and what was placed for it. */
export interface BoqLine {
  kind: BoqKind;
  /** drawn size in millimetres, long side first; a round table has its diameter in both */
  w: number; d: number;
  /** the CAD block it was drawn with, when it was drawn as a block */
  block?: string;
  /** how many are drawn, and how many people sit at each (a chair seats one) */
  qty: number; seats: number;
  /** products placed for all of them together: sku → pieces */
  placed: Record<string, number>;
  /** 'match': a catalogue product; 'drawn': shown at the drawn size, priced on request; 'none': nothing placed */
  fit: 'match' | 'drawn' | 'none';
  /** people drawn at these pieces that the placed products have no seat for */
  unseated?: number;
  /** where each one is drawn, in plan metres (one point per piece, so `at.length` is `qty`); gives the count per room */
  at?: [number, number][];
  /** the drawn piece each of those is (Item.src), in the same order as `at` */
  ids?: string[];
}
export interface DrawingBoq {
  file: string;
  lines: BoqLine[];
  /** every block placed on the plan, with how many times: what AutoCAD's BCOUNT lists */
  blocks: { name: string; count: number }[];
  /** read by the AI reader from a picture or PDF of the plan: less exact than a CAD file */
  from?: 'picture';
  /** drawn pieces that can be furnished more than one way: each way, in plan metres (the review panel) */
  alts?: Record<string, DrawnAlts>;
  /** what is furnished for each of those now */
  chosen?: Record<string, DrawnChoice>;
}

/** a piece to place: plan metres, r as in Item */
export interface Seed { sku: string; x: number; z: number; r: number }
/** for a drawn piece: our workstations (flexi), the drawn size (drawn), the nearest product of its kind (near), or nothing */
export type DrawnChoice = 'flexi' | 'drawn' | 'near' | 'removed';
export type DrawnAlts = Partial<Record<Exclude<DrawnChoice, 'removed'>, Seed[]>>;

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

export const WALL_KINDS: Record<WallKind, { label: string; note: string }> = {
  glass: { label: 'Glass partition', note: 'Glass in a slim black aluminium frame' },
  gypsum: { label: 'Gypsum partition', note: 'Gypsum board on a metal frame, painted' },
};
export const GLASS_FILMS: Record<GlassFilm, string> = { band: 'Frosted band', frost: 'Fully frosted', clear: 'Clear' };
/** heights a partition can stop at below the ceiling, in metres: door height and a desk-height screen */
export const PARTITION_TOPS = [2.1, 1.2] as const;

export const OPENING_KINDS: Record<OpeningKind, { label: string; width: number }> = {
  door: { label: 'Door', width: 0.9 },
  glassdoor: { label: 'Glass door', width: 0.9 },
  window: { label: 'Window', width: 1.5 },
  glazing: { label: 'Glass partition', width: 2.4 },
  open: { label: 'Open (no wall)', width: 99 },
};

let seq = 0;
export const uid = (p = 'i') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
