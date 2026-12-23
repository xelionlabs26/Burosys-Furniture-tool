/**
 * What a layer or a block of a CAD drawing is, told from its name the way a person reading the
 * drawing would: "A-WALL" is wall, "I-FLOR-PFIX" is a plumbing fitting, "CHIAR" is a chair spelt wrong.
 *
 * This file is the vocabulary. A new drawing that uses words we have not met is taught here, in one
 * line, and nowhere else. Names come from the customer's file: nothing here is sent anywhere.
 */
export type CadClass =
  /** what makes rooms: walls, columns, partitions, glazing, windows */
  | 'wall'
  | 'door'
  /** desks, tables, storage, sofas */
  | 'furniture'
  /** chairs and stools */
  | 'seat'
  /** rugs, plants, artwork: never furniture, never counted */
  | 'decor'
  /** toilets, basins, sinks and what goes with them */
  | 'fixture'
  /** fridges, printers, screens, fire equipment */
  | 'equipment'
  /** electrical, air-conditioning, ceiling, structure overhead */
  | 'services'
  /** floor and wall finishes, stairs, floor patterns, cladding */
  | 'finish'
  /** text, dimensions, tags, title blocks, sheet frames, elevations and sections */
  | 'note'
  | 'unknown';

/*
 * Checked in this order, so the more telling word wins: "I-FURN-TAG" is a tag, "I-WALL-PFIX" a
 * fitting on a wall, "I-PART-DOOR" a door, "COLUMN CLADDING" a finish.
 * `\b` words must stand alone; the rest may sit inside a longer word ("1bsofa", "Sanitrywere").
 */
const VOCAB: [CadClass, RegExp][] = [
  ['note', /text|\btxt|\banno|\baano|\bdims?\b|dimension|\btags?\b|\biden\b|symbol|title|border|\bformat\b|defpoints|\bgrids?\b|\bsect\b|section|\belev\b|elevation|\bdtl\b|detail|\bnum\b|number|legend|north|viewport|\bvp\b|leader|\bnotes?\b|\blevel\b|\bmark|hatch|\bpatt|\bsite\b|\broad\b|landscape|\bsheet\b|\bframe\b|revision|\bkey ?plan|schedule|\bcentre ?line|center ?line|\bcl\b|\baxis\b|\bhidden\b|construction ?line|setting ?out|demol|dismantl|\bcol(?:umn)?s? (?:cent|grid|line)|grid ?line/],
  ['decor', /people|\bcars?\b|vehicle|plant|\btree|\bpalm\b|\bdec\b|decor|\brugs?\b|carpet|\bart\b|artwork|painting|sculpt|\bvase|planter|accessor|\bmat\b|curtain|\bblind/],
  ['fixture', /\bpfix\b|sanit|toilet|\bw ?c\b|\bewc\b|\biwc\b|plumb|basin|\bsink|urinal|\bur\b|commode|faucet|\btap\b|shower|\bbath|dispenser|dustbin|\bbin\b|grab ?bar|stop ?cock|\btrap|nahani|\bdrain|\bwash\b|lavator|\bcistern|bidet|\bjet ?spray|hand ?dryer|mirror/],
  ['equipment', /\beqpt?\b|equip|\bav\b|applian|\bfire\b|fridge|refriger|microwave|\boven\b|printer|copier|xerox|\bmfd\b|\btv\b|televis|\bscreen\b|projector|\bserver ?rack|\bups\b|vending|coffee ?m|water ?cooler|water ?disp|\bcpu\b|monitor|\blaptop|\bcomputer|\bega\b|hose ?reel|extinguish/],
  ['services', /\belec|\bele\b|\bpowr\b|\bpower\b|\blight|\blite\b|\bjb\b|switch|socket|\bdata\b|cable|\btray\b|conduit|raceway|hvac|\bduct|\bac\b|cassette|diffus|grill|sprink|\bclng\b|ceil|\brcp\b|\bbeam|bracing|sleeve|\bwaste\b|\bwater\b|\bsmoke\b|detector|\bcctv\b|\bspeaker|\bfan\b|\bdb\b|\bldb\b|\bfcu\b|\bahu\b|\bclg\b|\bfc\b|wiring|\blooping\b|\bcoves?\b|pelmet/],
  ['finish', /\bflor\b|\bflr\b|floor|\btile|granite|marble|\bstone\b|skirting|finish|cladding|\bdado\b|veneer|panel+ing|laminate|\bpaint|\bstrip\b|\bstrs\b|stair|\bstep|\bramp\b|\blift\b|elevator|\bhral\b|handrail|railing|\bslab\b|threshold|\bpaver|wall ?paper/],
  ['door', /door|\bdr\b|\bshutter/],
  ['seat', /chair|\bchar\b|\bch ?\d|seat|stool|sofa|couch|\bbench|lounger|\bpouf|ottoman|settee/],
  ['furniture', /furn|\bfur\b|\bdesk|table|\btbl\b|workst|work ?station|\bw ?s\b|storage|cabinet|credenza|locker|pedestal|\bped\b|shel[fv]|\brack\b|cupboard|wardrobe|console|counter|\bmodu\b|(?<!part )(?<!partition )\bmodular\b|\bff ?e\b|millwork|casework|joinery|\bloose\b|cubicle|\bpod\b|booth|\bbed\b|\bcot\b|reception ?(?:desk|table)|compactor/],
  ['wall', /wall|\bpart\b|partition|\bprtn\b|\bptn\b|gypsum|(?<!\bdt )\bgyp\b|\bdry ?wall|block ?work|\bcmu\b|\baac\b|brick|mason|\brcc\b|\bcols?\b|column|\bclmn\b|pillar|\bglaz|\bglz\b|glass|\bglss\b|\bgl\b|window|\bwndw\b|\bwin\b|facade|mullion|\bcore\b|\bshaft\b|\bjamb\b|\bplas\b|structure|\bstruc\b|\bdgu\b/],
];

/** words people get wrong often enough to check for a near miss */
const KEY_WORDS: [string, CadClass][] = [
  ['furniture', 'furniture'], ['chair', 'seat'], ['chairs', 'seat'], ['table', 'furniture'], ['tables', 'furniture'], ['storage', 'furniture'], ['cabinet', 'furniture'], ['workstation', 'furniture'],
  ['partition', 'wall'], ['window', 'wall'], ['windows', 'wall'], ['column', 'wall'], ['columns', 'wall'], ['glass', 'wall'], ['glazing', 'wall'],
  ['toilet', 'fixture'], ['sanitary', 'fixture'], ['plumbing', 'fixture'], ['plant', 'decor'], ['plants', 'decor'], ['carpet', 'decor'],
  ['electrical', 'services'], ['ceiling', 'services'], ['lighting', 'services'], ['elevation', 'note'], ['dimension', 'note'], ['dimensions', 'note'], ['flooring', 'finish'], ['doors', 'door'],
];

/** one edit away: a letter missing, added or changed, or two letters swapped */
function near(a: string, b: string): boolean {
  const la = a.length, lb = b.length; if (Math.abs(la - lb) > 1) return false;
  let i = 0; while (i < la && i < lb && a[i] === b[i]) i++;
  if (i === la && i === lb) return true;
  const rest = (x: number, y: number) => a.slice(x) === b.slice(y);
  return rest(i + 1, i + 1) || rest(i + 1, i) || rest(i, i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(i + 2, i + 2));
}

const memo = new Map<string, CadClass>();
/** the name with an xref's bound prefix dropped, in lower case, words and numbers apart */
export function plainName(name: string): string {
  return name.replace(/^.*\$\d+\$/, '').replace(/^.*\|/, '').toLowerCase().replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** which floor or which sheet it is on says nothing about the thing: "5TH FLOOR WALL", "FURNITURE LAYOUT - DOOR" */
const PLACE = /\b(?:(?:ground|first|second|third|fourth|fifth|top|typical|upper|lower|terrace|basement|mezzanine|\d+(?: ?(?:st|nd|rd|th))?) (?:floor|flr)(?: plan)?|(?:floor|furniture|layout) plan|(?:furniture|floor|office) layout)\b/g;
/** words that say which one it is, not what it is: "WALL - FIRE RATED", "PARTITION 75 MM", "DOOR (TOILET)" */
const WHICH = '(?: (?:fire|rated|fr|hr|toilet|lift|stair(?:case)?|core|shaft|duct|ext(?:ernal|erior)?|int(?:ernal|erior)?|new|old|exist(?:ing)?|full|half|high|low|height|ht|type|thk|thick|mm|\\d+|[a-z]))*$';
const WALLS = '(?:walls?|partitions?|part|prtn|ptn|glazing|windows?|brick ?work|block ?work|masonry)', DOORS = '(?:doors?|shutters?)', SEATS = '(?:chairs?|stools?|sofas?)';
const isWall = new RegExp(`\\b${WALLS}${WHICH}`), isDoorName = new RegExp(`\\b${DOORS}${WHICH}`), isSeat = new RegExp(`\\b${SEATS}${WHICH}`);
/** notes about a wall or a door are not walls and doors */
const ABOUT = /text|\btxt|\banno|\bdims?\b|dimension|\btags?\b|\biden\b|\belev\b|elevation|\bsect\b|section|\bdtl\b|detail|hatch|\bpatt|demol|dismantl|schedule|legend|symbol|hidden|\bdt\b/;
const SITS = /furn|table|\bdesk|workst|work ?station|storage|cabinet|cubicle/;
/**
 * The last word names the thing and the words before it say which one: a "TOILET PARTITION", a "CURTAIN WALL" and a
 * "FIRE RATED PARTITION" are walls and a "TOILET DOOR" is a door, though toilet, curtain and fire are words of their own.
 */
function headOf(n: string): CadClass | null {
  if (ABOUT.test(n)) return null;
  // "MEETING TABLE WITH CHAIRS" and "4 SEATER TABLE" are tables; a "DESK CHAIR" is a chair
  if (/table|\bdesk|workst|work ?station/.test(n) && /chair|seater/.test(n)) return isSeat.test(n) && !/with|and|\bn\b/.test(n) ? 'seat' : 'furniture';
  if (isDoorName.test(n) || (/door/.test(n) && isWall.test(n))) return 'door';
  return isWall.test(n) && !SITS.test(n) ? 'wall' : null;
}

/** what a layer name or a block name says the thing is; 'unknown' when it says nothing */
export function classOf(name: string): CadClass {
  const hit = memo.get(name); if (hit) return hit;
  const whole = plainName(name), n = whole.replace(PLACE, ' ').replace(/ +/g, ' ').trim() || whole;
  let out: CadClass = 'unknown';
  // a name AutoCAD made up ("A$C7CE12493", "*U308") says nothing, whatever letters it happens to hold
  if (!/^(?:a\$c?[0-9a-f]{5,}|\*[a-z]\d*)$/i.test(name.replace(/^.*\$\d+\$/, '').replace(/^.*\|/, ''))) {
    const head = headOf(n);
    if (head) out = head; else for (const [k, re] of VOCAB) if (re.test(n)) { out = k; break; }
  }
  if (out === 'unknown') {
    // a misspelt word: "chiar", "funiture", "furnitre"
    search: for (const w of n.split(' ')) { if (w.length < 5) continue; for (const [word, k] of KEY_WORDS) if (near(w, word)) { out = k; break search; } }
  }
  if (memo.size < 5000) memo.set(name, out);
  return out;
}

/** what every line (`leaf`) and every placed block (`ref`) of a drawing is, in the order of its flattened lists */
export interface Classes {
  leaf: CadClass[]; ref: CadClass[];
  /** the layer that speaks for each block: the one most of its lines are drawn on when that says more than the layer it is placed on */
  refLayer?: string[];
}

/** classes that never make a room: a line of one of these is never a wall */
export const NEVER_WALL: ReadonlySet<CadClass> = new Set(['furniture', 'seat', 'decor', 'fixture', 'equipment', 'services', 'finish', 'note', 'door']);
/** what stands on the floor of a plan, as opposed to notes about it */
export const CONTENT: ReadonlySet<CadClass> = new Set(['wall', 'door', 'furniture', 'seat', 'fixture']);

/** which service room a fitting belongs to, by its block or layer name; null when it does not say */
export function wetKind(name: string): 'toilet' | 'pantry' | null {
  const n = plainName(name);
  if (/\bsink|fridge|refriger|microwave|\boven\b|pantry|kitchen|coffee|water ?cooler|water ?disp|vending|\bhob\b|chimney/.test(n)) return 'pantry';
  if (/\bw ?c\b|\bewc\b|\biwc\b|urinal|\bur\b|toilet|commode|cistern|bidet|shower|jet ?spray|sanit|\bpfix\b|basin|lavator|grab ?bar|hand ?dryer/.test(n)) return 'toilet';
  return null;
}

/** a column of the building, by its layer or block name ("A-COLS", "COL. EZ", "COLUMN CLADDING") */
export const isColumn = (name: string) => /\bcols?\b|column|\bclmn\b|pillar/.test(plainName(name)) && !/cent(?:re|er)|\bgrid|\blines?\b/.test(plainName(name));
/** glass in a wall, by its layer or block name: glazing, windows, glass partitions ("A-GLAZ", "A-WNDW", "I-PART MODULAR-DGU") */
export const isGlass = (name: string) => /\bglaz|\bglz\b|glass|\bglss\b|\bsgu\b|\bgl\b|window|\bwndw\b|\bwin\b|\bdgu\b|mullion|curtain ?wall/.test(plainName(name));
