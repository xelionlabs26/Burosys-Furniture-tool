# Build plan: space-planning rules (items 1–4)

Status: **built on 5 Dec 2026** (rules, 3D feedback, Layout check, 2D furniture and Measure tool). What was built and where it differs from this plan is in §12. Still open: the route check and the other points in §11.
Read first: `CLAUDE.md` (conventions), `src/model/placement.ts`, `src/model/walls.ts`, `src/catalog/products.ts` (slots), `src/three/engine.ts` (`updateGhost`, `move`, `up`, rotate at `blockedBy(... r)`), `src/state/store.ts`.

## 1. What the client asked for

From the 4 Dec 2026 review (`README.md` items 1–4):

1. **Seat to wall:** from the desk edge where a person sits to the wall behind them, at least 3–3.5 ft.
2. **Back to back:** two rows of people sitting back to back need at least 6 ft between the desk edges. "They should not be able to do this."
3. **Doors:** furniture at least 4 ft from a door; nobody seated right beside a door as you walk in.
4. **Aisles:** a minimum walkway between rows, and a way to measure gaps in the 2D plan.

Goal: the planner behaves like an experienced space planner. It stops or flags layouts a Burosys designer would reject, says why in plain words with numbers, and shows the zones it is protecting.

## 2. Rule values

All values live in one place, `src/model/rules.ts` → `RULES`, in metres. The UI always shows metres with feet: "1.07 m (3′6″)". **Decided on 5 Dec 2026 (Q3, Q4 in `README.md`):** the client's values are used where the client gave one; the researched defaults are used where the client gave none.

| Key | Default | Feet | Meaning | Source / note |
|---|---|---|---|---|
| `seatToWall` | 1.07 | 3′6″ | Seat-side desk edge to any wall, or to the body of another piece (storage, a desk's back) | Client's value ("3½ ft"). Research agrees: 0.90–1.07 m for the chair alone (§9) |
| `backToBack` | 1.83 | 6′0″ | Seat-side edge to seat-side edge when two people sit back to back | Client's value. Research: 1.80 m is the minimum, 2.0 m comfortable (§9) |
| `doorDepth` | 1.22 | 4′0″ | Clear depth in front of a door, on every side that has a room. Never less than the door leaf's width, so the swing is always clear | Client's value. Matches the push side of a door; the pull side ideally gets 1.52 m (§9) |
| `seatBesideDoor` | 0.90 | 2′11″ | A seat zone must stay this far (along the wall) from the edge of a door | Client: "not seated right next to the door". Comfort only: no code sets it |
| `minGap` | 0.90 | 3′0″ | Narrowest gap between two pieces that still counts as a walkway. Smaller gaps are flagged, except pieces touching | Research: 0.90 m minimum, 1.0 m usual. Researched default (client gave none). The client's sample layout labels its passages 3′ and 3′8″ wide |
| `mainAisle` | 1.20 | 3′11″ | Width of the main route from the entrance to every room door (route check, §11) | Researched default (client gave none): 1.20 m minimum, 1.50 m preferred (§9). Phase 2 |
| `touching` | 0.05 | — | Pieces closer than this are one cluster (modular pieces snapped together) | Existing snap tolerance |
| `appliesTo` | `['workstations', 'desks', 'tables']` | — | Categories whose seats get rules 1–2 | Decided (Q4): all three |

The door zone's depth is `max(doorDepth, leaf)`. The leaf is the opening width `w` when `w ≤ 1.5 m`, and `w / 2` for a wider opening (taken as a double door).

Severity per rule, `RULES.severity`: `'block' | 'warn'` (decided, Q3):
- `back-to-back`: **block**. The client asked for this explicitly.
- `door`: **block**. The swing and the space in front of a door are the one rule real codes require (§9).
- `seat-wall`, `seat-piece`: **block**. These are comfort values, so one setting switches them to `warn` if the client later prefers.
- `seat-door`, `aisle`: **warn**.

Two ways out, as in professional planning tools (§9):
- **Hold Alt** while placing or dragging: the piece goes where it is put despite the rules. Alt already means "free" when rotating. The broken rule then appears in the Layout check like an imported piece's.
- **The toggle "Planning rules: on/off"** (like Snap) switches everything off. Default on, saved with the other settings.

The UI says "planning guidance", never "code compliant".

## 3. Definitions

**Seat side.** A side of a desk or table where people sit, in the product's own frame: an edge segment `(a, b)` on the piece and an outward unit normal `n` (pointing from the desk towards the person's back).

Derived automatically from `Product.slots` by `seatSidesOf(p)`, memoised per sku:
- A slot `[x, z, rot]` seats a person facing `f = (sin rot, cos rot)` (chairs face +z; π faces −z). The outward direction is `−f`, rounded to the nearest of ±x, ±z.
- Group slots by outward direction. For each group, if every slot lies **outside** the footprint rectangle on that side, the seat edge is the footprint's edge on that side, full length (for example `flexi-linear-2`: +z edge, 2.4 m; `flexi-sharing-4`: +z and −z edges).
- If any slot lies **inside** the footprint (L-shaped pieces such as `loop-cabin`, where the chair sits in the inner corner), the product **must** declare its seat sides by hand in `products.ts`: new optional field `seatSides?: { a: [x, z]; b: [x, z]; n: [x, z] }[]`. For `loop-cabin` the edge is the front of the 750-deep top: `a = [-0.47, -0.14]`, `b = [0.9, -0.14]`, `n = [0, 1]`. Check these numbers against the model before committing.
- Round tables (`p.round`) have no seat sides in this phase.
- A unit test asserts every product in `appliesTo` with `slots` resolves to at least one seat side, so a new product cannot silently skip the rules.

**World transform.** The same as `addChairs` in `store.ts`: local `(lx, lz)` → world `(x + c·lx + s·lz, z − s·lx + c·lz)`, `c = cos r`, `s = sin r`. Normals rotate the same way without the translation.

**Zones** (oriented rectangles, the existing `OBB` type from `placement.ts`):
- `seatZone(side, depth)`: one edge is the seat edge, extending `depth` outward along `n`.
- `doorZone(opening)`: for `door` and `glassdoor` only, a rectangle along the wall as long as the door (`w`; until 8 Dec it was `w + 2 × 0.30 m`, see §12), `max(doorDepth, leaf)` deep (§2), on **each side of the wall that has a room** (`roomAt` probe 5 cm off the wall). An exterior door gets its inside zone only. Doors have no stored swing direction, so both sides are protected.
- `entryZone(opening)`: the door zone widened by `seatBesideDoor` on both ends along the wall.

**Obstacles.**
- Walls are the solid runs of `wallsOf(plan)` (`solidRuns` in `placement.ts`; `open` runs are not walls; windows and glazing are).
- Furniture bodies are the footprints of items that are not `flat` and not `tuck`. Chairs are ignored by rules 1, 2 and 4 (they move), but chairs **do** count for rule 3 (a chair in a doorway is still in the way).

## 4. The checks

Each check returns `Violation` objects; nothing in `rules.ts` imports three.js or React.

```ts
export type RuleId = 'seat-wall' | 'seat-piece' | 'back-to-back' | 'door' | 'seat-door' | 'aisle';
export interface Violation {
  rule: RuleId;
  severity: 'block' | 'warn';
  itemId: string;            // the piece the rule protects or that breaks it
  otherId?: string;          // second piece, if any
  openingId?: string;        // the door, for door rules
  measured: number;          // metres, the actual clearance (0 when overlapping)
  required: number;          // metres
  at: [x: number, z: number];// where to draw the label (middle of the shortfall)
  key: string;               // stable id, e.g. "back-to-back:f12:f19"
}
```

1. **seat-wall**: `seatZone(side, seatToWall)` overlaps a wall run. `measured` = shortest distance from the seat edge segment to that wall rectangle.
2. **back-to-back**: sides A (item i) and B (item j ≠ i) with `nA · nB < −0.98`. Each edge lies in front of the other: `(mid(B) − mid(A)) · nA > 0`. Their edges overlap sideways by more than 0.10 m when projected on the edge direction. `measured` = gap between the edges along `nA`; fails if `< backToBack`.
3. **seat-piece**: `seatZone(side, seatToWall)` overlaps the body of another piece. Skip the pair if back-to-back already reported it, so only the stricter rule shows.
4. **door**: any non-flat footprint (chairs included) overlaps a `doorZone`. `measured` = distance from the footprint to the door opening segment.
5. **seat-door**: a `seatZone(side, 0.75)` (just the chair space) overlaps an `entryZone`.
6. **aisle**: two furniture bodies whose distance is between `touching` and `minGap`. Skip pairs already reported by another rule. Warn only.

Geometry helpers, in `rules.ts`:
- `polyDistance(a: OBB, b: OBB)`: 0 if the existing SAT `overlap` says they overlap; else the minimum vertex-to-edge distance in both directions (exact for convex quads).
- `segmentRectDistance(p, q, rect)`.
- Reuse `obb`, `corners`, `overlap` and `solidRuns` from `placement.ts`: export them instead of copying.

Public API:

```ts
/** every violation in the design (cached per design object, like wallsOf) */
export function checkDesign(w: World): Violation[];
/** violations that involve a piece if it stood at (x, z, r): its own seat zones, other pieces' zones it would enter, doors */
export function checkPlacement(w: World, it: Pick<Item, 'id' | 'sku'>, x: number, z: number, r: number): Violation[];
export const fmtLen: (m: number) => string; // "1.07 m (3′6″)"
```

`checkPlacement` must be symmetric. Placing desk A next to desk B can break **B's** seat zone even when A's own zones are clear.

Performance target: `checkPlacement` under 1 ms for 300 items on a laptop, because it runs on every pointer move. Pre-compute the world's seat sides, zones and door zones once per design (WeakMap on the design object). Test only the nearby pieces: pieces within `max(backToBack, seatToWall) + piece size`.

## 5. How the rules act

| Action | Rules on | Code |
|---|---|---|
| Placing a new piece (ghost) | A `block` violation turns the ghost red (`GHOST_BAD`); a click shows a toast naming the rule and the numbers instead of placing | `engine.updateGhost`, `engine.up` |
| Dragging a piece | It glides along the limit and stops there, like it stops at walls today. If the piece already broke a rule when the drag began (an imported layout), only **new** blocking violations stop it | `resolveMove` → `blockedBy(..., { rules })` |
| Rotating (R key, menu) | Refused if it creates a new blocking violation; toast | engine rotate path (`blockedBy(... r)`) |
| Copy | `freeSpotNear` looks for a spot with no blocking violation | `store.copyItem` |
| Add chairs | Unchanged, except a chair is not placed inside a door zone | `store.addChairs` |
| Imported layouts (CAD, item 7) | Never moved automatically; every violation is listed | `checkDesign` |
| Alt held while placing or dragging | Rules ignored for that move; the violation is listed | `engine` pointer handlers pass `rules: !e.altKey` |
| "Ignore" on a Layout check entry | That violation (by `key`) is hidden from the list, saved in `design.ignoredChecks` | `store` |
| Rules off | Everything as today | — |

**Rule snapping** (makes it feel intelligent): in `snapTarget`, when a seat side is within 0.15 m short of `seatToWall` or `backToBack`, move the piece out to exactly the limit. Do the same for door zones. The piece then "clicks" to the right distance instead of stopping 2 cm short on the 5 cm grid.

Toast wording (keep this style):
- "Leave 1.07 m (3′6″) behind a seat. This one is 0.85 m (2′9″) from the wall."
- "Back-to-back desks need 1.83 m (6′) between them. These are 1.40 m (4′7″) apart."
- "Keep 1.22 m (4′) clear in front of doors."
- Warnings start with "Check:", e.g. "Check: the walkway here is 0.70 m (2′4″); 0.90 m (3′) is the usual minimum."

## 6. What the user sees

- **While placing or dragging** a piece with seat sides: its seat zones on the floor as soft translucent rectangles, `seatToWall` deep. Neutral grey when clear, red where they break a rule. A small label at the shortfall reads "0.85 m — needs 1.07 m".
- **While placing anything:** door zones as light red hatched areas on both sides of each door.
- **Selected piece with a problem:** a red outline instead of the accent outline, and the reason in its action menu.
- **Plan check:** a line in the Furnish tab, "Layout check: all clear" or "3 things to look at". It opens a list:
  - Clicking an entry selects the piece and moves the camera to it.
  - Each entry has "Ignore".
  - Blocking rules are red; warnings are amber.

  This matters most after a CAD import.
- **Settings:** a "Planning rules" checkbox in the View tab next to "Snapping", and a toolbar button like "Snap on".

Implementation: new `src/three/zones.ts` builds floor overlays (flat `PlaneGeometry` quads at y = 0.012, `depthWrite: false`, under the outline ring). Labels are HTML elements positioned with `engine.project(x, 0.02, z)`, the same way the action menu is positioned today. Rebuild overlays only when the ghost or dragged piece moves to a new snapped spot, not every frame.

## 7. Item 4's measuring: the 2D furniture layer (phase 2)

The 2D editor (`src/ui/PlanEditor.tsx`) draws rooms and openings but **no furniture**. The client expects to see in 2D what is placed in 3D, and to measure aisles there. Item 14 (2D plan in the quotation) needs the same drawing. Build it once:

1. **`src/ui/plan2d/drawFurniture.ts`.** Draws each item as its footprint, an outline plus a light fill. Chairs are drawn as small rounded squares, and each desk's seat edge as a thicker line. It works on both the editor's canvas/SVG and an offscreen canvas for the PDF.
2. **A read-only furniture layer in `PlanEditor`,** shown by default with a toggle. Items are not editable there in this phase.
3. **Measure tool.** Click two points to get a distance in m and ft. Hover a selected piece to see dimension lines to the nearest wall or piece in its four directions. Overlay the seat zones and door zones with the same colours as in 3D.
4. **Re-use `drawFurniture` for item 14.**

## 8. Tests

Add `tests/rules.test.ts`, in the style of `tests/model.test.ts`. Use a 10 × 8 m room plan with one door, and the real `PRODUCT` footprints through `fp`. Every case states its numbers:

1. `flexi-linear-2` (seat side +z) at r = 0, seat edge 0.50 m from the south wall → `seat-wall`, measured ≈ 0.50, block. At 1.10 m → no violation.
2. The same desk rotated π/2 and π: the seat side follows the rotation (regression test for the transform).
3. Two `flexi-linear-2` back to back (seat sides facing each other's backs), edge gap 1.40 m → `back-to-back` 1.40; gap 1.90 → clear.
4. `flexi-sharing-4` (seats both sides) alone in the room centre → clear; next to a wall at 0.6 m on either long side → `seat-wall`.
5. Two desks facing the same way, the second 1.00 m in front of the first's seat side → `seat-piece` (seat zone hits the other desk's back).
6. Offset back-to-back desks whose edges overlap sideways by only 0.05 m → not back-to-back (sideways overlap threshold).
7. Storage unit 0.5 m in front of an interior door, on either side → `door`; 1.5 m away → clear. Exterior door: only the inside is protected.
8. A desk whose seat zone ends 0.3 m beside a door zone, along the wall → `seat-door` (warn).
9. Desk and storage 0.60 m apart → `aisle` (warn); 0.02 m apart → touching, clear; 1.00 m → clear.
10. A chair (`echo`) in a seat zone → ignored; a chair in a door zone → `door`.
11. `checkPlacement` symmetry: placing B so it breaks A's seat zone reports a violation with `itemId` A.
12. `loop-cabin` uses its hand-declared seat side; every product in `appliesTo` with slots resolves seat sides.
13. `fmtLen(1.07)` → "1.07 m (3′6″)", `fmtLen(1.83)` → "1.83 m (6′0″)".
14. With rules on, `resolveMove` dragging a desk towards a wall stops with the seat edge at ≥ 1.07 m. With rules off, it reaches the wall.
15. Performance: `checkPlacement` with 300 random desks, under 5 ms per call in the test environment (generous, to stay stable in CI).
16. A 1.30 m wide single door → its zone is 1.30 m deep (the leaf), not 1.22. A 1.80 m opening → 1.22 m (two 0.90 m leaves).
17. `resolveMove` with `rules: false` (Alt) places the desk 0.5 m from the wall. `checkDesign` then lists `seat-wall` for it.
18. A violation whose `key` is in `design.ignoredChecks` is left out of the Layout check list and its count. It still shows in that piece's action menu.

## 9. Research notes

Research done on 5 Dec 2026. Keep the table in §2 in step with it.

**Main finding:** no Indian code sets desk-to-wall or back-to-back spacing. Indian codes cover exits (fire) and doors and corridors (accessibility). The furniture values rest on the standard planning reference (Panero & Zelnik, *Human Dimension & Interior Space*), German workplace rules (ASR A1.2, A1.8), and published industry figures. That is why rules 1, 2 and 4 are "planning guidance" in the UI.

### Values from the sources (mm)

| Situation | Minimum | Usual | Basis |
|---|---|---|---|
| Desk edge to wall, chair only | 900 (never < 760) | 1000–1070 | Panero p.175: chair clearance "in no case less than 30 in" (762). ASR A1.2: 1.00 m deep movement area. Dimensions.com: 910–1070 |
| Desk edge to wall, someone walks behind the chair | 1500 | 1800 | Panero p.177–178: chair zone plus a 762–914 passage. **The client's "4 ft" (1220) is too tight for this** |
| Back to back, shared chair space, no walkway | 1800 | 2000 | Panero p.179–180: about 1525–1830 (read from the drawings' dimension keys; check against the book). ASR A1.2: movement areas may not overlap, so 2 × 1000. Red Hat's standard: 2100 |
| Back to back with a walkway between | 2400 | 3000 | Two chair zones plus an aisle: 762 + 762 + 914 = 2440 |
| Door swing | fully clear | radius = leaf | IBC 1005.7; UK Approved Document M vol 2 §3.14(g) |
| In front of a door, pull side | 1525 deep, + 455 beside | + 600 beside | ADA 404.2.4.1 (18 in, 24 preferred). Harmonised Guidelines 2016 §5.7.5: 650 beside the opening edge. ADM §3.10(c): 300 |
| In front of a door, push side | 1220 deep, + 300 beside | same | ADA (48 in; 12 in beside with closer and latch). Harmonised Guidelines 2016: 300. **The client's 4 ft matches this side** |
| Secondary aisle (between rows) | 900 | 1000 | Harmonised Guidelines 2021 §2.4.1(b): 900 clear. ADA 36 in. IBC 36 in under 50 people. ASR A1.8: 0.90 m up to 5 people, 1.00 m up to 20 |
| Main aisle to exits | 1200 | 1500 (1800 where wheelchairs pass) | ADM §3.14: 1200, 1800 for passing. Harmonised Guidelines 2016 §5.5.1: 1500 / 1800. IBC: 44 in (1118). ASR A1.8: 1.20 m up to 200 people |
| Path to one assigned desk | 600 | 600 | ASR A1.2. Not wheelchair-accessible |

"Do not seat someone right beside a door" has no code basis anywhere. It stays a comfort warning (`seat-door`).

### Where sources disagree
- **Behind the chair:** Panero's 762 is an absolute minimum; dealer guides say 915–1220; German rules say 1000. The client's 3′6″ (1070) sits at the top of the chair-only range. That is a sensible default.
- **Back to back:** Panero implies 1525–1830, German rules 2000, Red Hat 2100, Dimensions.com 1980–2440. The client's 6 ft (1830) is the accepted minimum. Some people would call it tight.
- **IBC office aisles:** the 2018 text said 36 in; 2021 says 44 in, or 36 in under 50 people. These are US figures, given for context only.
- **Not checked:** these are paywalled or members-only:
  - Neufert and Time-Saver Standards;
  - BCO guides, BIFMA G1 and ISO 21542;
  - the Steelcase, Herman Miller and Haworth planning guides.

### Indian codes: what applies, and what not to claim
- **NBC 2016 has been withdrawn.** BIS published the National Building Construction Standards **(NBCS) 2026, SP 7:2026, on 30 April 2026**.
  - It is advisory: it binds only where a state or city bye-law adopts it.
  - Many bye-laws still cite NBC 2016.
- **Offices (Group E), fire and life safety** (NBC 2016 Part 4; NBCS 2026 Part F):
  - **Exits:** at least two per floor. Exit doors at least 1000 × 2000 mm. Stairs at least 1.5 m wide.
  - **Distances:** travel to an exit at most 30 m (45 m sprinklered under NBC 2016, 60 m under NBCS 2026). Dead-end corridors at most 15 m.
  - **Exit width:** 6.5 mm per person on the level, 10 mm per person on stairs.
  - **Corridors:** NBCS 2026 §4.4.1(c) says tables, chairs and other objects in exit-access corridors "should be avoided".
  - **Aisle width:** no fixed office aisle width.
- **Accessibility:** the Harmonised Guidelines (Ministry of Housing and Urban Affairs).
  - **2016 edition (text checked):**
    - 900 mm clear door opening;
    - 650 mm pull side and 300 mm push side beside the door's opening edge;
    - 1500 mm accessible route;
    - 1200 mm corridor to turn 90° through a door;
    - doors should not open outwards into busy corridors.
  - **2021 edition:** 900 mm door and 900 mm minimum circulation, 1800 mm where two wheelchairs pass. These figures come from a third-party copy; the official PDF would not download.

The planner helps with these but **must not claim compliance**. A later, optional "Exit route" check (§11) can flag the obvious problems:
- furniture in the main route;
- a door with no 1.2 m route to it;
- a desk more than 30 m from an exit.

### How other planning tools show these problems
- **Revit:** no built-in clearances. Firms add see-through "clearance" solids to furniture families, which can be switched on or off. Clashes are found with an on-demand interference report, not live.
- **2020 Design (Cyncly):** a Collision button blocks overlaps, and Ctrl-drag overrides it. Remaining overlaps get a hatched warning pattern.
- **Chief Architect:** asks "Would you like to place it anyway?". Ctrl/Cmd-drag overrides.
- **Visuary (a configurator):** items turn red when they break a placement rule, and the alert clears when the item is moved.
- **No public documentation found** for clearance checks in CET Designer, pCon.planner, the IKEA planners, Planner 5D, Floorplanner or Rayon.

What we take from this, already in §5–6:
- live zones on the floor;
- red for blocking rules and amber for warnings;
- a modifier key to override (Alt);
- an issues list where each entry can be ignored.

### Sources
- NBC 2016 Part 4: https://nmcnagpur.gov.in/assets/300/2025/03/mediafiles/NBC2016-Part-IV.pdf
- NBCS 2026 Part F: https://dfes.goa.gov.in/wp-content/uploads/2026/05/sp7_2026_nbcs-212-1480.pdf
- BIS newsletter, May 2026 (NBCS release): https://www.bis.gov.in/wp-content/uploads/2026/05/May-Newsletter.pdf
- Harmonised Guidelines 2016: http://www.tcpo.gov.in/sites/default/files/TCPO/schemes/Harmonisedguidelinesdreleasedon23rdMarch2016.pdf
- Harmonised Guidelines 2021, official PDF: https://divyangjan.depwd.gov.in/upload/uploadfiles/2262.pdf (third-party text: https://codevisor.in)
- ADA, chapter 4 (doors): https://www.access-board.gov/ada/guides/chapter-4-entrances-doors-and-gates/
- Approved Document M vol 2: https://assets.publishing.service.gov.uk/media/60b0ea89d3bf7f43560e324a/Approved_Document_M_vol_2.pdf
- IBC 2021 means of egress: https://iccsafe.org/wp-content/uploads/2021-IBC-Means-of-Egress.pdf
- Panero & Zelnik, *Human Dimension & Interior Space* (1979), "The General Office", pp. 175–181
- ASR A1.2 summary: https://iba.online/en/knowledge/space-planning/office-planning/workspace-areas/
- ASR A1.8: https://www.baua.de/DE/Angebote/Regelwerk/ASR/ASR-A1-8
- Red Hat workstation standard: https://workyourway.redhat.com/en/workplace/space-types/workstation-assigned.html
- Dimensions.com: https://www.dimensions.com/element/office-workstation-clearances
- Revit clearance zones: https://kinship.io/blog/clearance-zones-in-revit
- Cyncly warning patterns: https://design.support.cyncly.com/hc/en-us/articles/19806626219921-Removing-warning-patterns
- Chief Architect KB-00829: https://www.chiefarchitect.com/support/article/KB-00829/
- Visuary help: https://visuary1.crunch.help/en/i-am-a-professional/for-professionals-some-elements-on-the-plan-are-red-what-does-this-mean

## 10. Step-by-step for Claude Code

Work on a feature branch. After each step: `npm test`, `npx tsc --noEmit`, commit with a clear message.

1. **Read** `CLAUDE.md` and this file. The values in §2 are decided.
2. **Export geometry** from `placement.ts` (`obb`, `corners`, `overlap`, `solidRuns`, `OBB`). No behaviour change; existing tests pass.
3. **Create `src/model/rules.ts`** with `RULES`, `fmtLen`, `seatSidesOf` (plus the `seatSides` field in `Product` and its value for `loop-cabin`), the zone builders and the distance helpers. Write tests 1, 2, 12 and 13 first, then make them pass.
4. **Implement the checks** in this order: `seat-wall`, `back-to-back`, `seat-piece`, `door`, `seat-door`, `aisle`. Add the matching tests (3–11) as you go. Then `checkDesign` (cached) and the symmetric `checkPlacement`.
5. **Wire into placement:** `blockedBy(w, it, x, z, r, opts?)` returns `'rule'` when a blocking violation is new. Thread the option through `resolveMove` and `freeSpotNear`. Add `rules: boolean` + `toggleRules()` to the store (persisted like `snap`) and pass it in from `worldOf` callers. Write test 14.
6. **Engine:** the ghost colour and click refusal with toast, drag gliding, rotate refusal, Copy, Add chairs (door zones only), and the Alt override (tests 17–18).
7. **Overlays:** `src/three/zones.ts` for seat zones and door zones with labels. Show them only while placing, dragging or selecting.
8. **Rule snapping** in `snapTarget`.
9. **UI:** the View-tab checkbox, the toolbar button, and the "Layout check" line and list.
10. **Check in the app** with a Playwright script against `npm run dev` (`window.__planner` gives `store` and `engine`). Place a desk 0.5 m from a wall: it should be refused with the toast. Drag a desk towards another back to back: it should stop at 1.83 m. Try a door zone. Take screenshots of each and look at them. Then run test 15 for speed.
11. **Commit, push, and update** the status in `CLAUDE.md` and `README.md`. Do not merge until Nitish says "merge".
12. **Phase 2:** the 2D furniture layer and measure tool (§7), together with item 14.

## 11. Later
- **Route check (phase 2, with the 2D layer).** Now planned in full in §13. Pairwise gaps (rule `aisle`) cannot see a route that is blocked further along, or a passage that runs behind chairs. Do it with a grid, on demand from the Layout check, not on every pointer move:
  1. Rasterise the floor at 5 cm.
  2. Mark as blocked: walls, furniture bodies, and each seat's chair zone (0.75 m deep).
  3. Compute a distance transform.
  4. Flood-fill from the entrance door through cells whose clearance is at least half the required width.
  5. Report:
     - room doors and seats not reachable with `mainAisle` (1.20 m) or `minGap` (0.90 m);
     - desks more than 30 m from an exit along the route.

  Behind a seat this asks for 0.75 + 0.90 = 1.65 m; between back-to-back rows with a walkway, 0.75 + 0.90 + 0.75 = 2.40 m. Both match the research. A 40 × 30 m floor is 480,000 cells, so it takes well under 50 ms.
- **Door swing from CAD door blocks** (item 7, phase 2). Use 1.52 m and 0.45–0.65 m beside the opening edge on the pull side, and 1.22 m and 0.30 m on the push side, instead of protecting both sides alike.
- Round tables' radial clearances.
- Storage door and drawer clearance: about 0.9–1.0 m in front of storage is common. Add it if the client asks.
- Fire-code compliance. These rules are planning guidance; the UI must not claim code compliance (§9).

## 12. What was built (5 Dec 2026)

Where things are:

- `src/model/rules.ts`: `RULES`, `seatSidesOf`, `checkDesign`, `checkPlacement`, `newRuleBreaks`, `openChecks`, `zonesFor`, `explain`, `fmtLen`. `src/model/obb.ts` holds the shared geometry (`obb`, `corners`, `overlap`, `polyDistance`).
- `src/model/placement.ts`: `blockedBy` returns `'rule'` when the world has `rules: true` and the move would break a blocking rule; `ruleNudge` moves a piece up to 0.3 m so it sits exactly on the limit.
- `src/three/engine.ts` and `src/three/zones.ts`: the piece in hand turns red with the measurement beside it ("0.85 m · needs 1.07 m (3′6″)"), the seat zone and nearby door zones are drawn on the floor, dragging stops at the limit, and holding **Alt** sets the rules aside for that one move. A standing piece that breaks a blocking rule gets a red outline when selected.
- `src/ui/Studio.tsx`: toolbar button "Rules on / off" (taken off the toolbar on 12 Dec 2026; the switch stays in the View tab), the same switch in the View tab, the **Layout check** at the top of the Furnish tab (grouped by rule, worst first, click to look at the piece, Ignore and bring back), and the reason on the selected piece's card.
- `src/ui/PlanEditor.tsx`: the furniture is drawn in the 2D plan (read-only, with a switch), and a **Measure** tool gives the distance between two clicked points in metres and feet. Points catch wall faces and furniture edges, corners first, and the second point squares up to the first.
- Tests: `tests/rules.test.ts` (19 tests).

Differences from the plan above, and why:

- **`noWalk` 0.40 m.** A gap under 0.40 m is not a walkway anyone would use (a desk beside a cabinet), so it is not flagged as a narrow walkway. Only gaps from 0.40 m to 0.90 m are.
- **Door leaf.** An opening up to 1.5 m wide is one leaf; wider is a pair of doors, each half the width.
- **Feet.** Whole feet print as "6′", not "6′0″".
- **A wall beside a desk is not a wall behind the seat.** The wall must stand in the space straight out from the seat edge. A wall that runs past the end of the desk, or that the desk slightly overlaps after a CAD import, is ignored. Found on the client's sample layout, where it raised false alarms.
- **Chairs and doors.** A chair counts as blocking a door only where the door itself swings (door width × one leaf deep), not in the whole 1.22 m space: chairs move.
- **A piece that already breaks a rule** (an imported layout, or one placed with Alt) can still be moved, as long as the move does not make it worse.
- **The clear space at a door is as wide as the door (8 Dec).** It was the door plus 0.30 m on each side (the push-side value for wheelchair approach, §9). On the client's small-office drawing that left no spot for a LOOP cabin table in a 3.00 × 2.95 m cabin with its door in a corner, although it fits in practice. The client's rule is "4 ft from a door", so the space is now the door's width, 1.22 m deep. The seat-beside-door warning still reaches 0.90 m past each edge of the door, as before. Test: "a cabin table fits a 3 × 3 m cabin with its door in a corner".
- **Placing several pieces.** After a click places a piece, the outline of the next one is hidden until the pointer moves away. Before, it was drawn again on the piece just placed, in red because the spot was taken, which looked like an error on the new piece.
- **2D drawing.** The furniture is drawn straight in the editor's SVG, not yet as a separate `drawFurniture` module. Item 14 (2D plan in the quotation) should pull it out then. The seat and door zones and the automatic dimension lines of §7 step 3 are not in 2D yet.

- **Warn, never block (10 Dec, Nitish).** The client wants a piece to go anywhere on the floor, even inside the clearances. Placing, dragging, turning, Copy and Add chairs now stop only at walls, other pieces and the room's edge (`worldOf(d, false)`). A spot inside the guidance turns the piece in hand amber (`GHOST_WARN`) with the seat zone in red and the measurement beside it; a click places it and the toast says what to check ("Placed. Leave 1.07 m (3′6″) behind a seat. This one is 0.40 m (1′4″) from the wall."). Dropping a dragged piece or turning one says the same ("Moved. …", "Turned. …"). The Layout check and the card list it as before. Alt and the 0.3 m "click onto the limit" nudge are no longer used: the piece goes where it is put. Copy still prefers a spot that keeps the guidance. `blockedBy` with `rules: true` still answers `'rule'`, for callers that want it. The switch in the View tab now turns the warnings off.

How the client's sample layout scores (for reference, not a target): main floor about 40 entries (22 at doors, 8 narrow walkways, 3 seat to wall, 3 back to back, 3 seat to the next piece, 2 seats beside a door), mezzanine about 26. Most door entries are storage units 1.0–1.2 m from a door, just inside the 1.22 m limit. The Layout check shows them grouped, and nothing is moved or removed on import.

**Columns (11 Dec 2026).** The building's columns, read from a CAD drawing, are part of the check: one behind a seat counts as a wall, and a piece 0.4 to 0.9 m from a free-standing column is a narrow walkway. Details in [the CAD plan, §15](cad-furniture-import.md#15-the-building-in-the-drawing-glass-columns-stairs-and-pieces-nobody-sits-at-built-10-dec-2026).

## 13. Next: route check and zones in 2D (build plan)

Written 8 Dec 2026. Two things are left from items 1–4.

### 13.1 Route check: can every seat be reached?

**Why.** The `aisle` rule looks at one gap between two pieces at a time. It cannot see a route that is blocked further along, a row whose only way in passes behind chairs, or a room that can only be reached by squeezing past a cabinet. The client asked for walkways between rows (item 4); a walkway is only useful if it connects.

**What it answers**, for the whole floor, on demand:
1. Can a person walk from the entrance to **every room door** along a path at least `mainAisle` wide (1.20 m, 3′11″)? Doors themselves are narrower; a door opening always counts as passable.
2. Can a person reach **every seat** along a path at least `minGap` wide (0.90 m, 3′)?
3. For each seat or door that cannot be reached: **where the narrowest point is** on the best way there, and how wide it is. "The way to this seat narrows to 0.72 m (2′4″) here." That is what the customer needs to fix it.
4. Later, if the client asks: desks more than 30 m from an exit along the route.

**How (pure, in `src/model/route.ts`, no three.js):**
1. **Grid.** Rasterise the floor inside the rooms at 5 cm. A 40 × 30 m floor is 480,000 cells.
2. **Blocked cells.** Wall solids (`deriveWalls` + `solidRuns`, with door openings left open), the bodies of non-`flat` pieces, chairs that are not tucked under a desk, and each seat's chair zone (`seatSidesOf`, 0.75 m deep). Rugs block nothing.
3. **Clearance.** A distance transform: for each free cell, the distance to the nearest blocked cell. Use the two-pass exact Euclidean transform (Felzenszwalb–Huttenlocher), O(cells).
4. **Widest route.** From the entrance, a "widest path" search: each cell gets the best bottleneck width (2 × clearance) of any path from the entrance. Clearance is a whole number of cells, so a bucket queue makes it O(cells), not a heap. Keep each cell's parent so the narrowest point on the way to any target can be traced back.
5. **Targets.** A room door is reached if the best width at the door's centre, coming from the entrance side, is at least `mainAisle` (open-plan rooms) or `minGap` (corridors and small rooms; decide in step 1 of the build, and write it down). A seat is reached if a cell along the outer edge of its chair zone has a best width of at least `minGap`.
6. **Entrance.** The doors on outside walls (`ext` walls, kind `door` or `glassdoor`). Several: start from all of them. None: say "Mark your main entrance" and let the user click a door to set `Plan.entrance` (a point on the door, like partitions are pinned). Until then the route check is off.
7. **Speed.** Run it when the Layout check opens and again 0.5 s after the last edit while it is open; never on every pointer move. Measure on the reference layout: the aim is under 50 ms. If it is slower, run it in a Web Worker.

**What the customer sees:**
- The Layout check (`Studio.tsx`) gets a group **"Walking routes"**, with entries like "2 seats can't be reached by a 0.90 m (3′) walkway" and "Meeting room: the way in narrows to 1.05 m (3′5″)". Clicking one frames the spot, as the other entries do. They are warnings, never blocks: the rules never move or remove pieces.
- A **"Show walking routes"** switch in the View tab: the reachable floor tinted pale green, narrow points marked with a short red bar across the path and the width beside it, unreachable seats ringed red. Draw it on the floor like the seat zones (`src/three/zones.ts`).
- The same picture in the 2D editor once 13.2 is built.

**Tests (`tests/route.test.ts`):**
- an empty room with a door: everything reachable;
- two rows 1.8 m apart, seats facing each other: the 0.30 m left between the chair zones fails; 2.4 m apart passes;
- a cabinet across a corridor leaving 0.7 m: the room behind is unreachable and the narrow point is at the cabinet, width 0.70 ± 0.05 m;
- a seat whose only way in is behind another row's chairs;
- no outside door: the check reports "no entrance" and nothing else;
- the reference layout from `samples/` (skipped without it): runs in under 100 ms in Node and gives a stable count; read the results once by eye before trusting them.

### 13.2 Zones in the 2D editor

**Why.** The seat and door zones show in 3D only while a piece is moved. In the 2D editor the customer sees outlines and can measure, but cannot see which spaces the rules protect or which pieces break them.

**What:**
- A switch **"Show planning guidance"** in the 2D editor, beside "Show furniture", on by default when furniture is shown.
- Each seat zone (0.75 m behind the seat edge, from `seatSidesOf`) as a light hatched band, and each door zone (the clear space at doors) the same way, in the colours used in 3D.
- A zone where a rule is broken in red, with the measurement beside it: "0.85 m · needs 1.07 m (3′6″)". The data comes from `openChecks`; each `Violation` already carries the pieces and the gap.
- Clicking a red mark shows the same sentence the Layout check uses (`explain`).
- After 13.1, the walking routes as in 3D.

**How:**
- Add `allZones(world)` to `src/model/rules.ts`: every seat zone and door zone as polygons in metres, each with the ids of the rules it breaks. `zonesFor` stays for the piece in hand.
- Draw them in `PlanEditor.tsx` under the furniture outlines. The furniture drawing is still inline in that file (see §12); move it and the zones into `src/ui/plan2d/furniture.tsx` first, as §12 suggested.
- The quotation's 2D layout (`src/quote/plan2d.ts`) stays as it is: the client did not ask for zones in the PDF.

**Tests:** `allZones` on the existing rule fixtures in `tests/rules.test.ts`: a desk 0.8 m from a wall gives one seat zone marked `seat-wall`; a clear layout gives zones with no marks.

### 13.3 Step-by-step for Claude Code

1. `src/model/route.ts`: grid, blocked cells, distance transform, widest path, targets. Tests first (13.1). Time it.
2. Entrance: outside doors; `Plan.entrance` and a "Mark your main entrance" step when there is none (store, `cleanDesign`, 2D editor click).
3. Layout check group and "Show walking routes" in 3D. Check in the app on the sample office and on `samples/reference-layout.dxf`. Screenshots at 1280×860 and 390×844 (touch).
4. `allZones` and the 2D zones (13.2), then the walking routes in 2D.
5. Update `CLAUDE.md` (planning rules bullet and roadmap row) and §12 of this file. Merge only when Nitish says "merge".

### 13.4 Open points
- Which width do corridors need: 1.20 m like a main aisle, or 0.90 m? Indian offices often have 1.2–1.5 m corridors. Proposed: 1.20 m in open-plan rooms and corridors, 0.90 m inside cabins and meeting rooms. Confirm with the client.
- These are planning guidance, not fire-code checks (§9). The wording must not say "compliant" or "safe".
